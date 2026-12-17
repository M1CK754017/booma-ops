/*
 * Update 82: HR – staff files, licences and tickets, documents to sign or receive, start and leaving checklists,
 * and subcontractors (contract, licences, insurance, available dates).
 *
 * Who sees what: admin sees everything; each staff member sees their own file (not admin notes, the checklists or the log)
 * and can change their own contact and emergency details and add their own licences. Office staff don't see HR.
 * Fair Work: employee records are kept for 7 years and only changed to correct an error, so nothing here is deleted
 * (documents and licences are archived) and every change is written to hr_log.
 * Pay rates, tax file numbers, bank and super details are NOT kept here yet (payroll is a later part, to Xero Payroll).
 */
import { HttpError, json, readJson, newId, nowIso, escapeHtml, brisbaneToday } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { sha256, sopsToSignCount } from "./sops.js";
import { currentBrand } from "../lib/brand.js";
import { hr2ToDoCount, trainingReminders, leaveForSchedule } from "./hr2.js";
import { payrollReady } from "./payroll.js";

const clip = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const addDays = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
const addMonths = (day, n) => { const d = new Date(day + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };

export const EMPLOYMENT_TYPES = { full_time: "Full-time", part_time: "Part-time", casual: "Casual", fixed_term: "Fixed term", apprentice: "Apprentice", trainee: "Trainee" };
export const DEFAULT_AWARD = "Pest Control Industry Award 2020 [MA000097]";
export const LICENCE_KINDS = {
  pest: "Pest management licence", fumigation: "Fumigation licence", qbcc: "QBCC licence", driver: "Driver's licence",
  first_aid: "First aid certificate", white_card: "White card (construction induction)", heights: "Working at heights",
  confined: "Confined spaces", ewp: "EWP / elevated work platform", public_liability: "Public liability insurance",
  workers_comp: "Workers' compensation / personal accident insurance", other: "Other"
};
export const DOC_KINDS = { contract: "Contract", offer: "Letter of offer", position: "Position description", fwis: "Fair Work Information Statement",
  ceis: "Casual Employment Information Statement", ftcis: "Fixed Term Contract Information Statement", policy: "Policy", certificate: "Certificate",
  insurance: "Insurance certificate", licence: "Licence", letter: "Letter", other: "Other" };
// The Fair Work Ombudsman's own copies – Booma links to them so the current version is always given.
export const STATEMENTS = {
  fwis: { title: "Fair Work Information Statement", url: "https://www.fairwork.gov.au/fwis" },
  ceis: { title: "Casual Employment Information Statement", url: "https://www.fairwork.gov.au/ceis" },
  ftcis: { title: "Fixed Term Contract Information Statement", url: "https://www.fairwork.gov.au/ftcis" }
};
const RECEIVE_STATEMENT = "I have received this document and have been able to read it.";
const SIGN_STATEMENT = "I have read this document, I have had the chance to ask questions about it, and I agree to it.";
const FILE_TYPES = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx" };
const MAX_FILE = 15 * 1024 * 1024;

// ---------- helpers ----------
async function log(env, kind, id, action, detail, by) {
  await env.DB.prepare("INSERT INTO hr_log (id, owner_kind, owner_id, action, detail, by_user, at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(newId("hrl_"), kind, id, action, detail ? String(detail).slice(0, 1000) : null, by || null, nowIso()).run();
}
const isAdmin = (user) => user.role === "admin";
function canSeeStaff(user, userId) { return isAdmin(user) || user.id === userId; }
async function loadUser(env, id) {
  const u = await env.DB.prepare("SELECT id, name, email, role, phone, active, ghl_user_id, totp_enabled_at, sops_required, created_at FROM users WHERE id = ?").bind(id).first();
  if (!u) throw new HttpError(404, "That person wasn't found.");
  return u;
}
async function loadSub(env, id) {
  const s = await env.DB.prepare("SELECT * FROM subcontractors WHERE id = ?").bind(id).first();
  if (!s) throw new HttpError(404, "That subcontractor wasn't found.");
  return s;
}
async function ownerCheck(env, user, kind, ownerId, { write = false } = {}) {
  if (kind === "sub") { requireRole(user, "admin"); await loadSub(env, ownerId); return; }
  if (kind !== "staff") throw new HttpError(404, "Not found.");
  if (!canSeeStaff(user, ownerId)) throw new HttpError(403, "That's someone else's HR file.");
  if (write && !isAdmin(user) && user.realUser) throw new HttpError(403, "Only the person themselves can do that, not through View as.");
  await loadUser(env, ownerId);
}
const daysUntil = (day, today) => Math.round((Date.parse(day) - Date.parse(today)) / 864e5);
function licenceStatus(l, today) {
  if (!l.expires_on) return { status: "ok", days: null };
  const d = daysUntil(l.expires_on, today);
  return { status: d < 0 ? "expired" : d <= 30 ? "soon" : d <= 60 ? "later" : "ok", days: d };
}
function licenceShape(l, today) {
  return { id: l.id, ownerKind: l.owner_kind, ownerId: l.owner_id, kind: l.kind, kindLabel: LICENCE_KINDS[l.kind] || "Licence", label: l.label || "",
    name: l.kind === "other" ? (l.label || "Other") : (LICENCE_KINDS[l.kind] || "Licence") + (l.label ? " – " + l.label : ""),
    number: l.number || "", classes: l.classes || "", issuer: l.issuer || "", issuedOn: l.issued_on || "", expiresOn: l.expires_on || "",
    hasPhoto: Boolean(l.photo_key), checked: Boolean(l.checked_at), checkedAt: l.checked_at, createdAt: l.created_at, ...licenceStatus(l, today) };
}
function docShape(d, acks) {
  return { id: d.id, kind: d.kind, kindLabel: DOC_KINDS[d.kind] || "Document", title: d.title, link: d.link_url || null, hasFile: Boolean(d.file_key),
    mime: d.mime, bytes: d.bytes, ack: d.ack, note: d.note || "", uploadedAt: d.uploaded_at, archived: Boolean(d.archived_at),
    acks: (acks || []).filter((a) => a.document_id === d.id).map((a) => ({ id: a.id, userId: a.user_id, kind: a.kind, signedAt: a.signed_at, typedName: a.typed_name })) };
}

/** Documents this person still has to receive or sign. */
export async function hrToDoCount(env, user) {
  if (!user || user.realUser) return 0;
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM hr_documents d WHERE d.owner_kind = 'staff' AND d.owner_id = ? AND d.ack != 'none' AND d.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM hr_acks a WHERE a.document_id = d.id AND a.user_id = ?)")
    .bind(user.id, user.id).first().catch(() => null);
  return (r?.n || 0) + await hr2ToDoCount(env, user).catch(() => 0); // update 83: toolbox talks to sign, reviews to acknowledge
}

/** Licences and insurance expired or expiring within 30 days, for people/subcontractors still active. */
export async function licencesNeedingAttention(env, within = 30) {
  const today = brisbaneToday();
  const { results } = await env.DB.prepare(
    `SELECT l.*, CASE l.owner_kind WHEN 'staff' THEN u.name ELSE s.name END AS owner_name FROM hr_licences l
     LEFT JOIN users u ON l.owner_kind = 'staff' AND u.id = l.owner_id LEFT JOIN staff_profiles p ON l.owner_kind = 'staff' AND p.user_id = l.owner_id
     LEFT JOIN subcontractors s ON l.owner_kind = 'sub' AND s.id = l.owner_id
     WHERE l.archived_at IS NULL AND l.expires_on IS NOT NULL AND l.expires_on != '' AND l.expires_on <= ?
       AND ((l.owner_kind = 'staff' AND u.active = 1 AND (p.end_date IS NULL OR p.end_date = '' OR p.end_date >= ?)) OR (l.owner_kind = 'sub' AND s.active = 1))
     ORDER BY l.expires_on`).bind(addDays(today, within), today).all().catch(() => ({ results: [] }));
  return results.map((l) => ({ ...licenceShape(l, today), ownerName: l.owner_name }));
}

// ---------- checklists ----------
const START_ITEMS = [
  ["details", "Contact and emergency details", true], ["job", "Job title, employment type, award classification and start date", true],
  ["fwis", "Fair Work Information Statement given and received", true], ["ceis", "Casual Employment Information Statement given and received", true],
  ["ftcis", "Fixed Term Contract Information Statement given and received", true], ["contract", "Contract or letter of offer signed", true],
  ["licences", "Licences and tickets recorded and checked", true], ["sops", "SOPs read and signed", true], ["login", "Booma login with two-factor, linked to their HighLevel user", true],
  ["tax", "Tax file number declaration, super choice and bank details given and sent to Xero Payroll", false], ["induction", "Workplace induction: site safety, chemicals, spills, incidents", false],
  ["ppe", "PPE, uniform and spill kit issued", false], ["vehicle", "Vehicle, keys and fuel card handed over", false]
];
const LEAVE_ITEMS = [
  ["letter", "Resignation or termination confirmed in writing (on file)", false], ["end", "Last day and reason recorded", true],
  ["property", "Keys, phone, vehicle, fuel card, PPE and uniform returned", false], ["pay", "Final pay in Xero Payroll: hours, unused annual leave, notice; terminate them in Xero", false],
  ["login", "Booma login turned off", true], ["accounts", "HighLevel user and other accounts turned off", false],
  ["separation", "Employment separation certificate given if they ask (within 14 days)", false], ["records", "File kept for 7 years after they leave (Booma keeps it)", true]
];
async function checklists(env, u, p, docs, acks, lic) {
  const done = (await env.DB.prepare("SELECT * FROM hr_checklist WHERE user_id = ?").bind(u.id).all()).results;
  const acked = (kinds, how) => docs.some((d) => kinds.includes(d.kind) && !d.archived_at && (!how || d.ack === how) && acks.some((a) => a.document_id === d.id && a.user_id === u.id));
  const type = p?.employment_type;
  const live = lic.filter((l) => !l.archived_at);
  const auto = {
    start: {
      details: Boolean(p?.mobile && p?.emergency_name && p?.emergency_phone),
      job: Boolean(p?.job_title && type && p?.classification && p?.start_date),
      fwis: acked(["fwis"], "receive"), ceis: type === "casual" ? acked(["ceis"], "receive") : null, ftcis: type === "fixed_term" ? acked(["ftcis"], "receive") : null,
      contract: acked(["contract", "offer"], "sign"), licences: live.length > 0 && live.every((l) => l.checked_at),
      sops: u.sops_required ? (await sopsToSignCount(env, { id: u.id, role: u.role }).catch(() => 1)) === 0 : null,
      login: Boolean(u.totp_enabled_at && u.ghl_user_id)
    },
    leave: { end: Boolean(p?.end_date && p?.end_reason), login: !u.active, records: Boolean(p?.end_date) }
  };
  const payReady = await payrollReady(env, u.id).catch(() => false);
  const build = (list, items) => items.map(([key, label, isAuto]) => {
    const a = auto[list][key];
    if (isAuto && a === null) return null; // doesn't apply (e.g. CEIS for a permanent employee)
    const t = done.find((d) => d.list === list && d.item === key);
    if (key === "tax" && payReady) return { key, label, auto: true, done: true, doneAt: null, note: "" }; // update 84
    return { key, label, auto: isAuto, done: isAuto ? Boolean(a) : Boolean(t), doneAt: t?.done_at || null, note: t?.note || "" };
  }).filter(Boolean);
  return { start: build("start", START_ITEMS), leave: build("leave", LEAVE_ITEMS) };
}

function profileShape(p, u, admin) {
  p = p || {};
  const out = { userId: u.id, name: u.name, email: u.email, role: u.role, active: Boolean(u.active), loginPhone: u.phone || "",
    legalName: p.legal_name || "", preferredName: p.preferred_name || "", dateOfBirth: p.date_of_birth || "", mobile: p.mobile || "", personalEmail: p.personal_email || "",
    homeAddress: p.home_address || "", emergencyName: p.emergency_name || "", emergencyRelation: p.emergency_relation || "", emergencyPhone: p.emergency_phone || "",
    jobTitle: p.job_title || "", employmentType: p.employment_type || "", employmentTypeLabel: EMPLOYMENT_TYPES[p.employment_type] || "", award: p.award || "",
    classification: p.classification || "", hoursNote: p.hours_note || "", startDate: p.start_date || "", probationEnd: p.probation_end || "",
    fixedTermEnd: p.fixed_term_end || "", endDate: p.end_date || "", endReason: p.end_reason || "", updatedAt: p.updated_at || null };
  if (admin) out.adminNotes = p.admin_notes || "";
  return out;
}

const SELF_FIELDS = { preferredName: ["preferred_name", 80], dateOfBirth: ["date_of_birth", "day"], mobile: ["mobile", 40], personalEmail: ["personal_email", 120],
  homeAddress: ["home_address", 300], emergencyName: ["emergency_name", 120], emergencyRelation: ["emergency_relation", 60], emergencyPhone: ["emergency_phone", 40] };
const ADMIN_FIELDS = { ...SELF_FIELDS, legalName: ["legal_name", 120], jobTitle: ["job_title", 80], employmentType: ["employment_type", "type"], award: ["award", 120],
  classification: ["classification", 120], hoursNote: ["hours_note", 200], startDate: ["start_date", "day"], probationEnd: ["probation_end", "day"],
  fixedTermEnd: ["fixed_term_end", "day"], endDate: ["end_date", "day"], endReason: ["end_reason", 300], adminNotes: ["admin_notes", 4000] };
const FIELD_LABELS = { preferred_name: "preferred name", date_of_birth: "date of birth", mobile: "mobile", personal_email: "personal email", home_address: "home address",
  emergency_name: "emergency contact", emergency_relation: "emergency contact's relationship", emergency_phone: "emergency phone", legal_name: "legal name", job_title: "job title",
  employment_type: "employment type", award: "award", classification: "classification", hours_note: "hours", start_date: "start date", probation_end: "probation end",
  fixed_term_end: "fixed term end", end_date: "last day", end_reason: "reason for leaving", admin_notes: "admin notes" };

async function readUpload(request) {
  const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (!FILE_TYPES[type]) throw new HttpError(415, "Upload a PDF, a photo (JPEG/PNG) or a Word document.");
  const buf = new Uint8Array(await request.arrayBuffer());
  if (!buf.length) throw new HttpError(400, "The file was empty.");
  if (buf.length > MAX_FILE) throw new HttpError(413, "That file is over 15 MB.");
  return { type, buf };
}

// ---------- record of a signature / receipt ----------
async function ackRecordHtml(env, ackId, user) {
  const a = await env.DB.prepare("SELECT a.*, d.title, d.kind, d.file_hash, d.link_url, d.owner_id, u.name AS user_name FROM hr_acks a JOIN hr_documents d ON d.id = a.document_id JOIN users u ON u.id = a.user_id WHERE a.id = ?").bind(ackId).first();
  if (!a) throw new HttpError(404, "That record wasn't found.");
  if (!canSeeStaff(user, a.user_id)) throw new HttpError(403, "That's someone else's record.");
  let sig = "";
  if (a.signature_key) { const o = await env.FILES.get(a.signature_key); if (o) { const b = new Uint8Array(await o.arrayBuffer()); let s = ""; for (const x of b) s += String.fromCharCode(x); sig = "data:image/png;base64," + btoa(s); } }
  const sigHash = sig ? await sha256(Uint8Array.from(atob(sig.split(",")[1]), (c) => c.charCodeAt(0))) : "";
  const check = await sha256(JSON.stringify([a.document_id, a.file_hash || a.link_url, a.user_id, a.typed_name || "", a.statement, a.signed_at, sigHash]));
  const b = currentBrand();
  const when = new Date(a.signed_at).toLocaleString("en-AU", { timeZone: "Australia/Brisbane", dateStyle: "long", timeStyle: "short" });
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(a.title)} – ${escapeHtml(a.user_name)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:720px;margin:24px auto;padding:0 16px;color:#162033}h1{font-size:22px}table{border-collapse:collapse;width:100%}td{border-bottom:1px solid #e3e8e5;padding:6px 4px;vertical-align:top}td:first-child{color:#566;width:34%}.ok{color:#1d6b38;font-weight:600}.bad{color:#a32020;font-weight:700}img{max-width:320px;border:1px solid #e3e8e5;border-radius:6px}</style></head><body>
<p>${escapeHtml(b.name || "")}</p><h1>${a.kind === "sign" ? "Signed" : "Received"}: ${escapeHtml(a.title)}</h1>
<table><tr><td>Person</td><td>${escapeHtml(a.user_name)}</td></tr>${a.typed_name ? `<tr><td>Name typed</td><td>${escapeHtml(a.typed_name)}</td></tr>` : ""}
<tr><td>Statement agreed</td><td>${escapeHtml(a.statement)}</td></tr><tr><td>When</td><td>${escapeHtml(when)} (Brisbane)</td></tr>
${a.link_url ? `<tr><td>Document</td><td>${escapeHtml(a.link_url)} (the Fair Work Ombudsman's current version)</td></tr>` : `<tr><td>Document fingerprint (SHA-256)</td><td style="word-break:break-all">${escapeHtml(a.file_hash || "")}</td></tr>`}
<tr><td>Device</td><td>${escapeHtml(a.user_agent || "")}${a.ip ? " · " + escapeHtml(a.ip) : ""}</td></tr>
${sig ? `<tr><td>Signature</td><td><img src="${sig}" alt="Signature"></td></tr>` : ""}
<tr><td>Record check</td><td>${check === a.hash ? '<span class="ok">✓ Matches – unchanged since it was signed</span>' : '<span class="bad">DOES NOT MATCH – this record has been changed</span>'}</td></tr></table>
</body></html>`;
}

// ---------- routes ----------
export function registerHrRoutes(router) {
  // Admin hub: everyone, subcontractors, licences needing attention.
  router.get("/api/hr", async ({ env, user }) => {
    requireRole(user, "admin");
    const today = brisbaneToday();
    const users = (await env.DB.prepare("SELECT u.id, u.name, u.role, u.active, p.job_title, p.employment_type, p.start_date, p.end_date FROM users u LEFT JOIN staff_profiles p ON p.user_id = u.id ORDER BY u.active DESC, u.name").all()).results;
    const lic = (await env.DB.prepare("SELECT * FROM hr_licences WHERE archived_at IS NULL").all()).results;
    const pending = (await env.DB.prepare("SELECT d.owner_id, COUNT(*) AS n FROM hr_documents d WHERE d.owner_kind = 'staff' AND d.ack != 'none' AND d.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM hr_acks a WHERE a.document_id = d.id AND a.user_id = d.owner_id) GROUP BY d.owner_id").all()).results;
    const worst = (kind, id) => { const ls = lic.filter((l) => l.owner_kind === kind && l.owner_id === id).map((l) => licenceShape(l, today)); return { count: ls.length, expired: ls.filter((l) => l.status === "expired").length, soon: ls.filter((l) => l.status === "soon").length, unchecked: ls.filter((l) => !l.checked).length }; };
    const subs = (await env.DB.prepare("SELECT id, name, contact_name, mobile, phone, active FROM subcontractors ORDER BY active DESC, name").all().catch(() => ({ results: [] }))).results;
    const avail = (await env.DB.prepare("SELECT sub_id, day FROM sub_availability WHERE status = 'available' AND day >= ? AND day <= ? ORDER BY day").bind(today, addDays(today, 30)).all()).results;
    const contracts = (await env.DB.prepare("SELECT owner_id, COUNT(*) AS n FROM hr_documents WHERE owner_kind = 'sub' AND kind = 'contract' AND archived_at IS NULL GROUP BY owner_id").all()).results;
    return json({ success: true,
      staff: users.map((u) => ({ userId: u.id, name: u.name, role: u.role, active: Boolean(u.active), jobTitle: u.job_title || "", employmentType: EMPLOYMENT_TYPES[u.employment_type] || "",
        startDate: u.start_date || "", endDate: u.end_date || "", toAck: pending.find((x) => x.owner_id === u.id)?.n || 0, licences: worst("staff", u.id) })),
      subs: subs.map((s) => ({ id: s.id, name: s.name, contact: s.contact_name || "", phone: s.mobile || s.phone || "", active: Boolean(s.active), licences: worst("sub", s.id),
        contract: Boolean(contracts.find((c) => c.owner_id === s.id)), available: avail.filter((a) => a.sub_id === s.id).map((a) => a.day).slice(0, 10) })),
      attention: await licencesNeedingAttention(env, 60) });
  });

  // One person's file (admin, or the person themselves).
  router.get("/api/hr/staff/:userId", async ({ env, params, user }) => {
    if (!canSeeStaff(user, params.userId)) throw new HttpError(403, "That's someone else's HR file.");
    const admin = isAdmin(user), today = brisbaneToday();
    const u = await loadUser(env, params.userId);
    const p = await env.DB.prepare("SELECT * FROM staff_profiles WHERE user_id = ?").bind(u.id).first();
    const docs = (await env.DB.prepare("SELECT * FROM hr_documents WHERE owner_kind = 'staff' AND owner_id = ? ORDER BY uploaded_at DESC").bind(u.id).all()).results;
    const acks = (await env.DB.prepare("SELECT a.* FROM hr_acks a JOIN hr_documents d ON d.id = a.document_id WHERE d.owner_kind = 'staff' AND d.owner_id = ?").bind(u.id).all()).results;
    const lic = (await env.DB.prepare("SELECT * FROM hr_licences WHERE owner_kind = 'staff' AND owner_id = ? ORDER BY archived_at IS NOT NULL, expires_on IS NULL, expires_on").bind(u.id).all()).results;
    const out = { success: true, profile: profileShape(p, u, admin), self: user.id === u.id,
      documents: docs.filter((d) => admin || !d.archived_at).map((d) => docShape(d, acks)),
      licences: lic.filter((l) => admin || !l.archived_at).map((l) => ({ ...licenceShape(l, today), archived: Boolean(l.archived_at) })),
      employmentTypes: EMPLOYMENT_TYPES, licenceKinds: LICENCE_KINDS, docKinds: DOC_KINDS, defaultAward: DEFAULT_AWARD };
    if (admin) {
      out.checklists = await checklists(env, u, p, docs, acks, lic);
      out.log = (await env.DB.prepare("SELECT l.action, l.detail, l.at, u.name AS by_name FROM hr_log l LEFT JOIN users u ON u.id = l.by_user WHERE l.owner_kind = 'staff' AND l.owner_id = ? ORDER BY l.at DESC LIMIT 100").bind(u.id).all()).results
        .map((r) => ({ action: r.action, detail: r.detail, at: r.at, by: r.by_name || "" }));
    }
    return json(out);
  });

  router.put("/api/hr/staff/:userId", async ({ env, params, request, user }) => {
    await ownerCheck(env, user, "staff", params.userId, { write: true });
    const admin = isAdmin(user), b = await readJson(request);
    const fields = admin ? ADMIN_FIELDS : SELF_FIELDS;
    const old = await env.DB.prepare("SELECT * FROM staff_profiles WHERE user_id = ?").bind(params.userId).first() || {};
    const set = {};
    for (const [k, [col, rule]] of Object.entries(fields)) {
      if (!(k in b)) continue;
      let v = b[k] == null ? "" : String(b[k]);
      if (rule === "day") { v = v.trim(); if (v && !isDay(v)) throw new HttpError(400, `Check the ${FIELD_LABELS[col]} – it isn't a date.`); }
      else if (rule === "type") { if (v && !EMPLOYMENT_TYPES[v]) throw new HttpError(400, "Choose an employment type."); }
      else v = clip(v, rule);
      if ((old[col] || "") !== v) set[col] = v || null;
    }
    if (set.personal_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(set.personal_email)) throw new HttpError(400, "Check the personal email address.");
    const start = set.start_date !== undefined ? set.start_date : old.start_date, end = set.end_date !== undefined ? set.end_date : old.end_date;
    if (start && end && end < start) throw new HttpError(400, "The last day is before the start date.");
    if (!Object.keys(set).length) return json({ success: true, changed: [] });
    const cols = Object.keys(set), at = nowIso();
    await env.DB.prepare(`INSERT INTO staff_profiles (user_id, ${cols.join(", ")}, updated_at, updated_by) VALUES (?, ${cols.map(() => "?").join(", ")}, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(", ")}, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
      .bind(params.userId, ...cols.map((c) => set[c]), at, user.id).run();
    // the log keeps what it was – except private details, where it notes only that they changed
    const quiet = new Set(["date_of_birth", "home_address", "mobile", "personal_email", "emergency_phone", "admin_notes"]);
    await log(env, "staff", params.userId, "Details changed", cols.map((c) => quiet.has(c) ? FIELD_LABELS[c] : `${FIELD_LABELS[c]}: "${old[c] || ""}" → "${set[c] || ""}"`).join("; "), user.id);
    return json({ success: true, changed: cols });
  });

  // ----- documents -----
  router.post("/api/hr/:kind/:ownerId/documents", async ({ env, params, request, user, url }) => {
    requireRole(user, "admin");
    await ownerCheck(env, user, params.kind, params.ownerId);
    const kind = url.searchParams.get("kind") || "other";
    if (!DOC_KINDS[kind]) throw new HttpError(400, "Choose what kind of document it is.");
    const ack = url.searchParams.get("ack") || "none";
    if (!["none", "receive", "sign"].includes(ack)) throw new HttpError(400, "Choose whether they need to sign it.");
    if (ack !== "none" && params.kind !== "staff") throw new HttpError(400, "Only staff sign documents in Booma.");
    const title = clip(url.searchParams.get("title"), 120) || DOC_KINDS[kind];
    const { type, buf } = await readUpload(request);
    if (ack === "sign" && !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(type)) throw new HttpError(400, "A document to sign must be a PDF or a photo, so it can be read on the phone.");
    const id = newId("hrd_"), key = `hr/${params.kind}/${params.ownerId}/${id}.${FILE_TYPES[type]}`;
    await env.FILES.put(key, buf, { httpMetadata: { contentType: type } });
    await env.DB.prepare("INSERT INTO hr_documents (id, owner_kind, owner_id, kind, title, file_key, mime, bytes, file_hash, ack, note, uploaded_by, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, params.kind, params.ownerId, kind, title, key, type, buf.length, await sha256(buf), ack, clip(url.searchParams.get("note"), 300) || null, user.id, nowIso()).run();
    await log(env, params.kind, params.ownerId, "Document added", `${title}${ack === "sign" ? " (to sign)" : ack === "receive" ? " (to receive)" : ""}`, user.id);
    return json({ success: true, id });
  });

  // Give a Fair Work statement (FWIS / CEIS / FTCIS): a link to the Ombudsman's current copy, for the person to receive.
  router.post("/api/hr/staff/:userId/statements", async ({ env, params, request, user }) => {
    requireRole(user, "admin");
    await loadUser(env, params.userId);
    const b = await readJson(request), st = STATEMENTS[b.kind];
    if (!st) throw new HttpError(400, "Choose a statement.");
    const id = newId("hrd_"), at = nowIso();
    const label = st.title + " – given " + new Date(at).toLocaleDateString("en-AU", { timeZone: "Australia/Brisbane", day: "numeric", month: "short", year: "numeric" });
    await env.DB.prepare("INSERT INTO hr_documents (id, owner_kind, owner_id, kind, title, link_url, ack, uploaded_by, uploaded_at) VALUES (?, 'staff', ?, ?, ?, ?, 'receive', ?, ?)")
      .bind(id, params.userId, b.kind, label, st.url, user.id, at).run();
    await log(env, "staff", params.userId, "Statement given", st.title, user.id);
    return json({ success: true, id });
  });

  router.get("/api/hr/documents/:id/file", async ({ env, params, user }) => {
    const d = await env.DB.prepare("SELECT * FROM hr_documents WHERE id = ?").bind(params.id).first();
    if (!d || !d.file_key) throw new HttpError(404, "That document wasn't found.");
    if (d.owner_kind === "sub" ? !isAdmin(user) : !canSeeStaff(user, d.owner_id)) throw new HttpError(403, "That's someone else's document.");
    if (d.archived_at && !isAdmin(user)) throw new HttpError(404, "That document wasn't found.");
    const o = await env.FILES.get(d.file_key);
    if (!o) throw new HttpError(404, "The file is missing.");
    const name = (d.title.replace(/[^A-Za-z0-9 .-]/g, "") || "document") + "." + (FILE_TYPES[d.mime] || "bin");
    return new Response(o.body, { headers: { "Content-Type": d.mime || "application/octet-stream", "Content-Disposition": `inline; filename="${name}"`, "Cache-Control": "private, no-store" } });
  });

  router.delete("/api/hr/documents/:id", async ({ env, params, user }) => {
    requireRole(user, "admin");
    const d = await env.DB.prepare("SELECT * FROM hr_documents WHERE id = ?").bind(params.id).first();
    if (!d) throw new HttpError(404, "That document wasn't found.");
    if (!d.archived_at) {
      await env.DB.prepare("UPDATE hr_documents SET archived_at = ?, archived_by = ? WHERE id = ?").bind(nowIso(), user.id, d.id).run();
      await log(env, d.owner_kind, d.owner_id, "Document archived", d.title, user.id);
    }
    return json({ success: true });
  });

  // The person receives or signs their own document.
  router.post("/api/hr/documents/:id/ack", async ({ env, params, request, user }) => {
    if (user.realUser) throw new HttpError(403, "Documents can only be signed by the person themselves, not through View as.");
    const d = await env.DB.prepare("SELECT * FROM hr_documents WHERE id = ?").bind(params.id).first();
    if (!d || d.archived_at || d.owner_kind !== "staff" || d.owner_id !== user.id) throw new HttpError(404, "That document wasn't found.");
    if (d.ack === "none") throw new HttpError(400, "That document doesn't need signing.");
    const b = await readJson(request);
    if (b.agree !== true) throw new HttpError(400, "Tick the statement to agree to it.");
    const already = await env.DB.prepare("SELECT id FROM hr_acks WHERE document_id = ? AND user_id = ?").bind(d.id, user.id).first();
    if (already) return json({ success: true, id: already.id, already: true, toDo: await hrToDoCount(env, user) });
    let typedName = null, key = null, sigHash = "";
    if (d.ack === "sign") {
      typedName = clip(b.typedName, 120);
      if (typedName.length < 3) throw new HttpError(400, "Type your full name.");
      const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(typeof b.signature === "string" ? b.signature : "");
      if (!m) throw new HttpError(400, "Sign in the box first.");
      const png = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
      if (png.length < 200 || png.length > 400000) throw new HttpError(400, "The signature didn't come through. Clear it and sign again.");
      key = "hr-signatures/" + d.id + "-" + user.id + ".png";
      await env.FILES.put(key, png, { httpMetadata: { contentType: "image/png" } });
      sigHash = await sha256(png);
    }
    const id = newId("hra_"), at = nowIso(), statement = d.ack === "sign" ? SIGN_STATEMENT : RECEIVE_STATEMENT;
    const hash = await sha256(JSON.stringify([d.id, d.file_hash || d.link_url, user.id, typedName || "", statement, at, sigHash]));
    await env.DB.prepare("INSERT INTO hr_acks (id, document_id, user_id, kind, statement, typed_name, signature_key, signed_at, ip, user_agent, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, d.id, user.id, d.ack, statement, typedName, key, at, request.headers.get("CF-Connecting-IP") || null, clip(request.headers.get("User-Agent") || "", 300) || null, hash).run();
    await log(env, "staff", user.id, d.ack === "sign" ? "Signed" : "Received", d.title, user.id);
    return json({ success: true, id, toDo: await hrToDoCount(env, user) });
  });

  router.get("/api/hr/acks/:id", async ({ env, params, user }) =>
    new Response(await ackRecordHtml(env, params.id, user), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } }));

  // ----- licences, tickets and insurance -----
  const licenceInput = (b, partial) => {
    const out = {};
    if (!partial || "kind" in b) { if (!LICENCE_KINDS[b.kind]) throw new HttpError(400, "Choose what kind of licence or ticket it is."); out.kind = b.kind; }
    for (const [k, col, n] of [["label", "label", 80], ["number", "number", 60], ["classes", "classes", 200], ["issuer", "issuer", 80]]) if (!partial || k in b) out[col] = clip(b[k] == null ? "" : String(b[k]), n) || null;
    for (const [k, col] of [["issuedOn", "issued_on"], ["expiresOn", "expires_on"]]) if (!partial || k in b) {
      const v = String(b[k] || "").trim(); if (v && !isDay(v)) throw new HttpError(400, "Check the dates."); out[col] = v || null;
    }
    if (out.kind === "other" && !out.label) throw new HttpError(400, "Say what the licence or ticket is.");
    return out;
  };
  const licenceAccess = async (env, user, id, { write }) => {
    const l = await env.DB.prepare("SELECT * FROM hr_licences WHERE id = ?").bind(id).first();
    if (!l) throw new HttpError(404, "That licence wasn't found.");
    if (isAdmin(user)) return l;
    if (l.owner_kind !== "staff" || l.owner_id !== user.id || l.archived_at) throw new HttpError(403, "That's someone else's licence.");
    if (write && user.realUser) throw new HttpError(403, "Only the person themselves can do that, not through View as.");
    if (write && l.checked_at) throw new HttpError(403, "This one has been checked by the office – ask them to change it.");
    return l;
  };
  router.post("/api/hr/:kind/:ownerId/licences", async ({ env, params, request, user }) => {
    await ownerCheck(env, user, params.kind, params.ownerId, { write: true });
    const v = licenceInput(await readJson(request), false), id = newId("lic_"), at = nowIso();
    const cols = Object.keys(v);
    await env.DB.prepare(`INSERT INTO hr_licences (id, owner_kind, owner_id, ${cols.join(", ")}, created_by, created_at, updated_at) VALUES (?, ?, ?, ${cols.map(() => "?").join(", ")}, ?, ?, ?)`)
      .bind(id, params.kind, params.ownerId, ...cols.map((c) => v[c]), user.id, at, at).run();
    await log(env, params.kind, params.ownerId, "Licence added", `${LICENCE_KINDS[v.kind]}${v.number ? " " + v.number : ""}${v.expires_on ? ", expires " + v.expires_on : ""}`, user.id);
    return json({ success: true, id });
  });
  router.put("/api/hr/licences/:id", async ({ env, params, request, user }) => {
    const l = await licenceAccess(env, user, params.id, { write: true });
    const v = licenceInput(await readJson(request), true);
    if (v.kind === undefined && l.kind === "other" && v.label === null) throw new HttpError(400, "Say what the licence or ticket is.");
    const changed = Object.keys(v).filter((c) => (l[c] || null) !== v[c]);
    if (!changed.length) return json({ success: true });
    // a changed licence needs checking again; a new expiry date starts the reminders again
    const extra = { checked_at: isAdmin(user) ? l.checked_at : null, checked_by: isAdmin(user) ? l.checked_by : null, reminded_for: changed.includes("expires_on") ? null : l.reminded_for };
    const all = { ...Object.fromEntries(changed.map((c) => [c, v[c]])), ...extra, updated_at: nowIso() };
    await env.DB.prepare(`UPDATE hr_licences SET ${Object.keys(all).map((c) => c + " = ?").join(", ")} WHERE id = ?`).bind(...Object.values(all), l.id).run();
    await log(env, l.owner_kind, l.owner_id, "Licence changed", `${LICENCE_KINDS[l.kind]}: ` + changed.map((c) => `${c.replace("_", " ")} "${l[c] || ""}" → "${v[c] || ""}"`).join("; "), user.id);
    return json({ success: true });
  });
  router.post("/api/hr/licences/:id/photo", async ({ env, params, request, user }) => {
    const l = await licenceAccess(env, user, params.id, { write: true });
    const { type, buf } = await readUpload(request);
    if (type.includes("word")) throw new HttpError(415, "Upload a photo or PDF of the licence.");
    const key = `hr/${l.owner_kind}/${l.owner_id}/licence-${l.id}-${Date.now()}.${FILE_TYPES[type]}`;
    await env.FILES.put(key, buf, { httpMetadata: { contentType: type } });
    await env.DB.prepare("UPDATE hr_licences SET photo_key = ?, photo_mime = ?, checked_at = CASE WHEN ? THEN checked_at ELSE NULL END, checked_by = CASE WHEN ? THEN checked_by ELSE NULL END, updated_at = ? WHERE id = ?")
      .bind(key, type, isAdmin(user) ? 1 : 0, isAdmin(user) ? 1 : 0, nowIso(), l.id).run();
    await log(env, l.owner_kind, l.owner_id, "Licence photo added", LICENCE_KINDS[l.kind], user.id);
    return json({ success: true });
  });
  router.get("/api/hr/licences/:id/photo", async ({ env, params, user }) => {
    const l = await licenceAccess(env, user, params.id, { write: false });
    const o = l.photo_key ? await env.FILES.get(l.photo_key) : null;
    if (!o) throw new HttpError(404, "There's no photo of this licence.");
    return new Response(o.body, { headers: { "Content-Type": l.photo_mime || "image/jpeg", "Cache-Control": "private, no-store" } });
  });
  router.post("/api/hr/licences/:id/checked", async ({ env, params, request, user }) => {
    requireRole(user, "admin");
    const l = await licenceAccess(env, user, params.id, { write: false });
    const b = await readJson(request), on = b.checked !== false;
    await env.DB.prepare("UPDATE hr_licences SET checked_at = ?, checked_by = ? WHERE id = ?").bind(on ? nowIso() : null, on ? user.id : null, l.id).run();
    await log(env, l.owner_kind, l.owner_id, on ? "Licence checked" : "Licence check removed", LICENCE_KINDS[l.kind] + (l.number ? " " + l.number : ""), user.id);
    return json({ success: true });
  });
  router.delete("/api/hr/licences/:id", async ({ env, params, user }) => {
    requireRole(user, "admin");
    const l = await licenceAccess(env, user, params.id, { write: false });
    if (!l.archived_at) { await env.DB.prepare("UPDATE hr_licences SET archived_at = ? WHERE id = ?").bind(nowIso(), l.id).run(); await log(env, l.owner_kind, l.owner_id, "Licence archived", LICENCE_KINDS[l.kind] + (l.number ? " " + l.number : ""), user.id); }
    return json({ success: true });
  });

  // ----- checklists -----
  router.put("/api/hr/staff/:userId/checklist/:list/:item", async ({ env, params, request, user }) => {
    requireRole(user, "admin");
    await loadUser(env, params.userId);
    const items = params.list === "start" ? START_ITEMS : params.list === "leave" ? LEAVE_ITEMS : null;
    const it = items && items.find((i) => i[0] === params.item);
    if (!it) throw new HttpError(404, "That checklist item wasn't found.");
    if (it[2]) throw new HttpError(400, "Booma ticks this one by itself.");
    const b = await readJson(request);
    if (b.done === false) await env.DB.prepare("DELETE FROM hr_checklist WHERE user_id = ? AND list = ? AND item = ?").bind(params.userId, params.list, params.item).run();
    else await env.DB.prepare("INSERT INTO hr_checklist (user_id, list, item, done_at, done_by, note) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, list, item) DO UPDATE SET note = excluded.note")
      .bind(params.userId, params.list, params.item, nowIso(), user.id, clip(b.note, 300) || null).run();
    await log(env, "staff", params.userId, b.done === false ? "Checklist unticked" : "Checklist ticked", it[1], user.id);
    return json({ success: true });
  });

  // ----- subcontractors -----
  router.get("/api/hr/sub/:id", async ({ env, params, user }) => {
    requireRole(user, "admin");
    const s = await loadSub(env, params.id), today = brisbaneToday();
    const docs = (await env.DB.prepare("SELECT * FROM hr_documents WHERE owner_kind = 'sub' AND owner_id = ? ORDER BY uploaded_at DESC").bind(s.id).all()).results;
    const lic = (await env.DB.prepare("SELECT * FROM hr_licences WHERE owner_kind = 'sub' AND owner_id = ? ORDER BY archived_at IS NOT NULL, expires_on IS NULL, expires_on").bind(s.id).all()).results;
    const days = (await env.DB.prepare("SELECT day, status, note FROM sub_availability WHERE sub_id = ? AND day >= ? AND day <= ? ORDER BY day").bind(s.id, addDays(today, -31), addDays(today, 200)).all()).results;
    const logRows = (await env.DB.prepare("SELECT l.action, l.detail, l.at, u.name AS by_name FROM hr_log l LEFT JOIN users u ON u.id = l.by_user WHERE l.owner_kind = 'sub' AND l.owner_id = ? ORDER BY l.at DESC LIMIT 100").bind(s.id).all()).results;
    return json({ success: true, today, sub: { id: s.id, name: s.name, abn: s.abn || "", contact: s.contact_name || "", phone: s.phone || "", mobile: s.mobile || "", email: s.email || "",
        pestLicence: s.pest_licence || "", qbccClass: s.qbcc_class || "", qbccNumber: s.qbcc_number || "", active: Boolean(s.active) },
      documents: docs.map((d) => docShape(d, [])), licences: lic.map((l) => ({ ...licenceShape(l, today), archived: Boolean(l.archived_at) })),
      days: days.map((d) => ({ day: d.day, status: d.status, note: d.note || "" })), licenceKinds: LICENCE_KINDS, docKinds: DOC_KINDS,
      log: logRows.map((r) => ({ action: r.action, detail: r.detail, at: r.at, by: r.by_name || "" })) });
  });
  router.put("/api/hr/sub/:id/availability", async ({ env, params, request, user }) => {
    requireRole(user, "admin");
    await loadSub(env, params.id);
    const b = await readJson(request);
    const list = Array.isArray(b.days) ? b.days : [];
    if (!list.length || list.length > 370) throw new HttpError(400, "Choose the dates.");
    const at = nowIso();
    for (const d of list) {
      if (!isDay(d.day)) throw new HttpError(400, "Check the dates.");
      if (!d.status) await env.DB.prepare("DELETE FROM sub_availability WHERE sub_id = ? AND day = ?").bind(params.id, d.day).run();
      else if (d.status === "available" || d.status === "unavailable")
        await env.DB.prepare("INSERT INTO sub_availability (sub_id, day, status, note, set_by, set_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(sub_id, day) DO UPDATE SET status = excluded.status, note = excluded.note, set_by = excluded.set_by, set_at = excluded.set_at")
          .bind(params.id, d.day, d.status, clip(d.note, 120) || null, user.id, at).run();
      else throw new HttpError(400, "Choose available or not available.");
    }
    return json({ success: true });
  });
  // Who's available on a day (for booking).
  router.get("/api/hr/subs-available", async ({ env, url, user }) => {
    requireRole(user, "admin", "office");
    const day = url.searchParams.get("day");
    if (!isDay(day)) throw new HttpError(400, "Choose a day.");
    const { results } = await env.DB.prepare("SELECT s.id, s.name, a.note FROM sub_availability a JOIN subcontractors s ON s.id = a.sub_id WHERE a.day = ? AND a.status = 'available' AND s.active = 1 ORDER BY s.name").bind(day).all();
    const onLeave = (await leaveForSchedule(env, day, day).catch(() => [])).map((l) => ({ userId: l.userId, techId: l.techId, name: l.name, partDay: l.partDay })); // update 83
    return json({ success: true, day, subs: results.map((r) => ({ id: r.id, name: r.name, note: r.note || "" })), onLeave });
  });
}

// ---------- daily reminders (7am Brisbane): licences expiring, probation, casual statement at 12 months, fixed term ending ----------
async function addTask(env, title, detail, due) {
  const id = newId("tsk_");
  await env.DB.prepare("INSERT INTO tasks (id, title, detail, due_date, status) VALUES (?, ?, ?, ?, 'open')").bind(id, title, detail, due).run();
  return id;
}
export async function hrDaily(env, now = new Date()) {
  const b = new Date(now.getTime() + 10 * 3600e3), today = b.toISOString().slice(0, 10);
  if (b.getUTCHours() < 7) return { ran: false };
  const last = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'hr_daily_last'").first().catch(() => null);
  if (last?.value === today) return { ran: false };
  await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('hr_daily_last', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(today).run();
  let tasks = 0;
  const fmt = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-AU", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
  // licences: one task at 60, 30 and 7 days before, and when expired
  const lic = await env.DB.prepare(
    `SELECT l.*, CASE l.owner_kind WHEN 'staff' THEN u.name ELSE s.name END AS owner_name FROM hr_licences l
     LEFT JOIN users u ON l.owner_kind = 'staff' AND u.id = l.owner_id LEFT JOIN staff_profiles p ON l.owner_kind = 'staff' AND p.user_id = l.owner_id
     LEFT JOIN subcontractors s ON l.owner_kind = 'sub' AND s.id = l.owner_id
     WHERE l.archived_at IS NULL AND l.expires_on IS NOT NULL AND l.expires_on != '' AND l.expires_on <= ?
       AND ((l.owner_kind = 'staff' AND u.active = 1 AND (p.end_date IS NULL OR p.end_date = '' OR p.end_date >= ?)) OR (l.owner_kind = 'sub' AND s.active = 1))`).bind(addDays(today, 60), today).all();
  for (const l of lic.results) {
    const d = daysUntil(l.expires_on, today), step = d < 0 ? "expired" : d <= 7 ? "7" : d <= 30 ? "30" : "60";
    const order = ["60", "30", "7", "expired"];
    if (l.reminded_for && order.indexOf(l.reminded_for) >= order.indexOf(step)) continue;
    const what = (LICENCE_KINDS[l.kind] || "Licence") + (l.label ? " (" + l.label + ")" : "");
    await addTask(env, d < 0 ? `Expired: ${l.owner_name}'s ${what.toLowerCase()}` : `${l.owner_name}'s ${what.toLowerCase()} expires ${fmt(l.expires_on)}`,
      (d < 0 ? `It expired on ${fmt(l.expires_on)}.` : `In ${d} day${d === 1 ? "" : "s"}.`) + ` Get the renewed one and update it in More › HR${l.owner_kind === "sub" ? " › Subcontractors" : ""}.` +
      (l.kind === "pest" || l.kind === "fumigation" || l.kind === "qbcc" ? " They can't do licensed work without a current licence." : ""), d < 0 ? today : addDays(l.expires_on, -1));
    await env.DB.prepare("UPDATE hr_licences SET reminded_for = ? WHERE id = ?").bind(step, l.id).run();
    tasks++;
  }
  tasks += await trainingReminders(env, today, addTask).catch(() => 0); // update 83
  // people: probation ending, casual statement again at 12 months, fixed term ending
  const people = (await env.DB.prepare("SELECT p.*, u.name FROM staff_profiles p JOIN users u ON u.id = p.user_id WHERE u.active = 1 AND (p.end_date IS NULL OR p.end_date = '' OR p.end_date >= ?)").bind(today).all()).results;
  const once = async (key, title, detail, due) => {
    if (await env.DB.prepare("SELECT key FROM hr_reminders WHERE key = ?").bind(key).first()) return;
    const id = await addTask(env, title, detail, due);
    await env.DB.prepare("INSERT INTO hr_reminders (key, task_id, at) VALUES (?, ?, ?)").bind(key, id, nowIso()).run();
    tasks++;
  };
  for (const p of people) {
    if (p.probation_end && p.probation_end >= today && p.probation_end <= addDays(today, 14))
      await once(`probation:${p.user_id}:${p.probation_end}`, `${p.name}'s probation ends ${fmt(p.probation_end)}`, "Time for a probation review – note how it went in their HR file.", addDays(p.probation_end, -3));
    if (p.employment_type === "casual" && p.start_date) {
      const year = addMonths(p.start_date, 12);
      if (year >= today && year <= addDays(today, 14))
        await once(`ceis12:${p.user_id}:${year}`, `Give ${p.name} the Casual Employment Information Statement again`, `They reach 12 months on ${fmt(year)} – a small business must give casuals the CEIS again then. Use More › HR › ${p.name} › Give a Fair Work statement.`, year);
    }
    if (p.fixed_term_end && p.fixed_term_end >= today && p.fixed_term_end <= addDays(today, 30))
      await once(`fixedterm:${p.user_id}:${p.fixed_term_end}`, `${p.name}'s fixed term ends ${fmt(p.fixed_term_end)}`, "Decide whether to offer a new contract, and tell them in writing.", addDays(p.fixed_term_end, -14));
  }
  return { ran: true, tasks };
}
