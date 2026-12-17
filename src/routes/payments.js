/*
 * Taking payment at the job (update 28).
 *   Card by Stripe: a "pay now" page (/p/CODE) the customer opens from a QR code or SMS. Stripe Checkout takes
 *     the card (Apple Pay and Google Pay too). Booma hears back from Stripe and records the payment in Xero.
 *   Square: after taking the card on the Square reader, staff tap "Paid by Square" and Booma records it in Xero.
 * Anyone signed in can take payment. Card fees are absorbed: customers pay the invoice amount only.
 * Payments go into Xero against the invoice, into the clearing account chosen in Settings > Payments.
 */
import { codesOn } from "../lib/items.js";
import { HttpError, json, html, readJson, newId, nowIso, brisbaneToday, escapeHtml } from "../lib/http.js";
import { renderMessage } from "../lib/templates.js";
import { requireRole, getSessionUser } from "../lib/auth.js";
import { recordInvoiceView, logInvoiceSend } from "../lib/invoicetrack.js"; // update 118
import { sendConversationMessage } from "../lib/ghl.js";
import { logEvent, businessFromEnv, logoDataUri } from "./forms.js";
import { getPaymentAccounts, recordInvoicePayment, connectionStatus, getOnlineInvoiceUrl, getInvoicePdf, getInvoicesByIds } from "../lib/xero.js";
import { invoiceEmailContact, greetFirst } from "./customers.js";
import { billingEmailContact } from "./billing.js";
import { stripeConfigured, createCheckout, getCheckout, expireCheckout, verifyWebhook } from "../lib/stripe.js";
import { publicOrigin, SHORT_CODE, tooManyMisses, recordMiss } from "../lib/links.js";
import { qrSvg } from "../lib/qr.js";
import { squareStatus } from "../lib/square.js";
import { squareCatchUp, squareReady, squareUrls } from "./square.js";

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const LINK_DAYS = 180; // update 118: invoice messages link here, so it lasts as long as report and quote links
const cents = (n) => Math.round(Number(n) * 100);
const money = (n) => Math.round(Number(n) * 100) / 100;
const fmt = (n) => "$" + Number(n).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// "2026-12-04" plus n days (n may be negative).
const addDaysIso = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const text = (v, max = 120) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function paymentSettings(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM app_settings WHERE key LIKE 'payment_%'").all();
  const s = Object.fromEntries(results.map((r) => [r.key, r.value]));
  return { stripeAccount: s.payment_stripe_account || "", stripeAccountName: s.payment_stripe_account_name || "", squareAccount: s.payment_square_account || "", squareAccountName: s.payment_square_account_name || "",
    // Update 73: bank transfers go into a Xero bank account, stored by its AccountID (bank accounts often have no code).
    bankAccountId: s.payment_bank_account_id || "", bankAccountName: s.payment_bank_account_name || "", receipts: s.payment_receipts !== "off" };
}

const loadInvoice = async (env, id) => {
  const inv = await env.DB.prepare("SELECT * FROM invoices WHERE id = ?").bind(String(id)).first();
  if (!inv) throw new HttpError(404, "Invoice not found.");
  return inv;
};

/** The service address for an invoice: the site of its report, quote or job (update 41). */
export async function invoiceServiceAddress(env, inv) {
  const s = await env.DB.prepare(`SELECT name, address, is_primary FROM customer_sites WHERE id = COALESCE(
      (SELECT site_id FROM form_submissions WHERE id = ?), (SELECT site_id FROM quotes WHERE id = ?), (SELECT site_id FROM job_records WHERE appointment_id = ?))`)
    .bind(inv.submission_id || "", inv.quote_id || "", inv.appointment_id || "").first().catch(() => null);
  return s && s.address ? (s.name && !s.is_primary ? s.name + ", " : "") + s.address : "";
}
export const payable = (inv) => inv.status === "awaiting_payment" && !inv.archived_at && inv.amount_due > 0.004;

/** Sends one payment to Xero. Never throws: the outcome is stored on the payment. */
async function pushToXero(env, paymentId) {
  const p = await env.DB.prepare("SELECT p.*, i.xero_invoice_id, i.invoice_number FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE p.id = ?").bind(paymentId).first();
  if (!p || p.xero_status === "recorded" || p.found_in_xero) return p;
  const cfg = await paymentSettings(env);
  const bank = p.method === "bank";
  const account = bank ? cfg.bankAccountId : p.method === "stripe" ? cfg.stripeAccount : cfg.squareAccount;
  const label = bank ? "bank transfers" : p.method === "stripe" ? "Stripe payments" : "Square payments";
  let status, error = null, xid = null;
  const conn = await env.DB.prepare("SELECT scopes FROM xero_connection WHERE id = 1").first();
  const canPay = /accounting\.(payments|transactions)(\s|$)/.test(conn?.scopes || "");
  if (account && p.xero_invoice_id && !canPay) { status = "not_set_up"; error = conn ? "Xero needs permission to record payments. An admin can reconnect Xero (Settings > Invoicing & Xero)." : "Xero isn't connected."; }
  else if (!account || !p.xero_invoice_id) { status = "not_set_up"; error = !p.xero_invoice_id ? "This invoice isn't in Xero." : (bank ? "Choose the bank account transfers go into in Settings > Payments." : "Choose the Xero account for " + label + " in Settings > Payments."); }
  else {
    try {
      const x = await recordInvoicePayment(env, { xeroInvoiceId: p.xero_invoice_id, ...(bank ? { accountId: account } : { accountCode: account }), amount: p.amount, date: p.paid_on,
        reference: (bank ? "Bank transfer " : p.method === "stripe" ? "Stripe " : "Square ") + (p.reference || ""), idempotencyKey: "booma-pay-" + p.id });
      status = "recorded"; xid = x.PaymentID;
    } catch (err) { status = "failed"; error = String(err?.message || err).slice(0, 300); }
  }
  await env.DB.prepare("UPDATE payments SET xero_status = ?, xero_error = ?, xero_payment_id = COALESCE(?, xero_payment_id) WHERE id = ?").bind(status, error, xid, p.id).run();
  return { ...p, xero_status: status, xero_error: error };
}

/** Saves a payment against the invoice (reducing what's owing), then records it in Xero. */
export async function addPayment(env, inv, { method, amount, reference, sessionId = null, squarePaymentId = null, userId = null, alreadyInXero = false, paidOn = null }) {
  const id = newId("pay_");
  const ins = await env.DB.prepare("INSERT OR IGNORE INTO payments (id, invoice_id, method, amount, paid_on, reference, stripe_session_id, square_payment_id, taken_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, inv.id, method, money(amount), paidOn || brisbaneToday(), reference || null, sessionId, squarePaymentId, userId).run();
  if (!ins.meta.changes) return null; // this Stripe payment was already recorded
  await env.DB.prepare("UPDATE invoices SET amount_due = MAX(0, ROUND(amount_due - ?, 2)), status = CASE WHEN ROUND(amount_due - ?, 2) <= 0 THEN 'paid' ELSE status END WHERE id = ?")
    .bind(money(amount), money(amount), inv.id).run();
  await logEvent(env, { submissionId: inv.submission_id || null, userId, type: "invoice.payment", detail: { method, amount: money(amount), invoiceNumber: inv.invoice_number, alreadyInXero } });
  if (alreadyInXero) {
    // Xero already has this payment (paid online from the Xero invoice): don't record it there twice, and don't send another receipt.
    await env.DB.prepare("UPDATE payments SET xero_status = 'recorded', found_in_xero = 1 WHERE id = ?").bind(id).run();
    return await env.DB.prepare("SELECT * FROM payments WHERE id = ?").bind(id).first();
  }
  const p = await pushToXero(env, id);
  const r = await sendPaymentReceipt(env, id).catch((err) => ({ error: String(err?.message || err) }));
  return { ...p, receipt_sent_at: r?.sentAt || null, receipt_error: r?.error || null };
}

/**
 * "Payment received" to the customer: an SMS with the link to their paid tax invoice (Xero's online invoice),
 * and an email with the same link and the invoice PDF attached. Never throws on a send failure: it's stored on the payment.
 */
export async function sendPaymentReceipt(env, paymentId) {
  const p = await env.DB.prepare("SELECT * FROM payments WHERE id = ?").bind(paymentId).first();
  if (!p) throw new HttpError(404, "Payment not found.");
  const inv = await loadInvoice(env, p.invoice_id);
  const s = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'payment_receipts'").first();
  if (s?.value === "off") return { skipped: true };
  const c = inv.customer_id ? await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(inv.customer_id).first() : null;
  const errors = [];
  if (!c?.ghl_contact_id) errors.push("This customer isn't linked to HighLevel.");
  else {
    // Update 74: an invoice billed to one of the customer's other businesses – the email goes to that business's accounts
    // email when it has one; the text goes to the customer, greeted by their own first name.
    const billing = inv.billing_name_id ? await env.DB.prepare("SELECT * FROM billing_names WHERE id = ?").bind(inv.billing_name_id).first() : null;
    let billingContact = null;
    if (billing) { try { billingContact = await billingEmailContact(env, c, billing); } catch (err) { console.error("Billing name email contact failed", String(err?.message || err)); } }
    const b = businessFromEnv(env), first = billing ? greetFirst(c, c.name) : greetFirst(c, inv.contact_name);
    const label = inv.invoice_number || "your invoice", amount = fmt(p.amount);
    const rest = inv.amount_due > 0.004 ? ` ${fmt(inv.amount_due)} is still owing.` : " It's now paid in full.";
    let link = inv.online_url;
    if (!link && inv.xero_invoice_id) {
      try { link = await getOnlineInvoiceUrl(env, inv.xero_invoice_id); if (link) await env.DB.prepare("UPDATE invoices SET online_url = ? WHERE id = ?").bind(link, inv.id).run(); } catch { link = null; }
    }
    // Wording: Settings › Message templates › "Payment received" (update 63)
    const rvars = { "first name": first, name: inv.contact_name || "", business: b.name, phone: b.phone, link: link || "", "invoice number": label, "amount paid": amount, "owing text": rest };
    try {
      await sendConversationMessage(env, { contactId: c.ghl_contact_id, type: "SMS", message: (await renderMessage(env, "payment.received", rvars)).sms });
    } catch (err) { errors.push("SMS: " + (err?.message || err)); }
    try {
      const origin = env.PUBLIC_BASE_URL || env.REQUEST_ORIGIN;
      const attach = origin && inv.xero_invoice_id ? [`${publicOrigin(env, origin)}/p/${await payCode(env, inv, null)}/invoice/${encodeURIComponent((inv.invoice_number || "Invoice").replace(/[^A-Za-z0-9-]/g, ""))}.pdf`] : [];
      const msg = await renderMessage(env, "payment.received", { ...rvars, "first name": billing ? (billingContact ? "there" : greetFirst(c, c.name)) : greetFirst(c, inv.contact_name, true), "pdf note": attach.length ? "Your tax invoice is attached." : "" },
        { button: link ? { href: link, label: "View your tax invoice" } : null });
      await sendConversationMessage(env, { contactId: billingContact || (billing ? c.ghl_contact_id : await invoiceEmailContact(env, c)), type: "Email", subject: msg.subject, attachments: attach,
        html: msg.html + `<p>Kind regards,<br>${escapeHtml(b.name)}</p>` });
    } catch (err) { errors.push("Email: " + (err?.message || err)); }
  }
  const sentAt = errors.length < 2 && c?.ghl_contact_id ? nowIso() : null;
  await env.DB.prepare("UPDATE payments SET receipt_sent_at = COALESCE(?, receipt_sent_at), receipt_error = ? WHERE id = ?").bind(sentAt, errors.join(" ").slice(0, 300) || null, p.id).run();
  return { sentAt, error: errors.join(" ") || null };
}

/** Records a Stripe checkout if it's paid. Safe to call many times (webhook, success page, staff screen). */
export async function recordStripeSession(env, session) {
  if (!session || session.payment_status !== "paid") return null;
  const invoiceId = session.metadata?.invoice_id || session.client_reference_id;
  if (!invoiceId) return null;
  const inv = await env.DB.prepare("SELECT * FROM invoices WHERE id = ?").bind(invoiceId).first();
  if (!inv) return null;
  const p = await addPayment(env, inv, { method: "stripe", amount: session.amount_total / 100, reference: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id || session.id, sessionId: session.id });
  if (p) {
    // Close any other open card pages for this invoice so it can't be paid twice.
    const { results } = await env.DB.prepare("SELECT code, stripe_session_id FROM pay_links WHERE invoice_id = ? AND stripe_session_id IS NOT NULL AND stripe_session_id != ?").bind(inv.id, session.id).all();
    for (const r of results) { await expireCheckout(env, r.stripe_session_id); }
    await env.DB.prepare("UPDATE pay_links SET stripe_session_id = NULL, stripe_session_url = NULL WHERE invoice_id = ?").bind(inv.id).run();
  }
  return p;
}

export async function payCode(env, inv, userId) {
  const now = new Date();
  const existing = await env.DB.prepare("SELECT code FROM pay_links WHERE invoice_id = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1").bind(inv.id, new Date(Date.now() + 7 * 864e5).toISOString()).first();
  if (existing) return existing.code;
  for (let i = 0; i < 5; i++) {
    const code = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => ALPHABET[b & 31]).join("");
    try {
      await env.DB.prepare("INSERT INTO pay_links (code, invoice_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)").bind(code, inv.id, userId, now.toISOString(), new Date(Date.now() + LINK_DAYS * 864e5).toISOString()).run();
      return code;
    } catch (err) { if (!/UNIQUE|PRIMARY/i.test(String(err?.message))) throw err; }
  }
  throw new HttpError(500, "Couldn't make a payment link. Please try again.");
}

/** Checks open Stripe checkouts for this invoice (in case Stripe's notification hasn't arrived yet). */
async function catchUpStripe(env, invoiceId) {
  if (!stripeConfigured(env)) return;
  const { results } = await env.DB.prepare("SELECT stripe_session_id FROM pay_links WHERE invoice_id = ? AND stripe_session_id IS NOT NULL").bind(invoiceId).all();
  for (const r of results) {
    try { await recordStripeSession(env, await getCheckout(env, r.stripe_session_id)); } catch (err) { console.error("Stripe check failed", err?.message); }
  }
}

async function paymentsFor(env, invoiceId) {
  const { results } = await env.DB.prepare("SELECT p.*, u.name AS taken_by_name FROM payments p LEFT JOIN users u ON u.id = p.taken_by WHERE p.invoice_id = ? ORDER BY p.created_at").bind(invoiceId).all();
  return results;
}

// ---------- the customer's pay page ----------
function payPage(env, logo, { inv, code, state, notice, track }) {
  const b = businessFromEnv(env), e = escapeHtml;
  const first = (inv.contact_name || "").split(" ")[0];
  let body;
  if (state === "paid") body = `<div class="box ok"><h2>Paid. Thank you${first ? ", " + e(first) : ""}!</h2><p>Invoice ${e(inv.invoice_number || "")} is paid in full. Your card receipt comes from Stripe by email.</p></div>`;
  else if (state === "closed") body = `<div class="box"><h2>This invoice can't be paid here</h2><p>Please call us on ${e(b.phone)}.</p></div>`;
  else body = `<div class="box"><p class="lbl">Amount to pay</p><p class="amt">${fmt(inv.amount_due)}</p>
      <form method="post" action="/p/${e(code)}/checkout"><button class="btn" type="submit">Pay by card</button></form>
      <p class="muted">Card, Apple Pay or Google Pay. Secure payment by Stripe. No card fees.</p></div>`;
  // Update 118: the tax invoice (Xero's PDF, with bank transfer details) from the same page.
  const pdfName = encodeURIComponent((inv.invoice_number || "Invoice").replace(/[^A-Za-z0-9-]/g, "")) + ".pdf";
  const pdf = inv.xero_invoice_id && !inv.archived_at ? `<p class="pdf"><a href="/p/${e(code)}/invoice/${pdfName}">Download your tax invoice (PDF)</a><br><span class="muted">It also has our bank details if you'd rather pay by transfer.</span></p>` : "";
  // Update 118: tells Booma the invoice was opened. A script, so link-preview robots and email scanners (which don't run scripts) aren't counted.
  const beacon = track ? `<script>(function(){try{var u="/p/${e(code)}/seen";if(navigator.sendBeacon){navigator.sendBeacon(u,"")}else{fetch(u,{method:"POST",keepalive:true})}}catch(x){}})();</script>` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Pay invoice ${e(inv.invoice_number || "")} – ${e(b.name)}</title><style>
body{margin:0;background:#f3f6f4;color:#162033;font:16px/1.45 -apple-system,Segoe UI,Roboto,Arial,sans-serif}.wrap{max-width:520px;margin:0 auto;padding:16px 14px 60px}
.head{display:flex;justify-content:space-between;gap:12px;align-items:center;background:#fff;border-radius:14px;padding:16px;border:1px solid #dfe6e2}.head img{max-height:56px;max-width:170px}.head .biz{text-align:right;font-size:13px;color:#4a5750}
h1{font-size:21px;margin:18px 0 2px}h2{font-size:19px;margin:0 0 6px}.meta{color:#4a5750;font-size:14px;margin:0 0 12px}.muted{color:#5d6b64;font-size:13px}
.box{background:#fff;border:1px solid #dfe6e2;border-radius:14px;padding:18px;margin:12px 0;text-align:center}.box.ok{background:#e8f5ed;border-color:#b7dcc5}.lbl{margin:0;color:#4a5750}.amt{font-size:38px;font-weight:800;margin:4px 0 14px}
.btn{display:block;width:100%;background:#159447;color:#fff;border:0;border-radius:12px;padding:16px;font-family:inherit;font-weight:700;font-size:18px;cursor:pointer}.notice{background:#fde8e6;border:1px solid #f3b9b3;border-radius:12px;padding:12px;margin:12px 0}
.pdf{text-align:center;margin:14px 0}.pdf a{color:#0d7334;font-weight:700}
table{width:100%;border-collapse:collapse;font-size:14px;background:#fff;border:1px solid #dfe6e2;border-radius:14px;overflow:hidden}td{padding:8px 12px;border-top:1px solid #edf1ee}.num{text-align:right;white-space:nowrap}
</style></head><body><div class="wrap">
<div class="head">${logo ? `<img src="${logo}" alt="${e(b.name)}">` : `<strong>${e(b.name)}</strong>`}<div class="biz"><strong>${e(b.name)}</strong><br>${b.abn ? "ABN " + e(b.abn) + "<br>" : ""}${e(b.phone)}</div></div>
<h1>Invoice ${e(inv.invoice_number || "")}</h1><p class="meta">For ${e(inv.contact_name || "")}${inv.reference ? " · " + e(inv.reference) : ""}${inv.serviceAddress ? `<br>Service address: ${e(inv.serviceAddress)}` : ""}</p>
${notice ? `<div class="notice">${e(notice)}</div>` : ""}${body}
<table>${JSON.parse(inv.line_items || "[]").map((l) => `<tr><td>${e(l.description)}</td><td class="num">${fmt(Number(l.quantity) * Number(l.unitPrice))}</td></tr>`).join("")}<tr><td><strong>Total</strong></td><td class="num"><strong>${fmt(inv.total)}</strong></td></tr></table>
${pdf}</div>${beacon}</body></html>`;
}

export function registerPublicPaymentRoutes(router) {
  const find = async (env, code, request) => {
    if (await tooManyMisses(env, request)) throw new HttpError(429, "Too many attempts. Please try again later.");
    const link = SHORT_CODE.test(code) ? await env.DB.prepare("SELECT * FROM pay_links WHERE code = ?").bind(code).first() : null;
    if (!link || link.expires_at < nowIso()) { if (!link) await recordMiss(env, request); throw new HttpError(404, "This payment link is no longer valid. Please contact us for a new one."); }
    return { link, inv: await loadInvoice(env, link.invoice_id) };
  };
  const state = (inv) => (inv.status === "paid" || inv.amount_due <= 0.004 ? "paid" : payable(inv) ? "open" : "closed");

  router.get("/p/:code", async ({ env, url, params, request }) => {
    let { link, inv } = await find(env, params.code, request);
    // Back from Stripe: record straight away rather than waiting for Stripe's notification.
    const sid = url.searchParams.get("session");
    if (sid && stripeConfigured(env) && /^cs_[A-Za-z0-9_]+$/.test(sid)) {
      try { const s = await getCheckout(env, sid); if (s.metadata?.pay_code === link.code) await recordStripeSession(env, s); } catch (err) { console.error(err?.message); }
      inv = await loadInvoice(env, link.invoice_id);
    }
    const notice = url.searchParams.get("m") === "cancelled" && state(inv) === "open" ? "Payment cancelled. You haven't been charged." : "";
    // Update 118: count customers opening it – not Booma staff signed in on this device, and not the return from Stripe.
    const track = !sid && !url.searchParams.get("m") && !(await getSessionUser(request, env).catch(() => null));
    return html(payPage(env, await logoDataUri(env, url.origin), { inv: { ...inv, serviceAddress: await invoiceServiceAddress(env, inv) }, code: link.code, state: state(inv), notice, track }));
  });

  // Update 118: the page's "opened" signal (see payPage). One count per minute per invoice at most.
  router.post("/p/:code/seen", async ({ env, params, request }) => {
    const { link } = await find(env, params.code, request);
    const recent = await env.DB.prepare("SELECT 1 FROM invoice_views WHERE invoice_id = ? AND kind = 'page' AND at > ? LIMIT 1").bind(link.invoice_id, new Date(Date.now() - 60e3).toISOString()).first();
    if (!recent) await recordInvoiceView(env, { invoiceId: link.invoice_id, code: link.code, kind: "page", ua: request.headers.get("User-Agent") });
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  });

  // The tax invoice PDF (from Xero), for the "payment received" email attachment and for customers.
  router.get("/p/:code/invoice/:name", async ({ env, params, request }) => {
    const { inv } = await find(env, params.code, request);
    if (!inv.xero_invoice_id || inv.archived_at) throw new HttpError(404, "This invoice isn't available.");
    const pdf = await getInvoicePdf(env, inv.xero_invoice_id);
    const name = (inv.invoice_number || "Invoice").replace(/[^A-Za-z0-9-]/g, "") + ".pdf";
    return new Response(pdf, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"`, "Cache-Control": "private, no-store" } });
  });

  router.post("/p/:code/checkout", async ({ env, url, params, request }) => {
    const { link, inv } = await find(env, params.code, request);
    if (state(inv) !== "open") return new Response(null, { status: 303, headers: { Location: "/p/" + link.code } });
    if (!(await getSessionUser(request, env).catch(() => null))) { // update 118: "started paying"
      try { await recordInvoiceView(env, { invoiceId: inv.id, code: link.code, kind: "checkout", ua: request.headers.get("User-Agent") }); } catch (err) { console.error("View record failed", err?.message); }
    }
    const amount = cents(inv.amount_due);
    // Reuse the open checkout if it's for the same amount, so two taps can't take two payments.
    if (link.stripe_session_id && link.stripe_session_amount === amount && link.stripe_session_expires > new Date(Date.now() + 5 * 60e3).toISOString()) {
      try {
        const s = await getCheckout(env, link.stripe_session_id);
        if (s.status === "open") return new Response(null, { status: 303, headers: { Location: s.url } });
        if (s.payment_status === "paid") { await recordStripeSession(env, s); return new Response(null, { status: 303, headers: { Location: "/p/" + link.code } }); }
      } catch (err) { console.error(err?.message); }
    }
    if (amount < 50) throw new HttpError(400, "Card payments must be at least $0.50.");
    // Close the previous checkout before opening a new one, so only one can ever be paid.
    if (link.stripe_session_id) {
      const old = await getCheckout(env, link.stripe_session_id).catch(() => null);
      if (old?.payment_status === "paid") { await recordStripeSession(env, old); return new Response(null, { status: 303, headers: { Location: "/p/" + link.code } }); }
      if (old?.status === "open") await expireCheckout(env, old.id);
    }
    const base = publicOrigin(env, url.origin) + "/p/" + link.code;
    let codes = []; try { codes = codesOn(JSON.parse(inv.line_items || "[]")); } catch { /* none */ } // update 105
    const s = await createCheckout(env, { amountCents: amount, invoiceId: inv.id, payCode: link.code, invoiceNumber: inv.invoice_number, itemCodes: codes,
      description: `${businessFromEnv(env).name} invoice ${inv.invoice_number || ""}`.trim(),
      successUrl: base + "?session={CHECKOUT_SESSION_ID}", cancelUrl: base + "?m=cancelled" });
    await env.DB.prepare("UPDATE pay_links SET stripe_session_id = ?, stripe_session_url = ?, stripe_session_amount = ?, stripe_session_expires = ? WHERE code = ?")
      .bind(s.id, s.url, amount, new Date((s.expires_at || Date.now() / 1000 + 3600) * 1000).toISOString(), link.code).run();
    return new Response(null, { status: 303, headers: { Location: s.url } });
  });

  // Stripe tells Booma when a card payment completes. Point the Stripe webhook at /stripe/webhook.
  router.post("/stripe/webhook", async ({ env, request }) => {
    const raw = await request.text();
    const event = await verifyWebhook(env, raw, request.headers.get("Stripe-Signature"));
    const fresh = await env.DB.prepare("INSERT OR IGNORE INTO stripe_events (id) VALUES (?)").bind(String(event.id)).run();
    if (!fresh.meta.changes) return json({ received: true, duplicate: true });
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      try { await recordStripeSession(env, event.data?.object); }
      catch (err) { await env.DB.prepare("DELETE FROM stripe_events WHERE id = ?").bind(String(event.id)).run(); throw err; } // let Stripe retry
    }
    return json({ received: true });
  });
}

/** Sends any payments that were waiting (no account chosen, or Xero not allowed yet) to Xero. */
export async function retryWaitingPayments(env) {
  const { results } = await env.DB.prepare("SELECT id FROM payments WHERE xero_status IN ('not_set_up','failed')").all();
  for (const r of results) await pushToXero(env, r.id);
}

export function registerPaymentRoutes(router) {
  router.get("/api/settings/payments", async ({ env, url, user }) => {
    requireRole(user, "admin", "office");
    const cfg = await paymentSettings(env), x = await connectionStatus(env);
    let accounts = [], accountsError = null;
    if (x.connected) { try { accounts = await getPaymentAccounts(env); } catch (err) { accountsError = err.message; } }
    const { results: pending } = await env.DB.prepare("SELECT COUNT(*) AS n FROM payments WHERE xero_status != 'recorded'").all();
    return json({ success: true, settings: cfg, accounts, accountsError, stripe: { configured: stripeConfigured(env), webhook: Boolean(env.STRIPE_WEBHOOK_SECRET) },
      xero: { connected: x.connected, paymentsPermission: /accounting\.(payments|transactions)(\s|$)/.test(x.scopes || "") }, notInXero: pending[0].n,
      square: { ...(await squareStatus(env)), ...squareUrls(env, url.origin) } });
  });

  router.put("/api/settings/payments", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request);
    const put = (k, v) => env.DB.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(k, String(v));
    await env.DB.batch([put("payment_stripe_account", text(b.stripeAccount, 20)), put("payment_stripe_account_name", text(b.stripeAccountName)),
      put("payment_square_account", text(b.squareAccount, 20)), put("payment_square_account_name", text(b.squareAccountName)),
      ...(typeof b.bankAccountId === "string" ? [put("payment_bank_account_id", text(b.bankAccountId, 60)), put("payment_bank_account_name", text(b.bankAccountName))] : []),
      ...(typeof b.receipts === "boolean" ? [put("payment_receipts", b.receipts ? "on" : "off")] : [])]);
    await retryWaitingPayments(env); // anything waiting for an account can go to Xero now
    return json({ success: true, settings: await paymentSettings(env) });
  });

  router.get("/api/invoices/:id/payments", async ({ env, params }) => {
    const inv0 = await loadInvoice(env, params.id);
    if (payable(inv0)) { await catchUpStripe(env, inv0.id); await squareCatchUp(env, inv0.id).catch((err) => console.error("Square check failed", err?.message)); }
    const inv = await loadInvoice(env, params.id);
    return json({ success: true, status: inv.status, amountDue: inv.amount_due, payments: await paymentsFor(env, inv.id), stripe: stripeConfigured(env), squareTap: await squareReady(env) });
  });

  // Card by Stripe: a pay-now link + QR code, and optionally SMS it to the customer.
  router.post("/api/invoices/:id/pay-link", async ({ env, url, request, params, user }) => {
    const inv = await loadInvoice(env, params.id);
    if (!payable(inv)) throw new HttpError(409, "This invoice has nothing owing.");
    if (!stripeConfigured(env)) throw new HttpError(409, "Card payments by Stripe aren't set up yet. An admin can set them up in Settings > Payments.");
    const { send } = await readJson(request);
    const link = publicOrigin(env, url.origin) + "/p/" + await payCode(env, inv, user.id);
    if (send === "sms") {
      const c = inv.customer_id ? await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(inv.customer_id).first() : null;
      if (!c?.ghl_contact_id) throw new HttpError(400, "This customer isn't linked to HighLevel, so the link can't be texted. Show them the QR code instead.");
      const biz = businessFromEnv(env);
      // Wording: Settings › Message templates › "Pay-by-card link" (update 63)
      const msg = await renderMessage(env, "payment.link", { "first name": greetFirst(c, inv.contact_name), name: inv.contact_name || "", business: biz.name, phone: biz.phone, link,
        "invoice number": inv.invoice_number || "", amount: fmt(inv.amount_due) });
      let sent;
      try { sent = await sendConversationMessage(env, { contactId: c.ghl_contact_id, type: "SMS", message: msg.sms }); }
      catch (err) { await logInvoiceSend(env, { invoiceId: inv.id, kind: "pay_link", method: "sms", linkKind: "booma", userId: user.id, error: err?.message || err }); throw err; }
      await logInvoiceSend(env, { invoiceId: inv.id, kind: "pay_link", method: "sms", linkKind: "booma", userId: user.id, result: sent }); // update 118
      await logEvent(env, { submissionId: inv.submission_id || null, userId: user.id, type: "invoice.pay_link_sent", detail: { invoiceNumber: inv.invoice_number } });
    }
    return json({ success: true, link, amountDue: inv.amount_due, qr: qrSvg(link, { size: 260 }) });
  });

  // Recording a payment taken outside Booma: Square (card on the Square reader), Stripe (update 62) or a bank transfer (update 73).
  router.post("/api/invoices/:id/payments", async ({ env, request, params, user }) => {
    let inv = await loadInvoice(env, params.id);
    const b = await readJson(request), amount = money(b.amount);
    if (!["square", "stripe", "bank"].includes(b.method)) throw new HttpError(400, "Choose how it was paid.");
    let paidOn = null;
    if (b.method === "bank") {
      // A transfer is checked in the bank account first, so only admin and office put one into Xero.
      // A technician can still use "Paid another way? › Bank transfer" (a note only).
      if (!["admin", "office"].includes(user.role)) throw new HttpError(403, "Only the office can record a bank transfer. Use \"Paid another way? › Bank transfer\" to note it.");
      paidOn = String(b.paidOn || "").trim() || brisbaneToday();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || isNaN(Date.parse(paidOn + "T00:00:00Z"))) throw new HttpError(400, "Enter the date the money arrived.");
      if (paidOn > brisbaneToday()) throw new HttpError(400, "The date paid can't be in the future.");
      if (paidOn < addDaysIso(brisbaneToday(), -365)) throw new HttpError(400, "The date paid is more than a year ago. Record it in Xero instead.");
    }
    let alreadyInXero = false;
    if ((b.method === "stripe" || b.method === "bank") && inv.xero_invoice_id) {
      // Stripe: usually the customer paying the Xero invoice online, and Xero records those itself.
      // Bank transfer: someone may already have matched it to the invoice in Xero's bank reconciliation (or Xero's
      // automatic reconciliation did). Either way, look at Xero first: if it already has a payment Booma doesn't,
      // count it here without sending it to Xero again.
      let x = null;
      try { x = (await getInvoicesByIds(env, [inv.xero_invoice_id]))[0] || null; } catch (err) { console.error("Xero check before a payment failed", String(err?.message || err)); }
      if (!x) throw new HttpError(502, "Booma couldn't check Xero just now, so the payment wasn't recorded (this stops it going into Xero twice). Try again in a minute.");
      const pend = await env.DB.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM payments WHERE invoice_id = ? AND xero_status != 'recorded'").bind(inv.id).first();
      const xeroDue = money(x.AmountDue !== undefined ? x.AmountDue : inv.amount_due), boomaDueInXero = money(inv.amount_due + pend.s);
      if (xeroDue <= money(boomaDueInXero - amount) + 0.004) alreadyInXero = true;
      else if (x.Status === "PAID") alreadyInXero = true;
    }
    if (!payable(inv)) throw new HttpError(409, "This invoice has nothing owing.");
    if (!(amount > 0)) throw new HttpError(400, "Enter the amount paid.");
    if (amount > money(inv.amount_due) + 0.001) throw new HttpError(400, `That's more than is owing (${fmt(inv.amount_due)}).`);
    const p = await addPayment(env, inv, { method: b.method, amount, reference: text(b.reference, 60) || null, userId: user.id, alreadyInXero, paidOn });
    if (b.method === "bank" && inv.paid_on_site_method) await env.DB.prepare("UPDATE invoices SET paid_on_site_method = NULL, paid_on_site_at = NULL WHERE id = ?").bind(inv.id).run();
    return json({ success: true, payment: p, alreadyInXero, invoice: await loadInvoice(env, inv.id) }, 201);
  });

  router.post("/api/payments/:id/receipt", async ({ env, params }) => {
    const r = await sendPaymentReceipt(env, String(params.id));
    if (r.skipped) throw new HttpError(409, "Payment receipts are turned off in Settings > Payments.");
    return json({ success: true, ...r });
  });

  router.post("/api/payments/:id/xero", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    const p = await pushToXero(env, String(params.id));
    if (!p) throw new HttpError(404, "Payment not found.");
    return json({ success: true, payment: p });
  });

  router.get("/api/payments/not-in-xero", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const { results } = await env.DB.prepare("SELECT p.*, i.invoice_number, i.contact_name, i.customer_id FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE p.xero_status != 'recorded' ORDER BY p.created_at DESC").all();
    return json({ success: true, payments: results });
  });
}
