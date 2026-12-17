/*
 * Update 83: HR parts 2–4.
 *  - Training records (in each staff file; staff can add their own, admin checks them; expiry reminders).
 *  - Toolbox talks: admin/office record the talk; each person there signs on their phone (WHS consultation record).
 *  - Leave: staff ask in Booma, admin approves or declines; approved leave shows on the schedule as "On leave"
 *    (the kind of leave is never shown there) and is sent to Xero Payroll once payroll is set up (update 84).
 *  - Reviews and warnings: probation/annual reviews and check-ins, first/final written warnings following the
 *    Small Business Fair Dismissal Code steps; shared with the person, who acknowledges receipt (not agreement).
 */
import { HttpError, json, readJson, newId, nowIso, escapeHtml, brisbaneToday } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { sha256 } from "./sops.js";
import { currentBrand } from "../lib/brand.js";

const clip = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const addDays = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
const MANAGERS = ["admin", "office"];
const FILE_TYPES = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

async function log(env, ownerId, action, detail, by) {
  await env.DB.prepare("INSERT INTO hr_log (id, owner_kind, owner_id, action, detail, by_user, at) VALUES (?, 'staff', ?, ?, ?, ?, ?)")
    .bind(newId("hrl_"), ownerId, action, detail ? String(detail).slice(0, 1000) : null, by || null, nowIso()).run();
}
function readSignature(b) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(typeof b.signature === "string" ? b.signature : "");
  if (!m) throw new HttpError(400, "Sign in the box first.");
  const png = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
  if (png.length < 200 || png.length > 400000) throw new HttpError(400, "The signature didn't come through. Clear it and sign again.");
  return png;
}
const selfOnly = (user) => { if (user.realUser) throw new HttpError(403, "Only the person themselves can sign, not through View as."); };

// ===================== leave =====================
export const LEAVE_KINDS = {
  annual: "Annual leave", personal: "Personal (sick) leave", carers: "Carer's leave", compassionate: "Compassionate leave",
  fdv: "Family and domestic violence leave", community: "Community service leave", long_service: "Long service leave",
  parental: "Parental leave (unpaid)", unpaid: "Unpaid leave", other: "Other leave"
};
const PRIVATE_LEAVE = new Set(["fdv"]); // never named outside the person's own view and the approver's
function leaveShape(l, viewer) {
  const own = viewer && (viewer.id === l.user_id || viewer.role === "admin");
  return { id: l.id, userId: l.user_id, name: l.name || "", kind: own ? l.kind : null, kindLabel: own ? LEAVE_KINDS[l.kind] || "Leave" : "Leave",
    startDate: l.start_date, endDate: l.end_date, partDay: l.part_day, hours: l.hours, note: own ? l.note || "" : "", status: l.status,
    requestedAt: l.requested_at, decidedAt: l.decided_at, decisionNote: own ? l.decision_note || "" : "", inXero: Boolean(l.xero_leave_id), xeroError: viewer?.role === "admin" ? l.xero_error || "" : "" };
}
/** Approved leave overlapping [from, to] for the schedule: person, their HighLevel user, dates (no kind). */
export async function leaveForSchedule(env, from, to) {
  const { results } = await env.DB.prepare(
    "SELECT l.user_id, l.start_date, l.end_date, l.part_day, u.name, u.ghl_user_id FROM leave_requests l JOIN users u ON u.id = l.user_id WHERE l.status = 'approved' AND l.start_date <= ? AND l.end_date >= ?")
    .bind(to, from).all().catch(() => ({ results: [] }));
  return results.map((r) => ({ userId: r.user_id, techId: r.ghl_user_id || "", name: r.name, start: r.start_date, end: r.end_date, partDay: r.part_day }));
}
export async function leaveToApproveCount(env) {
  return (await env.DB.prepare("SELECT COUNT(*) AS n FROM leave_requests WHERE status = 'requested'").first().catch(() => null))?.n || 0;
}
// Update 84 sets this to send approved leave to Xero Payroll.
export const leaveHooks = { approved: null, cancelled: null };

function leaveInput(b) {
  if (!LEAVE_KINDS[b.kind]) throw new HttpError(400, "Choose the kind of leave.");
  if (!isDay(b.startDate) || !isDay(b.endDate)) throw new HttpError(400, "Choose the first and last day.");
  if (b.endDate < b.startDate) throw new HttpError(400, "The last day is before the first day.");
  if (daysBetween(b.startDate, b.endDate) > 366) throw new HttpError(400, "That's more than a year – split it up or talk to the owner.");
  const partDay = ["full", "am", "pm", "hours"].includes(b.partDay) ? b.partDay : "full";
  if (partDay !== "full" && b.startDate !== b.endDate) throw new HttpError(400, "Part days are for a single day.");
  let hours = null;
  if (partDay === "hours") { hours = Number(b.hours); if (!(hours > 0 && hours <= 12)) throw new HttpError(400, "Enter the hours (up to 12)."); }
  return { kind: b.kind, start_date: b.startDate, end_date: b.endDate, part_day: partDay, hours, note: clip(b.note, 500) || null };
}
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

// ===================== training =====================
function trainingShape(t, today) {
  const d = t.expires_on ? daysBetween(today, t.expires_on) : null;
  return { id: t.id, userId: t.user_id, course: t.course, provider: t.provider || "", completedOn: t.completed_on || "", expiresOn: t.expires_on || "", hours: t.hours,
    notes: t.notes || "", hasFile: Boolean(t.file_key), checked: Boolean(t.checked_at), archived: Boolean(t.archived_at),
    status: d === null ? "ok" : d < 0 ? "expired" : d <= 30 ? "soon" : d <= 60 ? "later" : "ok", days: d };
}

// ===================== reviews =====================
export const REVIEW_KINDS = { probation: "Probation review", annual: "Annual review", checkin: "Check-in", warning_first: "First written warning",
  warning_final: "Final written warning", other: "Other record" };
const isWarning = (k) => k === "warning_first" || k === "warning_final";
const ACK_STATEMENT = "I have received this record. Signing it does not mean I agree with it.";
function reviewShape(r, admin) {
  return { id: r.id, userId: r.user_id, kind: r.kind, kindLabel: REVIEW_KINDS[r.kind] || "Record", warning: isWarning(r.kind), heldOn: r.held_on,
    summary: r.summary || "", strengths: r.strengths || "", improve: r.improve || "", goals: r.goals || "", outcome: r.outcome || "",
    happened: r.happened || "", expected: r.expected || "", byWhen: r.by_when || "", consequence: r.consequence || "",
    reasonExplained: Boolean(r.reason_explained), supportOffered: Boolean(r.support_offered), theirResponse: r.their_response || "",
    status: r.status, sharedAt: r.shared_at, ackAt: r.ack_at, ackName: r.ack_typed_name || "", ackComment: r.ack_comment || "",
    editable: admin && r.status === "draft" };
}
const REVIEW_FIELDS = { summary: 3000, strengths: 2000, improve: 2000, goals: 2000, outcome: 40, happened: 3000, expected: 2000, byWhen: 120, consequence: 1000, theirResponse: 3000 };
const COLS = { byWhen: "by_when", theirResponse: "their_response" };
async function reviewRecordHtml(env, r, user) {
  const u = await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(r.user_id).first();
  const b = currentBrand(), x = reviewShape(r, false);
  let sig = "";
  if (r.ack_signature_key) { const o = await env.FILES.get(r.ack_signature_key); if (o) { const a = new Uint8Array(await o.arrayBuffer()); let s = ""; for (const c of a) s += String.fromCharCode(c); sig = "data:image/png;base64," + btoa(s); } }
  const check = r.ack_hash ? await sha256(JSON.stringify([r.id, reviewFingerprint(r), r.ack_typed_name || "", r.ack_comment || "", r.ack_at, sig ? await sha256(Uint8Array.from(atob(sig.split(",")[1]), (c) => c.charCodeAt(0))) : ""])) : "";
  const row = (l, v) => v ? `<tr><td>${escapeHtml(l)}</td><td>${escapeHtml(v).replace(/\n/g, "<br>")}</td></tr>` : "";
  const day = (d) => d ? new Date(d.length === 10 ? d + "T00:00:00+10:00" : d).toLocaleDateString("en-AU", { timeZone: "Australia/Brisbane", day: "numeric", month: "long", year: "numeric" }) : "";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(x.kindLabel)} – ${escapeHtml(u?.name || "")}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:760px;margin:24px auto;padding:0 16px;color:#162033}h1{font-size:22px;margin-bottom:4px}table{border-collapse:collapse;width:100%}td{border-bottom:1px solid #e3e8e5;padding:6px 4px;vertical-align:top}td:first-child{color:#566;width:32%}.ok{color:#1d6b38;font-weight:600}.bad{color:#a32020;font-weight:700}img{max-width:300px;border:1px solid #e3e8e5;border-radius:6px}@media print{button{display:none}}</style></head><body>
<p>${escapeHtml(b.name || "")}</p><h1>${escapeHtml(x.kindLabel)}</h1><p>${escapeHtml(u?.name || "")} · ${escapeHtml(day(x.heldOn))}</p><table>
${x.warning ? row("What happened", x.happened) + row("What must change", x.expected) + row("By when", x.byWhen) + row("If it doesn't change", x.consequence) +
  row("Reason explained and a chance to respond", x.reasonExplained ? "Yes" : "No") + row("Told they could bring a support person", x.supportOffered ? "Yes" : "No") + row("Their response", x.theirResponse)
  : row("Summary", x.summary) + row("Going well", x.strengths) + row("To improve", x.improve) + row("Goals", x.goals) + row("Outcome", x.outcome) + row("Their response", x.theirResponse)}
${r.ack_at ? row("Received", `${x.ackName}, ${new Date(r.ack_at).toLocaleString("en-AU", { timeZone: "Australia/Brisbane" })} – "${ACK_STATEMENT}"`) + row("Their comment", x.ackComment) +
  (sig ? `<tr><td>Signature</td><td><img src="${sig}" alt="Signature"></td></tr>` : "") +
  `<tr><td>Record check</td><td>${check === r.ack_hash ? '<span class="ok">✓ Matches – unchanged since they signed</span>' : '<span class="bad">DOES NOT MATCH – this record has been changed</span>'}</td></tr>` : row("Received", r.status === "shared" ? "Not yet" : "Not shared with them yet")}
</table><p><button onclick="print()">Print / Save PDF</button></p></body></html>`;
}
const reviewFingerprint = (r) => JSON.stringify([r.kind, r.held_on, r.summary, r.strengths, r.improve, r.goals, r.outcome, r.happened, r.expected, r.by_when, r.consequence, r.reason_explained, r.support_offered, r.their_response]);

/** Things this person has to sign: toolbox talks they were at, and reviews/warnings shared with them. */
export async function hr2ToDoCount(env, user) {
  if (!user || user.realUser) return 0;
  const a = await env.DB.prepare("SELECT COUNT(*) AS n FROM toolbox_attendees WHERE user_id = ? AND signed_at IS NULL AND marked_by IS NULL").bind(user.id).first().catch(() => null);
  const b = await env.DB.prepare("SELECT COUNT(*) AS n FROM hr_reviews WHERE user_id = ? AND status = 'shared'").bind(user.id).first().catch(() => null);
  return (a?.n || 0) + (b?.n || 0);
}

export function registerHr2Routes(router) {
  // ---------------- leave ----------------
  router.get("/api/leave", async ({ env, user, url }) => {
    const admin = user.role === "admin", today = brisbaneToday();
    const mine = (await env.DB.prepare("SELECT l.*, u.name FROM leave_requests l JOIN users u ON u.id = l.user_id WHERE l.user_id = ? ORDER BY l.start_date DESC LIMIT 100").bind(user.id).all()).results;
    const out = { success: true, kinds: LEAVE_KINDS, mine: mine.map((l) => leaveShape(l, user)) };
    if (admin) {
      out.toApprove = (await env.DB.prepare("SELECT l.*, u.name FROM leave_requests l JOIN users u ON u.id = l.user_id WHERE l.status = 'requested' ORDER BY l.start_date").all()).results.map((l) => leaveShape(l, user));
      out.upcoming = (await env.DB.prepare("SELECT l.*, u.name FROM leave_requests l JOIN users u ON u.id = l.user_id WHERE l.status = 'approved' AND l.end_date >= ? ORDER BY l.start_date LIMIT 200").bind(today).all()).results.map((l) => leaveShape(l, user));
      out.recent = (await env.DB.prepare("SELECT l.*, u.name FROM leave_requests l JOIN users u ON u.id = l.user_id WHERE l.status != 'requested' AND (l.end_date < ? OR l.status IN ('declined','cancelled')) ORDER BY l.start_date DESC LIMIT 60").bind(today).all()).results.map((l) => leaveShape(l, user));
      out.people = (await env.DB.prepare("SELECT id, name FROM users WHERE active = 1 ORDER BY name").all()).results;
    }
    return json(out);
  });
  // Ask for leave (anyone, for themselves) – or admin records leave for someone (approved straight away).
  router.post("/api/leave", async ({ env, request, user }) => {
    const b = await readJson(request), v = leaveInput(b);
    const forOther = b.userId && b.userId !== user.id;
    if (forOther) requireRole(user, "admin");
    if (user.realUser && !forOther) throw new HttpError(403, "Ask for leave as yourself, not through View as.");
    const who = forOther ? b.userId : user.id;
    const u = await env.DB.prepare("SELECT id, name FROM users WHERE id = ?").bind(who).first();
    if (!u) throw new HttpError(404, "That person wasn't found.");
    const clash = await env.DB.prepare("SELECT id FROM leave_requests WHERE user_id = ? AND status IN ('requested','approved') AND start_date <= ? AND end_date >= ? LIMIT 1").bind(who, v.end_date, v.start_date).first();
    if (clash) throw new HttpError(409, "There's already leave asked for or approved on some of those days.");
    const id = newId("lv_"), at = nowIso(), approveNow = forOther || (user.role === "admin" && b.approve === true);
    await env.DB.prepare("INSERT INTO leave_requests (id, user_id, kind, start_date, end_date, part_day, hours, note, status, requested_at, requested_by, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, who, v.kind, v.start_date, v.end_date, v.part_day, v.hours, v.note, approveNow ? "approved" : "requested", at, user.id, approveNow ? user.id : null, approveNow ? at : null).run();
    await log(env, who, approveNow ? "Leave recorded" : "Leave asked for", `${PRIVATE_LEAVE.has(v.kind) ? "Leave" : LEAVE_KINDS[v.kind]} ${v.start_date}${v.end_date !== v.start_date ? " to " + v.end_date : ""}`, user.id);
    if (approveNow && leaveHooks.approved) await leaveHooks.approved(env, id).catch(() => {});
    return json({ success: true, id, status: approveNow ? "approved" : "requested" });
  });
  router.post("/api/leave/:id/decide", async ({ env, params, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request);
    const l = await env.DB.prepare("SELECT * FROM leave_requests WHERE id = ?").bind(params.id).first();
    if (!l) throw new HttpError(404, "That leave request wasn't found.");
    if (l.status !== "requested") throw new HttpError(409, "That request has already been answered.");
    const approve = b.approve === true;
    if (!approve && !clip(b.note, 500)) throw new HttpError(400, "Say why it can't be approved – they'll see it, and leave can't be refused unreasonably.");
    await env.DB.prepare("UPDATE leave_requests SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?").bind(approve ? "approved" : "declined", user.id, nowIso(), clip(b.note, 500) || null, l.id).run();
    await log(env, l.user_id, approve ? "Leave approved" : "Leave declined", `${PRIVATE_LEAVE.has(l.kind) ? "Leave" : LEAVE_KINDS[l.kind]} ${l.start_date}${l.end_date !== l.start_date ? " to " + l.end_date : ""}`, user.id);
    if (approve && leaveHooks.approved) await leaveHooks.approved(env, l.id).catch(() => {});
    return json({ success: true });
  });
  router.post("/api/leave/:id/cancel", async ({ env, params, user }) => {
    const l = await env.DB.prepare("SELECT * FROM leave_requests WHERE id = ?").bind(params.id).first();
    if (!l) throw new HttpError(404, "That leave request wasn't found.");
    const own = l.user_id === user.id && !user.realUser;
    if (!own && user.role !== "admin") throw new HttpError(403, "That's someone else's leave.");
    if (own && user.role !== "admin" && l.status !== "requested") throw new HttpError(409, "It's already been approved – ask the owner to cancel it.");
    if (!["requested", "approved"].includes(l.status)) throw new HttpError(409, "That request can't be cancelled.");
    await env.DB.prepare("UPDATE leave_requests SET status = 'cancelled', decided_by = ?, decided_at = ? WHERE id = ?").bind(user.id, nowIso(), l.id).run();
    await log(env, l.user_id, "Leave cancelled", `${l.start_date}${l.end_date !== l.start_date ? " to " + l.end_date : ""}`, user.id);
    if (l.status === "approved" && leaveHooks.cancelled) await leaveHooks.cancelled(env, l.id).catch(() => {});
    return json({ success: true });
  });
  router.get("/api/leave/calendar", async ({ env, url }) => {
    const from = url.searchParams.get("from"), to = url.searchParams.get("to");
    if (!isDay(from) || !isDay(to)) throw new HttpError(400, "Choose the dates.");
    return json({ success: true, leave: await leaveForSchedule(env, from, to) });
  });

  // ---------------- training ----------------
  router.get("/api/hr/staff/:userId/training", async ({ env, params, user }) => {
    if (user.role !== "admin" && user.id !== params.userId) throw new HttpError(403, "That's someone else's HR file.");
    const today = brisbaneToday();
    const rows = (await env.DB.prepare("SELECT * FROM training_records WHERE user_id = ? ORDER BY archived_at IS NOT NULL, completed_on DESC").bind(params.userId).all()).results;
    return json({ success: true, training: rows.filter((t) => user.role === "admin" || !t.archived_at).map((t) => trainingShape(t, today)) });
  });
  const trainingInput = (b) => {
    const course = clip(b.course, 120);
    if (!course) throw new HttpError(400, "Say what the training was.");
    for (const k of ["completedOn", "expiresOn"]) if (b[k] && !isDay(b[k])) throw new HttpError(400, "Check the dates.");
    const hours = b.hours === "" || b.hours == null ? null : Number(b.hours);
    if (hours !== null && !(hours >= 0 && hours <= 1000)) throw new HttpError(400, "Check the hours.");
    return { course, provider: clip(b.provider, 120) || null, completed_on: b.completedOn || null, expires_on: b.expiresOn || null, hours, notes: clip(b.notes, 500) || null };
  };
  const trainingAccess = async (env, user, id, write) => {
    const t = await env.DB.prepare("SELECT * FROM training_records WHERE id = ?").bind(id).first();
    if (!t) throw new HttpError(404, "That training record wasn't found.");
    if (user.role === "admin") return t;
    if (t.user_id !== user.id || t.archived_at) throw new HttpError(403, "That's someone else's training record.");
    if (write && user.realUser) throw new HttpError(403, "Only the person themselves can do that, not through View as.");
    if (write && t.checked_at) throw new HttpError(403, "This one has been checked by the office – ask them to change it.");
    return t;
  };
  router.post("/api/hr/staff/:userId/training", async ({ env, params, request, user }) => {
    if (user.role !== "admin" && (user.id !== params.userId || user.realUser)) throw new HttpError(403, "That's someone else's HR file.");
    const v = trainingInput(await readJson(request)), id = newId("trn_"), cols = Object.keys(v);
    await env.DB.prepare(`INSERT INTO training_records (id, user_id, ${cols.join(", ")}, created_by, created_at) VALUES (?, ?, ${cols.map(() => "?").join(", ")}, ?, ?)`).bind(id, params.userId, ...cols.map((c) => v[c]), user.id, nowIso()).run();
    await log(env, params.userId, "Training added", v.course + (v.completed_on ? ", " + v.completed_on : ""), user.id);
    return json({ success: true, id });
  });
  router.put("/api/hr/training/:id", async ({ env, params, request, user }) => {
    const t = await trainingAccess(env, user, params.id, true);
    const v = trainingInput(await readJson(request));
    const set = { ...v, reminded_for: v.expires_on !== t.expires_on ? null : t.reminded_for, checked_at: user.role === "admin" ? t.checked_at : null, checked_by: user.role === "admin" ? t.checked_by : null };
    await env.DB.prepare(`UPDATE training_records SET ${Object.keys(set).map((c) => c + " = ?").join(", ")} WHERE id = ?`).bind(...Object.values(set), t.id).run();
    await log(env, t.user_id, "Training changed", v.course, user.id);
    return json({ success: true });
  });
  router.post("/api/hr/training/:id/file", async ({ env, params, request, user }) => {
    const t = await trainingAccess(env, user, params.id, true);
    const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (!FILE_TYPES[type]) throw new HttpError(415, "Upload a photo or PDF of the certificate.");
    const buf = new Uint8Array(await request.arrayBuffer());
    if (!buf.length || buf.length > 15 * 1024 * 1024) throw new HttpError(413, "The file must be under 15 MB.");
    const key = `hr/staff/${t.user_id}/training-${t.id}-${Date.now()}.${FILE_TYPES[type]}`;
    await env.FILES.put(key, buf, { httpMetadata: { contentType: type } });
    await env.DB.prepare("UPDATE training_records SET file_key = ?, file_mime = ? WHERE id = ?").bind(key, type, t.id).run();
    return json({ success: true });
  });
  router.get("/api/hr/training/:id/file", async ({ env, params, user }) => {
    const t = await trainingAccess(env, user, params.id, false);
    const o = t.file_key ? await env.FILES.get(t.file_key) : null;
    if (!o) throw new HttpError(404, "There's no certificate on file.");
    return new Response(o.body, { headers: { "Content-Type": t.file_mime || "application/pdf", "Cache-Control": "private, no-store" } });
  });
  router.post("/api/hr/training/:id/checked", async ({ env, params, request, user }) => {
    requireRole(user, "admin");
    const t = await trainingAccess(env, user, params.id, false), on = (await readJson(request)).checked !== false;
    await env.DB.prepare("UPDATE training_records SET checked_at = ?, checked_by = ? WHERE id = ?").bind(on ? nowIso() : null, on ? user.id : null, t.id).run();
    return json({ success: true });
  });
  router.delete("/api/hr/training/:id", async ({ env, params, user }) => {
    requireRole(user, "admin");
    const t = await trainingAccess(env, user, params.id, false);
    await env.DB.prepare("UPDATE training_records SET archived_at = ? WHERE id = ?").bind(nowIso(), t.id).run();
    await log(env, t.user_id, "Training archived", t.course, user.id);
    return json({ success: true });
  });

  // ---------------- toolbox talks ----------------
  const talkShape = (t, att, me) => ({ id: t.id, heldOn: t.held_on, topic: t.topic, notes: t.notes || "", hazards: t.hazards || "", actions: t.actions || "",
    presenter: t.presenter_name || "", attendees: att.map((a) => ({ userId: a.user_id, name: a.name, signedAt: a.signed_at, marked: Boolean(a.marked_by) })),
    mine: me ? (att.find((a) => a.user_id === me) || null) : null });
  router.get("/api/toolbox", async ({ env, user }) => {
    const manager = MANAGERS.includes(user.role);
    const talks = (await env.DB.prepare(`SELECT t.*, p.name AS presenter_name FROM toolbox_talks t LEFT JOIN users p ON p.id = t.presenter_id
      ${manager ? "" : "WHERE t.id IN (SELECT talk_id FROM toolbox_attendees WHERE user_id = ?)"} ORDER BY t.held_on DESC LIMIT 100`).bind(...(manager ? [] : [user.id])).all()).results;
    const att = talks.length ? (await env.DB.prepare(`SELECT a.*, u.name FROM toolbox_attendees a JOIN users u ON u.id = a.user_id WHERE a.talk_id IN (${talks.map(() => "?").join(",")}) ORDER BY u.name`).bind(...talks.map((t) => t.id)).all()).results : [];
    const out = { success: true, talks: talks.map((t) => talkShape(t, att.filter((a) => a.talk_id === t.id), user.id)) };
    if (manager) out.people = (await env.DB.prepare("SELECT id, name FROM users WHERE active = 1 ORDER BY name").all()).results;
    return json(out);
  });
  router.post("/api/toolbox", async ({ env, request, user }) => {
    requireRole(user, ...MANAGERS);
    const b = await readJson(request);
    if (!isDay(b.heldOn)) throw new HttpError(400, "Choose the date of the talk.");
    const topic = clip(b.topic, 160);
    if (!topic) throw new HttpError(400, "Give the talk a topic.");
    const people = [...new Set(Array.isArray(b.attendees) ? b.attendees.map(String) : [])];
    if (!people.length) throw new HttpError(400, "Tick who was there.");
    const known = (await env.DB.prepare(`SELECT id FROM users WHERE id IN (${people.map(() => "?").join(",")})`).bind(...people).all()).results.map((r) => r.id);
    if (known.length !== people.length) throw new HttpError(400, "Someone on the list wasn't found.");
    const id = newId("tbt_"), at = nowIso();
    await env.DB.prepare("INSERT INTO toolbox_talks (id, held_on, topic, notes, hazards, actions, presenter_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, b.heldOn, topic, clip(b.notes, 4000) || null, clip(b.hazards, 2000) || null, clip(b.actions, 2000) || null, user.id, user.id, at).run();
    for (const p of people) await env.DB.prepare("INSERT INTO toolbox_attendees (talk_id, user_id) VALUES (?, ?)").bind(id, p).run();
    return json({ success: true, id });
  });
  router.post("/api/toolbox/:id/sign", async ({ env, params, request, user }) => {
    selfOnly(user);
    const a = await env.DB.prepare("SELECT a.*, t.topic, t.held_on, t.notes FROM toolbox_attendees a JOIN toolbox_talks t ON t.id = a.talk_id WHERE a.talk_id = ? AND a.user_id = ?").bind(params.id, user.id).first();
    if (!a) throw new HttpError(404, "You aren't listed for that talk.");
    if (a.signed_at) return json({ success: true, already: true });
    const b = await readJson(request), name = clip(b.typedName, 120);
    if (name.length < 3) throw new HttpError(400, "Type your full name.");
    const png = readSignature(b), key = `toolbox-signatures/${params.id}-${user.id}.png`, at = nowIso();
    await env.FILES.put(key, png, { httpMetadata: { contentType: "image/png" } });
    const hash = await sha256(JSON.stringify([params.id, a.topic, a.held_on, a.notes || "", user.id, name, at, await sha256(png)]));
    await env.DB.prepare("UPDATE toolbox_attendees SET signed_at = ?, typed_name = ?, signature_key = ?, hash = ? WHERE talk_id = ? AND user_id = ?").bind(at, name, key, hash, params.id, user.id).run();
    return json({ success: true });
  });
  router.post("/api/toolbox/:id/mark/:userId", async ({ env, params, user }) => {
    requireRole(user, ...MANAGERS);
    const r = await env.DB.prepare("UPDATE toolbox_attendees SET marked_by = ? WHERE talk_id = ? AND user_id = ? AND signed_at IS NULL").bind(user.id, params.id, params.userId).run();
    if (!r.meta?.changes) throw new HttpError(404, "Nothing to mark.");
    return json({ success: true });
  });

  // ---------------- reviews and warnings ----------------
  router.get("/api/hr/staff/:userId/reviews", async ({ env, params, user }) => {
    const admin = user.role === "admin";
    if (!admin && user.id !== params.userId) throw new HttpError(403, "That's someone else's HR file.");
    const rows = (await env.DB.prepare("SELECT * FROM hr_reviews WHERE user_id = ? ORDER BY held_on DESC, created_at DESC").bind(params.userId).all()).results;
    return json({ success: true, kinds: REVIEW_KINDS, statement: ACK_STATEMENT, reviews: rows.filter((r) => admin || r.status !== "draft").map((r) => reviewShape(r, admin)) });
  });
  const reviewInput = (b, partial) => {
    const out = {};
    if (!partial || "kind" in b) { if (!REVIEW_KINDS[b.kind]) throw new HttpError(400, "Choose what kind of record it is."); out.kind = b.kind; }
    if (!partial || "heldOn" in b) { if (!isDay(b.heldOn)) throw new HttpError(400, "Choose the date of the meeting."); out.held_on = b.heldOn; }
    for (const [k, n] of Object.entries(REVIEW_FIELDS)) if (k in b) out[COLS[k] || k] = clip(b[k] == null ? "" : String(b[k]), n) || null;
    if ("reasonExplained" in b) out.reason_explained = b.reasonExplained ? 1 : 0;
    if ("supportOffered" in b) out.support_offered = b.supportOffered ? 1 : 0;
    return out;
  };
  router.post("/api/hr/staff/:userId/reviews", async ({ env, params, request, user }) => {
    requireRole(user, "admin");
    if (!(await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(params.userId).first())) throw new HttpError(404, "That person wasn't found.");
    const v = reviewInput(await readJson(request), false), id = newId("rev_"), at = nowIso(), cols = Object.keys(v);
    await env.DB.prepare(`INSERT INTO hr_reviews (id, user_id, ${cols.join(", ")}, status, created_by, created_at, updated_at) VALUES (?, ?, ${cols.map(() => "?").join(", ")}, 'draft', ?, ?, ?)`)
      .bind(id, params.userId, ...cols.map((c) => v[c]), user.id, at, at).run();
    await log(env, params.userId, "Record started", REVIEW_KINDS[v.kind] + " " + v.held_on, user.id);
    return json({ success: true, id });
  });
  router.put("/api/hr/reviews/:id", async ({ env, params, request, user }) => {
    requireRole(user, "admin");
    const r = await env.DB.prepare("SELECT * FROM hr_reviews WHERE id = ?").bind(params.id).first();
    if (!r) throw new HttpError(404, "That record wasn't found.");
    if (r.status !== "draft") throw new HttpError(409, "It's been shared, so it can't be changed. Add a new record instead.");
    const v = reviewInput(await readJson(request), true);
    if (Object.keys(v).length) await env.DB.prepare(`UPDATE hr_reviews SET ${Object.keys(v).map((c) => c + " = ?").join(", ")}, updated_at = ? WHERE id = ?`).bind(...Object.values(v), nowIso(), r.id).run();
    return json({ success: true });
  });
  router.post("/api/hr/reviews/:id/share", async ({ env, params, user }) => {
    requireRole(user, "admin");
    const r = await env.DB.prepare("SELECT * FROM hr_reviews WHERE id = ?").bind(params.id).first();
    if (!r) throw new HttpError(404, "That record wasn't found.");
    if (r.status !== "draft") throw new HttpError(409, "It's already been shared.");
    if (isWarning(r.kind)) {
      if (!r.happened || !r.expected) throw new HttpError(400, "Fill in what happened and what must change before sharing a warning.");
      if (!r.reason_explained) throw new HttpError(400, "Tick that you told them the reason and gave them a chance to respond – the Fair Dismissal Code expects it.");
    }
    await env.DB.prepare("UPDATE hr_reviews SET status = 'shared', shared_at = ? WHERE id = ?").bind(nowIso(), r.id).run();
    await log(env, r.user_id, "Record shared", REVIEW_KINDS[r.kind] + " " + r.held_on, user.id);
    return json({ success: true });
  });
  router.delete("/api/hr/reviews/:id", async ({ env, params, user }) => {
    requireRole(user, "admin");
    const r = await env.DB.prepare("SELECT * FROM hr_reviews WHERE id = ?").bind(params.id).first();
    if (!r) throw new HttpError(404, "That record wasn't found.");
    if (r.status !== "draft") throw new HttpError(409, "Shared records are kept. Add a new record to correct it.");
    await env.DB.prepare("DELETE FROM hr_reviews WHERE id = ?").bind(r.id).run();
    return json({ success: true });
  });
  router.post("/api/hr/reviews/:id/ack", async ({ env, params, request, user }) => {
    selfOnly(user);
    const r = await env.DB.prepare("SELECT * FROM hr_reviews WHERE id = ?").bind(params.id).first();
    if (!r || r.user_id !== user.id || r.status === "draft") throw new HttpError(404, "That record wasn't found.");
    if (r.status === "acknowledged") return json({ success: true, already: true });
    const b = await readJson(request);
    if (b.agree !== true) throw new HttpError(400, "Tick the statement first.");
    const name = clip(b.typedName, 120);
    if (name.length < 3) throw new HttpError(400, "Type your full name.");
    const png = readSignature(b), key = `hr-signatures/review-${r.id}.png`, at = nowIso(), comment = clip(b.comment, 3000) || null;
    await env.FILES.put(key, png, { httpMetadata: { contentType: "image/png" } });
    const hash = await sha256(JSON.stringify([r.id, reviewFingerprint(r), name, comment || "", at, await sha256(png)]));
    await env.DB.prepare("UPDATE hr_reviews SET status = 'acknowledged', ack_at = ?, ack_typed_name = ?, ack_signature_key = ?, ack_comment = ?, ack_hash = ? WHERE id = ?").bind(at, name, key, comment, hash, r.id).run();
    await log(env, r.user_id, "Record received", REVIEW_KINDS[r.kind] + " " + r.held_on, user.id);
    return json({ success: true });
  });
  router.get("/api/hr/reviews/:id/record", async ({ env, params, user }) => {
    const r = await env.DB.prepare("SELECT * FROM hr_reviews WHERE id = ?").bind(params.id).first();
    if (!r || (user.role !== "admin" && (r.user_id !== user.id || r.status === "draft"))) throw new HttpError(404, "That record wasn't found.");
    return new Response(await reviewRecordHtml(env, r, user), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } });
  });
}

/** Daily (from hrDaily): training certificates expiring within 30 days or expired – one To do task each. */
export async function trainingReminders(env, today, addTask) {
  let n = 0;
  const { results } = await env.DB.prepare(`SELECT t.*, u.name FROM training_records t JOIN users u ON u.id = t.user_id LEFT JOIN staff_profiles p ON p.user_id = t.user_id
    WHERE t.archived_at IS NULL AND t.expires_on IS NOT NULL AND t.expires_on <= ? AND u.active = 1 AND (p.end_date IS NULL OR p.end_date = '' OR p.end_date >= ?)`).bind(addDays(today, 30), today).all().catch(() => ({ results: [] }));
  for (const t of results) {
    const step = t.expires_on < today ? "expired" : "30";
    if (t.reminded_for === step || t.reminded_for === "expired") continue;
    await addTask(env, step === "expired" ? `Expired: ${t.name}'s ${t.course}` : `${t.name}'s ${t.course} expires ${t.expires_on}`, "Book the refresher and update their HR file › Training.", step === "expired" ? today : addDays(t.expires_on, -1));
    await env.DB.prepare("UPDATE training_records SET reminded_for = ? WHERE id = ?").bind(step, t.id).run();
    n++;
  }
  return n;
}
