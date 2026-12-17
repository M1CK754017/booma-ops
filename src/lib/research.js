/*
 * Update 81: weekly research for social posts.
 *
 * Every Monday at 5am (Brisbane) – or when an admin presses "Research now" – Booma looks at:
 *   1. its own jobs: what's being booked these 4 weeks against the 4 weeks before and the same time last year, the pests
 *      on recent reports, and the suburbs the work is in (counts and suburbs only – never a customer's name or address);
 *   2. the weather around the office: last week and the week ahead (Open-Meteo, free) and what that means for pests;
 *   3. local competitors' websites (listed in Settings › Social media): new pages since last week and changes to their
 *      home page headline. Booma reads only public pages, follows each site's robots.txt and reads a handful of pages;
 *   4. what people type into Google (its search suggestions – an unofficial feed that can be switched off);
 * then asks the AI (src/lib/ai.js, one run a week) for a short summary, 5–7 post ideas, local search phrases, hashtags
 * and a "worth filming this week" list for the team. Without the AI it still makes plain ideas from the season.
 * The search phrases and hashtags are handed to the caption writer for every new photo/video that week.
 */
import { HttpError, newId, nowIso } from "./http.js";
import { askJson } from "./ai.js";
import { suburbFrom, serviceFromTitle, PLATFORMS } from "./social.js";
import { currentBrand } from "./brand.js";
import { geocode } from "../routes/dashboard.js";

const BNE = 10 * 3600e3;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// At most 5 × 8 + 6 + 2 = 48 web requests a week, under Cloudflare's 50-per-run limit on the free plan.
export const RESEARCH_LIMITS = { competitors: 5, fetchesPerCompetitor: 8, searches: 6, pagesKept: 1500 };

/** Monday of the Brisbane week that `now` falls in, as YYYY-MM-DD. */
export function weekOf(now = new Date()) {
  const d = new Date(now.getTime() + BNE);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
}
const brisbaneDay = (now = new Date()) => new Date(now.getTime() + BNE).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);

// ---------- the season (South-East Queensland; a general guide the AI is told to weigh against the weather) ----------
export const SEASON = {
  1: { pests: ["cockroaches", "termites", "mosquitoes", "ants", "fleas"], notes: "Peak summer: cockroaches are at their worst, termites fly on warm still evenings after storms, and heavy rain pushes ants inside." },
  2: { pests: ["cockroaches", "termites", "ants", "mosquitoes", "silverfish"], notes: "Wet season: ants and cockroaches move indoors after rain; termite flights continue after storms; damp brings silverfish." },
  3: { pests: ["termites", "cockroaches", "ants", "spiders", "mosquitoes"], notes: "Late summer: termites still active and flying after rain; spiders building webs; ants busy before it cools." },
  4: { pests: ["rodents", "termites", "spiders", "ants", "silverfish"], notes: "Autumn: as nights cool, rats and mice start moving into roofs and walls; termites still feeding." },
  5: { pests: ["rodents", "termites", "spiders", "cockroaches", "ants"], notes: "Cooler nights: rats and mice in roofs are the main call; a good time to book termite inspections." },
  6: { pests: ["rodents", "termites", "spiders", "cockroaches", "bed bugs"], notes: "Winter: rodents peak; termites are quieter above ground but still feeding – inspections before spring." },
  7: { pests: ["rodents", "termites", "spiders", "bed bugs", "cockroaches"], notes: "Mid winter: rodents in roofs; book termite inspections before the spring swarming season." },
  8: { pests: ["rodents", "termites", "spiders", "ants", "bird mites"], notes: "Late winter: rodents still about; spring is coming – termite inspections and barrier checks before the swarms." },
  9: { pests: ["termites", "spiders", "ants", "wasps", "bird mites"], notes: "Spring: termite swarming season starts; nesting birds bring bird mites; wasps and ants become active." },
  10: { pests: ["termites", "cockroaches", "ants", "wasps", "spiders"], notes: "Spring: termites swarm on warm, humid evenings; cockroaches and ants ramp up as it warms." },
  11: { pests: ["termites", "cockroaches", "mosquitoes", "ants", "wasps"], notes: "Storm season: termite flights after storms, cockroaches building to their summer peak, mosquitoes after rain." },
  12: { pests: ["cockroaches", "termites", "mosquitoes", "ants", "fleas"], notes: "Early summer: cockroaches, termite flights after storms, mosquitoes and fleas; people want the house sorted before Christmas guests or holidays." }
};

// ---------- 1. Booma's own jobs ----------
async function jobTrends(env, today) {
  const q = async (from, to) => (await env.DB.prepare(
    "SELECT j.job_date, j.service_type, j.title, (SELECT address FROM customers WHERE ghl_contact_id = j.contact_id LIMIT 1) AS address FROM job_records j WHERE j.kind = 'job' AND j.job_date >= ? AND j.job_date <= ? LIMIT 3000"
  ).bind(from, to).all().catch(() => ({ results: [] }))).results;
  const count = (rows) => { const c = {}; for (const r of rows) { const k = r.service_type || serviceFromTitle(r.title); c[k] = (c[k] || 0) + 1; } return c; };
  const recent = await q(addDays(today, -28), addDays(today, 7));
  const before = await q(addDays(today, -56), addDays(today, -29));
  const lastYear = await q(addDays(today, -365 - 28), addDays(today, -365 + 7));
  const services = {};
  const [a, b, c] = [count(recent), count(before), count(lastYear)];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b), ...Object.keys(c)])) services[k] = { now: a[k] || 0, before: b[k] || 0, lastYear: c[k] || 0 };
  const sub = {};
  for (const r of recent) { const s = suburbFrom(r.address); if (s) sub[s] = (sub[s] || 0) + 1; }
  const suburbs = Object.entries(sub).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([name, jobs]) => ({ name, jobs }));
  // pests written on reports submitted in the last 4 weeks
  const pests = {};
  const { results: reps } = await env.DB.prepare("SELECT data FROM form_submissions WHERE status = 'submitted' AND submitted_at >= ? LIMIT 500").bind(addDays(today, -28)).all().catch(() => ({ results: [] }));
  for (const r of reps) {
    let d = {}; try { d = JSON.parse(r.data || "{}"); } catch { d = {}; }
    for (const p of (Array.isArray(d.targetPests) ? d.targetPests : d.targetPests ? [d.targetPests] : [])) { const k = String(p).trim(); if (k) pests[k] = (pests[k] || 0) + 1; }
  }
  // what's already been posted, so ideas don't repeat it
  const { results: posted } = await env.DB.prepare("SELECT m.service, COUNT(DISTINCT m.id) AS n FROM social_posts p JOIN social_media m ON m.id = p.media_id WHERE p.status IN ('scheduled','posted') AND p.schedule_at >= ? GROUP BY m.service")
    .bind(new Date(Date.parse(today) - 30 * 864e5).toISOString()).all().catch(() => ({ results: [] }));
  return {
    jobsNow: recent.length, jobsBefore: before.length, jobsLastYear: lastYear.length,
    services: Object.entries(services).sort((x, y) => y[1].now - x[1].now).slice(0, 10).map(([name, v]) => ({ name, ...v })),
    pests: Object.entries(pests).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([name, reports]) => ({ name, reports })),
    suburbs, recentPosts: posted.map((p) => ({ service: p.service || "Pest control", posts: p.n }))
  };
}

// ---------- 2. the weather ----------
async function weatherWeek(env, today) {
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'office_suburb'").first().catch(() => null);
  const suburb = (row && row.value) || "Deagon";
  const place = await geocode(suburb);
  if (!place) throw new Error("couldn't find " + suburb);
  const u = new URL("https://api.open-meteo.com/v1/forecast");
  u.searchParams.set("latitude", place.latitude); u.searchParams.set("longitude", place.longitude); u.searchParams.set("timezone", "Australia/Brisbane");
  u.searchParams.set("daily", "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max");
  u.searchParams.set("past_days", "7"); u.searchParams.set("forecast_days", "7");
  const r = await fetch(u.toString()), d = await r.json();
  if (!r.ok || !d.daily || !Array.isArray(d.daily.time)) throw new Error("the weather service didn't answer");
  const days = d.daily.time.map((t, i) => ({ date: t, code: Number(d.daily.weather_code?.[i] || 0), max: Number(d.daily.temperature_2m_max?.[i]), min: Number(d.daily.temperature_2m_min?.[i]), rain: Number(d.daily.precipitation_sum?.[i] || 0) }));
  const sum = (list) => {
    const n = list.length || 1, ok = (v) => Number.isFinite(v);
    return { days: list.length, rainMm: Math.round(list.reduce((a, x) => a + x.rain, 0)), wetDays: list.filter((x) => x.rain >= 2).length, stormDays: list.filter((x) => x.code >= 95).length,
      hotDays: list.filter((x) => x.max >= 30).length, coolNights: list.filter((x) => ok(x.min) && x.min <= 12).length,
      avgMax: Math.round(list.reduce((a, x) => a + (ok(x.max) ? x.max : 0), 0) / n), avgMin: Math.round(list.reduce((a, x) => a + (ok(x.min) ? x.min : 0), 0) / n) };
  };
  const past = sum(days.filter((x) => x.date < today)), next = sum(days.filter((x) => x.date >= today));
  return { place: place.name || suburb, past, next, signals: weatherSignals(past, next) };
}

/** What the weather means for pests, in plain words. */
export function weatherSignals(past, next) {
  const out = [];
  const warm = next.avgMax >= 26 && next.avgMin >= 18;
  if ((next.stormDays || past.stormDays || next.wetDays >= 2) && warm) out.push("Warm, humid weather with storms or rain: expect termite flights (swarms) in the evenings.");
  if (past.rainMm >= 30 || next.rainMm >= 30) out.push("Plenty of rain: ants and cockroaches move indoors; mosquitoes breed in standing water.");
  if (next.hotDays >= 2) out.push("Hot days ahead: cockroaches are very active.");
  if (next.coolNights >= 2) out.push("Cool nights: rats and mice look for warm roofs and walls.");
  if (!out.length) out.push("No unusual weather – go with the season.");
  return out;
}

// ---------- fetching other websites, politely ----------
async function fetchText(url, budget, { max = 1_500_000, ua } = {}) {
  if (budget.n <= 0) throw new Error("page limit reached");
  budget.n--;
  const r = await fetch(url, { headers: { "User-Agent": ua || "BoomaResearch/1.0", Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5" }, redirect: "follow",
    signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined });
  if (!r.ok) throw new Error("HTTP " + r.status);
  if (!r.body || !r.body.getReader) return (await r.text()).slice(0, max);
  const reader = r.body.getReader(), parts = []; let n = 0;
  while (n < max) { const { done, value } = await reader.read(); if (done) break; parts.push(value); n += value.length; }
  if (n >= max) reader.cancel().catch(() => {});
  const all = new Uint8Array(Math.min(n, max)); let o = 0;
  for (const p of parts) { const take = Math.min(p.length, all.length - o); all.set(p.subarray(0, take), o); o += take; if (o >= all.length) break; }
  return new TextDecoder().decode(all);
}

/** robots.txt → the site's sitemaps and whether Booma may read a path. Longest matching rule wins; Allow wins a tie. */
export function robotsRules(txt) {
  const groups = [], sitemaps = []; let cur = null, inAgents = false;
  for (const raw of String(txt || "").split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim(), m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === "sitemap") { if (/^https?:\/\//i.test(v)) sitemaps.push(v); continue; }
    if (k === "user-agent") { if (!inAgents) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v.toLowerCase()); inAgents = true; continue; }
    inAgents = false;
    if (cur && (k === "allow" || k === "disallow") && v) cur.rules.push({ allow: k === "allow", path: v });
  }
  const mine = groups.filter((g) => g.agents.some((a) => a.includes("boomaresearch")));
  const rules = (mine.length ? mine : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  const toRe = (p) => new RegExp("^" + p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
  return {
    sitemaps,
    allowed(path) {
      let best = null;
      for (const r of rules) if (toRe(r.path).test(path) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
      return !best || best.allow;
    }
  };
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…" };
export function cleanText(s, n = 200) {
  return String(s || "").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]*>/g, " ")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => e[0] === "#" ? (() => { try { return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)); } catch { return " "; } })() : (ENT[e.toLowerCase()] ?? m))
    .replace(/\s+/g, " ").trim().slice(0, n);
}

/** Title, description and main heading of a web page. */
export function pageMeta(html) {
  const h = String(html || "");
  const meta = (name) => {
    for (const re of [new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*content=["']([^"']*)["']`, "i"), new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${name}["']`, "i")]) {
      const m = re.exec(h); if (m) return cleanText(m[1], 300);
    }
    return "";
  };
  const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(h), h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(h);
  const h2s = []; const re = /<h2[^>]*>([\s\S]*?)<\/h2>/gi; let m;
  while ((m = re.exec(h)) && h2s.length < 6) { const x = cleanText(m[1], 120); if (x) h2s.push(x); }
  return { title: t ? cleanText(t[1], 200) : "", description: meta("description") || meta("og:description"), heading: h1 ? cleanText(h1[1], 200) : "", subheadings: h2s };
}

/** A sitemap (or sitemap index) → its entries. */
export function parseSitemap(xml) {
  const x = String(xml || ""), isIndex = /<sitemapindex/i.test(x), items = [];
  const re = isIndex ? /<sitemap>([\s\S]*?)<\/sitemap>/gi : /<url>([\s\S]*?)<\/url>/gi; let m;
  while ((m = re.exec(x)) && items.length < 5000) {
    const loc = /<loc>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/loc>/i.exec(m[1]), lm = /<lastmod>\s*([^<\s]+)\s*<\/lastmod>/i.exec(m[1]);
    if (loc) items.push({ url: loc[1].trim().replace(/&amp;/g, "&"), lastmod: lm ? lm[1].slice(0, 10) : null });
  }
  return { isIndex, items };
}

const SKIP_URL = /\.(jpe?g|png|gif|webp|svg|pdf|xml|css|js|ico|zip|mp4|mov)(\?|$)|\/(wp-content|wp-json|tag|tags|author|feed|cart|checkout|my-account|wp-admin|category)\//i;
function sameSite(u, site) { try { const h = new URL(u).hostname.replace(/^www\./, ""); return h === site; } catch { return false; } }

/** One competitor: home page changes and pages added since last week. */
async function checkCompetitor(env, comp, ua, now) {
  const budget = { n: RESEARCH_LIMITS.fetchesPerCompetitor };
  const base = new URL(/^https?:\/\//i.test(comp.url) ? comp.url : "https://" + comp.url);
  const site = base.hostname.replace(/^www\./, "");
  const out = { name: comp.name || site, site, url: base.href, home: null, homeChanges: [], newPages: [], recentPages: [], firstLook: false, pagesKnown: 0, newCount: 0, problem: "" };
  let robots = robotsRules("");
  try { robots = robotsRules(await fetchText(base.origin + "/robots.txt", budget, { ua, max: 200_000 })); } catch { /* no robots.txt: everything allowed */ }
  if (!robots.allowed(base.pathname || "/")) { out.problem = "their website asks robots not to read it, so Booma skipped it"; return out; }
  const known = new Set((await env.DB.prepare("SELECT url FROM social_competitor_pages WHERE site = ?").bind(site).all()).results.map((r) => r.url));
  out.firstLook = known.size === 0;
  // home page
  let links = [];
  try {
    const html = await fetchText(base.href, budget, { ua });
    out.home = pageMeta(html);
    const re = /<a\s[^>]*href=["']([^"'#]+)["']/gi; let m;
    while ((m = re.exec(html)) && links.length < 300) { try { const u = new URL(m[1], base).href.split("#")[0]; if (sameSite(u, site)) links.push(u); } catch { /* bad link */ } }
    const prev = await env.DB.prepare("SELECT title, description, heading FROM social_competitor_pages WHERE site = ? AND url = ?").bind(site, base.href).first();
    if (prev) for (const f of ["title", "description", "heading"]) if (prev[f] && out.home[f] && prev[f] !== out.home[f]) out.homeChanges.push({ field: f === "heading" ? "headline" : f, before: prev[f], after: out.home[f] });
    await env.DB.prepare("INSERT INTO social_competitor_pages (site, url, title, description, heading, first_seen, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(site, url) DO UPDATE SET title = excluded.title, description = excluded.description, heading = excluded.heading, checked_at = excluded.checked_at")
      .bind(site, base.href, out.home.title, out.home.description, out.home.heading, now, now).run();
    known.add(base.href);
  } catch (err) { out.problem = "couldn't open their home page (" + err.message + ")"; }
  // their pages, from the sitemap (or the home page links)
  let urls = [];
  for (const sm of (robots.sitemaps.length ? robots.sitemaps : [base.origin + "/sitemap.xml"]).slice(0, 2)) {
    try {
      const p = parseSitemap(await fetchText(sm, budget, { ua, max: 3_000_000 }));
      if (p.isIndex) {
        const kids = p.items.filter((i) => sameSite(i.url, site)).sort((a, b) => (/post|blog|news|article/i.test(b.url) - /post|blog|news|article/i.test(a.url)) || String(b.lastmod || "").localeCompare(String(a.lastmod || ""))).slice(0, 2);
        for (const k of kids) { try { urls.push(...parseSitemap(await fetchText(k.url, budget, { ua, max: 3_000_000 })).items); } catch { /* skip */ } }
      } else urls.push(...p.items);
    } catch { /* no sitemap there */ }
    if (urls.length) break;
  }
  if (!urls.length) urls = links.map((url) => ({ url, lastmod: null }));
  const seen = new Set();
  urls = urls.filter((u) => sameSite(u.url, site) && !SKIP_URL.test(u.url) && !seen.has(u.url) && seen.add(u.url)).slice(0, RESEARCH_LIMITS.pagesKept);
  const fresh = urls.filter((u) => !known.has(u.url));
  for (let i = 0; i < fresh.length; i += 50) {
    const st = fresh.slice(i, i + 50).map((u) => env.DB.prepare("INSERT OR IGNORE INTO social_competitor_pages (site, url, lastmod, first_seen) VALUES (?, ?, ?, ?)").bind(site, u.url, u.lastmod, now));
    if (env.DB.batch) await env.DB.batch(st); else for (const s of st) await s.run();
  }
  out.pagesKnown = known.size + fresh.length;
  const byDate = (a, b) => String(b.lastmod || "").localeCompare(String(a.lastmod || ""));
  let pick;
  if (out.firstLook) { const cutoff = addDays(now.slice(0, 10), -45); pick = urls.filter((u) => u.lastmod && u.lastmod >= cutoff && u.url !== base.href).sort(byDate); }
  else { out.newCount = fresh.length; pick = fresh.filter((u) => u.url !== base.href).sort(byDate); }
  const ok = (u) => { try { return robots.allowed(new URL(u).pathname); } catch { return false; } };
  for (const u of pick.filter((x) => ok(x.url)).slice(0, 3)) {
    const entry = { url: u.url, lastmod: u.lastmod, title: "", description: "", heading: "" };
    try {
      const meta = pageMeta(await fetchText(u.url, budget, { ua }));
      Object.assign(entry, { title: meta.title, description: meta.description, heading: meta.heading });
      await env.DB.prepare("UPDATE social_competitor_pages SET title = ?, description = ?, heading = ?, checked_at = ? WHERE site = ? AND url = ?").bind(meta.title, meta.description, meta.heading, now, site, u.url).run();
    } catch { /* keep the address only */ }
    (out.firstLook ? out.recentPages : out.newPages).push(entry);
  }
  return out;
}

// ---------- 4. what people search for ----------
async function searchSuggestions(seeds, ua) {
  const res = await Promise.allSettled(seeds.slice(0, RESEARCH_LIMITS.searches).map(async (q) => {
    const t = await fetchText("https://suggestqueries.google.com/complete/search?client=firefox&hl=en-AU&gl=au&q=" + encodeURIComponent(q), { n: 1 }, { ua, max: 100_000 });
    const j = JSON.parse(t);
    return { seed: q, phrases: (Array.isArray(j[1]) ? j[1] : []).map((x) => cleanText(x, 80).toLowerCase()).filter((x) => x && x !== q.toLowerCase()).slice(0, 10) };
  }));
  return { lists: res.filter((r) => r.status === "fulfilled").map((r) => r.value), failed: res.filter((r) => r.status === "rejected").length };
}

// ---------- the AI ----------
const RESEARCH_SYSTEM = `You are the social media and local search adviser for an Australian pest control business. Using only the facts given, plan this week's posts. Rules:
- Australian English. Practical and friendly; no fear-mongering, and no made-up statistics, prices, guarantees or claims.
- Only say what the facts show. Don't claim anything about a competitor beyond what their pages show, and never copy their wording.
- Never include a customer's name, street or house number. Suburb names are fine.
- Every idea must be something a technician can film or photograph on a normal job, or a simple tip the owner can post.
- Search phrases are what local people actually type into Google, in lower case. Prefer the search suggestions given.
- Pick ideas that suit this week's weather and season, what's being booked, and gaps competitors leave. Don't repeat topics already posted recently.
Reply with JSON only.`;

function researchPrompt(biz, area, today, inputs) {
  const j = inputs.jobs || {}, w = inputs.weather, season = inputs.season;
  const lines = [
    `Business: ${biz.name}${biz.website ? " (" + biz.website + ")" : ""}. Area: ${area}, Queensland. Week starting ${inputs.week} (${MONTHS[Number(today.slice(5, 7)) - 1]}).`,
    `Season guide for ${MONTHS[Number(today.slice(5, 7)) - 1]}: ${season.notes} Common pests now: ${season.pests.join(", ")}.`,
    w ? `Weather near ${w.place}: last 7 days ${w.past.rainMm} mm of rain, ${w.past.stormDays} storm days; next 7 days about ${w.next.rainMm} mm, ${w.next.stormDays} storm days, average ${w.next.avgMin}–${w.next.avgMax}°C. What it means: ${w.signals.join(" ")}` : "Weather: not available this week.",
    `Jobs: ${j.jobsNow || 0} in the last 4 weeks and booked this week, against ${j.jobsBefore || 0} in the 4 weeks before and ${j.jobsLastYear || 0} at the same time last year.`,
    j.services?.length ? "By service (now / 4 weeks before / last year): " + j.services.map((s) => `${s.name} ${s.now}/${s.before}/${s.lastYear}`).join("; ") + "." : "",
    j.pests?.length ? "Pests on recent reports: " + j.pests.map((p) => `${p.name} (${p.reports})`).join(", ") + "." : "",
    j.suburbs?.length ? "Suburbs with the most work: " + j.suburbs.map((s) => s.name).join(", ") + "." : "",
    j.recentPosts?.length ? "Already posted in the last 30 days: " + j.recentPosts.map((p) => `${p.service} (${p.posts})`).join(", ") + "." : "Nothing posted in the last 30 days.",
    inputs.competitors?.length ? "Competitors this week:\n" + inputs.competitors.map((c) => `- ${c.name}: ` + [
      c.home ? `home page says "${c.home.heading || c.home.title}"${c.home.description ? ` – "${c.home.description}"` : ""}` : "",
      c.homeChanges.length ? "changed since last week: " + c.homeChanges.map((h) => `${h.field} was "${h.before}", now "${h.after}"`).join("; ") : "",
      (c.newPages.length ? `${c.newCount} new page(s), e.g. ` : c.recentPages.length ? "recent pages: " : "") + [...c.newPages, ...c.recentPages].map((p) => `"${p.title || p.heading || p.url}"`).join(", "),
      c.problem
    ].filter(Boolean).join("; ")).join("\n") : "Competitors: none listed.",
    inputs.searches?.length ? "Google search suggestions:\n" + inputs.searches.map((s) => `- "${s.seed}": ${s.phrases.join(" | ") || "(none)"}`).join("\n") : "Google search suggestions: not available.",
    `JSON shape: {"summary":"2–3 sentences on what matters this week","trends":[{"topic":"","why":""}],"competitors":[{"name":"","noticed":"","opportunity":""}],` +
    `"keywords":["10–20 local search phrases"],"hashtags":["#10to15hashtags"],` +
    `"ideas":[{"title":"","platforms":["facebook","instagram","tiktok","youtube","gbp"],"hook":"first line or on-screen text","film":"what to film or photograph","caption":"a ready-to-edit caption","keywords":["phrases this post targets"]}],` +
    `"film":["3–5 short things the technicians could film this week"]}. Give 5–7 ideas.`
  ];
  return lines.filter(Boolean).join("\n");
}

const str = (v, n) => cleanText(v, n);
const arr = (v) => (Array.isArray(v) ? v : []);
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
function platformKey(p) { const x = String(p || "").toLowerCase(); if (/google|gbp|business/.test(x)) return "gbp"; if (/youtube|shorts/.test(x)) return "youtube"; if (/insta/.test(x)) return "instagram"; if (/tik/.test(x)) return "tiktok"; if (/face|fb/.test(x)) return "facebook"; return ""; }
export function cleanHashtag(h) { const t = String(h || "").replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "").toLowerCase(); return t.length > 1 && t.length <= 40 ? "#" + t : ""; }

/** Whatever the AI sent back → a safe, bounded result. */
export function cleanResult(r) {
  r = r && typeof r === "object" ? r : {};
  const uniq = (list) => [...new Set(list.filter(Boolean))];
  return {
    summary: str(r.summary, 700),
    trends: arr(r.trends).slice(0, 6).map((t) => ({ topic: str(t?.topic ?? t, 100), why: str(t?.why, 250) })).filter((t) => t.topic),
    competitors: arr(r.competitors).slice(0, 8).map((c) => ({ name: str(c?.name, 80), noticed: str(c?.noticed, 300), opportunity: str(c?.opportunity, 300) })).filter((c) => c.name && (c.noticed || c.opportunity)),
    keywords: uniq(arr(r.keywords).map((k) => str(k, 70).toLowerCase())).slice(0, 20),
    hashtags: uniq(arr(r.hashtags).map(cleanHashtag)).slice(0, 20),
    ideas: arr(r.ideas).slice(0, 8).map((i) => ({
      title: str(i?.title, 100), platforms: uniq(arr(i?.platforms).map(platformKey)).filter((p) => PLATFORMS[p]), hook: str(i?.hook, 220), film: str(i?.film, 240),
      caption: String(i?.caption || "").replace(/<[^>]*>/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, 900),
      keywords: uniq(arr(i?.keywords).map((k) => str(k, 70).toLowerCase())).slice(0, 6), used: false
    })).filter((i) => i.title),
    film: uniq(arr(r.film).map((f) => str(f, 160))).slice(0, 5)
  };
}

/** Plain ideas from the season and the searches, for when the AI isn't available. */
export function fallbackResult(inputs, area) {
  const pests = inputs.season.pests, month = MONTHS[Number(inputs.today.slice(5, 7)) - 1];
  const fromSearch = inputs.searches.flatMap((s) => s.phrases);
  const keywords = [...new Set([...fromSearch, ...pests.map((p) => `${p.replace(/s$/, "")} control ${area}`.toLowerCase()), `pest control ${area}`.toLowerCase()])].slice(0, 18);
  const top = (inputs.jobs?.services || []).filter((s) => s.now).slice(0, 2).map((s) => s.name);
  return {
    summary: `${inputs.season.notes} ${(inputs.weather?.signals || []).filter((s) => !/No unusual/.test(s)).join(" ")}${top.length ? ` Most booked lately: ${top.join(" and ")}.` : ""}`.replace(/\s+/g, " ").trim(),
    trends: (inputs.weather?.signals || []).map((s) => ({ topic: s.split(":")[0], why: s })),
    competitors: [],
    keywords,
    hashtags: [...new Set([cleanHashtag(area + "pestcontrol"), ...pests.map((p) => cleanHashtag(p)), "#pestcontrol", cleanHashtag(area)])].filter(Boolean).slice(0, 12),
    ideas: pests.slice(0, 5).map((p) => ({
      title: `${cap(p)} in ${area} this ${month}`, platforms: ["facebook", "instagram", "tiktok", "youtube", "gbp"],
      hook: `${cap(p)} are about right now – here's what to look for.`, film: `Signs of ${p} found on a job, then the treatment going on`,
      caption: "", keywords: [`${p} ${area}`.toLowerCase()], used: false
    })),
    film: pests.slice(0, 3).map((p) => `Signs of ${p} (before and after the treatment)`)
  };
}

// ---------- running it ----------
/**
 * Run the research and save it. `s` is the social settings (competitors, researchArea, searchSuggest).
 * Returns the saved row's shape.
 */
export async function runResearch(env, s, { reason = "weekly", userId = null, now = new Date() } = {}) {
  const today = brisbaneDay(now), week = weekOf(now), at = now.toISOString();
  const b = currentBrand();
  const area = (s.researchArea || "Brisbane").trim();
  const ua = `Mozilla/5.0 (compatible; BoomaResearch/1.0; weekly check by ${b.name || "a local business"}${b.website ? "; +https://" + String(b.website).replace(/^https?:\/\//, "") : ""})`;
  const notes = [];
  const season = SEASON[Number(today.slice(5, 7))];
  const competitors = arr(s.competitors).slice(0, RESEARCH_LIMITS.competitors);
  const [jobs, weather, comps] = await Promise.all([
    jobTrends(env, today).catch((err) => { notes.push("Jobs: " + err.message); return null; }),
    weatherWeek(env, today).catch((err) => { notes.push("Weather: " + err.message); return null; }),
    Promise.all(competitors.map((c) => checkCompetitor(env, c, ua, at).catch((err) => ({ name: c.name || c.url, site: c.url, home: null, homeChanges: [], newPages: [], recentPages: [], firstLook: false, pagesKnown: 0, newCount: 0, problem: err.message }))))
  ]);
  for (const c of comps) if (c.problem) notes.push(`${c.name}: ${c.problem}`);
  let searches = [];
  if (s.searchSuggest !== false) {
    const p1 = season.pests[0], p2 = season.pests[1], sub = jobs?.suburbs?.[0]?.name;
    const seeds = [`pest control ${area}`, `${p1} ${area}`, `how to get rid of ${p1}`, `${p2} ${area}`, sub ? `pest control ${sub}` : `termite inspection ${area}`, `termite inspection ${area}`].map((x) => x.toLowerCase());
    const r = await searchSuggestions([...new Set(seeds)], ua);
    searches = r.lists;
    if (r.failed) notes.push(`Google search suggestions: ${r.failed} of ${r.failed + r.lists.length} didn't answer`);
  }
  const inputs = { week, today, area, season, jobs, weather, competitors: comps, searches };
  let result = null, status = "ok";
  try {
    const ai = await askJson(env, RESEARCH_SYSTEM, researchPrompt(b, area, today, inputs), { purpose: "research", maxTokens: 3500 });
    result = ai ? cleanResult(ai) : null;
    if (!result || !result.ideas.length) { notes.push("The AI's answer couldn't be read, so these are Booma's built-in ideas for the season."); result = null; }
  } catch (err) { notes.push("AI: " + err.message + " – these are Booma's built-in ideas for the season."); }
  if (!result) { result = fallbackResult(inputs, area); status = "partial"; }
  else if (!result.keywords.length) result.keywords = fallbackResult(inputs, area).keywords;
  const id = newId("rsh_");
  await env.DB.prepare("INSERT INTO social_research (id, week, status, reason, inputs_json, result_json, notes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, week, status, reason, JSON.stringify(inputs), JSON.stringify(result), notes.join("\n") || null, userId, at).run();
  return researchShape(await env.DB.prepare("SELECT * FROM social_research WHERE id = ?").bind(id).first());
}

/** The weekly run is due: Monday from 5am Brisbane, switched on, and not yet run this week. */
export async function researchDue(env, s, now = new Date()) {
  if (s.researchOn === false) return false;
  const b = new Date(now.getTime() + BNE);
  if (b.getUTCDay() !== 1 || b.getUTCHours() < 5) return false;
  const row = await env.DB.prepare("SELECT id FROM social_research WHERE week = ? LIMIT 1").bind(weekOf(now)).first().catch(() => ({ id: "?" }));
  return !row;
}

export function researchShape(row) {
  if (!row) return null;
  let inputs = {}, result = {};
  try { inputs = JSON.parse(row.inputs_json || "{}"); } catch { inputs = {}; }
  try { result = JSON.parse(row.result_json || "{}"); } catch { result = {}; }
  return { id: row.id, week: row.week, status: row.status, reason: row.reason, createdAt: row.created_at, notes: row.notes ? row.notes.split("\n") : [], result, inputs };
}

/** The newest research from the last 14 days (for captions and the "worth filming" list). */
export async function currentResearch(env, now = new Date()) {
  const row = await env.DB.prepare("SELECT * FROM social_research WHERE status != 'failed' AND created_at >= ? ORDER BY created_at DESC LIMIT 1")
    .bind(new Date(now.getTime() - 14 * 864e5).toISOString()).first().catch(() => null);
  return researchShape(row);
}

/** Lines for the caption writer: this week's search phrases and hashtags. */
export function captionExtra(r) {
  if (!r || !r.result) return "";
  const k = arr(r.result.keywords).slice(0, 8), h = arr(r.result.hashtags).slice(0, 10);
  return [k.length ? `This week's local search phrases (work one or two in where they fit naturally – never stuff them): ${k.join(", ")}.` : "",
    h.length ? `This week's suggested hashtags (Instagram/TikTok – use only the ones that fit this post): ${h.join(" ")}.` : ""].filter(Boolean).join("\n");
}

/** A competitor website from Settings: a public http(s) address. */
export function cleanCompetitor(c) {
  const name = cleanText(c?.name, 60);
  let url = String(c?.url || "").trim();
  if (!url) return null;
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  let u; try { u = new URL(url); } catch { throw new HttpError(400, `"${c.url}" isn't a website address.`); }
  const h = u.hostname.toLowerCase();
  if (!/^https?:$/.test(u.protocol) || !h.includes(".") || /^(localhost|.*\.local|.*\.internal)$/.test(h) || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":"))
    throw new HttpError(400, `"${c.url}" isn't a public website address.`);
  return { name: name || h.replace(/^www\./, ""), url: u.origin + (u.pathname === "/" ? "/" : u.pathname) };
}
