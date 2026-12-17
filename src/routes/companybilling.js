/*
 * Update 110: billing work done for subcontract companies, several reports/jobs on one invoice, and "No invoice needed".
 *   GET    /api/company-work                     unbilled reports done for each company (admin/office)
 *   POST   /api/companies/:id/invoice            {lines:[{submissionId, description, itemCode?, unitPrice}], issuedOn?, reference?} → one Xero invoice
 *   GET    /api/invoices/:id/links               linked reports/jobs + what could be linked
 *   POST   /api/invoices/:id/links               {submissionIds?, appointmentIds?}
 *   DELETE /api/invoice-links/:id
 *   GET    /api/billing-state?submissionId=&appointmentId=   invoice(s), links, "No invoice needed"
 *   POST   /api/no-invoice                       {submissionId? | appointmentId?, reason, note?}
 *   DELETE /api/no-invoice/:id
 * All admin/office, except billing-state (anyone signed in: it only says how the item is billed).
 */
import { HttpError, json, readJson, newId, nowIso } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { getTemplate } from "../forms/engine.js";
import { jobNumber } from "../lib/jobnumbers.js";
import { REPORT_BILLED, JOB_SETTLED, WAIVER_REASONS } from "../lib/billingstate.js";
import { createInvoice } from "./invoices.js";
import { logEvent } from "./forms.js";

const text = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const shortTitle = (key) => getTemplate(key)?.shortTitle || "Report";
const LIVE = "status NOT IN ('voided','pending') AND archived_at IS NULL";
const dmy = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "");
const localDay = (iso) => (iso ? new Date(Date.parse(iso) + 10 * 3600e3).toISOString().slice(0, 10) : "");

/** A report row as the screens show it. */
function reportRow(r) {
  let d = {}; try { d = JSON.parse(r.data || "{}"); } catch {}
  const date = localDay(r.submitted_at);
  const address = text(d.siteAddress, 200), client = text(d.clientName, 200) || r.customer_name || "";
  const jobNo = r.job_seq ? jobNumber(r.job_seq) : "";
  // Update 121: more to identify the job by – technician, job title and a short line of what was treated or found.
  const list = (v) => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : x && (x.name || x.label || x.pest || x.area) ? String(x.name || x.label || x.pest || x.area) : "")).filter(Boolean).join(", ")
    : typeof v === "string" ? text(v, 200) : "");
  const pests = list(d.targetPests) || list(d.pests);
  const summary = [pests ? "Pests: " + pests : "", list(d.whereTreated) || list(d.areasServiced) ? "Treated: " + (list(d.whereTreated) || list(d.areasServiced)) : "",
    d.treatmentRecommended === "Yes" ? "Treatment recommended" : "", text(String(d.technicianComments || d.recommendations || d.findings || ""), 140)].filter(Boolean).join(" · ").slice(0, 260);
  return { id: r.id, number: r.report_number || "", form: shortTitle(r.template_key), date, address, client, jobNumber: jobNo, appointmentId: r.appointment_id || null,
    technician: r.technician_name || "", jobTitle: r.job_title || "", serviceDate: text(String(d.serviceDate || ""), 10) || date, summary,
    description: [dmy(date), shortTitle(r.template_key) + (r.report_number ? " " + r.report_number : ""), address.replace(/,?\s*(QLD|NSW|VIC|SA|WA|TAS|NT|ACT)\b.*$/i, ""), jobNo].filter(Boolean).join(" · ").slice(0, 300) };
}
const REPORT_COLS = `s.id, s.template_key, s.report_number, s.submitted_at, s.data, s.appointment_id, s.company_id, c.name AS customer_name,
  (SELECT r.job_seq FROM job_records r WHERE r.appointment_id = s.appointment_id) AS job_seq,
  (SELECT r.title FROM job_records r WHERE r.appointment_id = s.appointment_id) AS job_title,
  (SELECT u.name FROM users u WHERE u.id = s.technician_id) AS technician_name`;

/** Unbilled company reports (submitted, last 12 months), optionally for one company. */
async function companyWork(env, companyId) {
  const since = new Date(Date.now() - 366 * 864e5).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT ${REPORT_COLS} FROM form_submissions s LEFT JOIN customers c ON c.id = s.customer_id
      WHERE s.company_id IS NOT NULL ${companyId ? "AND s.company_id = ?" : ""} AND s.status = 'submitted' AND s.archived_at IS NULL AND s.submitted_at >= ?
        AND NOT ${REPORT_BILLED} ORDER BY s.submitted_at LIMIT 500`).bind(...(companyId ? [companyId, since] : [since])).all();
  return results;
}
export async function companyWorkCount(env) {
  const since = new Date(Date.now() - 366 * 864e5).toISOString();
  const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM form_submissions s WHERE s.company_id IS NOT NULL AND s.status = 'submitted' AND s.archived_at IS NULL
      AND s.submitted_at >= ? AND NOT ${REPORT_BILLED}`).bind(since).first().catch(() => ({ n: 0 }));
  return r?.n || 0;
}

async function loadInvoiceRow(env, id) {
  const inv = await env.DB.prepare("SELECT * FROM invoices WHERE id = ?").bind(id).first();
  if (!inv) throw new HttpError(404, "Invoice not found.");
  return inv;
}

async function linksOf(env, invoiceId) {
  const { results } = await env.DB.prepare(
    `SELECT l.id, l.submission_id, l.appointment_id, l.linked_at, s.template_key, s.report_number, s.data, s.submitted_at, r.job_seq, r.title, r.completed_on
       FROM invoice_links l LEFT JOIN form_submissions s ON s.id = l.submission_id LEFT JOIN job_records r ON r.appointment_id = l.appointment_id
      WHERE l.invoice_id = ? ORDER BY COALESCE(s.submitted_at, r.completed_on, l.linked_at)`).bind(invoiceId).all();
  return results.map((x) => {
    let d = {}; try { d = JSON.parse(x.data || "{}"); } catch {}
    return { id: x.id, submissionId: x.submission_id, appointmentId: x.appointment_id, jobNumber: x.job_seq ? jobNumber(x.job_seq) : "",
      report: x.submission_id ? shortTitle(x.template_key) + (x.report_number ? " " + x.report_number : "") : "", address: text(d.siteAddress, 200),
      title: x.title || "", date: x.submission_id ? localDay(x.submitted_at) : x.completed_on || "" };
  });
}

/** What could be linked to this invoice: the company's unbilled reports, or the customer's unbilled reports and completed jobs. */
async function candidates(env, inv, { all = false } = {}) {
  // Update 119: "Show all" also offers work already invoiced (a second or follow-up invoice) and goes back 3 years instead of 1.
  const notLinkedHere = (col) => `NOT EXISTS (SELECT 1 FROM invoice_links lh WHERE lh.invoice_id = '${String(inv.id).replace(/'/g, "")}' AND lh.${col})`;
  if (inv.company_id && !all) return { reports: (await companyWork(env, inv.company_id)).map(reportRow), jobs: [] };
  const since = new Date(Date.now() - (all ? 3 * 366 : 366) * 864e5).toISOString();
  if (inv.company_id) {
    const reps = (await env.DB.prepare(`SELECT ${REPORT_COLS}, CASE WHEN ${REPORT_BILLED} THEN 1 ELSE 0 END AS billed FROM form_submissions s LEFT JOIN customers c ON c.id = s.customer_id
        WHERE s.company_id = ? AND s.status = 'submitted' AND s.archived_at IS NULL AND s.submitted_at >= ? AND ${notLinkedHere("submission_id = s.id")}
        ORDER BY s.submitted_at DESC LIMIT 150`).bind(inv.company_id, since).all()).results;
    return { reports: reps.map((r) => ({ ...reportRow(r), billed: Boolean(r.billed) })), jobs: [], all };
  }
  if (!inv.customer_id) return { reports: [], jobs: [], all };
  const cust = await env.DB.prepare("SELECT ghl_contact_id FROM customers WHERE id = ?").bind(inv.customer_id).first();
  const reps = (await env.DB.prepare(`SELECT ${REPORT_COLS}, CASE WHEN ${REPORT_BILLED} THEN 1 ELSE 0 END AS billed FROM form_submissions s LEFT JOIN customers c ON c.id = s.customer_id
      WHERE s.customer_id = ? AND s.company_id IS NULL AND s.status = 'submitted' AND s.archived_at IS NULL AND s.submitted_at >= ? AND (? IS NULL OR s.id != ?)
        AND ${all ? notLinkedHere("submission_id = s.id") : "NOT " + REPORT_BILLED} ORDER BY s.submitted_at DESC LIMIT ${all ? 150 : 60}`).bind(inv.customer_id, since, inv.submission_id, inv.submission_id).all()).results;
  let jobs = [];
  if (cust?.ghl_contact_id) {
    const invoicedJob = `EXISTS (SELECT 1 FROM invoices i WHERE i.${LIVE.replace(/ AND archived_at/, " AND i.archived_at")} AND (i.appointment_id = r.appointment_id OR (r.submission_id IS NOT NULL AND i.submission_id = r.submission_id)))`;
    jobs = (await env.DB.prepare(`SELECT r.appointment_id, r.job_seq, r.title, r.service_type, r.completed_on, CASE WHEN ${invoicedJob} OR ${JOB_SETTLED} THEN 1 ELSE 0 END AS billed FROM job_records r
        WHERE r.contact_id = ? AND r.completed_at IS NOT NULL AND (? IS NULL OR r.appointment_id != ?)
          AND r.submission_id IS NULL AND NOT EXISTS (SELECT 1 FROM form_submissions s2 WHERE s2.appointment_id = r.appointment_id AND s2.status = 'submitted' AND s2.archived_at IS NULL)
          AND ${all ? notLinkedHere("appointment_id = r.appointment_id") + " AND COALESCE(r.completed_on, r.completed_at) >= '" + since.slice(0, 10) + "'" : "NOT " + invoicedJob + " AND NOT " + JOB_SETTLED}
          ORDER BY r.completed_on DESC LIMIT ${all ? 150 : 60}`).bind(cust.ghl_contact_id, inv.appointment_id, inv.appointment_id).all()).results
      .map((r) => ({ appointmentId: r.appointment_id, jobNumber: r.job_seq ? jobNumber(r.job_seq) : "", title: r.title || r.service_type || "Job", date: r.completed_on || "", billed: Boolean(r.billed) }));
  }
  return { reports: reps.map((r) => ({ ...reportRow(r), billed: Boolean(r.billed) })), jobs, all };
}

/**
 * Update 119: the invoices a report or job could be linked to, for "Link an invoice" on the report or job: the customer's (or, for a
 * company report, the company's) live invoices from the last 2 years, minus any already covering it.
 */
async function invoiceOptions(env, { submissionId, appointmentId }) {
  const sub = submissionId ? await env.DB.prepare("SELECT id, customer_id, company_id, appointment_id, status FROM form_submissions WHERE id = ?").bind(submissionId).first() : null;
  if (submissionId && !sub) throw new HttpError(404, "Report not found.");
  if (sub && sub.status !== "submitted") throw new HttpError(400, "Submit the report first – only submitted reports can be linked to an invoice.");
  const job = !sub && appointmentId ? await env.DB.prepare("SELECT appointment_id, contact_id FROM job_records WHERE appointment_id = ?").bind(appointmentId).first() : null;
  if (!sub && !job) throw new HttpError(404, appointmentId ? "This job hasn't been completed in Booma yet." : "Choose the report or job.");
  const since = new Date(Date.now() - 2 * 366 * 864e5).toISOString().slice(0, 10);
  const where = sub ? (sub.company_id ? "i.company_id = ?" : "i.customer_id = ?") : "i.customer_id IN (SELECT id FROM customers WHERE ghl_contact_id = ?)";
  const arg = sub ? (sub.company_id || sub.customer_id) : job.contact_id;
  const covering = sub
    ? "(COALESCE(i.submission_id, '') = ? OR EXISTS (SELECT 1 FROM invoice_links l WHERE l.invoice_id = i.id AND l.submission_id = ?))"
    : "(COALESCE(i.appointment_id, '') = ? OR EXISTS (SELECT 1 FROM invoice_links l WHERE l.invoice_id = i.id AND l.appointment_id = ? AND l.submission_id IS NULL))";
  const key = sub ? sub.id : job.appointment_id;
  const { results } = await env.DB.prepare(`SELECT i.id, i.invoice_number, i.issued_on, i.total, i.status, i.reference, i.contact_name FROM invoices i
      WHERE i.${LIVE.replace(/ AND archived_at/, " AND i.archived_at")} AND ${where} AND COALESCE(i.issued_on, substr(i.created_at, 1, 10)) >= ? AND NOT ${covering}
      ORDER BY COALESCE(i.issued_on, i.created_at) DESC LIMIT 60`).bind(arg, since, key, key).all();
  return { invoices: results.map((i) => ({ id: i.id, number: i.invoice_number || "", date: i.issued_on || "", total: i.total, status: i.status, reference: i.reference || "", name: i.contact_name || "" })),
    target: sub ? { submissionId: sub.id } : { appointmentId: job.appointment_id } };
}

async function addLinks(env, inv, b, user) {
  if (inv.status === "voided") throw new HttpError(409, "This invoice is voided, so nothing can be linked to it.");
  const subIds = [...new Set((Array.isArray(b.submissionIds) ? b.submissionIds : []).map(String))].slice(0, 100);
  const apptIds = [...new Set((Array.isArray(b.appointmentIds) ? b.appointmentIds : []).map(String))].slice(0, 100);
  if (!subIds.length && !apptIds.length) throw new HttpError(400, "Choose the reports or jobs to link.");
  const cust = inv.customer_id ? await env.DB.prepare("SELECT ghl_contact_id FROM customers WHERE id = ?").bind(inv.customer_id).first() : null;
  const stmts = [];
  for (const sid of subIds) {
    const s = await env.DB.prepare("SELECT id, customer_id, company_id, appointment_id, status FROM form_submissions WHERE id = ?").bind(sid).first();
    if (!s || s.status !== "submitted") throw new HttpError(400, "Only submitted reports can be linked to an invoice.");
    if (inv.company_id ? s.company_id !== inv.company_id : s.customer_id !== inv.customer_id) throw new HttpError(400, "That report is for someone else – it can't go on this invoice.");
    const dup = await env.DB.prepare("SELECT 1 AS x FROM invoice_links WHERE invoice_id = ? AND submission_id = ?").bind(inv.id, sid).first();
    if (!dup) stmts.push(env.DB.prepare("INSERT INTO invoice_links (invoice_id, submission_id, appointment_id, linked_by) VALUES (?, ?, ?, ?)").bind(inv.id, sid, s.appointment_id || null, user.id));
  }
  for (const aid of apptIds) {
    if (inv.company_id) throw new HttpError(400, "Link the company's reports – their jobs come with them.");
    const r = await env.DB.prepare("SELECT contact_id FROM job_records WHERE appointment_id = ?").bind(aid).first();
    if (!r || !cust || r.contact_id !== cust.ghl_contact_id) throw new HttpError(400, "That job belongs to another customer – it can't go on this invoice.");
    const dup = await env.DB.prepare("SELECT 1 AS x FROM invoice_links WHERE invoice_id = ? AND appointment_id = ? AND submission_id IS NULL").bind(inv.id, aid).first();
    if (!dup) stmts.push(env.DB.prepare("INSERT INTO invoice_links (invoice_id, appointment_id, linked_by) VALUES (?, ?, ?)").bind(inv.id, aid, user.id));
  }
  if (stmts.length) await env.DB.batch(stmts);
  await logEvent(env, { submissionId: null, userId: user.id, type: "invoice.linked", detail: { invoiceId: inv.id, invoiceNumber: inv.invoice_number, reports: subIds.length, jobs: apptIds.length } });
  return stmts.length;
}

export function registerCompanyBillingRoutes(router) {
  router.get("/api/company-work", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const rows = await companyWork(env);
    const ids = [...new Set(rows.map((r) => r.company_id))];
    const comps = ids.length ? (await env.DB.prepare(`SELECT id, name, email, report_email, abn FROM companies WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all()).results : [];
    const out = comps.map((c) => {
      const reports = rows.filter((r) => r.company_id === c.id).map(reportRow);
      return { id: c.id, name: c.name, abn: c.abn || "", email: c.email || c.report_email || "", count: reports.length, from: reports[0]?.date || "", to: reports[reports.length - 1]?.date || "", reports };
    }).sort((a, b) => a.name.localeCompare(b.name));
    return json({ success: true, companies: out, count: rows.length });
  });

  router.post("/api/companies/:id/invoice", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const lines = Array.isArray(b.lines) ? b.lines : [];
    if (!lines.length) throw new HttpError(400, "Tick the reports to put on the invoice.");
    const work = new Map((await companyWork(env, params.id)).map((r) => [r.id, r]));
    for (const l of lines) if (l.submissionId && !work.has(String(l.submissionId))) throw new HttpError(409, "One of those reports is already invoiced, marked “No invoice needed”, or isn't this company's. Refresh the list.");
    const inv = await createInvoice(env, {
      companyId: params.id, issuedOn: b.issuedOn, dueDate: b.dueDate, reference: text(b.reference, 100) || "Work completed " + [...new Set(lines.map((l) => work.get(String(l.submissionId))).filter(Boolean).map((r) => localDay(r.submitted_at).slice(0, 7)))].map((m) => new Date(m + "-01T00:00:00Z").toLocaleDateString("en-AU", { month: "short", year: "numeric", timeZone: "UTC" })).join(", "),
      lineItems: lines.map((l) => ({ description: text(l.description, 300), quantity: 1, unitPrice: Number(l.unitPrice), itemCode: l.itemCode })),
      linkSubmissions: lines.map((l) => l.submissionId).filter(Boolean)
    }, user);
    return json({ success: true, invoice: inv });
  });

  router.get("/api/invoice-link-options", async ({ env, url, user }) => {
    requireRole(user, "admin", "office");
    return json({ success: true, ...(await invoiceOptions(env, { submissionId: url.searchParams.get("submissionId") || null, appointmentId: url.searchParams.get("appointmentId") || null })) });
  });
  router.get("/api/invoices/:id/links", async ({ env, params, user, url }) => {
    requireRole(user, "admin", "office");
    const inv = await loadInvoiceRow(env, params.id);
    const company = inv.company_id ? await env.DB.prepare("SELECT id, name FROM companies WHERE id = ?").bind(inv.company_id).first() : null;
    return json({ success: true, links: await linksOf(env, inv.id), candidates: await candidates(env, inv, { all: url.searchParams.get("all") === "1" }), company });
  });
  router.post("/api/invoices/:id/links", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const inv = await loadInvoiceRow(env, params.id);
    const added = await addLinks(env, inv, await readJson(request), user);
    return json({ success: true, added, links: await linksOf(env, inv.id) });
  });
  router.delete("/api/invoice-links/:id", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    const l = await env.DB.prepare("SELECT * FROM invoice_links WHERE id = ?").bind(Number(params.id) || 0).first();
    if (!l) throw new HttpError(404, "Link not found.");
    await env.DB.prepare("DELETE FROM invoice_links WHERE id = ?").bind(l.id).run();
    await logEvent(env, { submissionId: l.submission_id, userId: user.id, type: "invoice.unlinked", detail: { invoiceId: l.invoice_id, appointmentId: l.appointment_id } });
    return json({ success: true });
  });

  router.get("/api/billing-state", async ({ env, url }) => {
    const sid = url.searchParams.get("submissionId") || null;
    let aid = url.searchParams.get("appointmentId") || null;
    const sub = sid ? await env.DB.prepare("SELECT id, appointment_id, company_id FROM form_submissions WHERE id = ?").bind(sid).first() : null;
    if (sub && !aid) aid = sub.appointment_id || null;
    const recSub = aid ? (await env.DB.prepare("SELECT submission_id FROM job_records WHERE appointment_id = ?").bind(aid).first())?.submission_id || null : null;
    const subIds = [sid, recSub].filter(Boolean);
    const q = (col, ids) => ids.length ? `${col} IN (${ids.map(() => "?").join(",")})` : "0";
    const cond = [q("submission_id", subIds), aid ? "appointment_id = ?" : "0"].join(" OR ");
    const args = [...subIds, ...(aid ? [aid] : [])];
    const own = (await env.DB.prepare(`SELECT id, invoice_number, status, total FROM invoices WHERE ${LIVE} AND (${cond})`).bind(...args).all()).results;
    const linked = (await env.DB.prepare(`SELECT i.id, i.invoice_number, i.status, i.total, l.id AS link_id FROM invoice_links l JOIN invoices i ON i.id = l.invoice_id
        WHERE i.${LIVE.replace(" AND archived_at", " AND i.archived_at")} AND (${cond.replace(/submission_id/g, "l.submission_id").replace(/appointment_id/g, "l.appointment_id")})`).bind(...args).all()).results;
    const w = await env.DB.prepare(`SELECT w.*, u.name AS by_name FROM invoice_waivers w LEFT JOIN users u ON u.id = w.created_by WHERE ${cond.replace(/submission_id/g, "w.submission_id").replace(/appointment_id/g, "w.appointment_id")} LIMIT 1`).bind(...args).first();
    let companyName = null;
    const compSub = sub?.company_id ? sub : subIds.length ? await env.DB.prepare(`SELECT company_id FROM form_submissions WHERE company_id IS NOT NULL AND (id IN (${subIds.map(() => "?").join(",")})${aid ? " OR appointment_id = ?" : ""}) LIMIT 1`).bind(...subIds, ...(aid ? [aid] : [])).first()
      : aid ? await env.DB.prepare("SELECT company_id FROM form_submissions WHERE company_id IS NOT NULL AND appointment_id = ? LIMIT 1").bind(aid).first() : null;
    if (compSub?.company_id) companyName = (await env.DB.prepare("SELECT name FROM companies WHERE id = ?").bind(compSub.company_id).first())?.name || null;
    const seen = new Set(), invoices = [];
    for (const i of [...own, ...linked]) if (!seen.has(i.id)) { seen.add(i.id); invoices.push({ id: i.id, number: i.invoice_number || "", status: i.status, total: i.total, linked: Boolean(i.link_id), linkId: i.link_id || null }); }
    return json({ success: true, invoices, waiver: w ? { id: w.id, reason: w.reason, reasonLabel: WAIVER_REASONS[w.reason] || w.reason, note: w.note || "", by: w.by_name || "", at: w.created_at } : null,
      company: companyName, reasons: WAIVER_REASONS });
  });

  router.post("/api/no-invoice", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const sid = b.submissionId ? String(b.submissionId) : null, aid = !sid && b.appointmentId ? String(b.appointmentId) : null;
    if (!sid && !aid) throw new HttpError(400, "Choose the report or job.");
    if (!WAIVER_REASONS[b.reason]) throw new HttpError(400, "Choose why no invoice is needed.");
    if (b.reason === "other" && !text(b.note, 300)) throw new HttpError(400, "Say why no invoice is needed.");
    if (sid && !(await env.DB.prepare("SELECT 1 AS x FROM form_submissions WHERE id = ? AND status = 'submitted'").bind(sid).first())) throw new HttpError(404, "Report not found.");
    if (aid && !(await env.DB.prepare("SELECT 1 AS x FROM job_records WHERE appointment_id = ?").bind(aid).first())) throw new HttpError(404, "Job not found.");
    const id = newId("niv");
    try {
      await env.DB.prepare("INSERT INTO invoice_waivers (id, submission_id, appointment_id, reason, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(id, sid, aid, b.reason, text(b.note, 300) || null, user.id, nowIso()).run();
    } catch (err) {
      if (/UNIQUE/i.test(String(err?.message))) throw new HttpError(409, "It's already marked “No invoice needed”.");
      throw err;
    }
    await logEvent(env, { submissionId: sid, userId: user.id, type: "invoice.not_needed", detail: { appointmentId: aid, reason: b.reason, note: text(b.note, 300) } });
    return json({ success: true, id });
  });
  router.delete("/api/no-invoice/:id", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    const w = await env.DB.prepare("SELECT * FROM invoice_waivers WHERE id = ?").bind(params.id).first();
    if (!w) throw new HttpError(404, "Not found.");
    await env.DB.prepare("DELETE FROM invoice_waivers WHERE id = ?").bind(w.id).run();
    await logEvent(env, { submissionId: w.submission_id, userId: user.id, type: "invoice.needed_again", detail: { appointmentId: w.appointment_id, reason: w.reason } });
    return json({ success: true });
  });
}
