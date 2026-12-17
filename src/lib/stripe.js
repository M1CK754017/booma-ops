/*
 * Stripe card payments (Checkout). Uses two secrets, saved with `npx wrangler secret put`:
 *   STRIPE_SECRET_KEY      a restricted key (rk_live_...) with "Checkout Sessions: Write" only
 *   STRIPE_WEBHOOK_SECRET  whsec_... from the webhook endpoint pointing at /stripe/webhook
 * Card fees are absorbed by Booma: the customer pays the invoice amount only.
 */
import { HttpError } from "./http.js";

const API = "https://api.stripe.com/v1";

export const stripeConfigured = (env) => Boolean(env.STRIPE_SECRET_KEY);

/** Stripe wants form encoding with brackets for nested values. */
function encode(obj, prefix, out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") encode(v, key, out); else out.append(key, String(v));
  }
  return out;
}

async function stripeFetch(env, path, { method = "GET", body, idempotencyKey } = {}) {
  if (!stripeConfigured(env)) throw new HttpError(409, "Stripe isn't connected yet. An admin can set it up (Settings > Payments).");
  const res = await fetch(API + path, {
    method,
    headers: {
      Authorization: "Bearer " + env.STRIPE_SECRET_KEY,
      ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {})
    },
    body: body ? encode(body).toString() : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || "request failed (" + res.status + ")";
    console.error("Stripe API error", method, path, res.status, msg);
    if (res.status === 401 || res.status === 403) throw new HttpError(502, "Stripe refused the request. Check the Stripe key in Settings > Payments. (" + msg + ")");
    throw new HttpError(502, "Stripe: " + msg);
  }
  return data;
}

export function createCheckout(env, { amountCents, description, invoiceId, payCode, successUrl, cancelUrl, statementDescriptor, invoiceNumber, itemCodes }) {
  // Update 105: the invoice number and item codes ride along, so Stripe payments can be searched by item and matched to Xero.
  const tags = { ...(invoiceNumber ? { invoice_number: String(invoiceNumber).slice(0, 100) } : {}), ...(itemCodes && itemCodes.length ? { item_codes: itemCodes.join(",").slice(0, 490) } : {}) };
  return stripeFetch(env, "/checkout/sessions", {
    method: "POST",
    idempotencyKey: `booma-${payCode}-${amountCents}-${Math.floor(Date.now() / 60000)}`,
    body: {
      mode: "payment",
      payment_method_types: ["card"], // cards, plus Apple Pay and Google Pay
      line_items: [{ quantity: 1, price_data: { currency: "aud", unit_amount: amountCents, product_data: { name: description } } }],
      client_reference_id: invoiceId,
      metadata: { invoice_id: invoiceId, pay_code: payCode, ...tags },
      payment_intent_data: { description, metadata: { invoice_id: invoiceId, ...tags }, ...(statementDescriptor ? { statement_descriptor_suffix: statementDescriptor } : {}) },
      success_url: successUrl,
      cancel_url: cancelUrl,
      expires_at: Math.floor(Date.now() / 1000) + 60 * 60 // an hour; a fresh one is made if it lapses
    }
  });
}

export const getCheckout = (env, id) => stripeFetch(env, "/checkout/sessions/" + encodeURIComponent(id));
export const expireCheckout = (env, id) => stripeFetch(env, "/checkout/sessions/" + encodeURIComponent(id) + "/expire", { method: "POST", body: {} }).catch(() => null);

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Checks the Stripe-Signature header. Returns the parsed event, or throws 400. */
export async function verifyWebhook(env, rawBody, header, nowSec = Math.floor(Date.now() / 1000)) {
  if (!env.STRIPE_WEBHOOK_SECRET) throw new HttpError(503, "Webhook secret not set.");
  const items = String(header || "").split(",").map((p) => p.split("="));
  const t = items.find(([k]) => k === "t")?.[1];
  const sigs = items.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!t || !sigs.length || Math.abs(nowSec - Number(t)) > 300) throw new HttpError(400, "Bad signature.");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(t + "." + rawBody)));
  const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
  if (!sigs.some((s) => same(s, expected))) throw new HttpError(400, "Bad signature.");
  return JSON.parse(rawBody);
}
