/*
 * Update 104:
 *  - Monthly vehicle and storage check: on the 1st of each month (from 7am Brisbane) a To do task for each active vehicle that
 *    hasn't had a Vehicle & Storage Check form submitted in the last 30 days.
 *  - Subcontractor availability link: admin makes a private link (/sa/<secret>) for a subcontractor, who opens it on their phone
 *    and taps the days they can or can't work over the next 8 weeks. Only the secret's hash is stored; making a new link or
 *    turning it off stops the old one. Days set there show in HR and on Book a job like ones the office enters.
 */
import { HttpError, json, html, readJson, newId, nowIso, escapeHtml as e } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { publicOrigin, tooManyMisses, recordMiss } from "../lib/links.js";
import { logoDataUri } from "./forms.js";
import { page } from "./agreements.js";

const sha256 = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const TOKEN = /^[a-z2-7]{26}$/;
const WEEKS = 8;
const bne = (d = new Date()) => new Date(d.getTime() + 10 * 3600e3);
const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

export async function monthlyChecks(env, now = new Date()) {
  const b = bne(now), today = b.toISOString().slice(0, 10);
  if (b.getUTCDate() !== 1 || b.getUTCHours() < 7) return { ran: false };
  const month = today.slice(0, 7);
  const { results: vehicles } = await env.DB.prepare("SELECT id, name, rego FROM vehicles WHERE active = 1").all().catch(() => ({ results: [] }));
  const since = new Date(now.getTime() - 30 * 864e5).toISOString();
  const { results: done } = await env.DB.prepare("SELECT data FROM form_submissions WHERE template_key = 'vehicle-storage-check' AND status = 'submitted' AND submitted_at >= ?").bind(since).all();
  const checked = done.map((d) => { try { return String(JSON.parse(d.data).vehicle || "").toUpperCase(); } catch { return ""; } });
  let made = 0;
  for (const v of vehicles) {
    const rego = String(v.rego || "").toUpperCase().replace(/\s+/g, "");
    if (rego && checked.some((c) => c.replace(/\s+/g, "").includes(rego))) continue;
    const key = `vsc:${v.id}:${month}`;
    if (await env.DB.prepare("SELECT key FROM hr_reminders WHERE key = ?").bind(key).first()) continue;
    const id = newId("tsk_");
    await env.DB.prepare("INSERT INTO tasks (id, title, detail, due_date, status) VALUES (?, ?, ?, ?, 'open')").bind(id, `Monthly vehicle & storage check – ${v.name} (${v.rego})`,
      "Reports › + New › Vehicle & Storage Check. Chemical box locked, signage, labels, spill kit, eyewash, first aid, extinguisher, PPE.", addDays(today, 7)).run();
    await env.DB.prepare("INSERT INTO hr_reminders (key, task_id, at) VALUES (?, ?, ?)").bind(key, id, nowIso()).run();
    made++;
  }
  return { ran: true, made };
}

function newToken() { const a = "abcdefghijklmnopqrstuvwxyz234567", r = crypto.getRandomValues(new Uint8Array(26)); return [...r].map((x) => a[x % 32]).join(""); }

export function registerCheckRoutes(router) {
  router.post("/api/hr/sub/:id/availability-link", async ({ env, params, user, request }) => {
    requireRole(user, "admin");
    const s = await env.DB.prepare("SELECT id, name FROM subcontractors WHERE id = ?").bind(params.id).first();
    if (!s) throw new HttpError(404, "Subcontractor not found.");
    const t = newToken();
    await env.DB.prepare("UPDATE subcontractors SET avail_token_hash = ?, avail_link_at = ? WHERE id = ?").bind(await sha256(t), nowIso(), s.id).run();
    return json({ success: true, url: (await publicOrigin(env, new URL(request.url).origin)) + "/sa/" + t });
  });
  router.delete("/api/hr/sub/:id/availability-link", async ({ env, params, user }) => {
    requireRole(user, "admin");
    await env.DB.prepare("UPDATE subcontractors SET avail_token_hash = NULL, avail_link_at = NULL WHERE id = ?").bind(params.id).run();
    return json({ success: true });
  });
  router.get("/api/hr/sub/:id/availability-link", async ({ env, params, user }) => {
    requireRole(user, "admin");
    const s = await env.DB.prepare("SELECT avail_link_at FROM subcontractors WHERE id = ?").bind(params.id).first();
    return json({ success: true, active: !!(s && s.avail_link_at), madeAt: s ? s.avail_link_at : null });
  });
}

export function registerPublicCheckRoutes(router) {
  const find = async (env, token, request) => {
    if (await tooManyMisses(env, request)) throw new HttpError(429, "Too many attempts. Please try again later.");
    const s = TOKEN.test(String(token)) ? await env.DB.prepare("SELECT s.id, s.name, s.contact_name FROM subcontractors s WHERE s.avail_token_hash = ? AND s.active = 1").bind(await sha256(token)).first() : null;
    if (!s) { await recordMiss(env, request); throw new HttpError(404, "This link has been turned off. Ask us for a new one."); }
    return s;
  };
  const days = () => { const t = bne().toISOString().slice(0, 10); return Array.from({ length: WEEKS * 7 }, (_, i) => addDays(t, i)); };
  router.get("/sa/:token", async ({ env, params, request, url }) => {
    const s = await find(env, params.token, request);
    const list = days();
    const { results } = await env.DB.prepare("SELECT day, status FROM sub_availability WHERE sub_id = ? AND day >= ? AND day <= ?").bind(s.id, list[0], list[list.length - 1]).all();
    const st = new Map(results.map((r) => [r.day, r.status]));
    const fmt = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
    const cell = (d) => { const v = st.get(d) || ""; return `<label class="sa-day sa-${v || "none"}"><span>${e(fmt(d))}</span><select name="d_${d}"><option value=""${v ? "" : " selected"}>–</option><option value="available"${v === "available" ? " selected" : ""}>Can work</option><option value="unavailable"${v === "unavailable" ? " selected" : ""}>Can't</option></select></label>`; };
    const body = `<h1>Your available days</h1>${url.searchParams.get("m") === "saved" ? '<div class="box ok"><strong>Saved – thank you.</strong></div>' : ""}
      <div class="box"><p>Hi ${e((s.contact_name || s.name).split(" ")[0])}, tap each day you <strong>can</strong> or <strong>can't</strong> take work for us over the next ${WEEKS} weeks, then Save. Leave a day as – if you're not sure.</p></div>
      <form class="box" method="post" action="/sa/${e(params.token)}"><style>.sa-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px}.sa-day{display:flex;flex-direction:column;gap:4px;padding:8px;border:1px solid #d5ddd8;border-radius:10px}.sa-available{background:#e8f6ee}.sa-unavailable{background:#fdeaea}.sa-day select{font-size:16px;padding:6px}</style>
      <div class="sa-grid">${list.map(cell).join("")}</div><p><button class="btn" type="submit">Save</button></p></form>`;
    return html(page(env, await logoDataUri(env, url.origin), "Your available days", body));
  });
  router.post("/sa/:token", async ({ env, params, request }) => {
    const s = await find(env, params.token, request);
    const f = new URLSearchParams(await request.text()), allowed = new Set(days()), at = nowIso();
    for (const [k, v] of f) {
      const day = k.startsWith("d_") ? k.slice(2) : ""; if (!allowed.has(day)) continue;
      if (!v) await env.DB.prepare("DELETE FROM sub_availability WHERE sub_id = ? AND day = ?").bind(s.id, day).run();
      else if (v === "available" || v === "unavailable")
        await env.DB.prepare("INSERT INTO sub_availability (sub_id, day, status, note, set_by, set_at) VALUES (?, ?, ?, NULL, 'sub-link', ?) ON CONFLICT(sub_id, day) DO UPDATE SET status = excluded.status, set_by = excluded.set_by, set_at = excluded.set_at").bind(s.id, day, v, at).run();
    }
    return new Response(null, { status: 303, headers: { Location: "/sa/" + params.token + "?m=saved" } });
  });
}
