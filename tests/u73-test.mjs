// Update 73: bank transfer payments recorded in Xero (admin/office), and the hourly check that picks up invoices paid in Xero.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, xeroState } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_office", "office@b.com", "office", "Olivia Office"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.payments accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), office = await login("office@b.com"), tech = await login("tech@b.com");
const msgs = () => outbound.filter((o) => String(o.url).endsWith("/conversations/messages")).map((o) => o.body);
const today = new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 10);
const dayAdd = (n) => new Date(Date.parse(today + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// the migration kept the table and widened the rule
const sql = env.DB.raw.prepare("SELECT sql FROM sqlite_master WHERE name = 'payments'").get().sql;
assert.match(sql, /method IN \('stripe','square','bank'\)/); assert.match(sql, /found_in_xero/); assert.match(sql, /square_payment_id/);
assert.ok(env.DB.raw.prepare("SELECT name FROM sqlite_master WHERE name = 'idx_payments_square'").get(), "Square unique index kept");
console.log("✓ migration 0039: payments accept 'bank', all columns and indexes kept");

let r = await J(tech, "/api/customers/new", "POST", { kind: "person", firstName: "Jo", lastName: "Banks", phone: "0412 111 222", email: "jo@example.com", address: { street: "1 Main St", suburb: "Deagon", state: "QLD", postcode: "4017" } });
assert.equal(r.__status, 201, JSON.stringify(r));
const cust = r.customer;
const newInv = async (price) => (await J(admin, "/api/invoices", "POST", { customerId: cust.id, reference: "General pest", lineItems: [{ description: "General pest control", quantity: 1, unitPrice: price }] })).invoice;
const xeroOf = (inv) => xeroState.invoices.find((i) => i.InvoiceID === env.DB.raw.prepare("SELECT xero_invoice_id FROM invoices WHERE id = ?").get(inv.id).xero_invoice_id);

// ---------- settings: the bank account ----------
r = await J(admin, "/api/settings/payments");
assert.ok(r.accounts.some((a) => a.type === "BANK" && a.id === "a1"), "Xero bank accounts listed with their IDs");
assert.equal(r.settings.bankAccountId, "");
let inv = await newInv(220);
r = await J(admin, `/api/invoices/${inv.id}/payments`, "POST", { method: "bank", amount: 220, paidOn: today });
assert.equal(r.__status, 201); assert.equal(r.payment.xero_status, "not_set_up"); assert.match(r.payment.xero_error, /bank account transfers go into/);
assert.equal(r.invoice.status, "paid", "counted in Booma even before the account is chosen");
const waitingId = r.payment.id;
const nBefore = xeroState.payments.length;
r = await J(admin, "/api/settings/payments", "PUT", { stripeAccount: "091", stripeAccountName: "Stripe Clearing", squareAccount: "092", squareAccountName: "Square Clearing", bankAccountId: "a1", bankAccountName: "Business Bank Account" });
assert.deepEqual([r.settings.bankAccountId, r.settings.bankAccountName], ["a1", "Business Bank Account"]);
assert.equal(env.DB.raw.prepare("SELECT xero_status FROM payments WHERE id = ?").get(waitingId).xero_status, "recorded", "waiting transfer sent once the account is chosen");
assert.equal(xeroState.payments.length, nBefore + 1);
assert.deepEqual(xeroState.payments.at(-1).body.Account, { AccountID: "a1" }, "recorded by the bank account's ID");
// saving without the bank field (an older screen) keeps the bank account
r = await J(admin, "/api/settings/payments", "PUT", { stripeAccount: "091", stripeAccountName: "Stripe Clearing", squareAccount: "092", squareAccountName: "Square Clearing" });
assert.equal(r.settings.bankAccountId, "a1");
console.log("✓ Settings › Payments: bank account chosen by ID; a transfer saved before that goes to Xero once it's chosen");

// ---------- recording a transfer ----------
inv = await newInv(330);
const nPay = xeroState.payments.length, nMsgs = msgs().length;
r = await J(tech, `/api/invoices/${inv.id}/payments`, "POST", { method: "bank", amount: 330 });
assert.equal(r.__status, 403); assert.match(r.error, /Only the office/);
r = await J(office, `/api/invoices/${inv.id}/payments`, "POST", { method: "bank", amount: 330, paidOn: dayAdd(1) });
assert.equal(r.__status, 400); assert.match(r.error, /future/);
r = await J(office, `/api/invoices/${inv.id}/payments`, "POST", { method: "bank", amount: 330, paidOn: "2026-02-30x" });
assert.equal(r.__status, 400); assert.match(r.error, /date the money arrived/);
r = await J(office, `/api/invoices/${inv.id}/payments`, "POST", { method: "bank", amount: 330, paidOn: dayAdd(-400) });
assert.equal(r.__status, 400); assert.match(r.error, /more than a year ago/);
r = await J(office, `/api/invoices/${inv.id}/payments`, "POST", { method: "bank", amount: 400, paidOn: today });
assert.equal(r.__status, 400); assert.match(r.error, /more than is owing/);
assert.equal(xeroState.payments.length, nPay, "nothing sent for refused attempts");
// a technician's "paid on site" note is cleared once the transfer is recorded
await J(tech, `/api/invoices/${inv.id}/paid-on-site`, "POST", { method: "Bank transfer" });
r = await J(office, `/api/invoices/${inv.id}/payments`, "POST", { method: "bank", amount: 130, paidOn: dayAdd(-2), reference: " Jo Banks INV " });
assert.equal(r.__status, 201, JSON.stringify(r)); assert.equal(r.alreadyInXero, false);
assert.equal(r.payment.xero_status, "recorded"); assert.equal(r.payment.paid_on, dayAdd(-2)); assert.equal(r.invoice.amount_due, 200); assert.equal(r.invoice.status, "awaiting_payment");
const sent = xeroState.payments.at(-1).body;
assert.deepEqual([sent.Account, sent.Date, sent.Amount, sent.Reference], [{ AccountID: "a1" }, dayAdd(-2), 130, "Bank transfer Jo Banks INV"]);
assert.equal(r.invoice.paid_on_site_method, null, "the note is cleared");
assert.equal(msgs().length, nMsgs + 2, "receipt SMS + email");
r = await J(admin, `/api/invoices/${inv.id}/payments`, "POST", { method: "bank", amount: 200 });
assert.equal(r.payment.paid_on, today, "date defaults to today"); assert.equal(r.invoice.status, "paid");
const rows = (await J(admin, `/api/invoices/${inv.id}/payments`)).payments;
assert.deepEqual(rows.map((p) => [p.method, p.amount, p.xero_status]), [["bank", 130, "recorded"], ["bank", 200, "recorded"]]);
console.log("✓ bank transfer: admin/office only; date checked (not future, not over a year); recorded in Xero into the bank account with its date and reference; part payments; receipt sent; paid-on-site note cleared");

// ---------- already matched in Xero: counted, not sent again ----------
inv = await newInv(150);
const xr = xeroOf(inv); xr.AmountDue = 0; xr.AmountPaid = 150; xr.Status = "PAID";
const n2 = xeroState.payments.length, m2 = msgs().length;
r = await J(office, `/api/invoices/${inv.id}/payments`, "POST", { method: "bank", amount: 150, paidOn: today });
assert.equal(r.__status, 201); assert.equal(r.alreadyInXero, true); assert.equal(r.payment.found_in_xero, 1);
assert.equal(xeroState.payments.length, n2, "not sent to Xero twice"); assert.equal(msgs().length, m2, "no receipt for a payment Xero already had");
// Xero can't be checked: nothing recorded
inv = await newInv(90);
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => { const u = typeof input === "string" ? input : input.url; if (String(u).includes("api.xero.com/api.xro/2.0/Invoices?IDs")) throw new Error("down"); return realFetch(input, init); };
r = await J(office, `/api/invoices/${inv.id}/payments`, "POST", { method: "bank", amount: 90, paidOn: today });
globalThis.fetch = realFetch;
assert.equal(r.__status, 502); assert.match(r.error, /couldn't check Xero/);
assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM payments WHERE invoice_id = ?").get(inv.id).n, 0);
console.log("✓ a transfer already matched in Xero is counted without sending it again; refused if Xero can't be checked");

// Stripe and Square still use their account codes
inv = await newInv(50);
r = await J(tech, `/api/invoices/${inv.id}/payments`, "POST", { method: "square", amount: 50 });
assert.equal(r.payment.xero_status, "recorded"); assert.deepEqual(xeroState.payments.at(-1).body.Account, { Code: "092" });
console.log("✓ Square payments unchanged (account code 092)");

// ---------- hourly check ----------
const paidInXero = await newInv(77), stillOpen = await newInv(66);
const px = xeroOf(paidInXero); px.AmountDue = 0; px.AmountPaid = 77; px.Status = "PAID";
xeroState.paymentFails = true;
const waitInv = await newInv(40);
r = await J(office, `/api/invoices/${waitInv.id}/payments`, "POST", { method: "bank", amount: 40, paidOn: today });
assert.equal(r.payment.xero_status, "failed");
xeroState.paymentFails = false;
const waits = []; await worker.scheduled({ cron: "0 * * * *", scheduledTime: Date.parse(today + "T02:00:00Z") }, env, { waitUntil: (p) => waits.push(p) }); await Promise.all(waits);
const st = (i) => ({ ...env.DB.raw.prepare("SELECT status, amount_due FROM invoices WHERE id = ?").get(i.id) });
assert.deepEqual(st(paidInXero), { status: "paid", amount_due: 0 }, "paid in Xero → paid in Booma without opening the list");
assert.deepEqual(st(stillOpen), { status: "awaiting_payment", amount_due: 66 });
assert.equal(env.DB.raw.prepare("SELECT xero_status FROM payments WHERE invoice_id = ?").get(waitInv.id).xero_status, "recorded", "failed payment retried");
assert.deepEqual(st(waitInv), { status: "paid", amount_due: 0 });
// not connected: the check does nothing (and doesn't break the run)
env.DB.raw.prepare("DELETE FROM xero_connection").run();
const { checkXeroPayments } = await import(ROOT + "/src/routes/invoices.js");
assert.deepEqual(await checkXeroPayments(env), { skipped: "Xero isn't connected" });
console.log("✓ hourly check: invoices paid in Xero show as paid; payments that didn't reach Xero are retried; skipped when Xero isn't connected");
console.log("UPDATE 73 TESTS PASSED");
