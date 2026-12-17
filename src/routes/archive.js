/*
 * Archive reports, quotes and invoices done in error.
 * Archived items disappear from lists, timelines, money figures and the chemical register, their
 * customer links stop working, and they stay on record under each list's Archived tab.
 * Reports and quotes can be restored. Invoices already in Xero are voided there first (only if
 * unpaid); a voided invoice can't be restored.
 */
import { HttpError, json, readJson, nowIso } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { revokeLinks } from "../lib/links.js";
import { voidInvoice } from "../lib/xero.js";
import { logEvent } from "./forms.js";

const reason = (b) => (typeof b.reason === "string" ? b.reason.trim().slice(0, 300) : "") || null;

async function activeInvoices(env, where, ...args) {
  const { results } = await env.DB.prepare(`SELECT id, invoice_number, status FROM invoices WHERE ${where} AND status != 'voided' AND archived_at IS NULL`).bind(...args).all();
  return results;
}
const names = (rows) => rows.map((r) => r.invoice_number || "a draft invoice").join(", ");

export function registerArchiveRoutes(router) {
  // ----- reports -----
  router.post("/api/submissions/:id/archive", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const s = await env.DB.prepare("SELECT id, status, report_number, archived_at FROM form_submissions WHERE id = ?").bind(params.id).first();
    if (!s) throw new HttpError(404, "Report not found.");
    if (s.status === "draft" && !s.report_number) throw new HttpError(409, "This is a draft: delete it instead.");
    if (s.archived_at) return json({ success: true, already: true });
    const inv = await activeInvoices(env, "submission_id = ?", s.id);
    if (inv.length) throw new HttpError(409, `This report has invoice ${names(inv)}. Archive the invoice first.`);
    await env.DB.prepare("UPDATE form_submissions SET archived_at = ?, archived_by = ?, archive_reason = ? WHERE id = ?").bind(nowIso(), user.id, reason(await readJson(request)), s.id).run();
    await revokeLinks(env, "report", s.id);
    await logEvent(env, { submissionId: s.id, userId: user.id, type: "report.archived" });
    return json({ success: true });
  });
  router.post("/api/submissions/:id/unarchive", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    await env.DB.prepare("UPDATE form_submissions SET archived_at = NULL, archived_by = NULL, archive_reason = NULL WHERE id = ?").bind(params.id).run();
    await logEvent(env, { submissionId: params.id, userId: user.id, type: "report.restored" });
    return json({ success: true });
  });

  // ----- quotes -----
  router.post("/api/quotes/:id/archive", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const q = await env.DB.prepare("SELECT id, status, archived_at FROM quotes WHERE id = ?").bind(params.id).first();
    if (!q) throw new HttpError(404, "Quote not found.");
    if (q.status === "draft") throw new HttpError(409, "This is a draft: delete it instead.");
    const inv = await activeInvoices(env, "quote_id = ?", q.id);
    if (inv.length) throw new HttpError(409, `This quote has invoice ${names(inv)}. Archive the invoice first.`);
    await env.DB.prepare("UPDATE quotes SET archived_at = ?, archived_by = ?, archive_reason = ?, updated_at = ? WHERE id = ?").bind(nowIso(), user.id, reason(await readJson(request)), nowIso(), q.id).run();
    await revokeLinks(env, "quote", q.id);
    await logEvent(env, { submissionId: null, userId: user.id, type: "quote.archived", detail: { quoteId: q.id } });
    return json({ success: true });
  });
  router.post("/api/quotes/:id/unarchive", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    await env.DB.prepare("UPDATE quotes SET archived_at = NULL, archived_by = NULL, archive_reason = NULL WHERE id = ?").bind(params.id).run();
    return json({ success: true });
  });

  // ----- invoices -----
  router.post("/api/invoices/:id/archive", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const inv = await env.DB.prepare("SELECT * FROM invoices WHERE id = ?").bind(params.id).first();
    if (!inv) throw new HttpError(404, "Invoice not found.");
    if (inv.archived_at) return json({ success: true, already: true });
    if (inv.status === "paid" || (inv.status === "awaiting_payment" && Number(inv.amount_due) < Number(inv.total) - 0.005)) {
      throw new HttpError(409, "This invoice has a payment against it, so it can't be voided from Booma. Use a credit note in Xero instead.");
    }
    let voided = false;
    if (inv.xero_invoice_id && inv.status !== "voided") {
      try { await voidInvoice(env, inv.xero_invoice_id); voided = true; }
      catch (err) { throw new HttpError(502, "Xero didn't void the invoice, so nothing was changed. " + String(err?.message || err).replace(/^Xero: /, "")); }
    }
    await env.DB.prepare("UPDATE invoices SET status = 'voided', archived_at = ?, archived_by = ?, archive_reason = ? WHERE id = ?")
      .bind(nowIso(), user.id, reason(await readJson(request)), inv.id).run();
    // A final invoice for a quote: the quote goes back to accepted so it can be invoiced again.
    if (inv.quote_id) {
      await env.DB.prepare("UPDATE quotes SET status = 'accepted', final_invoice_id = NULL, updated_at = ? WHERE id = ? AND final_invoice_id = ?").bind(nowIso(), inv.quote_id, inv.id).run();
      await env.DB.prepare("UPDATE quotes SET deposit_invoice_id = NULL, updated_at = ? WHERE id = ? AND deposit_invoice_id = ?").bind(nowIso(), inv.quote_id, inv.id).run();
    }
    await logEvent(env, { submissionId: inv.submission_id, userId: user.id, type: "invoice.archived", detail: { invoiceNumber: inv.invoice_number, voidedInXero: voided } });
    return json({ success: true, voidedInXero: voided });
  });
}
