import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, xeroState, squareState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", PUBLIC_BASE_URL: "https://app.boomapests.com.au" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.payments accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: "manual" }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; j.__loc = r.headers.get("location"); return j; };
const pub = async (path) => { const r = await worker.fetch(new Request("https://t" + path, { redirect: "manual" }), env, ctx); return { status: r.status, text: await r.text() }; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
await J(admin, "/api/settings/payments", "PUT", { stripeAccount: "091", squareAccount: "092" });
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const newInv = async (price) => (await J(admin, "/api/invoices", "POST", { customerId: cust.id, reference: "General pest", lineItems: [{ description: "General pest control", quantity: 1, unitPrice: price }] })).invoice;
const sqPay = (id, cents, extra = {}) => { const p = { id, order_id: "ord_" + id, status: "COMPLETED", amount_money: { amount: cents, currency: "AUD" }, total_money: { amount: cents, currency: "AUD" }, receipt_number: id.slice(0, 4).toUpperCase(), created_at: new Date().toISOString(), ...extra }; squareState.payments.push(p); return p; };

// ---- not set up
let inv = await newInv(285);
let r = await J(tech, `/api/invoices/${inv.id}/square-tap`, "POST", { platform: "android" }); assert.equal(r.__status, 409); assert.match(r.error, /isn't set up yet/);
assert.equal((await J(tech, `/api/invoices/${inv.id}/payments`)).squareTap, false);
// connect (admin only, view-payments scope only)
env.SQUARE_APPLICATION_ID = "sq0idp-BOOMA"; env.SQUARE_APPLICATION_SECRET = "sq0csp-secret";
assert.equal((await J(tech, "/square/connect")).__status, 403);
r = await J(admin, "/square/connect"); const auth = new URL(r.__loc);
assert.equal(auth.origin + auth.pathname, "https://connect.squareup.com/oauth2/authorize");
assert.deepEqual([auth.searchParams.get("client_id"), auth.searchParams.get("scope")], ["sq0idp-BOOMA", "PAYMENTS_READ"]);
assert.equal((await J(admin, "/square/callback?code=abc&state=forged.1.2")).__status, 400);
r = await J(admin, `/square/callback?code=abc&state=${encodeURIComponent(auth.searchParams.get("state"))}`); assert.equal(r.__loc, "/forms/#/settings/payments");
let st = await J(admin, "/api/settings/payments");
assert.equal(st.square.connected, true); assert.equal(st.square.posCallbackUrl, "https://app.boomapests.com.au/sq/return"); assert.equal(st.square.oauthRedirectUrl, "https://t/square/callback");
assert.equal((await J(tech, `/api/invoices/${inv.id}/payments`)).squareTap, true);
console.log("✓ Square connect: admin only, asks for PAYMENTS_READ only, forged approvals refused; settings show the two URLs to register");

// ---- open the Square app (Android and iPhone)
assert.equal((await J(tech, `/api/invoices/${inv.id}/square-tap`, "POST", {})).__status, 400, "desktop refused");
assert.equal((await J(tech, `/api/invoices/${inv.id}/square-tap`, "POST", { platform: "ios", amount: 300 })).__status, 400);
r = await J(tech, `/api/invoices/${inv.id}/square-tap`, "POST", { platform: "android" });
assert.match(r.url, /^intent:#Intent;action=com\.squareup\.pos\.action\.CHARGE;package=com\.squareup;/);
for (const part of ["S.com.squareup.pos.CLIENT_ID=sq0idp-BOOMA;", "i.com.squareup.pos.TOTAL_AMOUNT=28500;", "S.com.squareup.pos.CURRENCY_CODE=AUD;", "S.com.squareup.pos.TENDER_TYPES=com.squareup.pos.TENDER_CARD;",
  "S.com.squareup.pos.WEB_CALLBACK_URI=https%3A%2F%2Fapp.boomapests.com.au%2Fsq%2Freturn;", `S.com.squareup.pos.REQUEST_METADATA=${r.state};`, "l.com.squareup.pos.AUTO_RETURN_TIMEOUT_MS=3200;end"]) assert.ok(r.url.includes(part), part);
const androidState = r.state;
let ios = await J(tech, `/api/invoices/${inv.id}/square-tap`, "POST", { platform: "ios", amount: 100 });
const iosData = JSON.parse(decodeURIComponent(ios.url.split("data=")[1]));
assert.deepEqual([iosData.amount_money, iosData.client_id, iosData.version, iosData.callback_url, iosData.state, iosData.options.supported_tender_types, iosData.notes],
  [{ amount: 10000, currency_code: "AUD" }, "sq0idp-BOOMA", "1.3", "https://app.boomapests.com.au/sq/return", ios.state, ["CREDIT_CARD"], "BPC-INV0001 Jasmin Spletter"]);
console.log("✓ Square app links: Android intent (285.00 AUD, card, auto-return) and iPhone link ($100 part payment) are correct");

// ---- iPhone: cancelled, then paid ($100), returned with transaction id
r = await pub(`/sq/return?data=${encodeURIComponent(JSON.stringify({ status: "error", error_code: "payment_canceled", state: ios.state }))}`);
assert.match(r.text, /Payment cancelled/); assert.match(r.text, /Nothing was charged/);
const ios2 = await J(tech, `/api/invoices/${inv.id}/square-tap`, "POST", { platform: "ios", amount: 100 });
const p1 = sqPay("PAYIOS1", 10000);
r = await pub(`/sq/return?data=${encodeURIComponent(JSON.stringify({ status: "ok", transaction_id: p1.order_id, client_transaction_id: "c1", state: ios2.state }))}`);
assert.match(r.text, /Paid \$100\.00/); assert.match(r.text, /receipt PAYI/); assert.match(r.text, /\/forms\/#\/invoice\//);
r = await pub(`/sq/return?data=${encodeURIComponent(JSON.stringify({ status: "ok", transaction_id: p1.order_id, state: ios2.state }))}`); // reloaded
assert.match(r.text, /Paid \$100\.00/);
let pays = (await J(admin, `/api/invoices/${inv.id}/payments`)).payments;
assert.deepEqual(pays.map((p) => [p.method, p.amount, p.reference, p.square_payment_id, p.taken_by_name, p.xero_status]), [["square", 100, "PAYI", "PAYIOS1", "Sam Nguyen", "recorded"]]);
assert.deepEqual([xeroState.payments.at(-1).body.Account.Code, xeroState.payments.at(-1).body.Amount, xeroState.payments.at(-1).body.Reference], ["092", 100, "Square PAYI"]);
console.log("✓ iPhone: cancel → 'nothing charged'; paid → confirmed with Square, recorded once ($100, receipt PAYI) and in Xero");

// ---- Android: paid $185 with a tip; app closed before returning → found on the next invoice open
const p2 = sqPay("PAYAND2", 18500, { total_money: { amount: 20500, currency: "AUD" }, tip_money: { amount: 2000, currency: "AUD" } });
env.DB.raw.prepare("UPDATE square_requests SET amount_cents = 18500 WHERE state = ?").run(androidState); // they changed the amount to what was owing
r = await J(tech, `/api/invoices/${inv.id}/payments`);
assert.equal(r.status, "paid"); assert.deepEqual(r.payments.map((p) => p.amount), [100, 185]);
console.log("✓ Android: Square app closed early, payment found by amount/time when the invoice reopened; the $20 tip isn't put on the invoice");

// ---- Android return with SERVER_TRANSACTION_ID; error codes; bad state
inv = await newInv(150);
const a2 = await J(tech, `/api/invoices/${inv.id}/square-tap`, "POST", { platform: "android" });
r = await pub(`/sq/return?com.squareup.pos.ERROR_CODE=USER_NOT_LOGGED_IN&com.squareup.pos.REQUEST_METADATA=${a2.state}`);
assert.match(r.text, /Square didn&#39;t take the payment|Square didn't take the payment/); assert.match(r.text, /Sign in to the Square app first/);
const a3 = await J(tech, `/api/invoices/${inv.id}/square-tap`, "POST", { platform: "android" });
r = await pub(`/sq/return?com.squareup.pos.SERVER_TRANSACTION_ID=ord_PAYAND3&com.squareup.pos.REQUEST_METADATA=${a3.state}`);
assert.match(r.text, /Checking with Square/); assert.match(r.text, /http-equiv="refresh"/);
sqPay("PAYAND3", 15000);
r = await pub(`/sq/return?com.squareup.pos.SERVER_TRANSACTION_ID=ord_PAYAND3&com.squareup.pos.REQUEST_METADATA=${a3.state}&try=1`);
assert.match(r.text, /Paid \$150\.00/);
assert.equal((await J(admin, `/api/invoices/${inv.id}`)).invoice.status, "paid");
assert.equal((await pub("/sq/return?com.squareup.pos.REQUEST_METADATA=BADSTATE")).status, 404);
assert.equal((await pub("/sq/return?com.squareup.pos.REQUEST_METADATA=" + "Z".repeat(24))).status, 404);
console.log("✓ Android return: not-signed-in help, 'checking…' until Square confirms, then paid; unknown codes refused");

// ---- safety: a callback can't record a payment Square doesn't have; two same-amount requests aren't guessed
inv = await newInv(90);
const f1 = await J(tech, `/api/invoices/${inv.id}/square-tap`, "POST", { platform: "ios" });
r = await pub(`/sq/return?data=${encodeURIComponent(JSON.stringify({ status: "ok", transaction_id: "ord_FAKE", state: f1.state }))}&try=6`);
assert.match(r.text, /hasn(&#39;|')t confirmed it yet/); assert.equal((await J(admin, `/api/invoices/${inv.id}`)).invoice.amount_due, 90);
const inv2 = await newInv(90);
await J(tech, `/api/invoices/${inv2.id}/square-tap`, "POST", { platform: "ios" });
sqPay("PAYAMBIG", 9000);
assert.equal((await J(admin, `/api/invoices/${inv.id}/payments`)).payments.length, 0, "ambiguous: two open $90 requests, so no guess");
console.log("✓ a made-up transaction is never recorded; with two open $90 taps Booma won't guess which invoice was paid");

assert.equal((await J(tech, "/api/square/disconnect", "POST")).__status, 403);
await J(admin, "/api/square/disconnect", "POST"); assert.equal((await J(admin, "/api/settings/payments")).square.connected, false);
console.log("UPDATE 29 TESTS PASSED");
