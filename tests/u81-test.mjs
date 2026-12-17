// Update 81: weekly research for social posts – jobs, weather, competitors' websites, Google search suggestions → AI ideas.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, makeAI, makeMedia, aiState, researchState } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const R = await import(ROOT + "/src/lib/research.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), MEDIA: makeMedia(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", PUBLIC_BASE_URL: "https://app.example.com", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_WEBSITE: "www.boomapests.com.au" };
const db = env.DB.raw;
const pw = await hashPassword("password-123");
db.prepare("INSERT INTO users (id,email,name,role,password_hash,ghl_user_id) VALUES ('u_admin','a@b.com','Michael Johnson','admin',?,'u_mj'), ('u_off','o@b.com','Olive','office',?,NULL), ('u_tech','t@b.com','Sam Nguyen','technician',?,'u_sam')").run(pw, pw, pw);
db.prepare("INSERT INTO customers (id, name, phone, address, ghl_contact_id) VALUES ('cu_j','Jasmin Spletter','0447 895 616','259 Brighton Road, Sandgate QLD 4017','c_jasmin'), ('cu_k','Kev Ng','0400 000 000','12 Board Street, Deagon QLD 4017','c_kev')").run();
const day = (n) => new Date(Date.now() + 10 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const job = db.prepare("INSERT INTO job_records (appointment_id, contact_id, job_date, title, kind) VALUES (?, ?, ?, ?, 'job')");
job.run("j1", "c_jasmin", day(-3), "General pest – cockroaches"); job.run("j2", "c_jasmin", day(-10), "Termite inspection"); job.run("j3", "c_kev", day(2), "Cockroach treatment");
job.run("j4", "c_kev", day(-40), "Rodent control"); job.run("j5", "c_kev", day(-365), "Termite inspection");
db.prepare("INSERT INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, submitted_at, appointment_id) VALUES ('s1','pest-service-report',1,'BPC-GPR-1','cu_j','u_tech','submitted',?, ?, 'j1')").run(JSON.stringify({ targetPests: ["German cockroaches", "Ants"] }), new Date().toISOString());
const ctx = { tasks: [], waitUntil(p) { this.tasks.push(p); } };
const settle = async () => { await Promise.all(ctx.tasks); ctx.tasks = []; };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const A = await login("a@b.com"), O = await login("o@b.com"), T = await login("t@b.com");
const call = async (cookie, path, method = "GET", body, headers = {}) => {
  const raw = body instanceof Uint8Array || Buffer.isBuffer(body);
  const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: cookie, ...(body && !raw ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? (raw ? body : JSON.stringify(body)) : undefined }), env, ctx);
  return { status: r.status, j: (r.headers.get("Content-Type") || "").includes("json") ? await r.json() : null };
};
const ageRuns = () => db.prepare("UPDATE social_research SET created_at = ?").run(new Date(Date.now() - 10 * 60e3).toISOString());

// --- the pieces ---
assert.equal(R.weekOf(new Date("2026-12-06T19:00:00Z")), "2026-12-07", "Monday 5am Brisbane is the new week");
assert.equal(R.weekOf(new Date("2026-12-06T10:00:00Z")), "2026-11-30", "Sunday 8pm Brisbane is still last week");
const rb = R.robotsRules("User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /blog/\nAllow: /blog/public\nDisallow: /*.pdf$\nSitemap: https://x.com/s.xml");
assert.deepEqual([rb.allowed("/"), rb.allowed("/blog/a"), rb.allowed("/blog/public-1"), rb.allowed("/a.pdf"), rb.allowed("/a.pdfx"), rb.sitemaps[0]], [true, false, true, false, true, "https://x.com/s.xml"]);
assert.equal(R.robotsRules("User-agent: *\nDisallow:\n").allowed("/anything"), true, "an empty Disallow allows everything");
const pm = R.pageMeta('<title>A &amp; B</title><meta content="Desc &#8211; here" name="description"><h1><span>Big</span> headline</h1><h2>One</h2>');
assert.deepEqual([pm.title, pm.description, pm.heading, pm.subheadings], ["A & B", "Desc – here", "Big headline", ["One"]]);
assert.deepEqual(R.weatherSignals({ rainMm: 40, stormDays: 1 }, { avgMax: 30, avgMin: 21, stormDays: 2, wetDays: 3, rainMm: 20, hotDays: 3, coolNights: 0 }).length, 3);
console.log("✓ the week starts Monday (Brisbane); robots.txt rules, page titles and weather signals read correctly");

// --- before any research ---
let r = await call(A, "/api/social");
assert.deepEqual(r.j.ideas, { none: true, on: true, competitors: 0 });
r = await call(A, "/api/social/research"); assert.equal(r.j.research, null); assert.equal(r.j.setup.on, true);
assert.equal((await call(T, "/api/social/research")).status, 403); assert.equal((await call(O, "/api/social/research/run", "POST", {})).status, 403);
assert.deepEqual((await call(T, "/api/social/job/j1")).j.filmThisWeek, []);
console.log("✓ research is admin only; nothing to show until it has run");

// --- settings ---
assert.equal((await call(A, "/api/social/settings", "PUT", { competitors: [{ name: "X", url: "not a site" }] })).status, 400);
assert.equal((await call(A, "/api/social/settings", "PUT", { competitors: [{ name: "X", url: "http://localhost:8787" }] })).status, 400);
assert.equal((await call(A, "/api/social/settings", "PUT", { competitors: [{ url: "http://10.0.0.1/" }] })).status, 400);
assert.equal((await call(A, "/api/social/settings", "PUT", { competitors: [1, 2, 3, 4, 5, 6].map((n) => ({ url: `site${n}.com.au` })) })).status, 400, "5 competitors at most");
r = await call(A, "/api/social/settings", "PUT", { researchArea: "Brisbane <b>", competitors: [{ name: "Rival Pest", url: "https://www.rivalpest.com.au/" }, { name: "", url: "bugbusters.example.au" }, { name: "Dupe", url: "rivalpest.com.au" }, { name: "", url: "" }] });
assert.equal(r.status, 200);
let s = (await call(A, "/api/social/settings")).j.settings;
assert.deepEqual(s.competitors, [{ name: "Rival Pest", url: "https://www.rivalpest.com.au/" }, { name: "bugbusters.example.au", url: "https://bugbusters.example.au/" }]);
assert.deepEqual([s.researchArea, s.researchOn, s.searchSuggest], ["Brisbane b", true, true]);
await call(A, "/api/social/settings", "PUT", { researchArea: "Brisbane" });
console.log("✓ Settings: up to 5 public competitor websites (duplicates dropped), the area, weekly on/off, search suggestions on/off");

// --- first run ---
r = await call(A, "/api/social/research/run", "POST", {});
assert.equal(r.status, 200, JSON.stringify(r.j));
let rs = r.j.research;
assert.deepEqual([rs.status, rs.reason, rs.week], ["ok", "manual", R.weekOf(new Date())]);
const res = rs.result;
assert.equal(res.ideas.length, 2, "an empty idea is dropped");
assert.deepEqual(res.ideas[0].platforms, ["instagram", "tiktok", "gbp"], "platform names are matched up");
assert.equal(res.ideas[0].caption.includes("\n\n"), true, "captions keep their paragraphs");
assert.deepEqual(res.keywords, ["termite inspection brisbane", "cockroach control sandgate", "pest control near me"]);
assert.deepEqual(res.hashtags, ["#termites", "#brisbanepest", "#cockroaches"]);
assert.deepEqual(res.competitors.map((c) => c.name), ["Rival Pest"]);
assert.deepEqual(res.trends.map((t) => t.topic), ["Termite swarms", "Cockroaches"]);
assert.equal(res.film.length, 2);
const inp = rs.inputs;
const rival = inp.competitors.find((c) => c.site === "rivalpest.com.au"), bb = inp.competitors.find((c) => c.site === "bugbusters.example.au");
assert.equal(rival.firstLook, true); assert.equal(rival.home.heading, "Brisbane’s termite specialists");
assert.deepEqual(rival.recentPages.map((p) => p.title), ["Termite swarm season is here | Rival"], "recent pages only, and never one robots.txt blocks");
assert.equal(researchState.fetches.some((u) => u.includes("/private/")), false, "a blocked page is never opened");
assert.match(bb.problem, /asks robots not to read it/); assert.equal(researchState.fetches.filter((u) => u.includes("bugbusters")).length, 1, "only its robots.txt was read");
assert.equal(researchState.uas.every((u) => /BoomaResearch\/1\.0/.test(u)), true, "Booma says who it is");
assert.equal(inp.jobs.jobsNow, 3); assert.equal(inp.jobs.jobsBefore, 1); assert.equal(inp.jobs.jobsLastYear, 1);
assert.deepEqual(inp.jobs.suburbs.map((x) => x.name).sort(), ["Deagon", "Sandgate"]);
assert.deepEqual(inp.jobs.pests.map((p) => p.name), ["German cockroaches", "Ants"]);
assert.equal(inp.searches.length >= 5, true); assert.equal(inp.weather.place, "Sandgate");
const prompt = researchState.prompt;
for (const want of ["Rival Pest", "Termite swarm season is here", "pest control brisbane near me", "Sandgate", "Cockroach treatment", "Common pests now"]) assert.equal(prompt.includes(want), true, "prompt has " + want);
for (const never of ["Jasmin", "Spletter", "Brighton", "Board Street", "0447"]) assert.equal(prompt.includes(never), false, "no customer details go to the AI: " + never);
assert.deepEqual(rs.notes, ["bugbusters.example.au: their website asks robots not to read it, so Booma skipped it"]);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM social_competitor_pages WHERE site = 'rivalpest.com.au'").get().n, 4);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE purpose = 'research'").get().n, 1, "one AI run");
assert.equal((await call(A, "/api/social/research/run", "POST", {})).status, 429, "not twice in two minutes");
console.log("✓ research reads jobs (counts and suburbs only), weather, competitors' new pages (following robots.txt) and search suggestions; the AI's answer is tidied");

// --- it's used ---
r = await call(A, "/api/social");
assert.deepEqual([r.j.ideas.ideas, r.j.ideas.open], [2, ["What a termite swarm looks like", "Cockroach gel under the sink"]]);
assert.equal((await call(A, `/api/social/research/${rs.id}/ideas/0`, "PUT", { used: true })).j.idea.used, true);
assert.equal((await call(A, `/api/social/research/${rs.id}/ideas/7`, "PUT", { used: true })).status, 404);
assert.deepEqual((await call(A, "/api/social")).j.ideas.open, ["Cockroach gel under the sink"]);
assert.deepEqual((await call(T, "/api/social/job/j1")).j.filmThisWeek, ["Termite mud leads on a slab edge", "Cockroach droppings behind the fridge"], "technicians see what's worth filming");
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 1)]);
const up = await call(T, "/api/social/job/j1/media?kind=photo&w=1200&h=900", "POST", jpeg, { "Content-Type": "image/jpeg" });
await call(A, `/api/social/media/${up.j.id}/analyse`, "POST", {});
assert.match(aiState.lastCaptionPrompt, /This week's local search phrases .*termite inspection brisbane/);
assert.match(aiState.lastCaptionPrompt, /#brisbanepest/);
console.log("✓ ideas can be ticked off; technicians see the filming list; captions get this week's search phrases and hashtags");

// --- next week: what changed ---
ageRuns();
const site = researchState.sites["www.rivalpest.com.au"];
site.pages["/"] = site.pages["/"].replace("Brisbane&#8217;s termite specialists", "Same-day cockroach treatments");
site.pages["/post-sitemap.xml"] = researchState.sm([["https://www.rivalpest.com.au/blog/termite-swarm-season/", researchState.recent(3)], ["https://www.rivalpest.com.au/blog/old-post/", "2025-02-01"], ["https://www.rivalpest.com.au/blog/xmas-special/", researchState.recent(0)]]);
site.pages["/blog/xmas-special/"] = "<title>Christmas pest special</title><h1>$50 off before Christmas</h1>";
r = await call(A, "/api/social/research/run", "POST", {});
const rival2 = r.j.research.inputs.competitors.find((c) => c.site === "rivalpest.com.au");
assert.deepEqual([rival2.firstLook, rival2.newCount, rival2.newPages.map((p) => p.title)], [false, 1, ["Christmas pest special"]]);
assert.deepEqual(rival2.homeChanges, [{ field: "headline", before: "Brisbane’s termite specialists", after: "Same-day cockroach treatments" }]);
assert.match(researchState.prompt, /headline was "Brisbane’s termite specialists", now "Same-day cockroach treatments"/);
assert.match(researchState.prompt, /1 new page\(s\), e\.g\. "Christmas pest special"/);
r = await call(A, "/api/social/research");
assert.equal(r.j.weeks.length, 2); assert.equal(r.j.research.id !== rs.id, true);
r = await call(A, "/api/social/research?id=" + rs.id); assert.equal(r.j.research.result.ideas[0].used, true, "earlier weeks can be opened");
assert.equal((await call(A, "/api/social/research?id=nope")).status, 404);
console.log("✓ the next week shows competitors' new pages and home page changes; earlier weeks stay");

// --- without the AI, or without Google ---
ageRuns(); aiState.fail = true; researchState.fetches = [];
await call(A, "/api/social/settings", "PUT", { searchSuggest: false });
r = await call(A, "/api/social/research/run", "POST", {});
rs = r.j.research;
assert.equal(rs.status, "partial"); assert.equal(rs.result.ideas.length, 5); assert.equal(rs.result.ideas[0].title.endsWith("in Brisbane this " + new Date(Date.now() + 36e6).toLocaleString("en-AU", { month: "long", timeZone: "UTC" })), true, rs.result.ideas[0].title);
assert.match(rs.notes.join(" "), /AI: .*built-in ideas/);
assert.equal(researchState.fetches.some((u) => u.includes("suggestqueries")), false, "search suggestions switched off");
assert.equal(rs.result.keywords.length > 3, true); assert.equal(rs.result.film.length, 3);
ageRuns(); aiState.fail = false; researchState.aiAnswer = "garbage"; researchState.suggestFail = true;
await call(A, "/api/social/settings", "PUT", { searchSuggest: true });
rs = (await call(A, "/api/social/research/run", "POST", {})).j.research;
assert.equal(rs.status, "partial"); assert.match(rs.notes.join(" "), /couldn't be read/); assert.match(rs.notes.join(" "), /search suggestions: 6 of 6 didn't answer/);
researchState.aiAnswer = null; researchState.suggestFail = false;
console.log("✓ without the AI it still gives seasonal ideas; Google's suggestions can be switched off; problems are listed");

// --- weekly, Monday 5am Brisbane ---
const before = db.prepare("SELECT COUNT(*) AS n FROM social_research").get().n;
const nextMon = new Date(R.weekOf(new Date()) + "T00:00:00+10:00"); nextMon.setUTCDate(nextMon.getUTCDate() + 7);
const at = (h) => ({ scheduledTime: nextMon.getTime() + h * 3600e3 });
await worker.scheduled(at(4), env, ctx); await settle();
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM social_research").get().n, before, "not before 5am");
await call(A, "/api/social/settings", "PUT", { researchOn: false });
await worker.scheduled(at(5), env, ctx); await settle();
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM social_research").get().n, before, "switched off");
await call(A, "/api/social/settings", "PUT", { researchOn: true });
await worker.scheduled(at(5), env, ctx); await settle();
const wk = db.prepare("SELECT * FROM social_research ORDER BY created_at DESC LIMIT 1").get();
assert.deepEqual([wk.reason, wk.status], ["weekly", "ok"]);
assert.equal(wk.week, R.weekOf(new Date(at(5).scheduledTime)));
await worker.scheduled(at(6), env, ctx); await settle();
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM social_research").get().n, before + 1, "once a week");
console.log("✓ runs by itself on Monday from 5am (Brisbane), once a week, and can be switched off");
console.log("\nAll update 81 tests passed.");
