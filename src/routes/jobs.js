/*
 * Jobs: complete a job, recurring series, follow-ups, and the Jobs & pipeline settings.
 *
 * Recurring dates aim at the true anniversary (e.g. a year later) and then move to the nearest
 * same weekday, so jobs stay on the same day of the week, never fall on a weekend and don't drift.
 * Future jobs are booked as "not confirmed" until the office has spoken with the customer.
 */
import { JOB_SETTLED } from "../lib/billingstate.js";
import { nurtureSettings } from "./nurture.js";
import { HttpError, json, readJson, newId } from "../lib/http.js";
import { termiteJobFor, termiteTypeFor, openPrograms } from "./termitejobs.js";
import { ghlFetch } from "../lib/ghl.js";
import { requireRole } from "../lib/auth.js";
import { addTags, jobSettings, moveOpportunity } from "../lib/pipeline.js";
import { numberJobs, jobNumber, jobNumberFor } from "../lib/jobnumbers.js";
import { planSeries } from "./planned.js";
import { reviewAskState } from "./reviews.js"; // update 115
import { ownerOf } from "../lib/owned.js"; // update 121
import { listCalendars, dayJobs, placeAfterClashes, createAppointment, hhmm } from "./schedule.js";

const text = (v, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");
const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || "");
const nowIso = () => new Date().toISOString();
const brisbaneToday = () => new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const atMs = (date, time) => Date.parse(`${date}T${time}:00+10:00`);

export const FREQUENCIES = {
  weekly: { label: "Weekly", days: 7, count: 52 },
  fortnightly: { label: "Fortnightly", days: 14, count: 26 },
  monthly: { label: "Monthly", months: 1, count: 24 },
  "2-monthly": { label: "Every 2 months", months: 2, count: 12 },
  quarterly: { label: "Quarterly", months: 3, count: 20 },
  "6-monthly": { label: "Every 6 months", months: 6, count: 10 },
  yearly: { label: "Yearly", months: 12, count: 10 }
};

// ----- dates -----
const dUTC = (s) => new Date(s + "T00:00:00Z");
const fmt = (d) => d.toISOString().slice(0, 10);
export function addDays(s, n) { const d = dUTC(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); }
export function addMonths(s, n) {
  const d = dUTC(s), day = d.getUTCDate();
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return fmt(t);
}
const dow = (s) => dUTC(s).getUTCDay();
/** Never a weekend: Saturday moves back to Friday, Sunday forward to Monday. */
export function weekdayOnly(s) { const w = dow(s); return w === 6 ? addDays(s, -1) : w === 0 ? addDays(s, 1) : s; }
/** Nearest date to `ideal` that falls on `weekday` (0–6). */
function nearestWeekday(ideal, weekday) {
  let diff = (weekday - dow(ideal) + 7) % 7;
  if (diff > 3) diff -= 7;
  return addDays(ideal, diff);
}

/** All dates in a series. Index 0 is the first job. */
export function seriesDates(startDate, frequency, count) {
  const f = FREQUENCIES[frequency];
  if (!f) throw new HttpError(400, "Choose how often the job repeats.");
  const first = weekdayOnly(startDate), wd = dow(first), out = [];
  for (let k = 0; k < count; k++) {
    const ideal = f.days ? addDays(first, f.days * k) : addMonths(first, f.months * k);
    out.push(k === 0 ? first : weekdayOnly(nearestWeekday(ideal, wd)));
  }
  return out;
}

/** Next service due after a job, from the series frequency or the report's service interval. */
function nextDueFrom(date, frequency, serviceInterval) {
  const f = FREQUENCIES[frequency];
  if (f) return weekdayOnly(f.days ? addDays(date, f.days) : addMonths(date, f.months));
  const m = { Monthly: 1, Quarterly: 3, "6 Monthly": 6, "12 Monthly": 12 }[serviceInterval];
  return weekdayOnly(addMonths(date, m || 12));
}

async function loadRecord(env, id) {
  return env.DB.prepare(
    `SELECT r.*, s.frequency, s.job_count, s.title AS series_title FROM job_records r LEFT JOIN job_series s ON s.id = r.series_id WHERE r.appointment_id = ?`
  ).bind(id).first();
}

async function customerIdFor(env, contactId) {
  const c = await env.DB.prepare("SELECT id FROM customers WHERE ghl_contact_id = ?").bind(contactId).first();
  return c ? c.id : null;
}

/** Book one more job in a day, placed after any clash for that technician. */
async function bookPlaced(env, { calendars, calendarId, contactId, date, start, durationMin, title, address, notes, technicianId, status }) {
  const cal = calendars.find((c) => c.id === calendarId);
  const jobs = technicianId ? await dayJobs(env, date, calendars) : [];
  const dur = durationMin * 60000;
  const placed = placeAfterClashes(jobs, technicianId, atMs(date, start), dur);
  const id = await createAppointment(env, { calendarId, contactId, startMs: placed.startMs, endMs: placed.startMs + dur, title, address, notes,
    technicianId, status, calendarName: cal && cal.name });
  return { id, date, start: hhmm(placed.startMs), end: hhmm(placed.startMs + dur), moved: placed.moved };
}

export async function uninvoicedCount(env) {
  const since = addDays(brisbaneToday(), -90);
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM job_records r WHERE r.completed_at IS NOT NULL AND r.completed_on >= ?
       AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.status NOT IN ('voided','pending') AND i.archived_at IS NULL
                        AND (i.appointment_id = r.appointment_id OR (r.submission_id IS NOT NULL AND i.submission_id = r.submission_id)))
       AND NOT ${JOB_SETTLED}`
  ).bind(since).first();
  return r.n;
}

// Completed jobs (last 30 days) with no report linked to them, directly or by the job.
const NO_REPORT_SQL = `FROM job_records r LEFT JOIN customers c ON c.ghl_contact_id = r.contact_id
   WHERE r.completed_at IS NOT NULL AND r.completed_on >= ? AND r.submission_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM form_submissions s WHERE s.appointment_id = r.appointment_id AND s.status != 'void' AND s.archived_at IS NULL)`;
export async function noReportCount(env) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n " + NO_REPORT_SQL).bind(addDays(brisbaneToday(), -30)).first();
  return r.n;
}
async function jobsWithNoReport(env) {
  const { results } = await env.DB.prepare(
    "SELECT r.appointment_id, r.job_seq, r.title, r.contact_id, r.completed_on, r.service_type, c.id AS customer_id, c.name " + NO_REPORT_SQL + " ORDER BY r.completed_on DESC LIMIT 200"
  ).bind(addDays(brisbaneToday(), -30)).all();
  return results.map((r) => ({ ...r, job_number: jobNumber(r.job_seq) }));
}

export function registerJobRoutes(router) {
  // ----- settings -----
  router.get("/api/settings/jobs", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const s = await jobSettings(env, { withPipelines: true });
    return json({ success: true, settings: s, frequencies: FREQUENCIES });
  });
  router.put("/api/settings/jobs", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request);
    const pairs = [["job_pipeline_id", text(b.pipelineId, 100)], ["job_stage_booked", text(b.bookedStageId, 100)], ["job_stage_completed", text(b.completedStageId, 100)],
      ["job_review_tag", text(b.reviewTag, 100)], ["job_nurture_tag", text(b.nurtureTag, 100)]];
    await env.DB.batch(pairs.map(([k, v]) => env.DB.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(k, v)));
    return json({ success: true, settings: await jobSettings(env, { withPipelines: true }) });
  });

  // ----- recurring -----
  router.post("/api/schedule/series/preview", async ({ request }) => {
    const b = await readJson(request);
    if (!isDate(b.date)) throw new HttpError(400, "Choose the first job's date.");
    const count = Math.min(Math.max(parseInt(b.count, 10) || 0, 2), 60);
    return json({ success: true, dates: seriesDates(b.date, b.frequency, count) });
  });

  // Start a series from a job that already exists (the first job). The remaining jobs are booked one at a time.
  router.post("/api/schedule/series", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const count = parseInt(b.count, 10);
    if (!FREQUENCIES[b.frequency]) throw new HttpError(400, "Choose how often the job repeats.");
    if (!(count >= 2 && count <= 60)) throw new HttpError(400, "Choose between 2 and 60 jobs.");
    if (!text(b.appointmentId) || !text(b.contactId) || !isDate(b.date) || !isTime(b.start)) throw new HttpError(400, "The first job's details are missing.");
    const existing = await env.DB.prepare("SELECT series_id FROM job_records WHERE appointment_id = ? AND series_id IS NOT NULL").bind(b.appointmentId).first();
    if (existing) throw new HttpError(409, "This job is already part of a recurring series.");
    const end = isTime(b.end) ? b.end : null;
    const duration = end ? Math.max(15, (atMs(b.date, end) - atMs(b.date, b.start)) / 60000) : 60;
    const id = newId("ser"), dates = seriesDates(b.date, b.frequency, count);
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO job_series (id, contact_id, customer_id, calendar_id, technician_id, title, address, notes, frequency, job_count, start_date, start_time, duration_min, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, text(b.contactId), await customerIdFor(env, text(b.contactId)), text(b.calendarId) || env.GHL_CALENDAR_ID,
        text(b.technicianId) || null, text(b.title, 200) || "Job", text(b.address), text(b.notes, 1000), b.frequency, count, b.date, b.start, duration, user.id),
      env.DB.prepare(`INSERT INTO job_records (appointment_id, contact_id, series_id, series_index, job_date) VALUES (?, ?, ?, 0, ?)
        ON CONFLICT(appointment_id) DO UPDATE SET series_id = excluded.series_id, series_index = 0`).bind(text(b.appointmentId), text(b.contactId), id, b.date)
    ]);
    // Update 48: the rest of the series are planned visits in Booma, not HighLevel bookings (no notifications;
    // the office books each one when it comes up). Old app versions that ask for "booked" still get the old way.
    if (b.mode === "booked") return json({ success: true, seriesId: id, dates }, 201);
    const s = await env.DB.prepare("SELECT * FROM job_series WHERE id = ?").bind(id).first();
    const jr = await env.DB.prepare("SELECT site_id FROM job_records WHERE appointment_id = ?").bind(text(b.appointmentId)).first();
    const planned = await planSeries(env, s, dates, { siteId: jr?.site_id || null });
    return json({ success: true, seriesId: id, dates, planned }, 201);
  });

  // Book job number `index` of a series (not confirmed). Called once per job so a long series never times out.
  router.post("/api/schedule/series/:id/jobs", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const s = await env.DB.prepare("SELECT * FROM job_series WHERE id = ?").bind(params.id).first();
    if (!s || s.cancelled_at) throw new HttpError(404, "Series not found.");
    const b = await readJson(request), index = parseInt(b.index, 10);
    if (!(index >= 1 && index < s.job_count)) throw new HttpError(400, "That job number isn't in this series.");
    const done = await env.DB.prepare("SELECT appointment_id, job_date FROM job_records WHERE series_id = ? AND series_index = ?").bind(s.id, index).first();
    if (done) return json({ success: true, id: done.appointment_id, date: done.job_date, already: true });
    const date = isDate(b.date) ? weekdayOnly(b.date) : seriesDates(s.start_date, s.frequency, s.job_count)[index];
    const calendars = await listCalendars(env);
    const job = await bookPlaced(env, { calendars, calendarId: s.calendar_id, contactId: s.contact_id, date, start: s.start_time, durationMin: s.duration_min,
      title: s.title, address: s.address, notes: [s.notes, `Recurring job ${index + 1} of ${s.job_count} (${FREQUENCIES[s.frequency].label.toLowerCase()}). Not confirmed with the customer yet.`].filter(Boolean).join("\n"),
      technicianId: s.technician_id, status: "new" });
    if (job.id) await env.DB.prepare(`INSERT OR IGNORE INTO job_records (appointment_id, contact_id, series_id, series_index, job_date, site_id, title)
      VALUES (?, ?, ?, ?, ?, (SELECT site_id FROM job_records WHERE series_id = ? AND series_index = 0), ?)`).bind(job.id, s.contact_id, s.id, index, date, s.id, s.title || null).run();
    if (job.id) await numberJobs(env);
    return json({ success: true, ...job }, 201);
  });

  router.get("/api/schedule/series/:id", async ({ env, params }) => {
    const s = await env.DB.prepare("SELECT * FROM job_series WHERE id = ?").bind(params.id).first();
    if (!s) throw new HttpError(404, "Series not found.");
    const { results } = await env.DB.prepare("SELECT appointment_id, series_index, job_date, completed_at FROM job_records WHERE series_id = ? ORDER BY series_index").bind(s.id).all();
    return json({ success: true, series: { ...s, label: FREQUENCIES[s.frequency]?.label }, jobs: results });
  });

  // Stop a series from a job onwards. Returns the future jobs for the app to cancel in HighLevel.
  router.post("/api/schedule/series/:id/stop", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request), from = parseInt(b.fromIndex, 10) || 0;
    const { results } = await env.DB.prepare(
      "SELECT appointment_id, series_index, job_date FROM job_records WHERE series_id = ? AND series_index >= ? AND completed_at IS NULL AND job_date >= ? ORDER BY series_index"
    ).bind(params.id, from, brisbaneToday()).all();
    if (from <= 1) await env.DB.prepare("UPDATE job_series SET cancelled_at = ? WHERE id = ?").bind(nowIso(), params.id).run();
    await env.DB.prepare("UPDATE planned_visits SET status = 'cancelled', updated_at = ? WHERE series_id = ? AND series_index >= ? AND status = 'planned'").bind(nowIso(), params.id, from).run();
    await env.DB.prepare("UPDATE job_records SET series_id = NULL, series_index = NULL WHERE series_id = ? AND series_index >= ? AND completed_at IS NULL AND job_date >= ?")
      .bind(params.id, from, brisbaneToday()).run();
    return json({ success: true, jobs: results });
  });

  // Update 48: turn a series booked the old way into planned visits. Future jobs not confirmed yet are cancelled in
  // HighLevel and kept as planned visits; confirmed and completed jobs are left alone.
  router.post("/api/schedule/series/:id/plan", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    const s = await env.DB.prepare("SELECT * FROM job_series WHERE id = ?").bind(params.id).first();
    if (!s || s.cancelled_at) throw new HttpError(404, "Series not found.");
    const { results } = await env.DB.prepare(
      "SELECT appointment_id, series_index, job_date, site_id FROM job_records WHERE series_id = ? AND series_index > 0 AND completed_at IS NULL AND job_date > ? ORDER BY series_index"
    ).bind(s.id, brisbaneToday()).all();
    let planned = 0, kept = 0; const failed = [];
    for (const r of results) {
      try {
        const a = await ghlFetch(env, "/calendars/events/appointments/" + encodeURIComponent(r.appointment_id), { version: "2021-04-15" });
        const ap = a.appointment || a.event || a;
        const status = String(ap.appointmentStatus || ap.appoinmentStatus || ap.status || "").toLowerCase();
        if (status && status !== "new") { kept++; continue; }   // confirmed (or already cancelled) jobs stay as they are
        const st = String(ap.startTime || ""), start = /T(\d{2}:\d{2})/.exec(st.replace(" ", "T"))?.[1] || s.start_time;
        await ghlFetch(env, "/calendars/events/appointments/" + encodeURIComponent(r.appointment_id), { method: "PUT", version: "2021-04-15",
          body: { appointmentStatus: "cancelled", ignoreFreeSlotValidation: true, ignoreDateRange: true, toNotify: false } });
        await env.DB.prepare("UPDATE job_records SET series_id = NULL, series_index = NULL WHERE appointment_id = ?").bind(r.appointment_id).run();
        await planSeries(env, s, Object.assign([], { [r.series_index]: { date: r.job_date, start } }), { siteId: r.site_id || null, fromIndex: r.series_index });
        planned++;
      } catch (err) { failed.push({ date: r.job_date, message: String(err?.message || err) }); }
    }
    return json({ success: true, planned, kept, failed });
  });

  // ----- paperwork: the quote, reports and invoices that belong to a job -----
  router.get("/api/schedule/:id/paperwork", async ({ env, params, url }) => {
    const id = params.id, contactId = text(url.searchParams.get("contactId"), 100), title = text(url.searchParams.get("title"), 200);
    const rec = await loadRecord(env, id);
    const customer = contactId ? await env.DB.prepare("SELECT id, name, ghl_contact_id, is_builder FROM customers WHERE ghl_contact_id = ?").bind(contactId).first() : null;
    const { results: reports } = await env.DB.prepare(
      `SELECT id, report_number, template_key, status, json_extract(data, '$.serviceDate') AS service_date FROM form_submissions
        WHERE (appointment_id = ? OR id = ?) AND archived_at IS NULL ORDER BY COALESCE(submitted_at, updated_at) DESC`
    ).bind(id, (rec && rec.submission_id) || "").all();
    const subIds = reports.map((r) => r.id), qs = subIds.map(() => "?").join(",") || "''";
    const { results: invoices } = await env.DB.prepare(
      `SELECT id, invoice_number, status, total, amount_due, due_date, kind FROM invoices WHERE (appointment_id = ? OR (submission_id IN (${qs}) AND (appointment_id IS NULL OR appointment_id = ''))) AND status NOT IN ('voided','pending') AND archived_at IS NULL ORDER BY created_at`
    ).bind(id, ...subIds).all(); // update 93: an invoice moved to another job no longer shows here through its report
    const { results: drafts } = await env.DB.prepare(`SELECT id, submission_id, total FROM invoice_drafts WHERE appointment_id = ? OR submission_id IN (${qs})`).bind(id, ...subIds).all();
    let quote = null;
    if (rec && rec.quote_id) {
      const q = await env.DB.prepare("SELECT id, quote_number, status, title, options, accepted_option, accepted_total, deposit_invoice_id FROM quotes WHERE id = ? AND archived_at IS NULL").bind(rec.quote_id).first();
      if (q) quote = { id: q.id, quoteNumber: q.quote_number, status: q.status, title: q.title, acceptedTotal: q.accepted_total, options: JSON.parse(q.options || "[]"), acceptedOption: q.accepted_option, depositInvoiceId: q.deposit_invoice_id };
    }
    // What a new invoice for this job should contain.
    let suggested = { from: "blank", lines: [] };
    if (quote && quote.acceptedOption != null && quote.options[quote.acceptedOption]) {
      suggested = { from: "quote", quoteId: quote.id, lines: quote.options[quote.acceptedOption].lineItems.map((l) => ({ description: l.description, quantity: Number(l.quantity) || 1, unitPrice: Number(l.unitPrice) || 0, ...(l.itemCode ? { itemCode: l.itemCode } : {}) })) };
      if (quote.depositInvoiceId) {
        const dep = await env.DB.prepare("SELECT invoice_number, total, line_items FROM invoices WHERE id = ? AND status != 'voided' AND archived_at IS NULL").bind(quote.depositInvoiceId).first();
        // Update 105: the "less deposit" line uses the deposit's item, so it comes off the same income account.
        let depCode = null; try { depCode = (JSON.parse(dep?.line_items || "[]")[0] || {}).itemCode || null; } catch { /* none */ }
        if (dep) suggested.lines.push({ description: `Less deposit invoiced (${dep.invoice_number || "deposit"})`, quantity: 1, unitPrice: -Number(dep.total), ...(depCode ? { itemCode: depCode } : {}) });
      }
    } else if (reports.some((r) => r.status === "submitted")) {
      suggested = { from: "report", submissionId: reports.find((r) => r.status === "submitted").id, lines: [] };
    } else if (title) {
      // Price list item whose name appears in the job title (longest match wins).
      const { results: svc } = await env.DB.prepare("SELECT name, description, unit_price, item_code FROM services WHERE active = 1 AND unit_price IS NOT NULL").all();
      const t = title.toLowerCase(), hit = svc.filter((x) => t.includes(String(x.name).toLowerCase())).sort((a, b) => b.name.length - a.name.length)[0];
      if (hit) suggested = { from: "price list", lines: [{ description: hit.description || hit.name, quantity: 1, unitPrice: Number(hit.unit_price), ...(hit.item_code ? { itemCode: hit.item_code } : {}) }] };
    }
    // Termite job (update 57): type (saved, or a guess from the title), building details, the customer's open programs.
    const tj = await termiteJobFor(env, id);
    const programs = customer ? await openPrograms(env, { customerId: customer.id, today: brisbaneToday() }) : [];
    // Staged New Construction certificates stay open between visits (update 58): offer to continue them from any of the customer's jobs.
    const openCertificates = customer ? (await env.DB.prepare(`SELECT id, report_number, updated_at, json_array_length(json_extract(data, '$.stages')) AS stages FROM form_submissions
        WHERE customer_id = ? AND template_key = 'termite-preconstruction-certificate' AND status = 'draft' AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 5`).bind(customer.id).all()).results : [];
    const { workOrderForAppointment } = await import("../lib/workorders.js"); // update 126
    const workOrder = await workOrderForAppointment(env, id).catch(() => null);
    return json({ success: true, jobNumber: await jobNumberFor(env, id), customerId: customer ? customer.id : null, quote, reports, invoices, drafts, suggested, workOrder,
      completed: !!(rec && rec.completed_at), completedOn: rec ? rec.completed_on : null,
      termiteType: tj.termiteType, termiteGuess: tj.termiteType ? null : termiteTypeFor(title) || null, building: tj.building, builder: Boolean(customer && customer.is_builder), programs, openCertificates });
  });

  // Completed jobs (last 90 days) with no invoice yet.
  async function uninvoiced(env) {
    const since = addDays(brisbaneToday(), -90);
    const { results } = await env.DB.prepare(
      `SELECT r.appointment_id, r.job_seq, r.title, r.contact_id, r.completed_on, r.service_type, r.submission_id, r.quote_id, c.id AS customer_id, c.name,
              (SELECT d.id FROM invoice_drafts d WHERE d.appointment_id = r.appointment_id OR (r.submission_id IS NOT NULL AND d.submission_id = r.submission_id) LIMIT 1) AS draft_id
         FROM job_records r LEFT JOIN customers c ON c.ghl_contact_id = r.contact_id
        WHERE r.completed_at IS NOT NULL AND r.completed_on >= ?
          AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.status NOT IN ('voided','pending') AND i.archived_at IS NULL
                           AND (i.appointment_id = r.appointment_id OR (r.submission_id IS NOT NULL AND i.submission_id = r.submission_id)))
          AND NOT ${JOB_SETTLED}
        ORDER BY r.completed_on DESC LIMIT 200`
    ).bind(since).all();
    return results.map((r) => ({ ...r, job_number: jobNumber(r.job_seq) }));
  }
  // A customer's jobs with their numbers (update 45), for linking an invoice to a job. Jobs not invoiced yet come first.
  router.get("/api/customers/:id/jobs", async ({ env, params }) => {
    const c = await env.DB.prepare("SELECT ghl_contact_id FROM customers WHERE id = ?").bind(params.id).first();
    if (!c) throw new HttpError(404, "Customer not found.");
    if (!c.ghl_contact_id) return json({ success: true, jobs: [] });
    await numberJobs(env);
    const { results } = await env.DB.prepare(
      `SELECT r.appointment_id, r.job_seq, r.title, r.job_date, r.completed_on, r.completed_at, r.service_type, r.submission_id, r.quote_id,
              (SELECT i.invoice_number FROM invoices i WHERE i.status NOT IN ('voided','pending') AND i.archived_at IS NULL
                 AND (i.appointment_id = r.appointment_id OR (r.submission_id IS NOT NULL AND i.submission_id = r.submission_id)
                      OR EXISTS (SELECT 1 FROM invoice_links l WHERE l.invoice_id = i.id AND l.appointment_id = r.appointment_id)) ORDER BY i.created_at DESC LIMIT 1) AS invoice_number
         FROM job_records r WHERE r.contact_id = ? ORDER BY COALESCE(r.completed_on, r.job_date) DESC LIMIT 100`
    ).bind(c.ghl_contact_id).all();
    const jobs = results.map((r) => ({ appointmentId: r.appointment_id, jobNumber: jobNumber(r.job_seq), title: r.title || r.service_type || "Job",
      date: r.completed_on || r.job_date || null, completed: Boolean(r.completed_at), invoiceNumber: r.invoice_number || null, submissionId: r.submission_id || null, quoteId: r.quote_id || null }));
    jobs.sort((a, b) => (a.invoiceNumber ? 1 : 0) - (b.invoiceNumber ? 1 : 0));
    return json({ success: true, jobs });
  });

  router.get("/api/jobs/uninvoiced", async ({ env }) => json({ success: true, jobs: await uninvoiced(env) }));
  router.get("/api/jobs/no-report", async ({ env }) => json({ success: true, jobs: await jobsWithNoReport(env) }));

  // ----- complete a job -----
  router.get("/api/schedule/:id/complete-info", async ({ env, params, url }) => {
    const contactId = text(url.searchParams.get("contactId"), 100), date = url.searchParams.get("date"), title = text(url.searchParams.get("title"), 200);
    const rec = await loadRecord(env, params.id);
    const customerId = contactId ? await customerIdFor(env, contactId) : null;
    let reports = [];
    if (customerId && isDate(date)) {
      const { results } = await env.DB.prepare(
        `SELECT id, report_number, template_key, data FROM form_submissions WHERE customer_id = ? AND status = 'submitted' AND archived_at IS NULL
           AND json_extract(data, '$.serviceDate') BETWEEN ? AND ? ORDER BY submitted_at DESC LIMIT 5`
      ).bind(customerId, addDays(date, -3), addDays(date, 3)).all();
      reports = results.map((r) => ({ id: r.id, reportNumber: r.report_number, templateKey: r.template_key, data: JSON.parse(r.data || "{}") }));
    }
    // Follow-up: products used on the report that need one (e.g. SAGR: 35 days).
    let followUp = null;
    const report = reports[0];
    if (report) {
      const ids = (report.data.products || []).map((p) => p.productId).filter(Boolean);
      if (ids.length) {
        const { results } = await env.DB.prepare(`SELECT name, followup_days FROM products WHERE followup_days > 0 AND id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all();
        if (results.length) {
          const p = results.reduce((a, b) => (b.followup_days < a.followup_days ? b : a));
          const base = isDate(report.data.serviceDate) ? report.data.serviceDate : date;
          const due = addDays(base, p.followup_days);
          followUp = { reason: `${p.name} used: follow-up due within ${p.followup_days} days`, due, date: weekdayOnly(addDays(base, Math.max(1, p.followup_days - 7))) };
        }
      }
    }
    const serviceType = report ? (report.templateKey === "termite-inspection-report" ? "Termite inspection" : report.templateKey === "commercial-pest-service-report" ? "Commercial pest control" : "General pest control") : title;
    const completedOn = report && isDate(report.data.serviceDate) ? report.data.serviceDate : (isDate(date) ? date : brisbaneToday());
    const inSeriesLater = rec && rec.series_id && rec.series_index > 0;
    const s = await jobSettings(env);
    // Update 115: not again if they have reviewed or were asked in the last 12 months (it can still be ticked).
    const owner = await ownerOf(env, { customerId, contactId }); // update 121: a company's customer – no review or nurture
    const askState = owner ? { ask: false, note: owner.companyName + "’s customer – Booma doesn’t ask them for reviews or send them marketing." }
      : inSeriesLater ? { ask: false, note: "" } : await reviewAskState(env, { customerId, contactId }).catch(() => ({ ask: true, note: "" }));
    return json({
      success: true, record: rec || null, reports: reports.map((r) => ({ id: r.id, reportNumber: r.reportNumber, templateKey: r.templateKey, serviceDate: r.data.serviceDate })),
      defaults: {
        completedOn, serviceType, submissionId: report ? report.id : "",
        nextDue: nextDueFrom(completedOn, rec && rec.frequency, report && report.data.serviceInterval),
        review: !inSeriesLater && askState.ask, reviewNote: inSeriesLater && !owner ? "Review requests go on the first job of a recurring series only." : askState.note,
        nurture: !owner, nurtureNote: owner ? "Not for " + owner.companyName + "’s customers." : "", owner: owner ? owner.companyName : null, pipeline: true, followUp
      },
      tags: { review: s.reviewTag, nurture: s.nurtureTag }, stage: s.completedStageName || "Job Completed"
    });
  });

  router.post("/api/schedule/:id/complete", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const contactId = text(b.contactId, 100);
    if (!contactId) throw new HttpError(400, "This job has no customer in HighLevel.");
    if (!isDate(b.completedOn)) throw new HttpError(400, "Enter the date the service was done.");
    if (!text(b.serviceType)) throw new HttpError(400, "Enter the service type.");
    if (b.nextDue && !isDate(b.nextDue)) throw new HttpError(400, "Check the next service due date.");
    const fu = b.followUp && b.followUp.date ? b.followUp : null;
    if (fu && (!isDate(fu.date) || !isTime(fu.start))) throw new HttpError(400, "Enter the follow-up date and time.");
    const s = await jobSettings(env);
    // Update 121: never a review request or the 12-month nurture tag for a company's customer, whatever was ticked.
    if (await ownerOf(env, { contactId })) { b.review = false; b.nurture = false; }
    const results = [];
    const step = async (name, fn) => {
      try { const detail = await fn(); results.push({ step: name, ok: true, detail: detail || "" }); return true; }
      catch (err) { results.push({ step: name, ok: false, detail: String(err?.message || err) }); return false; }
    };

    await step("Job marked as done in HighLevel", () => ghlFetch(env, "/calendars/events/appointments/" + encodeURIComponent(params.id),
      { method: "PUT", version: "2021-04-15", body: { appointmentStatus: "showed", ignoreFreeSlotValidation: true, ignoreDateRange: true, toNotify: false } }).then(() => ""));
    await step("Last service and next service due updated", () => ghlFetch(env, "/contacts/" + encodeURIComponent(contactId), {
      method: "PUT", body: { customFields: [
        { id: "kHYgRkCTUJmNcduIbwR1", fieldValue: text(b.serviceType, 100) },
        { id: "enpyAG9cK55PA0WzVosu", fieldValue: b.completedOn },
        { id: "nm6RmCPWs95RxwULddZB", fieldValue: b.nextDue || "" }] }
    }).then(() => ""));
    // Update 102: when Booma sends review requests itself (Settings › Customer nurture), no HighLevel review tag – Booma texts later.
    const boomaReviews = (await nurtureSettings(env)).reviewsBy === "booma";
    const tags = [b.review && !boomaReviews ? s.reviewTag : null, b.nurture ? s.nurtureTag : null].filter(Boolean);
    let reviewTagged = !!b.review && boomaReviews;
    if (tags.length) { const ok = await step("Tags added: " + tags.join(", "), () => addTags(env, contactId, tags).then(() => "")); if (!boomaReviews) reviewTagged = ok && !!b.review; }
    if (b.review && boomaReviews) results.push({ step: "Review request", ok: true, detail: "Booma will text the customer in a few hours" });
    // Update 115: remember when HighLevel was asked to send one, so the 12-month rule works in HighLevel mode too.
    if (b.review && !boomaReviews && reviewTagged) await env.DB.prepare("UPDATE customers SET review_asked_at = ? WHERE ghl_contact_id = ?").bind(nowIso(), contactId).run().catch(() => {});
    if (b.pipeline) await step(`Moved to "${s.completedStageName || "Job Completed"}"`, async () => {
      const r = await moveOpportunity(env, { contactId, stage: "completed", name: text(b.title, 150) || text(b.serviceType, 150) });
      return r.action === "created" ? "New opportunity created" : r.action === "already" ? "Already in that stage" : "";
    });
    let followUp = null;
    if (fu) {
      await step("Follow-up booked", async () => {
        const calendars = await listCalendars(env);
        const calendarId = text(fu.calendarId, 100) || calendars.find((c) => c.isDefault)?.id || calendars[0].id;
        const end = isTime(fu.end) ? fu.end : null;
        const dur = end ? Math.max(15, (atMs(fu.date, end) - atMs(fu.date, fu.start)) / 60000) : 60;
        followUp = await bookPlaced(env, { calendars, calendarId, contactId, date: weekdayOnly(fu.date), start: fu.start, durationMin: dur,
          title: "Follow-up – " + (text(b.title, 180) || text(b.serviceType, 180)), address: text(fu.address),
          notes: [text(fu.reason, 300), isDate(fu.due) ? "Follow-up due by " + fu.due.split("-").reverse().join("/") + "." : "", "Not confirmed with the customer yet."].filter(Boolean).join("\n"),
          technicianId: text(fu.technicianId, 100) || null, status: "new" });
        if (followUp.id) await env.DB.prepare("INSERT OR IGNORE INTO job_records (appointment_id, contact_id, kind, followup_of, followup_due, job_date, title) VALUES (?, ?, 'followup', ?, ?, ?, ?)")
          .bind(followUp.id, contactId, params.id, isDate(fu.due) ? fu.due : null, followUp.date, ("Follow-up – " + (text(b.title, 180) || text(b.serviceType, 180))).slice(0, 200)).run();
        return `${followUp.date.split("-").reverse().join("/")} at ${followUp.start}${followUp.moved ? " (after the technician's other jobs that day)" : ""}`;
      });
    }
    await env.DB.prepare(
      `INSERT INTO job_records (appointment_id, contact_id, completed_at, completed_by, completed_on, service_type, next_due, submission_id, review_tagged, results, job_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(appointment_id) DO UPDATE SET completed_at = excluded.completed_at, completed_by = excluded.completed_by, completed_on = excluded.completed_on,
         service_type = excluded.service_type, next_due = excluded.next_due, submission_id = excluded.submission_id, review_tagged = excluded.review_tagged, results = excluded.results`
    ).bind(params.id, contactId, nowIso(), user.id, b.completedOn, text(b.serviceType, 100), b.nextDue || null, text(b.submissionId, 60) || null, reviewTagged ? 1 : 0,
      JSON.stringify(results), b.completedOn).run();
    // The site comes from the booking, or else from the report done for the job (so services due are per site).
    if (text(b.submissionId, 60)) await env.DB.prepare(
      "UPDATE job_records SET site_id = COALESCE(site_id, (SELECT site_id FROM form_submissions WHERE id = ?)) WHERE appointment_id = ?").bind(text(b.submissionId, 60), params.id).run();
    return json({ success: true, results, followUp, allOk: results.every((r) => r.ok) });
  });
}
