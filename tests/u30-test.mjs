import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, squareState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017",
  SQUARE_APPLICATION_ID: "sq0idp-BOOMA", SQUARE_APPLICATION_SECRET: "sq0csp-secret", STRIPE_SECRET_KEY: "rk_test_booma" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.payments accounting.settings.read')").run();
env.DB.raw.prepare("INSERT INTO square_connection (id, merchant_id, access_token, refresh_token, expires_at, scopes) VALUES (1,'M','EAAA-1','r','2999-01-01T00:00:00Z','PAYMENTS_READ')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://ops.example/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://ops.example" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const msgs = () => outbound.filter((o) => String(o.url).endsWith("/conversations/messages")).map((o) => o.body);
await J(admin, "/api/settings/payments", "PUT", { stripeAccount: "091", squareAccount: "090" }); // Square → operating (bank) account
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const newInv = async (price) => (await J(admin, "/api/invoices", "POST", { customerId: cust.id, reference: "General pest", lineItems: [{ description: "General pest control", quantity: 1, unitPrice: price }] })).invoice;

// part payment by Square (recorded) → receipt says what's still owing
let inv = await newInv(285); let before = msgs().length;
let r = await J(tech, `/api/invoices/${inv.id}/payments`, "POST", { method: "square", amount: 85, reference: "eSox" });
assert.ok(r.payment.receipt_sent_at, JSON.stringify(r.payment));
let [sms, email] = msgs().slice(before);
assert.equal(sms.type, "SMS"); assert.equal(sms.message, `Hi Jasmin, thanks! We've received your payment of $85.00 for invoice BPC-INV0001. $200.00 is still owing. Your tax invoice: https://in.xero.com/xinv-1 - Booma Pest Control`);
assert.equal(email.type, "Email"); assert.equal(email.subject, "Payment received – invoice BPC-INV0001");
assert.match(email.html, /received your payment of <strong>\$85\.00<\/strong>/); assert.match(email.html, /Your tax invoice is attached/); assert.match(email.html, /href="https:\/\/in\.xero\.com\/xinv-1"/);
assert.equal(email.attachments.length, 1); assert.match(email.attachments[0], /^https:\/\/ops\.example\/p\/[2-9A-HJ-NP-Z]{8}\/invoice\/BPC-INV0001\.pdf$/);
// the attachment link serves Xero's PDF (shows the payment), no login needed
let pdf = await worker.fetch(new Request(email.attachments[0]), env, ctx);
assert.equal(pdf.status, 200); assert.equal(pdf.headers.get("content-type"), "application/pdf"); assert.equal(await pdf.text(), "%PDF-1.4 fake xinv-1 due 200");
console.log("✓ Square part payment: SMS 'received $85.00 … $200.00 still owing' + tax invoice link; email with the Xero PDF attached (shows $200 due)");

// Square tap paying the rest → "paid in full"; Square's own receipt screen hidden on iPhone
const tap = await J(tech, `/api/invoices/${inv.id}/square-tap`, "POST", { platform: "ios" });
assert.equal(JSON.parse(decodeURIComponent(tap.url.split("data=")[1])).options.skip_receipt, true);
squareState.payments.push({ id: "SQ1", order_id: "ord_SQ1", status: "COMPLETED", amount_money: { amount: 20000, currency: "AUD" }, receipt_number: "eSoy", created_at: new Date().toISOString() });
before = msgs().length;
await worker.fetch(new Request(`https://ops.example/sq/return?data=${encodeURIComponent(JSON.stringify({ status: "ok", transaction_id: "ord_SQ1", state: tap.state }))}`), env, ctx);
[sms, email] = msgs().slice(before);
assert.match(sms.message, /received your payment of \$200\.00 for invoice BPC-INV0001\. It's now paid in full\. Your tax invoice: https:\/\/in\.xero\.com\/xinv-1/);
assert.match(email.attachments[0], /^https:\/\/ops\.example\/p\/[^/]+\/invoice\/BPC-INV0001\.pdf$/);
let pays = (await J(admin, `/api/invoices/${inv.id}/payments`)).payments;
assert.ok(pays.every((p) => p.receipt_sent_at && !p.receipt_error));
console.log("✓ Square tap pays the rest: receipt says 'paid in full'; Square's own receipt screen is skipped on iPhone");

// resend; turning receipts off; PUBLIC_BASE_URL used for links
before = msgs().length; r = await J(tech, `/api/payments/${pays[0].id}/receipt`, "POST"); assert.ok(r.sentAt); assert.equal(msgs().length - before, 2);
await J(admin, "/api/settings/payments", "PUT", { stripeAccount: "091", squareAccount: "090", receipts: false });
assert.equal((await J(admin, "/api/settings/payments")).settings.receipts, false);
inv = await newInv(50); before = msgs().length;
r = await J(tech, `/api/invoices/${inv.id}/payments`, "POST", { method: "square", amount: 50 }); assert.equal(msgs().length, before, "no receipt when off");
assert.equal((await J(tech, `/api/payments/${r.payment.id}/receipt`, "POST")).__status, 409);
await J(admin, "/api/settings/payments", "PUT", { stripeAccount: "091", squareAccount: "090", receipts: true });
env.PUBLIC_BASE_URL = "https://app.boomapests.com.au"; before = msgs().length;
await J(tech, `/api/payments/${r.payment.id}/receipt`, "POST");
assert.match(msgs().slice(before)[1].attachments[0], /^https:\/\/app\.boomapests\.com\.au\/p\//);
console.log("✓ resend works; receipts can be turned off (and back on); links use the public address when set");

// customer not in HighLevel: payment still recorded, receipt error stored
const lone = env.DB.raw.prepare("INSERT INTO customers (id, name) VALUES ('cust_lone','Walk In')").run();
const inv3 = (await J(admin, "/api/invoices", "POST", { customerId: "cust_lone", lineItems: [{ description: "x", quantity: 1, unitPrice: 30 }] })).invoice;
if (inv3) { r = await J(tech, `/api/invoices/${inv3.id}/payments`, "POST", { method: "square", amount: 30 }); assert.equal(r.__status, 201); assert.match(r.payment.receipt_error || "", /isn't linked to HighLevel/); console.log("✓ customer not in HighLevel: payment still recorded, receipt problem shown"); }
console.log("UPDATE 30 TESTS PASSED");
