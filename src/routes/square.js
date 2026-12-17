/*
 * Tap to pay with Square (update 29). Booma opens the Square app on the technician's phone with the amount filled in.
 * The customer taps their card or phone on the Square reader (or on the phone with Square's Tap to Pay). The Square app
 * comes back to /sq/return; Booma then confirms the payment with Square (view-only access) before recording it in Xero.
 * If the Square app was closed before coming back, Booma finds the payment next time the invoice is opened.
 */
import { codesOn } from "../lib/items.js";
import { HttpError, json, html, readJson, nowIso, escapeHtml } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { businessFromEnv } from "./forms.js";
import { publicOrigin, tooManyMisses, recordMiss } from "../lib/links.js";
import { squareConfigured, squareAuthorizeUrl, completeSquareConnection, disconnectSquare, recentSquarePayments, squareAppUrl, squareCallbackPath } from "../lib/square.js";
import { addPayment } from "./payments.js";

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const fmt = (n) => "$" + Number(n).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const squareUrls = (env, origin) => ({ posCallbackUrl: publicOrigin(env, origin) + squareCallbackPath, oauthRedirectUrl: origin + "/square/callback" });

export async function squareReady(env) {
  if (!squareConfigured(env)) return false;
  return Boolean(await env.DB.prepare("SELECT 1 AS ok FROM square_connection WHERE id = 1").first());
}

const loadInvoice = (env, id) => env.DB.prepare("SELECT * FROM invoices WHERE id = ?").bind(id).first();

/** Records the Square payment for a request (once). */
async function recordFor(env, req, sq) {
  const inv = await loadInvoice(env, req.invoice_id);
  const amount = Math.min(Number(sq.amount_money?.amount || 0), Math.round(inv.amount_due * 100)) / 100; // tips aren't part of the invoice
  let p = null;
  if (amount > 0 && inv.status === "awaiting_payment") {
    p = await addPayment(env, inv, { method: "square", amount, reference: sq.receipt_number || sq.id, squarePaymentId: sq.id, userId: req.created_by });
  }
  await env.DB.prepare("UPDATE square_requests SET status = 'paid', payment_id = ?, transaction_id = COALESCE(transaction_id, ?), error = NULL WHERE state = ?").bind(sq.id, sq.order_id || null, req.state).run();
  return p;
}

/** Looks for the payment in Square. By transaction id when the app told us; otherwise by amount and time. */
async function verify(env, req, payments) {
  const used = async (id) => Boolean(await env.DB.prepare("SELECT 1 AS u FROM payments WHERE square_payment_id = ?").bind(id).first());
  if (req.transaction_id) {
    const sq = payments.find((p) => p.order_id === req.transaction_id || p.id === req.transaction_id);
    if (sq) return (await used(sq.id)) ? null : sq;
    // Not found by id: fall through to amount and time (same safety checks).
  }
  const from = Date.parse(req.created_at) - 60e3, to = Date.parse(req.created_at) + 30 * 60e3;
  const candidates = [];
  for (const p of payments) {
    const t = Date.parse(p.created_at);
    if (t >= from && t <= to && Number(p.amount_money?.amount) === req.amount_cents && !(await used(p.id))) candidates.push(p);
  }
  if (candidates.length !== 1) return null;
  // Only match by amount when no other open request could own this payment.
  const { results: rivals } = await env.DB.prepare("SELECT state FROM square_requests WHERE status IN ('open','error') AND amount_cents = ? AND state != ? AND created_at > ?")
    .bind(req.amount_cents, req.state, new Date(Date.parse(req.created_at) - 30 * 60e3).toISOString()).all();
  return rivals.length ? null : candidates[0];
}

/** Checks Square for any tap payments on this invoice that weren't confirmed yet. */
export async function squareCatchUp(env, invoiceId) {
  if (!(await squareReady(env))) return 0;
  const { results } = await env.DB.prepare("SELECT * FROM square_requests WHERE invoice_id = ? AND status IN ('open','error') AND created_at > ? ORDER BY created_at")
    .bind(invoiceId, new Date(Date.now() - 2 * 864e5).toISOString()).all();
  if (!results.length) return 0;
  const payments = await recentSquarePayments(env, new Date(Date.parse(results[0].created_at) - 5 * 60e3).toISOString());
  let n = 0;
  for (const req of results) { const sq = await verify(env, req, payments); if (sq) { await recordFor(env, req, sq); n++; } }
  return n;
}

function page(env, { title, body, tone, invoiceId, refresh }) {
  const b = businessFromEnv(env), e = escapeHtml;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
${refresh ? `<meta http-equiv="refresh" content="3;url=${e(refresh)}">` : ""}<title>${e(title)} – ${e(b.name)}</title><style>
body{margin:0;background:#f3f6f4;color:#162033;font:17px/1.45 -apple-system,Segoe UI,Roboto,Arial,sans-serif}.wrap{max-width:480px;margin:0 auto;padding:28px 16px}
.box{background:#fff;border:1px solid #dfe6e2;border-radius:16px;padding:24px;text-align:center}.ok{background:#e8f5ed;border-color:#b7dcc5}.warn{background:#fff6dd;border-color:#ecd48a}
.big{font-size:46px;line-height:1}h1{font-size:22px;margin:10px 0 6px}p{margin:8px 0;color:#33413a}
.btn{display:block;margin-top:18px;background:#159447;color:#fff;border-radius:12px;padding:15px;text-decoration:none;font-weight:700}</style></head><body><div class="wrap">
<div class="box ${tone || ""}"><div class="big">${tone === "ok" ? "✅" : tone === "warn" ? "⚠️" : "⏳"}</div><h1>${e(title)}</h1>${body}
${invoiceId ? `<a class="btn" href="/forms/#/invoice/${e(invoiceId)}">Back to the invoice</a>` : ""}</div></div></body></html>`;
}

export function registerPublicSquareRoutes(router) {
  // The Square app returns here (iOS: ?data={json}; Android: com.squareup.pos.* parameters).
  router.get(squareCallbackPath, async ({ env, url, request }) => {
    if (await tooManyMisses(env, request)) throw new HttpError(429, "Too many attempts. Please try again later.");
    const q = url.searchParams;
    let state = q.get("state") || q.get("com.squareup.pos.REQUEST_METADATA") || "", txn = q.get("com.squareup.pos.SERVER_TRANSACTION_ID") || "", err = q.get("com.squareup.pos.ERROR_CODE") || "";
    if (q.get("data")) {
      try { const d = JSON.parse(q.get("data")); state = d.state || state; txn = d.transaction_id || ""; if (d.status === "error") err = d.error_code || "error"; } catch { err = "data_invalid"; }
    }
    if (!/^[2-9A-HJ-NP-Z]{24}$/.test(state)) { await recordMiss(env, request); throw new HttpError(404, "This payment can't be found."); }
    let req = await env.DB.prepare("SELECT * FROM square_requests WHERE state = ?").bind(state).first();
    if (!req) { await recordMiss(env, request); throw new HttpError(404, "This payment can't be found."); }
    const inv = await loadInvoice(env, req.invoice_id);
    if (q.get("nosquare")) return html(page(env, { title: "The Square app isn't on this phone", tone: "warn", invoiceId: inv.id, body: "<p>Install Square Point of Sale from the Play Store and sign in to " + escapeHtml(businessFromEnv(env).name) + "'s Square account, then try again.</p>" }));
    if (err && req.status === "open") {
      const cancelled = /cancel/i.test(err);
      await env.DB.prepare("UPDATE square_requests SET status = ?, error = ? WHERE state = ?").bind(cancelled ? "cancelled" : "error", err.slice(0, 80), state).run();
      const help = { not_logged_in: "Sign in to the Square app first.", USER_NOT_LOGGED_IN: "Sign in to the Square app first.", NO_EMPLOYEE_LOGGED_IN: "Sign in to the Square app first.",
        no_network_connection: "The phone has no internet. Try again when you have signal.", NO_NETWORK: "The phone has no internet. Try again when you have signal.",
        UNAUTHORIZED_CLIENT_ID: "Square doesn't recognise Booma. Check the Square set-up in Settings > Payments.", data_invalid: "Square couldn't read the request. Check the Square set-up in Settings > Payments." }[err];
      return html(page(env, { title: cancelled ? "Payment cancelled" : "Square didn't take the payment", tone: "warn", invoiceId: inv.id,
        body: `<p>Nothing was charged${cancelled ? "" : " (" + escapeHtml(err) + ")"}.</p>${help ? `<p>${escapeHtml(help)}</p>` : ""}` }));
    }
    if (txn && !req.transaction_id) { await env.DB.prepare("UPDATE square_requests SET transaction_id = ? WHERE state = ?").bind(txn.slice(0, 80), state).run(); req = { ...req, transaction_id: txn }; }
    if (req.status !== "paid") {
      try {
        const sq = await verify(env, req, await recentSquarePayments(env, new Date(Date.parse(req.created_at) - 5 * 60e3).toISOString()));
        if (sq) { await recordFor(env, req, sq); req.status = "paid"; }
      } catch (e2) { console.error("Square verify failed", e2?.message); }
    }
    if (req.status === "paid") {
      const p = await env.DB.prepare("SELECT amount, reference FROM payments WHERE square_payment_id = (SELECT payment_id FROM square_requests WHERE state = ?)").bind(state).first();
      return html(page(env, { title: `Paid ${fmt(p?.amount ?? req.amount_cents / 100)}`, tone: "ok", invoiceId: inv.id, body: `<p>Square payment confirmed${p?.reference ? " (receipt " + escapeHtml(p.reference) + ")" : ""} and recorded on invoice ${escapeHtml(inv.invoice_number || "")}.</p>` }));
    }
    const tries = Number(q.get("try") || 0);
    if (tries < 6) {
      const next = new URL(url); next.searchParams.set("try", String(tries + 1));
      return html(page(env, { title: "Checking with Square…", invoiceId: null, refresh: next.pathname + next.search, body: "<p>Confirming the payment. This takes a few seconds.</p>" }));
    }
    return html(page(env, { title: "Square hasn't confirmed it yet", tone: "warn", invoiceId: inv.id, body: "<p>If the customer's card was accepted in Square, it will show as paid on the invoice shortly. Don't charge again.</p>" }));
  });
}

export function registerSquareRoutes(router) {
  router.get("/square/connect", async ({ env, user }) => {
    requireRole(user, "admin");
    return new Response(null, { status: 302, headers: { Location: await squareAuthorizeUrl(env, user.id) } });
  });
  router.get("/square/callback", async ({ env, url, user }) => {
    requireRole(user, "admin");
    if (url.searchParams.get("error")) return html(`<p style="font-family:Arial;padding:24px">Square connection was cancelled. <a href="/forms/#/settings/payments">Back to Settings</a></p>`, 400);
    await completeSquareConnection(env, { code: url.searchParams.get("code") || "", state: url.searchParams.get("state"), userId: user.id });
    return new Response(null, { status: 302, headers: { Location: "/forms/#/settings/payments" } });
  });
  router.post("/api/square/disconnect", async ({ env, user }) => { requireRole(user, "admin"); await disconnectSquare(env); return json({ success: true }); });

  // Opens the Square app on this phone with the amount filled in.
  router.post("/api/invoices/:id/square-tap", async ({ env, url, request, params, user }) => {
    const inv = await loadInvoice(env, String(params.id));
    if (!inv) throw new HttpError(404, "Invoice not found.");
    if (inv.status !== "awaiting_payment" || inv.archived_at || inv.amount_due <= 0.004) throw new HttpError(409, "This invoice has nothing owing.");
    if (!(await squareReady(env))) throw new HttpError(409, "Tap to pay with Square isn't set up yet. An admin can set it up in Settings > Payments.");
    const b = await readJson(request), cents = Math.round(Number(b.amount ?? inv.amount_due) * 100);
    if (!(cents >= 100)) throw new HttpError(400, "Square card payments must be at least $1.00.");
    if (cents > Math.round(inv.amount_due * 100)) throw new HttpError(400, `That's more than is owing (${fmt(inv.amount_due)}).`);
    const platform = b.platform === "android" ? "android" : b.platform === "ios" ? "ios" : null;
    if (!platform) throw new HttpError(400, "Open this on the phone that has the Square app (iPhone or Android).");
    const state = [...crypto.getRandomValues(new Uint8Array(24))].map((x) => ALPHABET[x & 31]).join("");
    await env.DB.prepare("INSERT INTO square_requests (state, invoice_id, amount_cents, created_by, created_at) VALUES (?, ?, ?, ?, ?)").bind(state, inv.id, cents, user.id, nowIso()).run();
    let codes = []; try { codes = codesOn(JSON.parse(inv.line_items || "[]")); } catch { /* none */ } // update 105: item codes in the Square note
    const note = `${inv.invoice_number || "Invoice"} ${inv.contact_name || ""}`.trim().slice(0, 60) + (codes.length ? " · " + codes.join(" ").slice(0, 120) : "");
    return json({ success: true, url: squareAppUrl(env, { platform, amountCents: cents, callbackUrl: squareUrls(env, url.origin).posCallbackUrl, state, note }), state });
  });
}
