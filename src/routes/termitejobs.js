/*
 * Termite jobs (update 57): the three kinds of termite job, building details on a job (owner, building certifier,
 * approval number, lot/plan – for pre-construction and builder work), builder customers, and the list of open
 * active-termite programs.
 */
import { HttpError, json, readJson, nowIso, brisbaneToday } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";

export const TERMITE_TYPES = { installation: "Termite system installation", preconstruction: "Pre-construction", active: "Active termites" };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const t = (v, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Best guess from the job title / calendar (the office can change it). */
export function termiteTypeFor(textIn) {
  const s = String(textIn || "").toLowerCase();
  if (/pre[\s-]?(con|slab|construction)|form\s*43|new\s+build|slab\s+pour|renovation/.test(s)) return "preconstruction";
  if (/active|live termite|termite treatment|termite bait|baiting|colony|dust|foam/.test(s)) return "active";
  if (/install|barrier|reticulation|homeguard|termseal|kordon|termimesh|termx|management system|certificate of installation/.test(s)) return "installation";
  return "";
}

export function cleanTermiteType(v) { return Object.prototype.hasOwnProperty.call(TERMITE_TYPES, v) ? v : null; }

/** Building details kept on a job. Returns null when nothing is filled in. Throws on a bad email. */
export function cleanBuilding(b) {
  if (!b || typeof b !== "object") return null;
  const out = {
    ownerName: t(b.ownerName, 120), ownerPhone: t(b.ownerPhone, 40), ownerEmail: t(b.ownerEmail, 200),
    builderContact: t(b.builderContact, 120),
    certifierName: t(b.certifierName, 120), certifierCompany: t(b.certifierCompany, 120), certifierLicence: t(b.certifierLicence, 60), certifierEmail: t(b.certifierEmail, 200),
    approvalNumber: t(b.approvalNumber, 80), lotPlan: t(b.lotPlan, 120)
  };
  for (const k of ["ownerEmail", "certifierEmail"]) if (out[k] && !EMAIL.test(out[k])) throw new HttpError(400, (k === "ownerEmail" ? "The owner's" : "The certifier's") + " email doesn't look right.");
  for (const k of Object.keys(out)) if (!out[k]) delete out[k];
  return Object.keys(out).length ? out : null;
}

export async function termiteJobFor(env, appointmentId) {
  const r = await env.DB.prepare("SELECT termite_type, building FROM job_records WHERE appointment_id = ?").bind(appointmentId).first().catch(() => null);
  let building = null; try { building = r?.building ? JSON.parse(r.building) : null; } catch { building = null; }
  return { termiteType: r?.termite_type || null, building };
}

/** Saves the termite type / building details on a job (makes the job record if HighLevel made the job). */
export async function saveTermiteJob(env, appointmentId, { contactId, termiteType, building }) {
  await env.DB.prepare("INSERT OR IGNORE INTO job_records (appointment_id, contact_id) VALUES (?, ?)").bind(appointmentId, contactId || null).run();
  const sets = [], args = [];
  if (termiteType !== undefined) { sets.push("termite_type = ?"); args.push(cleanTermiteType(termiteType)); }
  if (building !== undefined) { const c = cleanBuilding(building); sets.push("building = ?"); args.push(c ? JSON.stringify(c) : null); }
  if (sets.length) await env.DB.prepare(`UPDATE job_records SET ${sets.join(", ")} WHERE appointment_id = ?`).bind(...args, appointmentId).run();
}

/** Open active-termite programs with their last/next visit; overdue = next visit date passed and not yet booked. */
export async function openPrograms(env, { customerId = null, today }) {
  const { results } = await env.DB.prepare(
    `SELECT p.*, c.name AS customer_name, c.ghl_contact_id, pv.status AS next_status, pv.date AS planned_date, pv.id AS planned_id
       FROM termite_programs p JOIN customers c ON c.id = p.customer_id
       LEFT JOIN planned_visits pv ON pv.id = p.next_planned_id
      WHERE p.status = 'active' ${customerId ? "AND p.customer_id = ?" : ""}
      ORDER BY COALESCE(p.next_visit_on, '9999') ASC LIMIT 200`
  ).bind(...(customerId ? [customerId] : [])).all().catch(() => ({ results: [] }));
  const out = [];
  for (const r of results) {
    const visits = await env.DB.prepare(`SELECT COUNT(*) AS n FROM form_submissions WHERE template_key = 'active-termite-service-report' AND status = 'submitted' AND archived_at IS NULL
        AND json_extract(data, '$.programId') = ?`).bind(r.id).first();
    const booked = r.next_status === "booked";
    out.push({ id: r.id, number: r.number, customerId: r.customer_id, customerName: r.customer_name, contactId: r.ghl_contact_id, plannedVisits: r.planned_visits, frequency: r.frequency || "",
      startedOn: r.started_on, lastVisitOn: r.last_visit_on, nextVisitOn: r.next_visit_on, visits: visits ? visits.n : 0, plannedId: r.planned_id || null, nextBooked: booked,
      overdue: Boolean(r.next_visit_on && r.next_visit_on < today && !booked), noNextVisit: !r.next_visit_on });
  }
  return out;
}

export function registerTermiteJobRoutes(router) {
  // Type of termite job + building details on a job (job window).
  router.put("/api/schedule/:id/termite", async ({ env, request, params, user }) => {
    const b = await readJson(request);
    if (b.building !== undefined) requireRole(user, "admin", "office");
    if (b.termiteType !== undefined && b.termiteType !== null && b.termiteType !== "" && !cleanTermiteType(b.termiteType)) throw new HttpError(400, "Choose installation, pre-construction or active termites.");
    await saveTermiteJob(env, params.id, { contactId: t(b.contactId, 100), termiteType: b.termiteType === undefined ? undefined : b.termiteType || null, building: b.building });
    return json({ success: true, ...(await termiteJobFor(env, params.id)) });
  });

  // Builder customers (admin/office).
  router.put("/api/customers/:id/builder", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const r = await env.DB.prepare("UPDATE customers SET is_builder = ?, updated_at = ? WHERE id = ?").bind(b.builder ? 1 : 0, nowIso(), params.id).run();
    if (!r.meta || r.meta.changes === 0) {
      const c = await env.DB.prepare("SELECT id FROM customers WHERE id = ?").bind(params.id).first();
      if (!c) throw new HttpError(404, "Customer not found.");
    }
    return json({ success: true, builder: Boolean(b.builder) });
  });

  // Open active-termite programs (To do, customer page).
  router.get("/api/termite-programs/open", async ({ env, url }) => {
    return json({ success: true, programs: await openPrograms(env, { customerId: url.searchParams.get("customer") || null, today: brisbaneToday() }) });
  });
}
