import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, xeroState, stripeState } from "./shims.mjs";
import { createHmac } from "node:crypto";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", PUBLIC_BASE_URL: "https://app.boomapests.com.au" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const pub = (path, init = {}) => worker.fetch(new Request("https://t" + path, { redirect: "manual", ...init }), env, ctx);
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const lastMsg = () => outbound.filter((o) => String(o.url).endsWith("/conversations/messages")).pop().body;
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const newInv = async (price) => (await J(admin, "/api/invoices", "POST", { customerId: cust.id, reference: "General pest", lineItems: [{ description: "General pest control", quantity: 1, unitPrice: price }] })).invoice;

// ---- not set up yet
let inv = await newInv(250);
let r = await J(tech, `/api/invoices/${inv.id}/pay-link`, "POST", {}); assert.equal(r.__status, 409); assert.match(r.error, /aren't set up yet/);
r = await J(admin, "/api/settings/payments");
assert.deepEqual([r.stripe.configured, r.xero.paymentsPermission, r.accounts.map((a) => a.code).join()], [false, false, "090,091,092"]);
assert.equal((await J(tech, "/api/settings/payments")).__status, 403);
console.log("✓ before set-up: card payments refused with a clear message; settings shows the checklist and Xero accounts");

// ---- Square before accounts are chosen: saved, flagged not in Xero, then sent when the account is chosen
r = await J(tech, `/api/invoices/${inv.id}/payments`, "POST", { method: "square", amount: 300 }); assert.equal(r.__status, 400); assert.match(r.error, /more than is owing/);
r = await J(tech, `/api/invoices/${inv.id}/payments`, "POST", { method: "square", amount: 100, reference: "7Hx9" });
assert.equal(r.__status, 201); assert.equal(r.payment.xero_status, "not_set_up"); assert.equal(r.invoice.amount_due, 150); assert.equal(r.invoice.status, "awaiting_payment");
assert.equal((await J(admin, "/api/home")).attention.paymentsNotInXero, 1);
// a Xero refresh must not undo it
await J(admin, "/api/invoices/refresh", "POST");
assert.equal((await J(admin, `/api/invoices/${inv.id}`)).invoice.amount_due, 150);
env.DB.raw.prepare("UPDATE xero_connection SET scopes = 'offline_access accounting.invoices accounting.payments accounting.settings.read'").run();
r = await J(admin, "/api/settings/payments", "PUT", { stripeAccount: "091", stripeAccountName: "Stripe Clearing", squareAccount: "092", squareAccountName: "Square Clearing" });
assert.equal(r.settings.squareAccount, "092");
let pays = (await J(tech, `/api/invoices/${inv.id}/payments`)).payments;
assert.deepEqual(pays.map((p) => [p.method, p.amount, p.xero_status, p.taken_by_name]), [["square", 100, "recorded", "Sam Nguyen"]]);
const xp = xeroState.payments.at(-1).body; assert.deepEqual([xp.Account.Code, xp.Amount, xp.Reference], ["092", 100, "Square 7Hx9"]);
assert.equal((await J(admin, "/api/home")).attention.paymentsNotInXero, 0);
await J(admin, "/api/invoices/refresh", "POST"); assert.equal((await J(admin, `/api/invoices/${inv.id}`)).invoice.amount_due, 150, "Xero now says 150 too");
console.log("✓ Square: part payment by a technician; held until the Xero account was chosen, then recorded in Xero (account 092, 'Square 7Hx9'); refresh keeps it");

// ---- Stripe
env.STRIPE_SECRET_KEY = "rk_test_booma"; env.STRIPE_WEBHOOK_SECRET = "whsec_test123";
r = await J(tech, `/api/invoices/${inv.id}/pay-link`, "POST", { send: "sms" });
assert.match(r.link, /^https:\/\/app\.boomapests\.com\.au\/p\/[2-9A-HJ-NP-Z]{8}$/); assert.match(r.qr, /^<svg .*<\/svg>$/); assert.equal(r.amountDue, 150);
assert.match(lastMsg().message, /^Hi Jasmin, here's the link to pay invoice BPC-INV0001 \(\$150\.00\) to Booma Pest Control by card: https:\/\/app\.boomapests\.com\.au\/p\//);
const code = r.link.split("/p/")[1];
assert.equal((await J(tech, `/api/invoices/${inv.id}/pay-link`, "POST", {})).link, r.link, "same link reused");
let page = await (await pub("/p/" + code)).text();
assert.match(page, /Amount to pay<\/p><p class="amt">\$150\.00/); assert.match(page, /No card fees/); assert.doesNotMatch(page, /Gate code/);
// customer taps Pay: checkout for exactly what's owing
let res = await pub(`/p/${code}/checkout`, { method: "POST" });
assert.equal(res.status, 303); const s1 = stripeState.sessions.at(-1);
assert.equal(res.headers.get("location"), s1.url);
assert.deepEqual([s1.amount_total, s1.currency, s1.metadata.invoice_id, s1.form["payment_method_types[0]"]], [15000, "aud", inv.id, "card"]);
assert.equal(s1.success_url, `https://app.boomapests.com.au/p/${code}?session={CHECKOUT_SESSION_ID}`);
// second tap reuses the same checkout (can't pay twice)
res = await pub(`/p/${code}/checkout`, { method: "POST" }); assert.equal(res.headers.get("location"), s1.url); assert.equal(stripeState.sessions.length, 1);
console.log("✓ Stripe pay link: SMS sent, QR made, page shows $150.00; checkout for 15000 cents AUD, card only; second tap reuses it");
// webhook: bad signature refused
const event = (sess, id = "evt_1") => JSON.stringify({ id, type: "checkout.session.completed", data: { object: sess } });
const sign = (body, t = Math.floor(Date.now() / 1000), secret = "whsec_test123") => `t=${t},v1=${createHmac("sha256", secret).update(t + "." + body).digest("hex")}`;
Object.assign(s1, { status: "complete", payment_status: "paid", payment_intent: "pi_123" });
let body = event(s1);
assert.equal((await pub("/stripe/webhook", { method: "POST", body, headers: { "Stripe-Signature": sign(body, undefined, "whsec_wrong") } })).status, 400);
assert.equal((await pub("/stripe/webhook", { method: "POST", body, headers: { "Stripe-Signature": sign(body, Math.floor(Date.now() / 1000) - 600) } })).status, 400);
assert.equal((await J(admin, `/api/invoices/${inv.id}`)).invoice.amount_due, 150, "nothing recorded from a forged webhook");
res = await pub("/stripe/webhook", { method: "POST", body, headers: { "Stripe-Signature": sign(body) } }); assert.equal(res.status, 200);
res = await pub("/stripe/webhook", { method: "POST", body, headers: { "Stripe-Signature": sign(body) } }); assert.equal((await res.json()).duplicate, true);
const body2 = event(s1, "evt_2"); await pub("/stripe/webhook", { method: "POST", body: body2, headers: { "Stripe-Signature": sign(body2) } }); // same session, new event id
// success page also records (idempotent)
page = await (await pub(`/p/${code}?session=${s1.id}`)).text(); assert.match(page, /Paid\. Thank you, Jasmin!/);
let i2 = (await J(admin, `/api/invoices/${inv.id}`)).invoice; assert.deepEqual([i2.status, i2.amount_due], ["paid", 0]);
pays = (await J(admin, `/api/invoices/${inv.id}/payments`)).payments;
assert.deepEqual(pays.map((p) => [p.method, p.amount, p.reference, p.xero_status]), [["square", 100, "7Hx9", "recorded"], ["stripe", 150, "pi_123", "recorded"]]);
assert.deepEqual([xeroState.payments.at(-1).body.Account.Code, xeroState.payments.at(-1).body.Amount], ["091", 150]);
assert.equal(xeroState.invoices.find((x) => x.InvoiceID === env.DB.raw.prepare("SELECT xero_invoice_id FROM invoices WHERE id = ?").get(inv.id).xero_invoice_id).Status, "PAID");
await J(admin, "/api/invoices/refresh", "POST"); assert.equal((await J(admin, `/api/invoices/${inv.id}`)).invoice.status, "paid");
assert.equal((await pub(`/p/${code}/checkout`, { method: "POST" })).headers.get("location"), "/p/" + code, "paid invoice can't be paid again");
assert.equal((await J(admin, `/api/invoices/${inv.id}/archive`, "POST", {})).__status, 409, "paid invoice can't be archived");
assert.equal((await J(tech, `/api/invoices/${inv.id}/pay-link`, "POST", {})).__status, 409);
console.log("✓ Stripe webhook: forged/old signatures refused; paid recorded once (3 notifications); Xero gets $150 into 091; invoice PAID in both");

// ---- staff screen catches up without the webhook (customer paid, webhook not arrived)
inv = await newInv(99);
const link2 = (await J(tech, `/api/invoices/${inv.id}/pay-link`, "POST", {})).link, code2 = link2.split("/p/")[1];
await pub(`/p/${code2}/checkout`, { method: "POST" });
const s2 = stripeState.sessions.at(-1); Object.assign(s2, { status: "complete", payment_status: "paid", payment_intent: "pi_456" });
r = await J(tech, `/api/invoices/${inv.id}/payments`); assert.equal(r.status, "paid"); assert.equal(r.payments[0].amount, 99);
console.log("✓ the waiting QR screen picks up the payment straight from Stripe, even before Stripe's notification");

// ---- two checkouts open: paying one closes the other; cancelled; Xero refuses
inv = await newInv(80);
const code3 = (await J(tech, `/api/invoices/${inv.id}/pay-link`, "POST", {})).link.split("/p/")[1];
await pub(`/p/${code3}/checkout`, { method: "POST" }); const s3 = stripeState.sessions.at(-1);
env.DB.raw.prepare("UPDATE pay_links SET stripe_session_amount = 1 WHERE code = ?").run(code3); // force a second checkout
await pub(`/p/${code3}/checkout`, { method: "POST" }); const s4 = stripeState.sessions.at(-1); assert.notEqual(s3.id, s4.id);
assert.match(await (await pub(`/p/${code3}?m=cancelled`)).text(), /Payment cancelled\. You haven(&#39;|')t been charged/);
xeroState.paymentFails = true;
Object.assign(s4, { status: "complete", payment_status: "paid", payment_intent: "pi_789" }); body = event(s4, "evt_9");
await pub("/stripe/webhook", { method: "POST", body, headers: { "Stripe-Signature": sign(body) } });
xeroState.paymentFails = false;
assert.ok(stripeState.expired.includes(s3.id), "the older checkout was closed when the new one opened");
let p3 = (await J(admin, `/api/invoices/${inv.id}/payments`)).payments[0]; assert.equal(p3.xero_status, "failed"); assert.match(p3.xero_error, /exceeds/);
let nx = await J(admin, "/api/payments/not-in-xero"); assert.equal(nx.payments.length, 1);
assert.equal((await J(tech, `/api/payments/${p3.id}/xero`, "POST")).__status, 403);
r = await J(admin, `/api/payments/${p3.id}/xero`, "POST"); assert.equal(r.payment.xero_status, "recorded");
assert.equal((await J(admin, "/api/payments/not-in-xero")).payments.length, 0);
console.log("✓ paying one checkout closes any other; cancelled message; Xero refusal shown and fixed with 'Try again'");

// ---- bad codes count toward the guessing limit
for (let i = 0; i < 30; i++) await pub("/p/ZZZZZZZ" + "23456789"[i % 8]);
assert.equal((await pub("/p/" + code)).status, 429);
console.log("✓ wrong pay codes are rate limited");
console.log("UPDATE 28 TESTS PASSED");
