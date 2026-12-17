/*
 * Update 118: invoice tracking.
 *
 * - The link in every invoice SMS/email is Booma's own invoice page (/p/<code>: the invoice, "Pay by card" through Stripe,
 *   and the tax invoice PDF). Xero's online invoice is only used when Stripe card payments aren't set up.
 * - Every send (first send, reminder, pay link) is logged with HighLevel's message id; its delivery status is checked
 *   later (hourly, and when someone opens the invoice in Booma).
 * - Every time the customer opens the invoice page it's recorded (by a small script on the page, so link-preview robots
 *   and email security scanners, which don't run scripts, aren't counted). Signed-in Booma staff aren't counted either.
 */
import { newId, nowIso } from "./http.js";
import { ghlFetch } from "./ghl.js";
import { publicOrigin } from "./links.js";
import { stripeConfigured } from "./stripe.js";
import { getOnlineInvoiceUrl, markInvoiceSent } from "./xero.js";
import { payCode, payable } from "../routes/payments.js";

const FINAL = ["delivered", "read", "opened", "clicked", "failed", "not_sent"];
const STATUS_RANK = { sent: 1, delivered: 2, opened: 3, read: 3, clicked: 4 };

/** The link that goes in an invoice message: Booma's invoice page when card payments are on, else Xero's online invoice. */
export async function invoiceLink(env, inv, { origin, userId } = {}) {
  const base = env.PUBLIC_BASE_URL || origin;
  if (base && stripeConfigured(env) && payable(inv)) {
    return { link: publicOrigin(env, base) + "/p/" + await payCode(env, inv, userId || null), kind: "booma" };
  }
  let link = inv.online_url;
  if (!link && inv.xero_invoice_id) {
    link = await getOnlineInvoiceUrl(env, inv.xero_invoice_id);
    if (link) await env.DB.prepare("UPDATE invoices SET online_url = ? WHERE id = ?").bind(link, inv.id).run();
  }
  return { link: link || null, kind: link ? "xero" : null };
}

/** Xero's PDF of the invoice, as a public address HighLevel downloads and attaches to the email (the same file as the
 *  "Download your tax invoice" link on the invoice page). Empty when the invoice isn't in Xero. */
export async function invoicePdfAttachment(env, inv, { origin, userId } = {}) {
  const base = env.PUBLIC_BASE_URL || origin;
  if (!base || !inv.xero_invoice_id || inv.archived_at) return [];
  const name = encodeURIComponent((inv.invoice_number || "Invoice").replace(/[^A-Za-z0-9-]/g, "")) + ".pdf";
  return [`${publicOrigin(env, base)}/p/${await payCode(env, inv, userId || null)}/invoice/${name}`];
}

/** Logs one invoice message. `result` is HighLevel's reply to sending it; `error` if sending failed. */
export async function logInvoiceSend(env, { invoiceId, kind, method, linkKind, userId, result, error }) {
  const id = newId("isd"), at = nowIso();
  const msgId = result?.messageId || result?.emailMessageId || result?.message?.id || null;
  const status = error ? "not_sent" : "sent";
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO invoice_sends (id, invoice_id, kind, method, link_kind, sent_at, sent_by, ghl_message_id, status, status_at, error)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, invoiceId, kind, method, linkKind || null, at, userId || null, msgId, status, at, error ? String(error).slice(0, 300) : null),
    env.DB.prepare("UPDATE invoices SET last_send_status = ?, last_send_method = ? WHERE id = ?").bind(status, method, invoiceId)
  ]);
  return id;
}

/** Ticks "Sent" on the invoice in Xero (once). Never stops a send if Xero is unavailable. */
export async function markSentInXero(env, inv) {
  if (!inv?.xero_invoice_id || inv.xero_marked_sent_at) return;
  try {
    await markInvoiceSent(env, inv.xero_invoice_id);
    await env.DB.prepare("UPDATE invoices SET xero_marked_sent_at = ? WHERE id = ?").bind(nowIso(), inv.id).run();
  } catch (err) { console.error("Marking the invoice sent in Xero failed", String(err?.message || err)); }
}

/** HighLevel's word for a message's state → Booma's. */
export function mapStatus(s) {
  const v = String(s || "").toLowerCase();
  if (["failed", "undelivered", "bounced", "rejected", "error"].includes(v)) return "failed";
  if (["delivered", "read", "opened", "clicked"].includes(v)) return v;
  if (["sent", "pending", "scheduled", "queued", "accepted", "connected"].includes(v)) return "sent";
  return null;
}

/** Asks HighLevel how recent invoice messages got on. Checks each message at most 12 times over 3 days. */
export async function checkSendStatuses(env, { invoiceId = null, limit = 30 } = {}) {
  const since = new Date(Date.now() - 3 * 864e5).toISOString();
  const rows = (await env.DB.prepare(
    `SELECT * FROM invoice_sends WHERE ghl_message_id IS NOT NULL AND status NOT IN ('${FINAL.join("','")}') AND sent_at > ? AND status_checks < 12
       ${invoiceId ? "AND invoice_id = ?" : ""} ORDER BY sent_at DESC LIMIT ?`
  ).bind(...(invoiceId ? [since, invoiceId, limit] : [since, limit])).all()).results;
  let changed = 0;
  for (const r of rows) {
    let status = null;
    try {
      const d = await ghlFetch(env, "/conversations/messages/" + encodeURIComponent(r.ghl_message_id), { version: "2021-04-15" });
      const m = d?.message || d || {};
      status = mapStatus(m.status || m.meta?.email?.status || m.meta?.status);
    } catch (err) { console.error("HighLevel message status check failed", String(err?.message || err)); }
    const stmts = [env.DB.prepare("UPDATE invoice_sends SET status_checks = status_checks + 1 WHERE id = ?").bind(r.id)];
    if (status && status !== r.status && (status === "failed" || (STATUS_RANK[status] || 0) > (STATUS_RANK[r.status] || 0))) {
      stmts.push(env.DB.prepare("UPDATE invoice_sends SET status = ?, status_at = ? WHERE id = ?").bind(status, nowIso(), r.id));
      // The invoice shows the state of its latest message.
      stmts.push(env.DB.prepare(`UPDATE invoices SET last_send_status = ? WHERE id = ? AND (SELECT id FROM invoice_sends WHERE invoice_id = ? ORDER BY sent_at DESC LIMIT 1) = ?`)
        .bind(status, r.invoice_id, r.invoice_id, r.id));
      changed++;
    }
    await env.DB.batch(stmts);
  }
  return { checked: rows.length, changed };
}

/** A rough, non-identifying description of the device ("iPhone", "Android phone", "Windows computer"…). */
export function deviceFrom(ua) {
  const s = String(ua || "");
  if (/iPhone/i.test(s)) return "iPhone";
  if (/iPad/i.test(s)) return "iPad";
  if (/Android/i.test(s)) return /Mobile/i.test(s) ? "Android phone" : "Android tablet";
  if (/Windows/i.test(s)) return "Windows computer";
  if (/Macintosh|Mac OS X/i.test(s)) return "Mac";
  if (/CrOS/i.test(s)) return "Chromebook";
  return "Other device";
}

/** Records the customer opening the invoice page, starting a card payment, or opening the PDF. */
export async function recordInvoiceView(env, { invoiceId, code, kind, ua }) {
  const at = nowIso();
  const stmts = [env.DB.prepare("INSERT INTO invoice_views (invoice_id, code, kind, at, device) VALUES (?, ?, ?, ?, ?)").bind(invoiceId, code || null, kind, at, deviceFrom(ua))];
  if (kind === "page") stmts.push(env.DB.prepare("UPDATE invoices SET view_count = view_count + 1, first_viewed_at = COALESCE(first_viewed_at, ?), last_viewed_at = ? WHERE id = ?").bind(at, at, invoiceId));
  await env.DB.batch(stmts);
}

/** Everything known about getting an invoice to the customer, newest first. */
export async function invoiceTracking(env, invoiceId) {
  const sends = (await env.DB.prepare(`SELECT s.id, s.kind, s.method, s.link_kind, s.sent_at, s.status, s.status_at, s.error, u.name AS sent_by_name
      FROM invoice_sends s LEFT JOIN users u ON u.id = s.sent_by WHERE s.invoice_id = ? ORDER BY s.sent_at DESC LIMIT 50`).bind(invoiceId).all()).results;
  const views = (await env.DB.prepare("SELECT kind, at, device FROM invoice_views WHERE invoice_id = ? ORDER BY at DESC LIMIT 50").bind(invoiceId).all()).results;
  const inv = await env.DB.prepare("SELECT view_count, first_viewed_at, last_viewed_at, last_send_status, last_send_method, xero_marked_sent_at FROM invoices WHERE id = ?").bind(invoiceId).first();
  return { sends, views, summary: inv || {} };
}
