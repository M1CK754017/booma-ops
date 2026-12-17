/*
 * Termite management programs (update 54). An Active Termite report is either a one-off treatment or one visit of a
 * program. Programs are numbered BPC-TMP0001…; each visit's report is linked by data.programId. Submitting a visit
 * updates the program (status, last/next visit) and puts the next visit on the schedule as a planned visit for the
 * office to book. Each report prints the program's visit history (frozen into its snapshot).
 */
import { numberPrefix } from "../lib/brand.js";
import { HttpError, json, newId, nowIso } from "../lib/http.js";
import { CONTINUES } from "../forms/templates/active-termite-service-report.js";

export const PROGRAM_TEMPLATE = "active-termite-service-report";
const PROGRAM_KIND = "Management program (multiple visits)";

const shape = (r) => r && ({ id: r.id, number: r.number, customerId: r.customer_id, siteId: r.site_id, planId: r.plan_id, status: r.status, plannedVisits: r.planned_visits,
  frequency: r.frequency || "", startedOn: r.started_on, lastVisitOn: r.last_visit_on, nextVisitOn: r.next_visit_on, endedOn: r.ended_on, outcome: r.outcome || "" });

/** Submitted visit reports in a program (oldest first), leaving out one report (the one being submitted). */
async function visitsOf(env, programId, exceptId) {
  const { results } = await env.DB.prepare(`SELECT id, report_number, data FROM form_submissions WHERE template_key = ? AND status = 'submitted' AND archived_at IS NULL
      AND json_extract(data, '$.programId') = ? AND id != ?`).bind(PROGRAM_TEMPLATE, programId, exceptId || "").all();
  return results.map((r) => visitSummary(r.report_number, JSON.parse(r.data || "{}"), r.id))
    .sort((a, b) => (a.visit || 0) - (b.visit || 0) || String(a.date).localeCompare(String(b.date)));
}

export function visitSummary(reportNumber, d, id) {
  const st = Array.isArray(d.termiteStations) ? d.termiteStations : [];
  return { id: id || null, reportNumber: reportNumber || "", visit: Number(d.visitNumber) || null, date: d.serviceDate || "", live: d.liveTermites || "",
    methods: Array.isArray(d.treatmentMethods) ? d.treatmentMethods : [], stations: st.length, activeStations: st.filter((s) => s.activity === "Live termites").length,
    outcome: d.programOutcome === "Other" ? d.programOutcomeOther || "Other" : d.programOutcome || "" };
}

async function nextNumber(env) {
  const last = await env.DB.prepare("SELECT MAX(seq) AS s FROM termite_programs").first();
  const seq = (last?.s || 0) + 1;
  return { seq, number: numberPrefix() + "-TMP" + String(seq).padStart(4, "0") };
}

/**
 * Called when an Active Termite report is submitted (before the snapshot is made). Links / creates the program,
 * updates it from this visit, and returns what the report prints. `clean` is changed in place (programId, programNumber).
 */
export async function applyProgram(env, sub, clean, user) {
  if (clean.jobKind !== PROGRAM_KIND) { delete clean.programId; delete clean.programNumber; return null; }
  if (!sub.customer_id) throw new HttpError(400, "Choose the customer before starting a treatment program.");
  let prog = null;
  if (clean.programId) {
    prog = await env.DB.prepare("SELECT * FROM termite_programs WHERE id = ?").bind(String(clean.programId)).first();
    if (!prog || prog.customer_id !== sub.customer_id) throw new HttpError(400, "That treatment program isn't this customer's. Choose the program again.");
  } else {
    for (let i = 0; i < 5 && !prog; i++) {
      const { seq, number } = await nextNumber(env), id = newId("tmp");
      try {
        await env.DB.prepare(`INSERT INTO termite_programs (id, seq, number, customer_id, site_id, plan_id, status, planned_visits, frequency, started_on, created_by)
          VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`).bind(id, seq, number, sub.customer_id, sub.site_id || null, clean.planId || null,
          Number(clean.plannedVisits) || null, clean.visitFrequency || null, clean.serviceDate || null, user.id).run();
        prog = await env.DB.prepare("SELECT * FROM termite_programs WHERE id = ?").bind(id).first();
      } catch (err) { if (!/UNIQUE/i.test(String(err?.message))) throw err; }
    }
    if (!prog) throw new HttpError(500, "Couldn't number the program. Please try again.");
  }
  clean.programId = prog.id; clean.programNumber = prog.number;

  const earlier = await visitsOf(env, prog.id, sub.id);
  const isLatest = !earlier.some((v) => (v.visit || 0) > (Number(clean.visitNumber) || 0));
  if (isLatest) {
    const cont = CONTINUES(clean.programOutcome);
    const status = cont ? "active" : clean.programOutcome === "Activity ceased – program complete" ? "complete" : clean.programOutcome === "Program stopped at the customer's request" ? "stopped" : prog.status;
    await env.DB.prepare(`UPDATE termite_programs SET status = ?, planned_visits = COALESCE(?, planned_visits), frequency = COALESCE(?, frequency), plan_id = COALESCE(plan_id, ?),
        last_visit_on = ?, next_visit_on = ?, ended_on = ?, outcome = ?, updated_at = ? WHERE id = ?`)
      .bind(status, Number(clean.plannedVisits) || null, clean.visitFrequency || null, clean.planId || null, clean.serviceDate || null, cont ? clean.nextVisitDate || null : null,
        status === "active" ? null : clean.serviceDate || null, clean.programOutcome || null, nowIso(), prog.id).run();
    await planNextVisit(env, prog, sub, clean, cont);
  }
  const fresh = await env.DB.prepare("SELECT * FROM termite_programs WHERE id = ?").bind(prog.id).first();
  return { ...shape(fresh), history: earlier };
}

/** The next visit goes on the schedule as a planned visit (one per program, moved if the date changes, cancelled if the program ends). */
async function planNextVisit(env, prog, sub, clean, cont) {
  const existing = prog.next_planned_id ? await env.DB.prepare("SELECT id, status FROM planned_visits WHERE id = ?").bind(prog.next_planned_id).first() : null;
  const open = existing && existing.status === "planned";
  if (!cont || !clean.nextVisitDate) {
    if (open) await env.DB.prepare("UPDATE planned_visits SET status = 'cancelled', updated_at = ? WHERE id = ?").bind(nowIso(), existing.id).run();
    return;
  }
  const visit = (Number(clean.visitNumber) || 1) + 1;
  const title = `Termite program visit ${visit}${clean.plannedVisits ? " of " + clean.plannedVisits : ""} – ${prog.number}`;
  if (open) {
    await env.DB.prepare("UPDATE planned_visits SET date = ?, title = ?, updated_at = ? WHERE id = ?").bind(clean.nextVisitDate, title, nowIso(), existing.id).run();
    return;
  }
  const c = await env.DB.prepare("SELECT ghl_contact_id, address FROM customers WHERE id = ?").bind(sub.customer_id).first();
  if (!c?.ghl_contact_id) return; // planned visits are booked into HighLevel, so the customer must be linked
  const site = sub.site_id ? await env.DB.prepare("SELECT address FROM customer_sites WHERE id = ?").bind(sub.site_id).first() : null;
  const id = newId("pv");
  await env.DB.prepare(`INSERT INTO planned_visits (id, contact_id, customer_id, site_id, title, date, start_time, duration_min, address, notes)
    VALUES (?, ?, ?, ?, ?, ?, '08:00', 60, ?, ?)`).bind(id, c.ghl_contact_id, sub.customer_id, sub.site_id || null, title, clean.nextVisitDate,
    clean.siteAddress || site?.address || c.address || null, `Active termite program ${prog.number}. Last visit ${clean.serviceDate || ""}${sub.report_number ? " (" + sub.report_number + ")" : ""}.`).run();
  await env.DB.prepare("UPDATE termite_programs SET next_planned_id = ? WHERE id = ?").bind(id, prog.id).run();
}

export function registerProgramRoutes(router) {
  // The customer's programs with their visits, for the report's "Treatment program" section.
  router.get("/api/termite-programs", async ({ env, url }) => {
    const customer = url.searchParams.get("customer");
    if (!customer) throw new HttpError(400, "Say which customer.");
    const { results } = await env.DB.prepare("SELECT * FROM termite_programs WHERE customer_id = ? ORDER BY seq DESC LIMIT 50").bind(customer).all();
    const programs = [];
    for (const r of results) programs.push({ ...shape(r), visits: await visitsOf(env, r.id, url.searchParams.get("except") || "") });
    return json({ success: true, programs });
  });
}
