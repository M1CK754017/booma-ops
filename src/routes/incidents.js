/*
 * Update 101: incident and near-miss reports, from the phone. Booma works out which notices are needed and by when:
 *  - Workplace Health and Safety Queensland (WHS Act s 38): IMMEDIATELY for a notifiable incident – death, serious injury or
 *    illness (incl. medical treatment within 48 hours of exposure to a substance), or a dangerous incident. 1300 362 128.
 *  - Queensland Health, as "the chief executive" (Medicines and Poisons (Pest Management Activities) Regulation 2021 s 49):
 *    an exposure, spill or other release of a pesticide or fumigant likely to require medical treatment – as soon as practicable
 *    and no later than 1 business day after; if told by phone, written notice within 7 days.
 * Each notice needed becomes a To do task that closes when the notice is recorded. Records are kept (never deleted) – 5 years minimum.
 */
import { HttpError, json, readJson, newId, nowIso, escapeHtml } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { currentBrand } from "../lib/brand.js";

export const INCIDENT_KINDS = { injury: "Injury or illness", exposure: "Chemical exposure (splash, inhaled, skin)", spill: "Chemical spill or release",
  near_miss: "Near miss (no one hurt)", vehicle: "Vehicle incident", property: "Damage to property", other: "Something else" };
export const TREATMENTS = { none: "No treatment", first_aid: "First aid only", doctor: "Saw a doctor / medical treatment", hospital: "Admitted to hospital", death: "Death" };
export const WHSQ_PHONE = "1300 362 128";
const PHOTO_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const isManager = (u) => u && (u.role === "admin" || u.role === "office");
const clip = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const bneDate = (iso) => new Date(new Date(iso).getTime() + 10 * 3600e3).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
/** The next business day after a date (Mon–Fri; public holidays aren't skipped, so the date shown is never later than the real one). */
export function nextBusinessDay(d) { let x = addDays(d, 1); while ([0, 6].includes(new Date(x + "T00:00:00Z").getUTCDay())) x = addDays(x, 1); return x; }

/** Which notices the answers point to. The office can change these afterwards. */
export function noticesFor(i) {
  const medical = ["doctor", "hospital", "death"].includes(i.treatment);
  const whsq = i.treatment === "hospital" || i.treatment === "death" || (!!i.chemical && medical) || !!i.dangerous;
  const qh = !!i.chemical && (medical || !!i.likelyMedical);
  return { whsq, qh };
}

async function log(env, id, action, detail, by) {
  await env.DB.prepare("INSERT INTO incident_log (id, incident_id, action, detail, by_user, at) VALUES (?, ?, ?, ?, ?, ?)").bind(newId("inl_"), id, action, detail ? String(detail).slice(0, 600) : null, by || null, nowIso()).run();
}
async function taskOnce(env, key, title, detail, due, customerId) {
  if (await env.DB.prepare("SELECT key FROM hr_reminders WHERE key = ?").bind(key).first()) return;
  const id = newId("tsk_");
  await env.DB.prepare("INSERT INTO tasks (id, title, detail, customer_id, due_date, status) VALUES (?, ?, ?, ?, ?, 'open')").bind(id, title.slice(0, 200), detail, customerId || null, due).run();
  await env.DB.prepare("INSERT INTO hr_reminders (key, task_id, at) VALUES (?, ?, ?)").bind(key, id, nowIso()).run();
}
async function closeTask(env, key) {
  const r = await env.DB.prepare("SELECT task_id FROM hr_reminders WHERE key = ?").bind(key).first();
  if (r) await env.DB.prepare("UPDATE tasks SET status = 'done', done_at = ?, done_by = 'booma' WHERE id = ? AND status = 'open'").bind(nowIso(), r.task_id).run();
}
/** Make (or close) the To do tasks for the notices this incident still needs. */
async function syncTasks(env, inc) {
  const today = bneDate(nowIso());
  if (inc.whsq_needed && !inc.whsq_notified_at)
    await taskOnce(env, "inc-whsq:" + inc.id, `NOW: notify WorkSafe Queensland – ${inc.number}`, `Call Workplace Health and Safety Queensland on ${WHSQ_PHONE} (any time – after hours goes to the on-call inspector) or use their online form. Don't disturb the site except to help someone or make it safe. Then record it on ${inc.number} in More › Incidents.`, today, inc.customer_id);
  else await closeTask(env, "inc-whsq:" + inc.id);
  if (inc.qh_needed && !inc.qh_notified_at)
    await taskOnce(env, "inc-qh:" + inc.id, `Notify Queensland Health by ${inc.qh_due} – ${inc.number}`, `A pesticide/fumigant exposure or spill likely to need medical treatment must be reported to Queensland Health no later than 1 business day after (Pest Management Activities Regulation s 49). Phone or write to your local public health unit, then record it on ${inc.number}. If by phone, written notice is due within 7 days.`, inc.qh_due, inc.customer_id);
  else await closeTask(env, "inc-qh:" + inc.id);
  if (inc.qh_needed && inc.qh_method === "phone" && !inc.qh_written_at)
    await taskOnce(env, "inc-qhw:" + inc.id, `Send Queensland Health the written notice by ${inc.qh_written_due} – ${inc.number}`, `You told them by phone; the regulation needs written notice within 7 days of the incident. Print the record from ${inc.number} and send it, then mark it sent.`, inc.qh_written_due, inc.customer_id);
  else await closeTask(env, "inc-qhw:" + inc.id);
}

async function load(env, id, user) {
  const i = await env.DB.prepare("SELECT i.*, u.name AS reported_by_name, c.name AS customer_name FROM incidents i LEFT JOIN users u ON u.id = i.reported_by LEFT JOIN customers c ON c.id = i.customer_id WHERE i.id = ?").bind(id).first();
  if (!i) throw new HttpError(404, "That incident wasn't found.");
  if (!isManager(user) && i.reported_by !== user.id) throw new HttpError(403, "Only the office and the person who reported it can see an incident.");
  return i;
}
const shape = (i) => ({ ...i, chemical: !!i.chemical, dangerous: !!i.dangerous, whsq_needed: !!i.whsq_needed, qh_needed: !!i.qh_needed,
  products: (() => { try { return JSON.parse(i.products || "[]"); } catch { return []; } })(),
  kindLabel: INCIDENT_KINDS[i.kind] || i.kind, treatmentLabel: TREATMENTS[i.treatment] || i.treatment,
  outstanding: [i.whsq_needed && !i.whsq_notified_at ? "whsq" : "", i.qh_needed && !i.qh_notified_at ? "qh" : "", i.qh_needed && i.qh_method === "phone" && !i.qh_written_at ? "qh_written" : ""].filter(Boolean) });

export async function incidentsNeedingNotice(env) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM incidents WHERE (whsq_needed = 1 AND whsq_notified_at IS NULL) OR (qh_needed = 1 AND qh_notified_at IS NULL) OR (qh_needed = 1 AND qh_method = 'phone' AND qh_written_at IS NULL)").first().catch(() => null);
  return (r && r.n) || 0;
}

function readFields(b, existing) {
  const kind = b.kind !== undefined ? String(b.kind) : existing?.kind;
  if (!INCIDENT_KINDS[kind]) throw new HttpError(400, "Choose what happened.");
  const treatment = b.treatment !== undefined ? String(b.treatment) : existing?.treatment || "none";
  if (!TREATMENTS[treatment]) throw new HttpError(400, "Choose the treatment needed.");
  const occurred = b.occurredAt !== undefined ? String(b.occurredAt) : existing?.occurred_at;
  const t = Date.parse(occurred || "");
  if (!Number.isFinite(t)) throw new HttpError(400, "When did it happen?");
  if (t > Date.now() + 10 * 60e3) throw new HttpError(400, "That time is in the future.");
  const description = b.description !== undefined ? clip(b.description, 4000) : existing?.description;
  if (!description || description.length < 10) throw new HttpError(400, "Describe what happened (a sentence or two).");
  const products = Array.isArray(b.products) ? b.products.slice(0, 10).map((p) => ({ productId: clip(p.productId || "", 60) || null, name: clip(p.name || "", 120) })).filter((p) => p.name) : null;
  const chemical = b.chemical !== undefined ? !!b.chemical : kind === "exposure" || kind === "spill" ? true : !!existing?.chemical;
  return { kind, treatment, occurred_at: new Date(t).toISOString(), description, chemical: chemical ? 1 : 0, dangerous: (b.dangerous !== undefined ? !!b.dangerous : !!existing?.dangerous) ? 1 : 0,
    location: b.location !== undefined ? clip(b.location, 300) || null : existing?.location ?? null,
    people: b.people !== undefined ? clip(b.people, 600) || null : existing?.people ?? null,
    injury: b.injury !== undefined ? clip(b.injury, 1500) || null : existing?.injury ?? null,
    actions: b.actions !== undefined ? clip(b.actions, 2000) || null : existing?.actions ?? null,
    cause: b.cause !== undefined ? clip(b.cause, 2000) || null : existing?.cause ?? null,
    prevention: b.prevention !== undefined ? clip(b.prevention, 2000) || null : existing?.prevention ?? null,
    products: products ? JSON.stringify(products) : existing?.products ?? "[]",
    appointment_id: b.appointmentId !== undefined ? clip(b.appointmentId || "", 80) || null : existing?.appointment_id ?? null,
    customer_id: b.customerId !== undefined ? clip(b.customerId || "", 80) || null : existing?.customer_id ?? null };
}

async function recordHtml(env, i) {
  const e = escapeHtml, b = currentBrand() || {};
  const t = (iso) => (iso ? new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Brisbane", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");
  const row = (k, v) => (v ? `<tr><th>${e(k)}</th><td>${e(v)}</td></tr>` : "");
  const { results: lg } = await env.DB.prepare("SELECT l.*, u.name FROM incident_log l LEFT JOIN users u ON u.id = l.by_user WHERE incident_id = ? ORDER BY at").bind(i.id).all();
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${e(i.number)} – incident record</title><style>body{font:13px/1.45 -apple-system,Segoe UI,Arial,sans-serif;margin:24px;color:#111;max-width:820px}
h1{font-size:20px;margin:0}table{border-collapse:collapse;width:100%;margin:12px 0}th,td{border:1px solid #bbb;padding:6px 8px;text-align:left;vertical-align:top}th{width:32%;background:#f2f6f3;font-weight:600}td{white-space:pre-wrap}@media print{button{display:none}body{margin:10mm}}</style></head>
<body><button onclick="print()" style="float:right">Print</button><h1>Incident record ${e(i.number)}</h1><p>${e(b.name || "")}${b.abn ? " · ABN " + e(b.abn) : ""}</p><table>
${row("What happened", INCIDENT_KINDS[i.kind])}${row("When", t(i.occurred_at))}${row("Where", i.location)}${row("Customer / job", i.customer_name)}${row("Reported by", i.reported_by_name + " on " + t(i.created_at))}
${row("People involved", i.people)}${row("Description", i.description)}${row("Injury or symptoms", i.injury)}${row("Treatment", TREATMENTS[i.treatment])}
${row("Chemicals involved", (JSON.parse(i.products || "[]")).map((p) => p.name).join(", ") || (i.chemical ? "Yes" : ""))}${row("Dangerous incident", i.dangerous ? "Yes" : "")}
${row("Done straight away", i.actions)}${row("Cause", i.cause)}${row("To stop it happening again", i.prevention)}
${row("WorkSafe Queensland", i.whsq_needed ? (i.whsq_notified_at ? "Notified " + t(i.whsq_notified_at) + (i.whsq_ref ? " · ref " + i.whsq_ref : "") : "NEEDED – not yet notified") : "Not required")}
${row("Queensland Health (s 49)", i.qh_needed ? (i.qh_notified_at ? "Notified " + t(i.qh_notified_at) + " by " + (i.qh_method || "") + (i.qh_ref ? " · ref " + i.qh_ref : "") + (i.qh_method === "phone" ? (i.qh_written_at ? " · written notice " + t(i.qh_written_at) : " · written notice due " + i.qh_written_due) : "") : "NEEDED by " + i.qh_due + " – not yet notified") : "Not required")}
${row("Status", i.status === "closed" ? "Closed " + t(i.closed_at) : "Open")}</table>
<h2 style="font-size:15px">History</h2><table>${lg.map((l) => `<tr><th>${e(t(l.at))} · ${e(l.name || "")}</th><td>${e(l.action)}${l.detail ? " – " + e(l.detail) : ""}</td></tr>`).join("")}</table>
<p style="color:#555;font-size:11px">Keep this record for at least 5 years.</p></body></html>`;
}

export function registerIncidentRoutes(router) {
  router.get("/api/incidents/meta", async () => json({ success: true, kinds: INCIDENT_KINDS, treatments: TREATMENTS, whsqPhone: WHSQ_PHONE }));

  router.get("/api/incidents", async ({ env, user }) => {
    const { results } = await env.DB.prepare("SELECT i.*, u.name AS reported_by_name, c.name AS customer_name FROM incidents i LEFT JOIN users u ON u.id = i.reported_by LEFT JOIN customers c ON c.id = i.customer_id" +
      (isManager(user) ? "" : " WHERE i.reported_by = ?") + " ORDER BY i.occurred_at DESC LIMIT 200").bind(...(isManager(user) ? [] : [user.id])).all();
    return json({ success: true, incidents: results.map(shape), canManage: isManager(user) });
  });

  router.post("/api/incidents", async ({ env, request, user }) => {
    const b = await readJson(request), f = readFields(b, null), need = noticesFor({ ...f, likelyMedical: !!b.likelyMedical });
    const seq = ((await env.DB.prepare("SELECT MAX(CAST(substr(number, 5) AS INTEGER)) AS n FROM incidents").first())?.n || 0) + 1;
    const id = newId("inc_"), number = "INC-" + String(seq).padStart(4, "0"), at = nowIso(), day = bneDate(f.occurred_at);
    await env.DB.prepare(`INSERT INTO incidents (id, number, kind, occurred_at, location, appointment_id, customer_id, reported_by, people, description, injury, treatment, products, chemical, dangerous,
        actions, cause, prevention, whsq_needed, qh_needed, qh_due, qh_written_due, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
      id, number, f.kind, f.occurred_at, f.location, f.appointment_id, f.customer_id, user.id, f.people, f.description, f.injury, f.treatment, f.products, f.chemical, f.dangerous,
      f.actions, f.cause, f.prevention, need.whsq ? 1 : 0, need.qh ? 1 : 0, nextBusinessDay(day), addDays(day, 7), at, at).run();
    await log(env, id, "Reported", INCIDENT_KINDS[f.kind], user.id);
    const inc = await load(env, id, user);
    await syncTasks(env, inc);
    return json({ success: true, incident: shape(inc) }, 201);
  });

  router.get("/api/incidents/:id", async ({ env, params, user }) => {
    const i = await load(env, params.id, user);
    const { results: photos } = await env.DB.prepare("SELECT id, mime, uploaded_at FROM incident_photos WHERE incident_id = ? ORDER BY uploaded_at").bind(i.id).all();
    const { results: history } = await env.DB.prepare("SELECT l.action, l.detail, l.at, u.name FROM incident_log l LEFT JOIN users u ON u.id = l.by_user WHERE incident_id = ? ORDER BY at").bind(i.id).all();
    return json({ success: true, incident: shape(i), photos, history, canManage: isManager(user), whsqPhone: WHSQ_PHONE });
  });

  // Edit the details. The office any time; the reporter while it's open. The office can also say which notices are needed.
  router.put("/api/incidents/:id", async ({ env, params, request, user }) => {
    const i = await load(env, params.id, user);
    if (!isManager(user) && i.status !== "open") throw new HttpError(403, "It's closed – ask the office to change it.");
    const b = await readJson(request), f = readFields(b, i);
    let whsq = i.whsq_needed, qh = i.qh_needed;
    if (isManager(user) && typeof b.whsqNeeded === "boolean") whsq = b.whsqNeeded ? 1 : 0;
    if (isManager(user) && typeof b.qhNeeded === "boolean") qh = b.qhNeeded ? 1 : 0;
    const need = noticesFor({ ...f, likelyMedical: !!b.likelyMedical }); // new facts can only add a notice, never quietly remove one
    if (need.whsq) whsq = 1; if (need.qh) qh = 1;
    if (isManager(user) && typeof b.whsqNeeded === "boolean" && !b.whsqNeeded) whsq = 0;
    if (isManager(user) && typeof b.qhNeeded === "boolean" && !b.qhNeeded) qh = 0;
    const day = bneDate(f.occurred_at);
    await env.DB.prepare(`UPDATE incidents SET kind = ?, occurred_at = ?, location = ?, appointment_id = ?, customer_id = ?, people = ?, description = ?, injury = ?, treatment = ?, products = ?, chemical = ?, dangerous = ?,
        actions = ?, cause = ?, prevention = ?, whsq_needed = ?, qh_needed = ?, qh_due = ?, qh_written_due = ?, updated_at = ? WHERE id = ?`).bind(
      f.kind, f.occurred_at, f.location, f.appointment_id, f.customer_id, f.people, f.description, f.injury, f.treatment, f.products, f.chemical, f.dangerous,
      f.actions, f.cause, f.prevention, whsq, qh, nextBusinessDay(day), addDays(day, 7), nowIso(), i.id).run();
    const changes = [whsq !== i.whsq_needed ? `WorkSafe notice ${whsq ? "needed" : "not needed"}` : "", qh !== i.qh_needed ? `Queensland Health notice ${qh ? "needed" : "not needed"}` : ""].filter(Boolean);
    await log(env, i.id, "Details changed", changes.join("; "), user.id);
    const inc = await load(env, i.id, user);
    await syncTasks(env, inc);
    return json({ success: true, incident: shape(inc) });
  });

  // Record a notice: {to: whsq|qh|qh_written, at?, method?: phone|written|online, ref?}
  router.post("/api/incidents/:id/notified", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const i = await load(env, params.id, user), b = await readJson(request);
    const at = b.at && Number.isFinite(Date.parse(b.at)) ? new Date(b.at).toISOString() : nowIso(), ref = clip(b.ref || "", 80) || null;
    if (Date.parse(at) > Date.now() + 10 * 60e3) throw new HttpError(400, "That time is in the future.");
    if (b.to === "whsq") {
      await env.DB.prepare("UPDATE incidents SET whsq_needed = 1, whsq_notified_at = ?, whsq_ref = ?, whsq_by = ?, updated_at = ? WHERE id = ?").bind(at, ref, user.id, nowIso(), i.id).run();
      await log(env, i.id, "WorkSafe Queensland notified", ref ? "Ref " + ref : "", user.id);
    } else if (b.to === "qh") {
      const method = ["phone", "written", "online"].includes(b.method) ? b.method : null;
      if (!method) throw new HttpError(400, "How were they told – by phone or in writing?");
      await env.DB.prepare("UPDATE incidents SET qh_needed = 1, qh_notified_at = ?, qh_method = ?, qh_ref = ?, qh_by = ?, qh_written_at = CASE WHEN ? != 'phone' THEN ? ELSE qh_written_at END, updated_at = ? WHERE id = ?")
        .bind(at, method, ref, user.id, method, at, nowIso(), i.id).run();
      await log(env, i.id, "Queensland Health notified", method + (ref ? " · ref " + ref : ""), user.id);
    } else if (b.to === "qh_written") {
      if (!i.qh_notified_at) throw new HttpError(400, "Record the first notice to Queensland Health first.");
      await env.DB.prepare("UPDATE incidents SET qh_written_at = ?, updated_at = ? WHERE id = ?").bind(at, nowIso(), i.id).run();
      await log(env, i.id, "Written notice sent to Queensland Health", "", user.id);
    } else throw new HttpError(400, "Which notice?");
    const inc = await load(env, i.id, user);
    await syncTasks(env, inc);
    return json({ success: true, incident: shape(inc) });
  });

  router.post("/api/incidents/:id/close", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    const i = shape(await load(env, params.id, user));
    if (i.outstanding.length) throw new HttpError(400, "Record the notices first – " + i.outstanding.map((o) => ({ whsq: "WorkSafe Queensland", qh: "Queensland Health", qh_written: "Queensland Health written notice" })[o]).join(", ") + ".");
    if (!i.prevention) throw new HttpError(400, "Say what will stop it happening again before closing it.");
    await env.DB.prepare("UPDATE incidents SET status = 'closed', closed_at = ?, closed_by = ?, updated_at = ? WHERE id = ?").bind(nowIso(), user.id, nowIso(), i.id).run();
    await log(env, i.id, "Closed", "", user.id);
    return json({ success: true });
  });
  router.post("/api/incidents/:id/reopen", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    const i = await load(env, params.id, user);
    await env.DB.prepare("UPDATE incidents SET status = 'open', closed_at = NULL, closed_by = NULL, updated_at = ? WHERE id = ?").bind(nowIso(), i.id).run();
    await log(env, i.id, "Reopened", "", user.id);
    return json({ success: true });
  });

  router.post("/api/incidents/:id/photos", async ({ env, params, request, user }) => {
    const i = await load(env, params.id, user);
    const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (!PHOTO_TYPES[type]) throw new HttpError(415, "Add a photo (JPEG or PNG).");
    const buf = new Uint8Array(await request.arrayBuffer());
    if (!buf.length || buf.length > 15 * 1024 * 1024) throw new HttpError(413, "The photo is empty or over 15 MB.");
    const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM incident_photos WHERE incident_id = ?").bind(i.id).first()).n;
    if (n >= 12) throw new HttpError(400, "That's 12 photos already.");
    const id = newId("inp_"), key = `incidents/${i.id}/${id}.${PHOTO_TYPES[type]}`;
    await env.FILES.put(key, buf, { httpMetadata: { contentType: type } });
    await env.DB.prepare("INSERT INTO incident_photos (id, incident_id, file_key, mime, uploaded_by, uploaded_at) VALUES (?, ?, ?, ?, ?, ?)").bind(id, i.id, key, type, user.id, nowIso()).run();
    await log(env, i.id, "Photo added", "", user.id);
    return json({ success: true, id }, 201);
  });
  router.get("/api/incidents/:id/photos/:photoId", async ({ env, params, user }) => {
    const i = await load(env, params.id, user);
    const p = await env.DB.prepare("SELECT * FROM incident_photos WHERE id = ? AND incident_id = ?").bind(params.photoId, i.id).first();
    const o = p && (await env.FILES.get(p.file_key));
    if (!o) throw new HttpError(404, "Photo not found.");
    return new Response(o.body, { headers: { "Content-Type": p.mime, "Cache-Control": "private, max-age=300" } });
  });
  router.get("/api/incidents/:id/record.html", async ({ env, params, user }) =>
    new Response(await recordHtml(env, await load(env, params.id, user)), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } }));
}
