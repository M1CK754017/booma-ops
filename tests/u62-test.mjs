// Update 62: business customers, recording a Stripe payment (checking Xero first), report viewer bar.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, ghlState, xeroState } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { abnValid } = await import(ROOT + "/src/routes/customers.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.payments accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const T = async (c, path) => { const r = await worker.fetch(new Request("https://t" + path, { headers: { Cookie: c } }), env, ctx); return { status: r.status, text: await r.text() }; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const msgs = () => outbound.filter((o) => String(o.url).endsWith("/conversations/messages")).map((o) => o.body);

// ---------- ABN ----------
assert.ok(abnValid("51 824 753 556")); assert.ok(abnValid("53004085616")); assert.ok(!abnValid("51 824 753 557")); assert.ok(!abnValid("1234"));
console.log("✓ ABN checksum");

// ---------- new business customer ----------
let r = await J(tech, "/api/customers/new", "POST", { kind: "business", businessName: "", firstName: "Dana", phone: "0412 345 678" });
assert.equal(r.__status, 400); assert.match(r.error, /business name/);
r = await J(tech, "/api/customers/new", "POST", { kind: "business", businessName: "Acme Storage Pty Ltd", abn: "51 824 753 557", phone: "0412 345 678" });
assert.equal(r.__status, 400); assert.match(r.error, /ABN doesn't look right/);
r = await J(tech, "/api/customers/new", "POST", { kind: "business", businessName: "Acme Storage Pty Ltd", accountsEmail: "accounts@", phone: "0412 345 678" });
assert.equal(r.__status, 400); assert.match(r.error, /accounts email/);
r = await J(tech, "/api/customers/new", "POST", { kind: "business", businessName: "Acme Storage Pty Ltd", abn: "51824753556", firstName: "Dana", lastName: "Kerr", contactRole: "Facilities manager",
  phone: "0412 345 678", email: "dana@acme.com.au", accountsEmail: "Accounts@Acme.com.au", address: { street: "4 Dock Rd", suburb: "Pinkenba", state: "QLD", postcode: "4008" },
  postal: { street: "PO Box 12", suburb: "Hamilton", state: "QLD", postcode: "4007" }, postalSame: false, customerType: "Commercial" });
assert.equal(r.__status, 201, JSON.stringify(r));
const acme = r.customer;
assert.equal(acme.name, "Acme Storage Pty Ltd"); assert.equal(acme.kind, "business");
const made = ghlState.created.at(-1);
assert.deepEqual([made.companyName, made.firstName, made.lastName, made.phone, made.email], ["Acme Storage Pty Ltd", "Dana", "Kerr", "+61412345678", "dana@acme.com.au"]);
let row = env.DB.raw.prepare("SELECT * FROM customers WHERE id = ?").get(acme.id);
assert.deepEqual([row.kind, row.abn, row.contact_person, row.contact_role, row.accounts_email, JSON.parse(row.postal_address).street],
  ["business", "51 824 753 556", "Dana Kerr", "Facilities manager", "accounts@acme.com.au", "PO Box 12"]);
let page = await J(tech, "/api/customer-page/" + acme.id);
assert.deepEqual(page.customer.business, { abn: "51 824 753 556", contactPerson: "Dana Kerr", contactRole: "Facilities manager", accountsEmail: "accounts@acme.com.au", postal: "PO Box 12 Hamilton QLD 4007" });
// a person is unchanged
r = await J(tech, "/api/customers/new", "POST", { firstName: "Pat", lastName: "Lee", phone: "0499 111 222", ignoreDuplicates: true });
assert.equal(r.customer.name, "Pat Lee"); assert.equal(ghlState.created.at(-1).companyName, undefined);
assert.equal((await J(tech, "/api/customer-page/" + r.customer.id)).customer.business, null);
console.log("✓ new business customer: business name, ABN (checked + formatted), contact person + role, accounts email, postal address; HighLevel company name set");

// Re-linking from HighLevel and refreshing never replace the business name with the contact person's name.
await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: made.id });
assert.equal(env.DB.raw.prepare("SELECT name FROM customers WHERE id = ?").get(acme.id).name, "Acme Storage Pty Ltd");
let det = await J(admin, `/api/customers/${acme.id}/details`);
assert.equal(det.customer.name, "Acme Storage Pty Ltd");
assert.deepEqual([det.details.kind, det.details.businessName, det.details.abn, det.details.accountsEmail, det.details.postalSame, det.details.postal.suburb],
  ["business", "Acme Storage Pty Ltd", "51 824 753 556", "accounts@acme.com.au", false, "Hamilton"]);
console.log("✓ linking/refreshing from HighLevel keeps the business name; edit form gets the business details");

// ---------- invoice to a business ----------
const newInv = async (customerId, price) => (await J(admin, "/api/invoices", "POST", { customerId, reference: "Commercial pest", lineItems: [{ description: "Commercial pest control", quantity: 1, unitPrice: price }] })).invoice;
let inv = await newInv(acme.id, 440);
const sent = xeroState.invoices.at(-1).sent;
assert.deepEqual([sent.Contact.Name, sent.Contact.EmailAddress], ["Acme Storage Pty Ltd", "accounts@acme.com.au"]);
await J(admin, `/api/invoices/${inv.id}/send`, "POST", { method: "email" });
let m = msgs().at(-1);
const acc = (ghlState.upserts || []).at(-1);
assert.deepEqual([acc.email, acc.companyName, acc.tags[0]], ["accounts@acme.com.au", "Acme Storage Pty Ltd", "booma-accounts"]);
assert.equal(m.contactId, "c_staff_accounts"); assert.match(m.html, /^<p>Hi there,/);
await J(admin, `/api/invoices/${inv.id}/send`, "POST", { method: "sms" });
m = msgs().at(-1); assert.equal(m.contactId, made.id); assert.match(m.message, /^Hi Dana, invoice /);
const upsertsBefore = (ghlState.upserts || []).length;
await J(admin, `/api/invoices/${inv.id}/send`, "POST", { method: "email", reminder: true });
assert.equal((ghlState.upserts || []).length, upsertsBefore, "accounts contact reused"); assert.equal(msgs().at(-1).contactId, "c_staff_accounts");
console.log("✓ business invoice: Xero contact = business name + accounts email; emails to the accounts address (Hi there), SMS to the contact person (Hi Dana)");

// Changing the accounts email makes a new accounts contact next time.
r = await J(admin, `/api/customers/${acme.id}/details`, "PUT", { ...det.details, accountsEmail: "ap@acme.com.au", address: { street: "4 Dock Rd", suburb: "Pinkenba", state: "QLD", postcode: "4008" } });
assert.equal(r.__status, 200, JSON.stringify(r)); assert.equal(r.customer.name, "Acme Storage Pty Ltd");
row = env.DB.raw.prepare("SELECT * FROM customers WHERE id = ?").get(acme.id);
assert.deepEqual([row.accounts_email, row.accounts_ghl_contact_id], ["ap@acme.com.au", null]);
assert.equal(ghlState.contactUpdates.at(-1).body.companyName, "Acme Storage Pty Ltd");
// Switching to a person: name follows HighLevel's first/last name again.
r = await J(admin, `/api/customers/${acme.id}/details`, "PUT", { ...det.details, kind: "person", address: {} });
assert.equal(r.customer.name, "Dana Kerr"); assert.equal(env.DB.raw.prepare("SELECT kind FROM customers WHERE id = ?").get(acme.id).kind, "person");
assert.equal(ghlState.contactUpdates.at(-1).body.companyName, "");
r = await J(admin, `/api/customers/${acme.id}/details`, "PUT", { ...det.details, address: {} });   // back to business
assert.equal(r.customer.name, "Acme Storage Pty Ltd");
console.log("✓ editing: accounts email change resets its contact; person ↔ business switches the name");

// ---------- recording a Stripe payment ----------
await J(admin, "/api/settings/payments", "PUT", { stripeAccount: "091", stripeAccountName: "Stripe Clearing", squareAccount: "092", squareAccountName: "Square Clearing" });
// (a) Xero doesn't have it: recorded in Xero into the Stripe account
inv = await newInv(acme.id, 200);
const nPay = xeroState.payments.length;
r = await J(tech, `/api/invoices/${inv.id}/payments`, "POST", { method: "stripe", amount: 200, reference: "pi_3QabC" });
assert.equal(r.__status, 201, JSON.stringify(r)); assert.equal(r.alreadyInXero, false);
assert.equal(r.payment.xero_status, "recorded"); assert.equal(r.invoice.status, "paid");
assert.equal(xeroState.payments.length, nPay + 1);
assert.deepEqual([xeroState.payments.at(-1).body.Account.Code, xeroState.payments.at(-1).body.Reference], ["091", "Stripe pi_3QabC"]);
// (b) the customer paid the Xero invoice online: Xero already has it → counted in Booma, not sent to Xero again, no second receipt
inv = await newInv(acme.id, 150);
const xr = xeroState.invoices.find((i) => i.InvoiceID === env.DB.raw.prepare("SELECT xero_invoice_id FROM invoices WHERE id = ?").get(inv.id).xero_invoice_id);
xr.AmountDue = 0; xr.AmountPaid = 150; xr.Status = "PAID";
const nMsgs = msgs().length;
r = await J(tech, `/api/invoices/${inv.id}/payments`, "POST", { method: "stripe", amount: 150 });
assert.equal(r.__status, 201); assert.equal(r.alreadyInXero, true);
assert.equal(xeroState.payments.length, nPay + 1, "nothing new sent to Xero");
assert.equal(r.payment.found_in_xero, 1); assert.equal(r.invoice.status, "paid"); assert.equal(msgs().length, nMsgs, "no receipt sent");
let pays = (await J(tech, `/api/invoices/${inv.id}/payments`)).payments;
assert.deepEqual(pays.map((p) => [p.method, p.amount, p.xero_status, p.found_in_xero]), [["stripe", 150, "recorded", 1]]);
await J(admin, "/api/invoices/refresh", "POST");
assert.deepEqual(Object.values(env.DB.raw.prepare("SELECT status, amount_due FROM invoices WHERE id = ?").get(inv.id)), ["paid", 0]);
// part paid online in Xero (50 of 300), Booma records the 50 → found; then another 100 by Stripe → sent to Xero
inv = await newInv(acme.id, 300);
const xr2 = xeroState.invoices.find((i) => i.InvoiceID === env.DB.raw.prepare("SELECT xero_invoice_id FROM invoices WHERE id = ?").get(inv.id).xero_invoice_id);
xr2.AmountDue = 250;
r = await J(tech, `/api/invoices/${inv.id}/payments`, "POST", { method: "stripe", amount: 50 });
assert.equal(r.alreadyInXero, true); assert.equal(r.invoice.amount_due, 250);
r = await J(tech, `/api/invoices/${inv.id}/payments`, "POST", { method: "stripe", amount: 100 });
assert.equal(r.alreadyInXero, false); assert.equal(r.invoice.amount_due, 150); assert.equal(xeroState.payments.length, nPay + 2);
// (c) Xero can't be reached: nothing recorded
inv = await newInv(acme.id, 99);
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => { const u = typeof input === "string" ? input : input.url; if (String(u).includes("api.xero.com/api.xro/2.0/Invoices?IDs")) throw new Error("down"); return realFetch(input, init); };
r = await J(tech, `/api/invoices/${inv.id}/payments`, "POST", { method: "stripe", amount: 99 });
globalThis.fetch = realFetch;
assert.equal(r.__status, 502); assert.match(r.error, /couldn't check Xero/);
assert.equal((await J(tech, `/api/invoices/${inv.id}/payments`)).payments.length, 0);
r = await J(tech, `/api/invoices/${inv.id}/payments`, "POST", { method: "cash", amount: 9 }); assert.equal(r.__status, 400);
// Square still works as before
r = await J(tech, `/api/invoices/${inv.id}/payments`, "POST", { method: "square", amount: 99, reference: "7Hx9" });
assert.equal(r.payment.xero_status, "recorded"); assert.equal(xeroState.payments.at(-1).body.Account.Code, "092");
console.log("✓ Stripe payment: recorded in Xero (account 091) when Xero hasn't got it; counted without re-sending when the customer paid the Xero invoice online (full or part); refused if Xero can't be checked; Square unchanged");

// ---------- report viewer bar ----------
const sub = (await J(tech, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin" })).submission;
let v = await T(tech, `/reports/${sub.id}?app=1&back=${encodeURIComponent("#/report/" + sub.id)}`);
assert.equal(v.status, 200); assert.match(v.text, /id="boomaBar"/); assert.match(v.text, new RegExp(`href="/forms/#/report/${sub.id}"`));
assert.match(v.text, /Preview \(not submitted yet\)/); assert.doesNotMatch(v.text, /data-pdf=/, "drafts have no PDF button");
v = await T(tech, `/reports/${sub.id}?app=1&back=${encodeURIComponent("javascript:alert(1)")}`);
assert.match(v.text, new RegExp(`href="/forms/#/done/${sub.id}"`)); assert.doesNotMatch(v.text, /javascript:alert/);
v = await T(tech, `/reports/${sub.id}?app=1&back=${encodeURIComponent('#/x"><script>')}`);
assert.doesNotMatch(v.text, /#\/x"><script>/);
v = await T(tech, `/reports/${sub.id}`);
assert.doesNotMatch(v.text, /boomaBar/, "customer/normal view unchanged");
// submitted report: Share / Save PDF button with the report number as the file name
env.DB.raw.prepare("UPDATE form_submissions SET status = 'submitted', report_number = 'GPR-000123', submitted_at = '2026-12-02T01:00:00Z' WHERE id = ?").run(sub.id);
v = await T(tech, `/reports/${sub.id}?app=1`);
assert.match(v.text, /data-print-pdf="\/api\/submissions\/[^"]+\/pdf" data-name="[^"]* - Pest Service Report GPR-000123\.pdf"[^>]*>Print \/ Save PDF</); assert.match(v.text, /GPR-000123<\/span>/);
const js = await (await worker.fetch(new Request("https://t/forms/app.js", { headers: { Cookie: tech } }), env, ctx)).text();
assert.match(js, /data-print-pdf/); // update 72: was data-share-pdf assert.match(js, /Record a Stripe payment/); assert.match(js, /A business/);
assert.doesNotMatch(js, /\/pdf" target="_blank" rel="noopener">Download PDF/);
console.log("✓ report viewer: ← Back to where you were (only #/ app addresses), Share / Save PDF on submitted reports, normal view unchanged");
console.log("\nAll update 62 checks passed.");
