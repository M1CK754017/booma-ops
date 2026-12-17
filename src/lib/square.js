/*
 * Square, for tap to pay at the job.
 *   SQUARE_APPLICATION_ID      from the Square Developer Console (Credentials, Production)
 *   SQUARE_APPLICATION_SECRET  same page; saved with `npx wrangler secret put`
 * Booma opens the Square app (Point of Sale API) with the amount filled in. To confirm each payment really happened,
 * Booma connects to Square with ONE permission: PAYMENTS_READ (view payments). It can't charge, refund or change anything.
 */
import { HttpError } from "./http.js";

const CONNECT = "https://connect.squareup.com";
const VERSION = "2025-10-16";
export const SQUARE_SCOPES = "PAYMENTS_READ";

export const squareConfigured = (env) => Boolean(env.SQUARE_APPLICATION_ID && env.SQUARE_APPLICATION_SECRET);
export const squareCallbackPath = "/sq/return";

async function hmacHex(secret, value) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function squareAuthorizeUrl(env, userId) {
  if (!squareConfigured(env)) throw new HttpError(500, "Square isn't set up yet. Add SQUARE_APPLICATION_ID and SQUARE_APPLICATION_SECRET, then deploy.");
  const payload = `${userId}.${Date.now() + 10 * 60000}`;
  const u = new URL(CONNECT + "/oauth2/authorize");
  u.searchParams.set("client_id", env.SQUARE_APPLICATION_ID);
  u.searchParams.set("scope", SQUARE_SCOPES);
  u.searchParams.set("session", "false");
  u.searchParams.set("state", `${payload}.${await hmacHex(env.SESSION_SECRET, "square:" + payload)}`);
  return u.toString();
}

async function checkState(env, state, userId) {
  const [uid, exp, sig] = String(state || "").split(".");
  if (!uid || !exp || !sig || uid !== userId || Number(exp) < Date.now()) return false;
  const expected = await hmacHex(env.SESSION_SECRET, `square:${uid}.${exp}`);
  let d = expected.length ^ sig.length;
  for (let i = 0; i < Math.min(sig.length, expected.length); i++) d |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  return d === 0;
}

async function token(env, body) {
  const res = await fetch(CONNECT + "/oauth2/token", { method: "POST", headers: { "Content-Type": "application/json", "Square-Version": VERSION },
    body: JSON.stringify({ client_id: env.SQUARE_APPLICATION_ID, client_secret: env.SQUARE_APPLICATION_SECRET, ...body }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new HttpError(502, "Square: " + (data.errors?.[0]?.detail || data.message || "couldn't connect (" + res.status + ")"));
  return data;
}

export async function completeSquareConnection(env, { code, state, userId }) {
  if (!(await checkState(env, state, userId))) throw new HttpError(400, "That Square approval has expired. Please try connecting again.");
  const t = await token(env, { code, grant_type: "authorization_code" });
  await env.DB.prepare(`INSERT INTO square_connection (id, merchant_id, access_token, refresh_token, expires_at, scopes, connected_by, connected_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET merchant_id = excluded.merchant_id, access_token = excluded.access_token, refresh_token = excluded.refresh_token, expires_at = excluded.expires_at, scopes = excluded.scopes, connected_by = excluded.connected_by, connected_at = excluded.connected_at`)
    .bind(t.merchant_id || null, t.access_token, t.refresh_token || null, t.expires_at || null, SQUARE_SCOPES, userId, new Date().toISOString()).run();
}

export async function squareStatus(env) {
  const row = await env.DB.prepare("SELECT merchant_id, connected_at, scopes FROM square_connection WHERE id = 1").first();
  return { configured: squareConfigured(env), connected: Boolean(row), connectedAt: row?.connected_at || null, applicationId: env.SQUARE_APPLICATION_ID || "" };
}

export const disconnectSquare = (env) => env.DB.prepare("DELETE FROM square_connection WHERE id = 1").run();

async function access(env) {
  const row = await env.DB.prepare("SELECT * FROM square_connection WHERE id = 1").first();
  if (!row) throw new HttpError(409, "Square isn't connected. An admin can connect it in Settings > Payments.");
  // Square tokens last 30 days; refresh when within a week of expiring.
  if (row.expires_at && Date.parse(row.expires_at) - Date.now() < 7 * 864e5 && row.refresh_token) {
    try {
      const t = await token(env, { refresh_token: row.refresh_token, grant_type: "refresh_token" });
      await env.DB.prepare("UPDATE square_connection SET access_token = ?, refresh_token = ?, expires_at = ? WHERE id = 1").bind(t.access_token, t.refresh_token || row.refresh_token, t.expires_at || null).run();
      return t.access_token;
    } catch (err) { if (Date.parse(row.expires_at) < Date.now()) throw new HttpError(409, "The Square connection has expired. An admin needs to reconnect it in Settings > Payments."); }
  }
  return row.access_token;
}

/** Completed card payments taken since `sinceIso` (newest first). View-only. */
export async function recentSquarePayments(env, sinceIso) {
  const tokenValue = await access(env);
  const u = new URL(CONNECT + "/v2/payments");
  u.searchParams.set("begin_time", sinceIso); u.searchParams.set("sort_order", "DESC"); u.searchParams.set("limit", "100");
  const res = await fetch(u.toString(), { headers: { Authorization: "Bearer " + tokenValue, "Square-Version": VERSION, Accept: "application/json" } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, "Square: " + (data.errors?.[0]?.detail || "couldn't read payments (" + res.status + ")"));
  return (data.payments || []).filter((p) => p.status === "COMPLETED");
}

/** The link that opens the Square app with the amount filled in. */
export function squareAppUrl(env, { platform, amountCents, callbackUrl, state, note }) {
  if (platform === "android") {
    const ex = (k, v) => `${k}=${encodeURIComponent(v)};`;
    return "intent:#Intent;action=com.squareup.pos.action.CHARGE;package=com.squareup;" +
      ex("S.browser_fallback_url", callbackUrl + "?nosquare=1&state=" + state) +
      ex("S.com.squareup.pos.WEB_CALLBACK_URI", callbackUrl) + ex("S.com.squareup.pos.CLIENT_ID", env.SQUARE_APPLICATION_ID) +
      ex("S.com.squareup.pos.API_VERSION", "v2.0") + `i.com.squareup.pos.TOTAL_AMOUNT=${amountCents};` + ex("S.com.squareup.pos.CURRENCY_CODE", "AUD") +
      ex("S.com.squareup.pos.TENDER_TYPES", "com.squareup.pos.TENDER_CARD") + ex("S.com.squareup.pos.NOTE", note) +
      ex("S.com.squareup.pos.REQUEST_METADATA", state) + "l.com.squareup.pos.AUTO_RETURN_TIMEOUT_MS=3200;end";
  }
  const data = { amount_money: { amount: amountCents, currency_code: "AUD" }, callback_url: callbackUrl, client_id: env.SQUARE_APPLICATION_ID, version: "1.3",
    notes: note, state, options: { supported_tender_types: ["CREDIT_CARD"], auto_return: true, skip_receipt: true } }; // Booma sends the receipt
  return "square-commerce-v1://payment/create?data=" + encodeURIComponent(JSON.stringify(data));
}
