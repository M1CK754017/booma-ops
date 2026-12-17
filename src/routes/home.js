/* The status-board home screen and the per-customer timeline. Read-only: everything links to its own record. */

import { sopsOutstandingTeam, sopsToSignCount } from "./sops.js";
import { hrToDoCount, licencesNeedingAttention } from "./hr.js";
import { leaveToApproveCount } from "./hr2.js";
import { backupWarning } from "./backups.js";
import { currentBrand } from "../lib/brand.js";
import { setupProgress } from "./setup.js";
import { uninvoicedCount, noReportCount } from "./jobs.js";
import { businessOf } from "./customers.js";
import { nurtureCounts } from "./contact.js";
import { scheduleRange } from "./schedule.js";
import { customerSites, siteShape } from "./sites.js";
import { HttpError, json, brisbaneToday } from "../lib/http.js";
import { ghlFetch } from "../lib/ghl.js";
import { REPORT_BILLED } from "../lib/billingstate.js";
import { companyWorkCount } from "./companybilling.js";
import { unreviewedChanges } from "./invoicechanges.js";
import { unmatchedReviewCount } from "./reviews.js"; // update 115
import { getTemplate } from "../forms/engine.js";
import { inboxCounts } from "../lib/inbox.js"; // update 122
import { workOrderCounts } from "../lib/workorders.js"; // update 126

const money = (n) => Math.round(Number(n || 0) * 100) / 100;
const text = (v) => (typeof v === "string" ? v.trim() : "");
const isManager = (user) => ["admin", "office"].includes(user.role);
const shortTitle = (key) => getTemplate(key)?.shortTitle || "Report";
const BRISBANE_OFFSET_MS = 10 * 60 * 60 * 1000;
const localDate = (iso) => { const ms = Date.parse(iso); return Number.isNaN(ms) ? "" : new Date(ms + BRISBANE_OFFSET_MS).toISOString().slice(0, 10); };

// HighLevel custom fields the booking dashboard already maintains on each contact.
const FIELD_LAST_SERVICE_TYPE = "kHYgRkCTUJmNcduIbwR1", FIELD_LAST_SERVICE_DATE = "enpyAG9cK55PA0WzVosu", FIELD_NEXT_SERVICE_DUE = "nm6RmCPWs95RxwULddZB";

/** SQL fragments shared by the home counts and the reports list filters. */
export const REPORT_FILTERS = {
  // Sent = to the customer, the company the work was for, or a third party (all log report.sent); update 119: or marked "No need to send".
  unsent: "s.archived_at IS NULL AND s.status = 'submitted' AND s.submitted_at >= ? AND NOT EXISTS (SELECT 1 FROM job_events e WHERE e.submission_id = s.id AND e.type = 'report.sent') AND NOT EXISTS (SELECT 1 FROM report_send_waivers rw WHERE rw.submission_id = s.id)",
  // Update 110: reports for a subcontract company are billed from Company work; linked or "No invoice needed" ones are done too.
  uninvoiced: "s.archived_at IS NULL AND s.status = 'submitted' AND s.submitted_at >= ? AND s.company_id IS NULL AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.submission_id = s.id AND i.status != 'voided') AND NOT " + REPORT_BILLED.replace(/\s+/g, " "),
  // Termite reports that recommend a treatment but have no quote yet.
  needsquote: "s.archived_at IS NULL AND s.status = 'submitted' AND s.submitted_at >= ? AND json_extract(s.data, '$.treatmentRecommended') = 'Yes' AND NOT EXISTS (SELECT 1 FROM quotes q WHERE q.submission_id = s.id) AND s.company_id IS NULL AND NOT EXISTS (SELECT 1 FROM quote_waivers qw WHERE qw.submission_id = s.id)" // update 121: company work and "No quote needed" don't count
};
export const sinceDays = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

/** Update 117: the home numbers, shared by the home screen and Barry (Chief of Staff). Read-only. */
export async function homeData(env, user) {
  const today = brisbaneToday(), month = today.slice(0, 7), since = sinceDays(30);
  const weekStart = new Date(Date.parse(today + "T00:00:00Z") - ((new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
  const one = (sql, ...args) => env.DB.prepare(sql).bind(...args).first();
  const [unsent, uninvoiced, draftReports, draftInvoices, overdue, thisWeek, amended, byTemplate, xero] = await Promise.all([
    one(`SELECT COUNT(*) AS n FROM form_submissions s WHERE ${REPORT_FILTERS.unsent}`, since),
    one(`SELECT COUNT(*) AS n FROM form_submissions s WHERE ${REPORT_FILTERS.uninvoiced}`, since),
    one("SELECT COUNT(*) AS n FROM form_submissions WHERE status = 'draft'" + (user.role === "technician" ? " AND technician_id = ?" : " AND ? IS NOT NULL"), user.id),
    one("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM invoice_drafts"),
    one("SELECT COUNT(*) AS n, COALESCE(SUM(amount_due), 0) AS total FROM invoices WHERE status = 'awaiting_payment' AND due_date < ?", today),
    // Brisbane's Monday midnight (submitted_at is UTC, so a report sent before 10am Monday still counts this week).
    one("SELECT COUNT(*) AS n FROM form_submissions WHERE status = 'submitted' AND archived_at IS NULL AND submitted_at >= ?", new Date(weekStart + "T00:00:00+10:00").toISOString()),
    one("SELECT COUNT(*) AS n FROM form_submissions WHERE revision > 0 AND substr(COALESCE(amended_at, ''), 1, 7) = ?", month),
    env.DB.prepare("SELECT template_key, COUNT(*) AS n FROM form_submissions WHERE status = 'submitted' AND archived_at IS NULL AND substr(submitted_at, 1, 7) = ? GROUP BY template_key").bind(month).all(),
    one("SELECT tenant_name FROM xero_connection WHERE id = 1")
  ]);
  const since90 = sinceDays(90);
  const jobsNotInvoiced = await uninvoicedCount(env).catch(() => 0);
  // Update 118: invoices sent 3+ days ago and never opened, and ones whose last text/email didn't get through.
  const [notViewed, undelivered] = await Promise.all([
    one("SELECT COUNT(*) AS n FROM invoices WHERE status = 'awaiting_payment' AND archived_at IS NULL AND sent_at IS NOT NULL AND sent_at < ? AND COALESCE(view_count, 0) = 0", sinceDays(3)).catch(() => ({ n: 0 })),
    one("SELECT COUNT(*) AS n FROM invoices WHERE status = 'awaiting_payment' AND archived_at IS NULL AND last_send_status IN ('failed', 'not_sent')").catch(() => ({ n: 0 }))
  ]);
  const companyWork = ["admin", "office"].includes(user.role) ? await companyWorkCount(env).catch(() => 0) : 0; // update 110
  const invoiceChanges = ["admin", "office"].includes(user.role) ? await unreviewedChanges(env).catch(() => 0) : 0; // update 113
  const reviewsToMatch = ["admin", "office"].includes(user.role) ? await unmatchedReviewCount(env).catch(() => 0) : 0; // update 115
  const inbox = user.role === "admin" ? await inboxCounts(env).catch(() => ({ leads: 0, waiting: 0 })) : { leads: 0, waiting: 0 }; // update 122
  const workOrders = user.role === "admin" || user.role === "office" ? await workOrderCounts(env).catch(() => ({ jobs: 0 })) : { jobs: 0 }; // update 126
  const jobsNoReport = await noReportCount(env).catch(() => 0);
  const paymentsNotInXero = (await one("SELECT COUNT(*) AS n FROM payments WHERE xero_status != 'recorded'").catch(() => ({ n: 0 })))?.n || 0;
  // Update 48: To do (open tasks) and recurring visits coming up in the next 14 days that aren't booked yet.
  const openTasks = (await one("SELECT COUNT(*) AS n FROM tasks WHERE status = 'open'").catch(() => ({ n: 0 })))?.n || 0;
  const visitsToBook = (await env.DB.prepare("SELECT COUNT(*) AS n FROM planned_visits WHERE status = 'planned' AND date <= ?").bind(new Date(Date.now() + 36e6 + 14 * 864e5).toISOString().slice(0, 10)).first().catch(() => ({ n: 0 })))?.n || 0;
  const [needsQuote, quoteRow, optionRows] = await Promise.all([
    one(`SELECT COUNT(*) AS n FROM form_submissions s WHERE ${REPORT_FILTERS.needsquote}`, since90),
    one(`SELECT COUNT(CASE WHEN status = 'draft' THEN 1 END) AS drafts,
                COUNT(CASE WHEN status = 'sent' AND valid_until >= ? THEN 1 END) AS open,
                COUNT(CASE WHEN status = 'accepted' AND booked_at IS NULL THEN 1 END) AS to_book,
                COUNT(CASE WHEN status = 'accepted' AND deposit_type != 'none' AND deposit_invoice_id IS NULL THEN 1 END) AS deposit_missing,
                COUNT(CASE WHEN sent_at IS NOT NULL AND substr(sent_at, 1, 7) = ? THEN 1 END) AS sent_month,
                COUNT(CASE WHEN status IN ('accepted','invoiced') AND substr(accepted_at, 1, 7) = ? THEN 1 END) AS accepted_month,
                COUNT(CASE WHEN status = 'declined' AND substr(declined_at, 1, 7) = ? THEN 1 END) AS declined_month,
                COALESCE(SUM(CASE WHEN status IN ('accepted','invoiced') AND substr(accepted_at, 1, 7) = ? THEN accepted_total END), 0) AS accepted_value
           FROM quotes WHERE archived_at IS NULL`, today, month, month, month, month),
    env.DB.prepare("SELECT options FROM quotes WHERE status = 'sent' AND valid_until >= ? AND archived_at IS NULL").bind(today).all()
  ]);
  // Open quote value: the cheapest option of each open quote, so the figure is never overstated.
  let openValue = 0;
  for (const r of optionRows.results) {
    try {
      const totals = JSON.parse(r.options).map((o) => (o.lineItems || []).reduce((t, l) => t + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0)).filter((t) => t > 0);
      if (totals.length) openValue += Math.min(...totals);
    } catch { /* ignore */ }
  }

  const out = {
    success: true, today, user: { name: user.name, role: user.role },
    attention: {
      unsentReports: unsent.n, uninvoicedReports: uninvoiced.n, draftReports: draftReports.n,
      draftInvoices: draftInvoices.n, draftInvoicesTotal: money(draftInvoices.total), overdueInvoices: overdue.n, overdueTotal: money(overdue.total), invoicesNotViewed: notViewed?.n || 0, invoicesUndelivered: undelivered?.n || 0,
      quotesToBook: quoteRow.to_book, depositsToInvoice: quoteRow.deposit_missing, reportsNeedingQuote: needsQuote.n, jobsNotInvoiced, jobsNoReport, paymentsNotInXero, openTasks, visitsToBook, companyWork, invoiceChanges, reviewsToMatch,
      emailLeads: inbox.leads, emailsWaiting: inbox.waiting, workOrderJobs: workOrders.jobs
    },
    quotes: { drafts: quoteRow.drafts, open: quoteRow.open, openValue: money(openValue), sentThisMonth: quoteRow.sent_month, acceptedThisMonth: quoteRow.accepted_month,
      declinedThisMonth: quoteRow.declined_month, acceptedValue: money(quoteRow.accepted_value) },
    forms: { thisWeek: thisWeek.n, drafts: draftReports.n, amendedThisMonth: amended.n, byTemplate: byTemplate.results.map((r) => ({ title: shortTitle(r.template_key), count: r.n })) },
    xeroConnected: Boolean(xero)
  };
  const linked = await one("SELECT ghl_user_id FROM users WHERE id = ?", user.id).catch(() => null);
  out.user.hasRun = Boolean(linked?.ghl_user_id);

  // Money is for the owner (admin) only.
  if (user.role === "admin") {
    // Money comes only from the sales invoices Booma created. It is "invoiced", not profit.
    const first = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 6, 1)).toISOString().slice(0, 7);
    const [rows, owing, paid, draftRows, acceptedRows] = await Promise.all([
      env.DB.prepare("SELECT substr(issued_on, 1, 7) AS m, SUM(total) AS total, COUNT(*) AS n FROM invoices WHERE status IN ('awaiting_payment','paid') AND substr(issued_on, 1, 7) >= ? GROUP BY m").bind(first).all(),
      one("SELECT COUNT(*) AS n, COALESCE(SUM(amount_due), 0) AS total FROM invoices WHERE status = 'awaiting_payment'"),
      one("SELECT COALESCE(SUM(total), 0) AS total FROM invoices WHERE status = 'paid' AND substr(issued_on, 1, 7) = ?", month),
      // Coming: draft invoices (by their issue date, or when last saved) and accepted quotes not yet invoiced (less any deposit invoiced).
      env.DB.prepare("SELECT substr(COALESCE(issued_on, updated_at), 1, 7) AS m, SUM(total) AS total, COUNT(*) AS n FROM invoice_drafts WHERE total > 0 GROUP BY m").all(),
      env.DB.prepare(`SELECT substr(q.accepted_at, 1, 7) AS m, SUM(q.accepted_total - COALESCE(d.total, 0)) AS total, COUNT(*) AS n
                        FROM quotes q LEFT JOIN invoices d ON d.id = q.deposit_invoice_id AND d.status != 'voided'
                       WHERE q.status = 'accepted' AND q.archived_at IS NULL GROUP BY m`).all()
    ]);
    const sumOf = (r) => r.results.reduce((t, x) => t + Number(x.total || 0), 0), countOf = (r) => r.results.reduce((t, x) => t + Number(x.n || 0), 0);
    const draftBy = Object.fromEntries(draftRows.results.map((r) => [r.m, Number(r.total || 0)]));
    const acceptedBy = Object.fromEntries(acceptedRows.results.map((r) => [r.m, Number(r.total || 0)]));
    const byMonth = Object.fromEntries(rows.results.map((r) => [r.m, r]));
    const months = [];
    for (let i = 5; i >= 0; i--) {
      const key = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 - i, 1)).toISOString().slice(0, 7);
      // Anything coming from earlier months is shown in this month's bar.
      const coming = i === 0
        ? Object.entries(draftBy).filter(([m]) => m <= key).reduce((t, [, v]) => t + v, 0) + Object.entries(acceptedBy).filter(([m]) => m <= key).reduce((t, [, v]) => t + v, 0)
        : 0;
      months.push({ month: key, total: money(byMonth[key]?.total), count: byMonth[key]?.n || 0, coming: money(coming) });
    }
    out.money = { invoicedThisMonth: months[5].total, invoicedLastMonth: months[4].total, invoicesThisMonth: months[5].count, paidThisMonth: money(paid.total),
      owing: money(owing.total), owingCount: owing.n, overdue: money(overdue.total), overdueCount: overdue.n, months,
      draftInvoices: money(sumOf(draftRows)), draftInvoicesCount: countOf(draftRows),
      acceptedToInvoice: money(sumOf(acceptedRows)), acceptedToInvoiceCount: countOf(acceptedRows),
      openQuotes: money(openValue), openQuotesCount: quoteRow.open };
  }
  // Update 69: a new business's copy shows how much of the first-run setup is left.
  if (currentBrand().setup === "pending" && user.role !== "technician") { const p = await setupProgress(env); out.setupLeft = p.left; out.setupTotal = p.total; }
  if (user.role !== "technician") out.sopsOutstanding = await sopsOutstandingTeam(env).catch(() => 0); // update 78: team signatures still to come
  if (user.role === "admin") out.backupWarning = await backupWarning(env).catch(() => null); // update 79
  if (user.role === "admin") out.socialToReview = (await env.DB.prepare("SELECT COUNT(*) AS n FROM social_media WHERE status IN ('new','ready')").first().catch(() => null))?.n || 0; // update 80
  out.sopsToSign = user.realUser ? 0 : await sopsToSignCount(env, user).catch(() => 0);
  out.hrToDo = await hrToDoCount(env, user).catch(() => 0); // update 82
  if (user.role === "admin") { const l = await licencesNeedingAttention(env, 30).catch(() => []); out.licencesExpired = l.filter((x) => x.status === "expired").length; out.licencesSoon = l.length - out.licencesExpired; out.leaveToApprove = await leaveToApproveCount(env); }
  return out;
}

export function registerHomeRoutes(router) {
  router.get("/api/home", async ({ env, user }) => json(await homeData(env, user)));

  // Update 87: numbers beside Socials and HR in the side bar (admin).
  router.get("/api/nav-counts", async ({ env, user }) => {
    if (user.role !== "admin") return json({ success: true, social: 0, hr: 0 });
    const social = (await env.DB.prepare("SELECT COUNT(*) AS n FROM social_media WHERE status IN ('new','ready')").first().catch(() => null))?.n || 0;
    const lic = await licencesNeedingAttention(env, 30).catch(() => []), leave = await leaveToApproveCount(env).catch(() => 0);
    const parts = [leave ? leave + " leave to approve" : "", lic.length ? lic.length + " licence" + (lic.length === 1 ? "" : "s") + " expired or expiring" : ""].filter(Boolean);
    return json({ success: true, social, hr: leave + lic.length, hrParts: parts });
  });

  // Customer nurture numbers. Separate, because checking bookings in HighLevel takes a moment.
  router.get("/api/home/nurture", async ({ env, user }) => {
    if (!isManager(user)) throw new HttpError(403, "Only admin and office staff can see this.");
    return json({ success: true, ...(await nurtureCounts(env)) });
  });

  // Today's run: the signed-in person's jobs for a day, with where each report is up to.
  router.get("/api/my-run", async ({ env, user, url }) => {
    const me = await env.DB.prepare("SELECT ghl_user_id FROM users WHERE id = ?").bind(user.id).first();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("date") || "") ? url.searchParams.get("date") : brisbaneToday();
    const sopsToSign = user.realUser ? 0 : await sopsToSignCount(env, user).catch(() => 0); // update 78: fresh each time the run opens
    if (!me?.ghl_user_id) return json({ success: true, date, linked: false, jobs: [], sopsToSign });
    const sr = await scheduleRange(env, date, date);
    const jobs = sr.jobs.filter((j) => j.technicianId === me.ghl_user_id && !j.cancelled);
    const ids = jobs.map((j) => j.id), contacts = [...new Set(jobs.map((j) => j.contactId).filter(Boolean))];
    const reports = new Map(), names = new Map();
    if (ids.length) {
      const { results } = await env.DB.prepare(
        `SELECT s.id, s.appointment_id, s.template_key, s.status, s.report_number,
                EXISTS (SELECT 1 FROM job_events e WHERE e.submission_id = s.id AND e.type = 'report.sent') AS sent
           FROM form_submissions s WHERE s.appointment_id IN (${ids.map(() => "?").join(",")}) AND s.status != 'void' AND s.archived_at IS NULL
          ORDER BY s.updated_at DESC`
      ).bind(...ids).all();
      for (const r of results) if (!reports.has(r.appointment_id)) reports.set(r.appointment_id, r);
    }
    if (contacts.length) {
      const { results } = await env.DB.prepare(`SELECT ghl_contact_id, name FROM customers WHERE ghl_contact_id IN (${contacts.map(() => "?").join(",")})`).bind(...contacts).all();
      for (const r of results) names.set(r.ghl_contact_id, r.name);
    }
    const details = await runDetails(env, jobs).catch((err) => { console.error("Run details failed", String(err?.message || err)); return new Map(); });
    const out = jobs.map((j) => {
      const r = reports.get(j.id);
      const customer = names.get(j.contactId) || (details.get(j.id) || {}).ghlName || "";
      // "General pest – Jasmin Spletter" → "General pest"
      let service = j.title;
      if (customer) service = service.replace(new RegExp("\\s*[-–·:]\\s*" + customer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*$", "i"), "").trim() || j.title;
      return {
        id: j.id, jobNumber: j.jobNumber || "", date: j.date, start: j.start, startMs: j.startMs, title: j.title, service, customer, contactId: j.contactId, address: j.address,
        frequency: j.frequency || null, completed: Boolean(j.completed),
        templateKey: /termite/i.test(j.title) ? "termite-inspection-report" : /commercial|body corp|strata|unit/i.test(j.title) ? "commercial-pest-service-report" : "pest-service-report",
        report: r ? { id: r.id, status: r.status, number: r.report_number, sent: Boolean(r.sent), templateKey: r.template_key } : null,
        // Update 77: everything the technician's job screen shows.
        end: j.end || "", confirmed: /confirmed|showed/i.test(j.status || ""), status: j.status || "", notes: j.notes || "",
        seriesIndex: j.seriesId ? j.seriesIndex : null, seriesCount: j.seriesId ? j.seriesCount : null,
        ...(details.get(j.id) || {})
      };
    });
    return json({ success: true, date, linked: true, jobs: out, sopsToSign });
  });

  // Customers Booma already knows (anyone who has had a report or invoice), most recent first.
  router.get("/api/customer-page", async ({ env }) => {
    const { results } = await env.DB.prepare(
      `SELECT c.id, c.name, c.address, c.phone,
              (SELECT COUNT(*) FROM form_submissions s WHERE s.customer_id = c.id AND s.status = 'submitted') AS reports,
              (SELECT COUNT(*) FROM invoices i WHERE i.customer_id = c.id AND i.status IN ('awaiting_payment','paid')) AS invoices
         FROM customers c ORDER BY c.updated_at DESC LIMIT 30`
    ).all();
    return json({ success: true, customers: results });
  });

  router.get("/api/customer-page/:id", async ({ env, params }) => {
    const customer = await env.DB.prepare("SELECT id, name, phone, email, address, ghl_contact_id, created_at, site_notes, site_notes_updated_at, is_builder, kind, abn, contact_person, contact_role, accounts_email, postal_address, review_asked_at, review_left_at FROM customers WHERE id = ?").bind(params.id).first();
    if (!customer) throw new HttpError(404, "Customer not found.");
    customer.business = businessOf(customer); delete customer.postal_address;   // update 62
    const today = brisbaneToday();

    const quotes = (await env.DB.prepare("SELECT * FROM quotes WHERE customer_id = ? AND archived_at IS NULL ORDER BY created_at DESC LIMIT 200").bind(customer.id).all()).results;
    const [subs, invoices, drafts] = await Promise.all([
      env.DB.prepare(
        `SELECT s.id, s.template_key, s.status, s.report_number, s.revision, s.submitted_at, s.updated_at, s.appointment_id, u.name AS technician,
                (SELECT e.detail FROM job_events e WHERE e.submission_id = s.id AND e.type = 'report.sent' ORDER BY e.created_at DESC LIMIT 1) AS sent_detail,
                (SELECT e.created_at FROM job_events e WHERE e.submission_id = s.id AND e.type = 'report.sent' ORDER BY e.created_at DESC LIMIT 1) AS sent_at
           FROM form_submissions s JOIN users u ON u.id = s.technician_id WHERE s.customer_id = ? AND s.status != 'void' AND s.archived_at IS NULL ORDER BY COALESCE(s.submitted_at, s.updated_at) DESC LIMIT 200`
      ).bind(customer.id).all(),
      env.DB.prepare("SELECT * FROM invoices WHERE customer_id = ? AND status != 'pending' AND archived_at IS NULL ORDER BY created_at DESC LIMIT 200").bind(customer.id).all(),
      env.DB.prepare("SELECT d.* FROM invoice_drafts d LEFT JOIN form_submissions s ON s.id = d.submission_id WHERE d.customer_id = ? OR s.customer_id = ?").bind(customer.id, customer.id).all()
    ]);

    const entries = [];
    const method = (detail) => { try { const m = JSON.parse(detail || "{}").method; return m === "sms" ? "SMS" : m === "email" ? "email" : ""; } catch { return ""; } };
    for (const s of subs.results) {
      const name = shortTitle(s.template_key) + (s.report_number ? " " + s.report_number : "");
      if (s.status === "draft") {
        entries.push({ type: "report", date: s.updated_at, title: (s.report_number ? "Amending " : "Draft ") + name, status: "Draft", tone: "warn",
          detail: s.technician, link: "#/edit/" + s.id, linkLabel: "Continue report" });
        continue;
      }
      entries.push({ type: "report", date: s.submitted_at, title: name, status: s.sent_at ? "Sent" : "Not sent", tone: s.sent_at ? "ok" : "warn",
        detail: s.technician + (s.revision ? " · amended" : ""), link: "#/done/" + s.id, linkLabel: "Open report" });
      if (s.sent_at) entries.push({ type: "message", date: s.sent_at, title: name + " sent to customer", status: "", tone: "",
        detail: method(s.sent_detail) ? "By " + method(s.sent_detail) : "", link: "#/done/" + s.id, linkLabel: "Open report" });
    }
    let paidTotal = 0, owing = 0;
    for (const i of invoices.results) {
      const overdue = i.status === "awaiting_payment" && i.due_date < today;
      if (i.status === "paid") paidTotal += i.total;
      if (i.status === "awaiting_payment") owing += i.amount_due;
      const label = "Invoice " + (i.invoice_number || "") + " · $" + Number(i.total).toFixed(2);
      entries.push({ type: "invoice", date: i.created_at, title: label,
        status: i.status === "paid" ? "Paid" : i.status === "voided" ? "Voided" : i.paid_on_site_method ? "Paid on site" : overdue ? "Overdue" : "Awaiting payment",
        tone: i.status === "paid" || i.paid_on_site_method ? "ok" : overdue ? "danger" : "warn",
        detail: "Due " + i.due_date.split("-").reverse().join("/") + (i.reference ? " · " + i.reference : ""), link: "#/invoice/" + i.id, linkLabel: "Open invoice" });
      if (i.sent_at) entries.push({ type: "message", date: i.sent_at, title: "Invoice " + (i.invoice_number || "") + " sent to customer", status: "", tone: "", detail: "", link: "#/invoice/" + i.id, linkLabel: "Open invoice" });
    }
    for (const d of drafts.results) {
      entries.push({ type: "invoice", date: d.updated_at, title: "Draft invoice · $" + Number(d.total).toFixed(2), status: "Draft", tone: "warn", detail: "Not in Xero yet",
        link: d.submission_id ? "#/invoice/new/" + d.submission_id : "#/invoice/draft/" + d.id, linkLabel: "Continue invoice" });
    }

    for (const q of quotes) {
      const expired = q.status === "sent" && q.valid_until < today;
      const label = q.status === "draft" ? "Draft" : expired ? "Expired" : { sent: "Sent", accepted: "Accepted", declined: "Declined", invoiced: "Invoiced" }[q.status];
      entries.push({ type: "quote", date: q.accepted_at || q.declined_at || q.sent_at || q.created_at,
        title: "Quote " + (q.quote_number || "") + (q.accepted_total ? " · $" + Number(q.accepted_total).toFixed(2) : "") + (q.title ? " · " + q.title : ""),
        status: label, tone: q.status === "accepted" || q.status === "invoiced" ? "ok" : q.status === "declined" || expired ? "danger" : "warn",
        detail: q.status === "accepted" || q.status === "invoiced" ? "Accepted " + (q.accepted_via === "online" ? "online" : "by phone/in person") : q.status === "sent" ? "Valid until " + q.valid_until.split("-").reverse().join("/") : "",
        link: "#/quote/" + q.id, linkLabel: "Open quote" });
    }

    // Jobs and service dates live in HighLevel. If it can't be reached the rest of the page still loads.
    const glance = { lifetimePaid: money(paidTotal), owing: money(owing), lastServiceType: "", lastServiceDate: "", nextServiceDue: "", nextGeneralDue: "", nextTermiteDue: "", tags: [] };
    if (customer.ghl_contact_id) {
      // Next due for each kind of service, from the latest completed job of that kind.
      const { results: dueRows } = await env.DB.prepare(
        `SELECT service_type, next_due FROM job_records WHERE contact_id = ? AND completed_at IS NOT NULL AND next_due IS NOT NULL ORDER BY completed_at DESC LIMIT 50`
      ).bind(customer.ghl_contact_id).all();
      const t = dueRows.find((r) => /termite/i.test(r.service_type || "")), g = dueRows.find((r) => !/termite/i.test(r.service_type || ""));
      if (t) glance.nextTermiteDue = t.next_due;
      if (g) glance.nextGeneralDue = g.next_due;
    }
    if (customer.created_at) entries.push({ type: "customer", date: customer.created_at, title: "Customer added", status: "", tone: "",
      detail: customer.ghl_contact_id ? "Linked to HighLevel" : "", link: "", linkLabel: "" });
    let jobsUnavailable = false;
    if (customer.ghl_contact_id) {
      const [contact, appts] = await Promise.allSettled([
        ghlFetch(env, "/contacts/" + encodeURIComponent(customer.ghl_contact_id)),
        ghlFetch(env, "/contacts/" + encodeURIComponent(customer.ghl_contact_id) + "/appointments")
      ]);
      if (contact.status === "fulfilled") {
        const c = contact.value.contact || contact.value;
        const field = (id) => { const f = (c.customFields || []).find((x) => x.id === id); return f ? text(String(f.value ?? f.fieldValue ?? "")) : ""; };
        glance.lastServiceType = field(FIELD_LAST_SERVICE_TYPE); glance.lastServiceDate = field(FIELD_LAST_SERVICE_DATE); glance.nextServiceDue = field(FIELD_NEXT_SERVICE_DUE);
        glance.tags = Array.isArray(c.tags) ? c.tags.slice(0, 12) : [];
      }
      if (appts.status === "fulfilled") {
        // Paperwork for each job: reports and invoices linked to it (directly or through the completed job's report).
        const { results: recs } = await env.DB.prepare("SELECT appointment_id, submission_id FROM job_records WHERE contact_id = ?").bind(customer.ghl_contact_id).all();
        const subToAppt = new Map(recs.filter((r) => r.submission_id).map((r) => [r.submission_id, r.appointment_id]));
        const paper = new Map(), add = (appt, label) => { if (!appt) return; if (!paper.has(appt)) paper.set(appt, []); if (!paper.get(appt).includes(label)) paper.get(appt).push(label); };
        for (const s of subs.results) if (s.status === "submitted" && s.report_number) add(s.appointment_id || subToAppt.get(s.id), "Report " + s.report_number);
        for (const i of invoices.results) if (i.status !== "voided") add(i.appointment_id || subToAppt.get(i.submission_id), "Invoice " + (i.invoice_number || "") + (i.status === "paid" ? " (paid)" : " (unpaid)"));
        for (const e of appts.value.events || appts.value.appointments || []) {
          if (!e || !e.id || e.deleted) continue;
          const startIso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(String(e.startTime)) ? e.startTime : String(e.startTime || "").replace(" ", "T") + "+10:00";
          const date = localDate(startIso);
          if (!date) continue;
          const status = text(e.appointmentStatus || e.appoinmentStatus || e.status).toLowerCase() || "confirmed";
          const upcoming = Date.parse(startIso) > Date.now();
          const label = { showed: "Completed", cancelled: "Cancelled", noshow: "No show", invalid: "Cancelled" }[status] || (upcoming ? "Booked" : "Confirmed");
          entries.push({ type: "job", date: new Date(Date.parse(startIso)).toISOString(), title: (upcoming ? "Job booked · " : "Job · ") + (text(e.title) || "Appointment"),
            status: label, tone: status === "showed" ? "ok" : /cancel|invalid|noshow/.test(status) ? "danger" : upcoming ? "" : "warn",
            detail: [text(e.address), (paper.get(e.id) || []).join(" · ")].filter(Boolean).join(" — "), link: "#/schedule/day/" + date, linkLabel: "Open job" });
        }
      } else jobsUnavailable = true;
    }

    entries.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    // Update 48: planned visits (recurring, not booked yet) and reminders sent.
    try {
      const { results: pv } = await env.DB.prepare("SELECT id, title, date, start_time, confirm_response FROM planned_visits WHERE customer_id = ? AND status = 'planned' ORDER BY date LIMIT 60").bind(customer.id).all();
      for (const v of pv) entries.push({ type: "job", date: new Date(Date.parse(v.date + "T" + (v.start_time || "08:00") + ":00+10:00")).toISOString(), title: "Planned visit · " + v.title, status: "Planned", tone: "",
        detail: "Not booked yet" + (v.confirm_response === "works" ? " · customer says the date works" : v.confirm_response === "call" ? " · customer asked for a call" : ""),
        link: "#/schedule/day/" + v.date, linkLabel: "Open in schedule" });
      const { results: rl } = await env.DB.prepare(`SELECT l.status, l.detail, l.sent_at, l.action, r.name FROM reminder_log l LEFT JOIN reminder_rules r ON r.id = l.rule_id
        WHERE l.customer_id = ? AND l.status IN ('sent','failed') AND l.action != 'task' ORDER BY l.sent_at DESC LIMIT 60`).bind(customer.id).all();
      for (const l of rl) entries.push({ type: "message", date: l.sent_at, title: "Reminder: " + (l.name || "reminder"), status: l.status === "failed" ? "Failed" : "", tone: l.status === "failed" ? "danger" : "",
        detail: l.detail || "", link: "", linkLabel: "" });
    } catch (err) { console.error("Planned/reminders on customer page failed", String(err?.message || err)); }
    entries.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const counts = { all: entries.length, job: 0, quote: 0, report: 0, invoice: 0, message: 0, customer: 0 };
    for (const e of entries) counts[e.type]++;
    const sites = (await customerSites(env, customer.id)).map(siteShape);
    return json({ success: true, customer, glance, entries, counts, jobsUnavailable, sites });
  });
}

/**
 * Update 77: the details for the technician's job screen, for a day's jobs at once: the customer (phone, type), the job's
 * site (name, site contact, access/site notes), the last report for the customer (date, technician, service, products used,
 * the technician's comments), pre-service advice for the job, and what the customer owes. Site notes are staff-only.
 */
async function runDetails(env, jobs) {
  const out = new Map();
  const contacts = [...new Set(jobs.map((j) => j.contactId).filter(Boolean))];
  if (!contacts.length) return out;
  const q = (n) => Array(n).fill("?").join(",");
  const custs = (await env.DB.prepare(`SELECT id, name, phone, kind, contact_person, contact_role, site_notes, site_notes_updated_at, ghl_contact_id FROM customers WHERE ghl_contact_id IN (${q(contacts.length)})`).bind(...contacts).all()).results;
  const byContact = new Map(custs.map((c) => [c.ghl_contact_id, c]));
  const custIds = custs.map((c) => c.id), ids = jobs.map((j) => j.id);
  const recs = new Map((await env.DB.prepare(`SELECT appointment_id, site_id FROM job_records WHERE appointment_id IN (${q(ids.length)})`).bind(...ids).all()).results.map((r) => [r.appointment_id, r]));
  const sites = custIds.length ? (await env.DB.prepare(`SELECT * FROM customer_sites WHERE customer_id IN (${q(custIds.length)}) AND active = 1`).bind(...custIds).all()).results : [];
  const advice = (await env.DB.prepare(`SELECT appointment_id, status, sent_at, ack_at, opened_at FROM service_advice WHERE appointment_id IN (${q(ids.length)}) AND status != 'void' ORDER BY created_at`).bind(...ids).all()).results;
  const adviceBy = new Map(advice.map((a) => [a.appointment_id, a]));
  const today = brisbaneToday();
  const owing = custIds.length ? (await env.DB.prepare(`SELECT customer_id, invoice_number, amount_due, due_date FROM invoices
      WHERE customer_id IN (${q(custIds.length)}) AND status = 'awaiting_payment' AND archived_at IS NULL ORDER BY due_date`).bind(...custIds).all()).results : [];
  const lastBy = new Map();
  for (const cid of custIds) {
    const r = await env.DB.prepare(`SELECT s.id, s.template_key, s.report_number, s.submitted_at, s.appointment_id, s.data, u.name AS technician
        FROM form_submissions s LEFT JOIN users u ON u.id = s.technician_id
        WHERE s.customer_id = ? AND s.status = 'submitted' AND s.archived_at IS NULL ORDER BY s.submitted_at DESC LIMIT 3`).bind(cid).all();
    lastBy.set(cid, r.results);
  }
  // Customers not in Booma yet (only in HighLevel): read their name and phone from HighLevel, a few at most.
  const missing = contacts.filter((id) => !byContact.has(id)).slice(0, 12);
  const ghl = new Map();
  await Promise.all(missing.map(async (id) => {
    try {
      const r = await ghlFetch(env, "/contacts/" + encodeURIComponent(id));
      const k = r.contact || r;
      ghl.set(id, { name: [k.firstName, k.lastName].filter(Boolean).join(" ") || k.contactName || k.name || k.companyName || "", phone: k.phone || "", business: k.companyName || "" });
    } catch (err) { /* the job screen still shows the rest */ }
  }));
  for (const j of jobs) {
    const c = byContact.get(j.contactId);
    if (!c) {
      const g = ghl.get(j.contactId);
      if (g) out.set(j.id, { ghlName: g.name, phone: g.phone, customerKind: g.business ? "Business" : "", siteNotes: "", lastVisit: null, advice: null, owing: null, site: null });
      continue;
    }
    const rec = recs.get(j.id), mine = sites.filter((x) => x.customer_id === c.id);
    const site = (rec && rec.site_id && mine.find((x) => x.id === rec.site_id)) || (mine.length === 1 ? mine[0] : mine.find((x) => x.is_primary)) || null;
    const notes = (site && site.notes) || c.site_notes || "";
    const last = (lastBy.get(c.id) || []).find((x) => x.appointment_id !== j.id) || null;
    let lastVisit = null;
    if (last) {
      let data = {}; try { data = JSON.parse(last.data || "{}"); } catch {}
      const prods = (await env.DB.prepare("SELECT DISTINCT product_name FROM chemical_applications WHERE submission_id = ?").bind(last.id).all()).results.map((p) => p.product_name).filter(Boolean);
      const comments = String(data.technicianComments || data.comments || data.summary || "").replace(/\s+/g, " ").trim();
      const svc = Array.isArray(data.serviceType) ? data.serviceType.join(", ") : String(data.serviceType || "");
      lastVisit = { id: last.id, date: String(last.submitted_at || "").slice(0, 10), technician: last.technician || "", report: shortTitle(last.template_key), number: last.report_number || "",
        service: svc, pests: Array.isArray(data.targetPests) ? data.targetPests.join(", ") : "", products: prods.slice(0, 6), comments: comments.length > 240 ? comments.slice(0, 237) + "…" : comments };
    }
    const mineOwing = owing.filter((i) => i.customer_id === c.id), overdue = mineOwing.filter((i) => i.due_date && i.due_date < today);
    const a = adviceBy.get(j.id);
    out.set(j.id, {
      customerId: c.id, phone: c.phone || "", customerKind: c.kind === "business" ? "Business" : "Residential",
      contactPerson: c.kind === "business" ? [c.contact_person, c.contact_role].filter(Boolean).join(", ") : "",
      site: site ? { name: site.name || "", primary: Boolean(site.is_primary), contactName: site.contact_name || "", contactRole: site.contact_role || "", contactPhone: site.contact_phone || "" } : null,
      siteNotes: notes, siteNotesUpdated: String((site && site.notes ? site.notes_updated_at : c.site_notes_updated_at) || "").slice(0, 10),
      lastVisit,
      advice: a ? { status: a.status, sentAt: String(a.sent_at || "").slice(0, 10), ackAt: String(a.ack_at || "").slice(0, 10), opened: Boolean(a.opened_at) } : null,
      owing: mineOwing.length ? { total: Math.round(mineOwing.reduce((t, i) => t + i.amount_due, 0) * 100) / 100, invoices: mineOwing.length, overdue: overdue.length,
        oldest: overdue[0] ? { number: overdue[0].invoice_number || "", daysOverdue: Math.round((Date.parse(today) - Date.parse(overdue[0].due_date)) / 864e5) } : null } : null
    });
  }
  return out;
}
