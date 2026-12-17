// Update 74: billing names – one customer invoiced under several business names, each its own Xero contact.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, xeroState } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { nameKey, looksSame } = await import(ROOT + "/src/routes/billing.js");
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
const sent = () => outbound.filter((o) => String(o.url).endsWith("/conversations/messages")).map((o) => o.body);
const upserts = () => outbound.filter((o) => String(o.url).endsWith("/contacts/upsert")).map((o) => o.body);
const line = (p) => [{ description: "General pest control", quantity: 1, unitPrice: p }];

// ---------- names that look the same ----------
assert.equal(nameKey("Smith Holdings Pty. Ltd."), "smith holdings");
assert.equal(nameKey("Jones & Co"), "jones and");
for (const [a, b] of [["Smith Holdings", "Smith Holdings Pty Ltd"], ["Smith Holdings", "smith  holdings."], ["Smith Holdings", "Smtih Holdings"], ["Coastal Property Group", "Coastal Proprety Group"], ["ABC Rentals", "A B C Rentals"]])
  assert.ok(looksSame(a, b), a + " ~ " + b);
for (const [a, b] of [["Smith Holdings", "Smith Rentals"], ["Jo Banks", "Jo Banks Plumbing"], ["Bay Cafe", "Bay Cafe 2"], ["ABC", "ABD"]])
  assert.ok(!looksSame(a, b), a + " ≠ " + b);
console.log("✓ near-duplicate check: Pty Ltd, punctuation, spacing and small typos match; different businesses don't");

// ---------- a customer with no billing names: nothing changes ----------
let r = await J(tech, "/api/customers/new", "POST", { kind: "person", firstName: "Jo", lastName: "Banks", phone: "0412 111 222", email: "jo@example.com", address: { street: "1 Main St", suburb: "Deagon", state: "QLD", postcode: "4017" } });
const cust = r.customer;
r = await J(admin, "/api/invoicing/customers/" + cust.id);
assert.deepEqual(r.customer.billTo, [{ id: "customer", name: "Jo Banks", own: true, abn: "", accountsEmail: "jo@example.com", postalAddress: "1 Main St Deagon QLD 4017" }]); // update 76: with details
r = await J(admin, "/api/invoices", "POST", { customerId: cust.id, reference: "Pest", lineItems: line(100) });
assert.equal(r.__status, 201, JSON.stringify(r)); assert.equal(r.invoice.contact_name, "Jo Banks"); assert.equal(r.invoice.billing_name_id, null);
const ownContact = env.DB.raw.prepare("SELECT xero_contact_id FROM customers WHERE id = ?").get(cust.id).xero_contact_id;
assert.ok(ownContact);
console.log("✓ customers without billing names invoice exactly as before (no Bill to needed)");

// ---------- adding billing names ----------
r = await J(tech, `/api/customers/${cust.id}/billing-names`, "POST", { name: "Banks Holdings Pty Ltd", abn: "51 824 753 556", accountsEmail: "Accounts@BanksHoldings.com.au", postalAddress: "PO Box 1, Deagon QLD 4017" });
assert.equal(r.__status, 201, JSON.stringify(r));
const holdings = r.name;
assert.deepEqual([holdings.name, holdings.abn, holdings.accountsEmail, holdings.inXero], ["Banks Holdings Pty Ltd", "51 824 753 556", "accounts@banksholdings.com.au", false]);
r = await J(tech, `/api/customers/${cust.id}/billing-names`, "POST", { name: "Banks Holdings" });
assert.equal(r.__status, 409); assert.equal(r.exact, true); assert.match(r.error, /already one of this customer's billing names/);
r = await J(tech, `/api/customers/${cust.id}/billing-names`, "POST", { name: "Banks Holdings", confirm: true });
assert.equal(r.__status, 409, "the same business can't be added twice, even when confirmed");
r = await J(tech, `/api/customers/${cust.id}/billing-names`, "POST", { name: "Bnaks Holdings Pty Ltd" });
assert.equal(r.__status, 409); assert.match(r.error, /^Did you mean "Banks Holdings Pty Ltd"\?/); assert.equal(r.similar.id, holdings.id); assert.ok(!r.exact);
r = await J(tech, `/api/customers/${cust.id}/billing-names`, "POST", { name: "Jo Banks." });
assert.equal(r.__status, 409); assert.match(r.error, /customer's own name/); assert.equal(r.similar.id, "customer");
r = await J(tech, `/api/customers/${cust.id}/billing-names`, "POST", { name: "Banks Rentals", accountsEmail: "not-an-email" });
assert.equal(r.__status, 400); assert.match(r.error, /accounts email/);
r = await J(tech, `/api/customers/${cust.id}/billing-names`, "POST", { name: "Banks Rentals", abn: "12 345 678 901" });
assert.equal(r.__status, 400); assert.match(r.error, /ABN/);
r = await J(tech, `/api/customers/${cust.id}/billing-names`, "POST", { name: "Banks Rentals" });
assert.equal(r.__status, 201); const rentals = r.name;
// someone confirms a near-duplicate on purpose
r = await J(office, `/api/customers/${cust.id}/billing-names`, "POST", { name: "Bank Rentals", confirm: true });
assert.equal(r.__status, 201); const bankRentals = r.name;
r = await J(tech, `/api/billing-names/${bankRentals.id}`, "DELETE"); assert.equal(r.__status, 403);
r = await J(tech, `/api/billing-names/${bankRentals.id}`, "PUT", { name: "x" }); assert.equal(r.__status, 403);
r = await J(office, `/api/billing-names/${bankRentals.id}`, "DELETE"); assert.equal(r.__status, 200);
r = await J(tech, `/api/customers/${cust.id}/billing-names`);
assert.deepEqual(r.options.map((o) => o.name), ["Jo Banks", "Banks Holdings Pty Ltd", "Banks Rentals"]); assert.equal(r.canEdit, false);
console.log("✓ billing names: anyone adds; exact duplicates refused; near-duplicates ask \"Did you mean …?\" (confirm adds); ABN/email checked; admin/office change and remove");

// ---------- invoices must say who they're billed to ----------
const nMsgs = sent().length;
r = await J(tech, "/api/invoices", "POST", { customerId: cust.id, reference: "Pest", lineItems: line(110) });
assert.equal(r.__status, 400); assert.match(r.error, /more than one billing name\. Choose who this is billed to \(Bill to\)/);
r = await J(tech, "/api/invoices", "POST", { customerId: cust.id, reference: "Pest", lineItems: line(110), billTo: bankRentals.id });
assert.equal(r.__status, 400); assert.match(r.error, /was removed/);
r = await J(tech, "/api/invoices", "POST", { customerId: cust.id, reference: "Pest", lineItems: line(110), billTo: "bil_nope" });
assert.equal(r.__status, 400); assert.match(r.error, /doesn't belong to this customer/);
r = await J(tech, "/api/invoices", "POST", { customerId: cust.id, reference: "Pest", lineItems: line(120), billTo: "customer" });
assert.equal(r.__status, 201); assert.equal(r.invoice.contact_name, "Jo Banks"); assert.equal(xeroState.invoices.at(-1).sent.Contact.ContactID, ownContact);
const nContacts = xeroState.contacts.length;
r = await J(tech, "/api/invoices", "POST", { customerId: cust.id, reference: "Office pest", lineItems: line(330), billTo: holdings.id });
assert.equal(r.__status, 201, JSON.stringify(r));
const hInv = r.invoice;
assert.equal(hInv.contact_name, "Banks Holdings Pty Ltd"); assert.equal(hInv.billing_name_id, holdings.id);
assert.deepEqual(xeroState.invoices.at(-1).sent.Contact, { Name: "Banks Holdings Pty Ltd", EmailAddress: "accounts@banksholdings.com.au" });
assert.equal(xeroState.contacts.length, nContacts + 1, "a new Xero contact for the business");
const hContact = env.DB.raw.prepare("SELECT xero_contact_id FROM billing_names WHERE id = ?").get(holdings.id).xero_contact_id;
assert.ok(hContact && hContact !== ownContact);
assert.equal(env.DB.raw.prepare("SELECT xero_contact_id FROM customers WHERE id = ?").get(cust.id).xero_contact_id, ownContact, "the customer's own contact is unchanged");
r = await J(tech, "/api/invoices", "POST", { customerId: cust.id, reference: "Office pest 2", lineItems: line(90), billTo: holdings.id });
assert.deepEqual(xeroState.invoices.at(-1).sent.Contact, { ContactID: hContact }, "next time by its Xero ID");
// a business already in Xero is linked, not duplicated
xeroState.contacts.push({ ContactID: "xexisting-9", Name: "Banks Rentals" });
r = await J(tech, "/api/invoices", "POST", { customerId: cust.id, reference: "Units", lineItems: line(220), billTo: rentals.id });
assert.equal(r.__status, 201);
assert.equal(env.DB.raw.prepare("SELECT xero_contact_id FROM billing_names WHERE id = ?").get(rentals.id).xero_contact_id, "xexisting-9");
const rInv = r.invoice;
r = await J(admin, "/api/invoices/" + hInv.id);
assert.equal(r.invoice.customer_name, "Jo Banks");
assert.equal(sent().length, nMsgs, "creating invoices sends nothing");
console.log("✓ invoices: Bill to required (no default); billed name on the invoice; its own Xero contact (new, then by ID; an existing Xero contact with that name is used)");

// ---------- emails go to the business's accounts email; texts to the customer ----------
r = await J(admin, `/api/invoices/${hInv.id}/send`, "POST", { method: "email" });
assert.equal(r.__status, 200, JSON.stringify(r));
const up = upserts().at(-1);
assert.deepEqual([up.email, up.companyName, up.tags], ["accounts@banksholdings.com.au", "Banks Holdings Pty Ltd", ["booma-accounts"]]);
const accId = env.DB.raw.prepare("SELECT accounts_ghl_contact_id FROM billing_names WHERE id = ?").get(holdings.id).accounts_ghl_contact_id;
let m = sent().at(-1);
assert.equal(m.contactId, accId); assert.equal(m.type, "Email"); assert.match(m.html, /Hi there/);
r = await J(admin, `/api/invoices/${hInv.id}/send`, "POST", { method: "sms" });
m = sent().at(-1);
assert.equal(m.contactId, cust.ghl_contact_id); assert.match(m.message, /^Hi Jo\b/);
// a billing name without an accounts email: email goes to the customer, greeted by name
r = await J(admin, `/api/invoices/${rInv.id}/send`, "POST", { method: "email" });
m = sent().at(-1); assert.equal(m.contactId, cust.ghl_contact_id); assert.match(m.html, /Hi Jo\b/);
// payment receipt
await J(admin, "/api/settings/payments", "PUT", { stripeAccount: "091", squareAccount: "092", bankAccountId: "a1", bankAccountName: "Business Bank Account" });
await fetch("http://stub/__noop").catch(() => {});
r = await J(office, `/api/invoices/${hInv.id}/payments`, "POST", { method: "square", amount: 330 });
assert.equal(r.__status, 201, JSON.stringify(r));
const two = sent().slice(-2);
assert.deepEqual([two[0].type, two[0].contactId], ["SMS", cust.ghl_contact_id]); assert.match(two[0].message, /^Hi Jo\b/);
assert.deepEqual([two[1].type, two[1].contactId], ["Email", accId]); assert.match(two[1].html, /Hi there/);
console.log("✓ messages: invoice/reminder/receipt emails go to the business's accounts email (\"Hi there\"); texts go to the customer by name");

// ---------- drafts remember the choice ----------
r = await J(tech, "/api/invoice-drafts", "POST", { customerId: cust.id, reference: "Later", lineItems: line(50), billTo: rentals.id });
const dr = r.draft; assert.equal(dr.bill_to, rentals.id);
r = await J(tech, "/api/invoice-drafts/" + dr.id);
assert.equal(r.draft.bill_to, rentals.id); assert.equal(r.customer.billTo.length, 3);
r = await J(tech, "/api/invoice-drafts/" + dr.id, "PUT", { reference: "Later", lineItems: line(55), billTo: "customer" });
assert.equal(r.draft.bill_to, "customer");
console.log("✓ drafts save and return Bill to");

// ---------- quotes ----------
r = await J(admin, "/api/quotes", "POST", { customerId: cust.id, title: "Termite barrier", depositType: "percent", depositValue: 20, options: [{ lineItems: [{ description: "Barrier", quantity: 1, unitPrice: 1000 }] }] });
assert.equal(r.__status, 201); let q = r.quote; assert.equal(q.bill_to, null, "a draft quote can wait");
r = await J(admin, `/api/quotes/${q.id}`);
assert.equal(r.billTo.length, 3);
r = await J(admin, `/api/quotes/${q.id}/send`, "POST", { method: "link" });
assert.equal(r.__status, 400); assert.match(r.error, /Choose who this quote is for \(Bill to\) before sending/);
r = await J(admin, `/api/quotes/${q.id}`, "PUT", { title: "Termite barrier", depositType: "percent", depositValue: 20, options: [{ lineItems: [{ description: "Barrier", quantity: 1, unitPrice: 1000 }] }], billTo: holdings.id });
assert.equal(r.quote.bill_to, holdings.id); assert.equal(r.quote.bill_to_name, "Banks Holdings Pty Ltd");
r = await J(admin, `/api/quotes/${q.id}/send`, "POST", { method: "link" });
assert.equal(r.__status, 200, JSON.stringify(r));
const page = await (await worker.fetch(new Request(r.link), env, ctx)).text();
assert.match(page, /For Banks Holdings Pty Ltd \(ABN 51 824 753 556\)<br>Attention: Jo Banks/);
// removing the name later doesn't change a sent quote
const draftQ = (await J(admin, "/api/quotes", "POST", { customerId: cust.id, title: "Draft", options: [{ lineItems: [{ description: "x", quantity: 1, unitPrice: 10 }] }], billTo: rentals.id })).quote;
assert.equal(draftQ.bill_to, rentals.id);
r = await J(admin, `/api/quotes/${q.id}/accept`, "POST", { option: 0, name: "Jo" });
assert.equal(r.__status, 200, JSON.stringify(r)); assert.ok(r.depositInvoice, JSON.stringify(r));
const dep = env.DB.raw.prepare("SELECT * FROM invoices WHERE id = ?").get(r.depositInvoice.id);
assert.deepEqual([dep.contact_name, dep.billing_name_id, dep.kind], ["Banks Holdings Pty Ltd", holdings.id, "deposit"]);
assert.deepEqual(xeroState.invoices.at(-1).sent.Contact, { ContactID: hContact });
// the final invoice follows the quote, whatever the screen sends
r = await J(admin, "/api/invoices", "POST", { customerId: cust.id, quoteId: q.id, reference: "Final", lineItems: [{ description: "Barrier", quantity: 1, unitPrice: 1000 }, { description: "Less deposit", quantity: 1, unitPrice: -200 }], billTo: rentals.id });
assert.equal(r.__status, 201, JSON.stringify(r)); assert.equal(r.invoice.contact_name, "Banks Holdings Pty Ltd"); assert.equal(r.invoice.kind, "balance");
console.log("✓ quotes: Bill to needed before sending; customer page shows the business (ABN, attention); deposit and final invoices go to the quote's business");

// ---------- removing and renaming ----------
r = await J(admin, `/api/billing-names/${rentals.id}`, "DELETE"); assert.equal(r.__status, 200);
assert.equal(env.DB.raw.prepare("SELECT bill_to FROM invoice_drafts WHERE id = ?").get(dr.id).bill_to, "customer", "a draft that chose another name keeps its choice");
assert.equal(env.DB.raw.prepare("SELECT bill_to FROM quotes WHERE id = ?").get(draftQ.id).bill_to, null, "a draft quote must choose again");
assert.equal(env.DB.raw.prepare("SELECT contact_name FROM invoices WHERE id = ?").get(rInv.id).contact_name, "Banks Rentals", "past invoices keep it");
r = await J(admin, `/api/customers/${cust.id}/billing-names`);
assert.deepEqual(r.names.map((n) => n.name), ["Banks Holdings Pty Ltd"]);
assert.equal(r.own.owing, 220, "own name: 100 + 120 owing"); // 100 + 120
assert.equal(r.names[0].owing, 90 + 200 + 800, "Holdings: the 90 invoice, the deposit and the final invoice"); assert.equal(r.canEdit, true);
r = await J(office, `/api/billing-names/${holdings.id}`, "PUT", { name: "Banks Group Holdings", abn: "51 824 753 556", accountsEmail: "accounts@banksholdings.com.au" });
assert.equal(r.__status, 200, JSON.stringify(r)); assert.equal(r.renamed, true); assert.equal(r.name.inXero, false, "renamed: new invoices use the new name's Xero contact");
r = await J(office, `/api/billing-names/${holdings.id}`, "PUT", { name: "Jo Banks" });
assert.equal(r.__status, 409); assert.match(r.error, /Did you mean "Jo Banks"/);
console.log("✓ removed names aren't offered (past invoices keep them; draft quotes choose again); renaming moves new invoices to the new Xero contact; owing per business");
console.log("UPDATE 74 TESTS PASSED");
