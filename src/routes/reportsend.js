/*
 * Update 119: reports that don't need sending to the customer (Michael, 16 Dec 2026: "if I have sent the report to Conquest and the
 * work was for Conquest I don't send it to the customer").
 *  - "No need to send" on a submitted report, with a reason: sent to the company the work was for (which one), sent another way
 *    (email, printed, their portal), the customer didn't want it, or other (with a note). The report leaves "Reports not sent to the
 *    customer" and the Home count. Undo puts it back.
 *  - Choosing "sent to the company" can also set the report as done for that company (Booma then bills the company, not the
 *    homeowner – Reports › Company work).
 *  - Reports sent from Booma to the customer, the company or a third party already count as sent (they log report.sent).
 */
import { HttpError, json, readJson, nowIso } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { logEvent } from "./forms.js";

export const SEND_WAIVER_REASONS = { company: "Sent to the company the work was for", other_way: "Sent another way", not_wanted: "Customer didn't want it", other: "Other" };
const text = (v, n) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

async function waiverOf(env, submissionId) {
  const w = await env.DB.prepare(`SELECT w.*, u.name AS by_name, c.name AS company_name FROM report_send_waivers w LEFT JOIN users u ON u.id = w.created_by
      LEFT JOIN companies c ON c.id = w.company_id WHERE w.submission_id = ?`).bind(submissionId).first();
  if (!w) return null;
  const label = w.reason === "company" && w.company_name ? "Sent to " + w.company_name : SEND_WAIVER_REASONS[w.reason] || w.reason;
  return { reason: w.reason, label, companyId: w.company_id || null, companyName: w.company_name || null, note: w.note || "", by: w.by_name || "", at: w.created_at };
}

// Update 121: "No quote needed" on a report that recommends treatment (e.g. the company the work was for prepares the quote).
export const QUOTE_WAIVER_REASONS = { company: "The company prepares the quote", declined: "Customer doesn't want a quote", quoted_elsewhere: "Quoted another way", other: "Other" };
async function quoteWaiverOf(env, submissionId) {
  const w = await env.DB.prepare("SELECT w.*, u.name AS by_name FROM quote_waivers w LEFT JOIN users u ON u.id = w.created_by WHERE w.submission_id = ?").bind(submissionId).first();
  return w ? { reason: w.reason, label: QUOTE_WAIVER_REASONS[w.reason] || w.reason, note: w.note || "", by: w.by_name || "", at: w.created_at } : null;
}

export function registerReportSendRoutes(router) {
  router.get("/api/submissions/:id/quote-waiver", async ({ env, params }) => {
    const sub = await env.DB.prepare("SELECT s.id, s.company_id, c.name AS company_name FROM form_submissions s LEFT JOIN companies c ON c.id = s.company_id WHERE s.id = ?").bind(params.id).first();
    if (!sub) throw new HttpError(404, "Report not found.");
    return json({ success: true, waiver: await quoteWaiverOf(env, sub.id), company: sub.company_id ? sub.company_name || "the company" : null,
      reasons: Object.entries(QUOTE_WAIVER_REASONS).map(([id, label]) => ({ id, label })) });
  });
  router.post("/api/submissions/:id/quote-waiver", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const sub = await env.DB.prepare("SELECT id, status FROM form_submissions WHERE id = ?").bind(params.id).first();
    if (!sub) throw new HttpError(404, "Report not found.");
    if (sub.status !== "submitted") throw new HttpError(400, "Submit the report first.");
    const b = await readJson(request), reason = String(b.reason || ""), note = text(b.note, 300);
    if (!QUOTE_WAIVER_REASONS[reason]) throw new HttpError(400, "Choose why no quote is needed.");
    if (reason === "other" && !note) throw new HttpError(400, "Say why no quote is needed (you chose Other).");
    await env.DB.prepare(`INSERT INTO quote_waivers (submission_id, reason, note, created_by, created_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(submission_id) DO UPDATE SET reason = excluded.reason, note = excluded.note, created_by = excluded.created_by, created_at = excluded.created_at`).bind(sub.id, reason, note || null, user.id, nowIso()).run();
    await logEvent(env, { submissionId: sub.id, userId: user.id, type: "report.no_quote", detail: { reason, note: note || undefined } });
    return json({ success: true, waiver: await quoteWaiverOf(env, sub.id) });
  });
  router.delete("/api/submissions/:id/quote-waiver", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    const res = await env.DB.prepare("DELETE FROM quote_waivers WHERE submission_id = ?").bind(params.id).run();
    if (!res.meta.changes) throw new HttpError(404, "That report wasn't marked “No quote needed”.");
    await logEvent(env, { submissionId: params.id, userId: user.id, type: "report.no_quote_undone" });
    return json({ success: true });
  });

  router.get("/api/submissions/:id/send-waiver", async ({ env, params }) => {
    const sub = await env.DB.prepare("SELECT id, company_id FROM form_submissions WHERE id = ?").bind(params.id).first();
    if (!sub) throw new HttpError(404, "Report not found.");
    const sent = await env.DB.prepare("SELECT created_at FROM job_events WHERE submission_id = ? AND type = 'report.sent' ORDER BY created_at DESC LIMIT 1").bind(sub.id).first();
    return json({ success: true, waiver: await waiverOf(env, sub.id), sentAt: sent ? sent.created_at : null, companyId: sub.company_id || null,
      reasons: Object.entries(SEND_WAIVER_REASONS).map(([id, label]) => ({ id, label })) });
  });

  router.post("/api/submissions/:id/send-waiver", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const sub = await env.DB.prepare("SELECT id, status, company_id FROM form_submissions WHERE id = ?").bind(params.id).first();
    if (!sub) throw new HttpError(404, "Report not found.");
    if (sub.status !== "submitted") throw new HttpError(400, "Submit the report first.");
    const b = await readJson(request);
    const reason = String(b.reason || "");
    if (!SEND_WAIVER_REASONS[reason]) throw new HttpError(400, "Choose why it doesn't need sending.");
    const note = text(b.note, 300);
    if (reason === "other" && !note) throw new HttpError(400, "Say why it doesn't need sending (you chose Other).");
    let companyId = null;
    if (reason === "company") {
      companyId = text(String(b.companyId || ""), 60);
      const c = companyId ? await env.DB.prepare("SELECT id, active FROM companies WHERE id = ?").bind(companyId).first() : null;
      if (!c) throw new HttpError(400, "Choose the company it was sent to (Settings › Companies).");
      if (b.billCompany && sub.company_id !== companyId) {
        // The work was the company's: bill them, not the homeowner (the same as ticking "This report is for another company").
        await env.DB.prepare("UPDATE form_submissions SET company_id = ?, updated_at = ? WHERE id = ?").bind(companyId, nowIso(), sub.id).run();
        await logEvent(env, { submissionId: sub.id, userId: user.id, type: "report.company", detail: { companyId, after: "submitted" } });
      }
    }
    await env.DB.prepare(`INSERT INTO report_send_waivers (submission_id, reason, company_id, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(submission_id) DO UPDATE SET reason = excluded.reason, company_id = excluded.company_id, note = excluded.note, created_by = excluded.created_by, created_at = excluded.created_at`)
      .bind(sub.id, reason, companyId, note || null, user.id, nowIso()).run();
    await logEvent(env, { submissionId: sub.id, userId: user.id, type: "report.no_send", detail: { reason, companyId, note: note || undefined } });
    return json({ success: true, waiver: await waiverOf(env, sub.id) });
  });

  router.delete("/api/submissions/:id/send-waiver", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    const res = await env.DB.prepare("DELETE FROM report_send_waivers WHERE submission_id = ?").bind(params.id).run();
    if (!res.meta.changes) throw new HttpError(404, "That report wasn't marked “No need to send”.");
    await logEvent(env, { submissionId: params.id, userId: user.id, type: "report.no_send_undone" });
    return json({ success: true });
  });
}
