import { register as __reg } from "node:module"; __reg(new URL("./loader.mjs", import.meta.url).href); // update 122: cloudflare:sockets stand-in
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, xeroState, ghlState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", STRIPE_SECRET_KEY: "rk_test_booma", STRIPE_WEBHOOK_SECRET: "whsec_t" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const connect = () => env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = async (c, path, method = "GET", body) => worker.fetch(new Request("https://t" + path, { method, redirect: "manual", headers: { ...(c ? { Cookie: c } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx);
const pub = async (path, form) => worker.fetch(new Request("https://t" + path, { method: form ? "POST" : "GET", redirect: "manual", headers: form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}, body: form ? new URLSearchParams(form) : undefined }), env, ctx);
const admin = await login("admin@b.com");
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const plus = (n) => new Date(Date.parse(today + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const cust = (await (await call(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).json()).customer;
const options = [
  { name: "Chemical barrier", description: "Termidor treated zone around the house.", lineItems: [{ description: "Chemical soil barrier – 60 lineal metres", quantity: 1, unitPrice: 3300 }, { description: "Drill and inject concrete paths", quantity: 1, unitPrice: 550 }] },
  { name: "Baiting system", description: "In-ground monitoring and baiting stations.", lineItems: [{ description: "Install 22 bait stations", quantity: 22, unitPrice: 75 }, { description: "12 months monitoring", quantity: 1, unitPrice: 880 }] }
];

// defaults + draft
let j = await (await call(admin, "/api/quotes/defaults")).json(); assert.equal(j.validDays, 30); assert.equal(j.validUntil, plus(30));
let r = await call(admin, "/api/quotes", "POST", { customerId: cust.id, title: "Termite protection", options: [{ lineItems: [{ description: "", quantity: 1, unitPrice: "" }] }] }); assert.equal(r.status, 201);
j = await r.json(); const id = j.quote.id;
assert.equal(j.quote.quote_number, "BPC-Q0001"); assert.equal(j.quote.status, "draft"); assert.equal(j.quote.valid_until, plus(30));
console.log("✓ draft quote", j.quote.quote_number, "valid until", j.quote.valid_until, "(30 days); half-finished draft allowed");
r = await call(admin, `/api/quotes/${id}/send`, "POST", { method: "sms" }); assert.equal(r.status, 400);
j = await (await call(admin, "/api/quotes/" + id)).json(); assert.equal(j.link, null);
// draft link is not viewable... (no link issued). Save options + 30% deposit
r = await call(admin, "/api/quotes/" + id, "PUT", { title: "Termite protection", intro: "Following your inspection.", options, depositType: "percent", depositValue: 30, validUntil: plus(30) }); j = await r.json();
assert.equal(r.status, 200, JSON.stringify(j)); assert.deepEqual(j.quote.options.map((o) => o.total), [3850, 2530]); assert.deepEqual(j.quote.options.map((o) => o.deposit), [1155, 759]);
console.log("✓ two options:", j.quote.options.map((o) => `${o.name} $${o.total} (deposit $${o.deposit})`).join(" | "));
r = await call(admin, "/api/quotes/" + id, "PUT", { options, depositType: "percent", depositValue: 130 }); assert.equal(r.status, 400);

// send
r = await call(admin, `/api/quotes/${id}/send`, "POST", { method: "sms" }); j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
const sms = outbound.filter((o) => o.url.endsWith("/conversations/messages")).pop().body.message; assert.match(sms, /BPC-Q0001/); assert.match(sms, /https:\/\/t\/q\//);
const token = j.link.split("/q/")[1];
console.log("✓ sent by SMS:", sms.replace(token, "<link>"));

// public page: no login needed, shows both options, no internal details
r = await pub("/q/" + token); assert.equal(r.status, 200); let page = await r.text();
for (const s of ["BPC-Q0001", "Chemical barrier", "Baiting system", "$3,850.00", "$2,530.00", "Deposit on acceptance (30%)", "$1,155.00", "Accept quote", "Jasmin Spletter"]) assert.ok(page.includes(s), "page missing " + s);
r = await pub("/q/" + token.slice(0, -2) + "zz"); assert.equal(r.status, 404);
r = await pub("/q/" + (token === "ZZZZZZZZ" ? "YYYYYYYY" : "ZZZZZZZZ")); assert.equal(r.status, 404);
console.log("✓ customer page opens without login and shows both options; tampered links are refused");

// accept online without Xero connected -> accepted, deposit flagged
r = await pub(`/q/${token}/accept`, { option: "1", name: "" }); assert.equal(r.status, 400);
r = await pub(`/q/${token}/accept`, { option: "9", name: "Jasmin Spletter" }); assert.equal(r.status, 400);
r = await pub(`/q/${token}/accept`, { option: "1", name: "Jasmin Spletter" }); assert.equal(r.status, 303);
j = await (await call(admin, "/api/quotes/" + id)).json();
assert.equal(j.quote.status, "accepted"); assert.equal(j.quote.accepted_option, 1); assert.equal(j.quote.accepted_total, 2530); assert.equal(j.quote.accepted_via, "online"); assert.equal(j.quote.deposit_invoice_id, null);
assert.ok(outbound.some((o) => o.url.endsWith("/notes") && /Quote BPC-Q0001 accepted online by Jasmin Spletter: Baiting system/.test(JSON.stringify(o.body))));
page = await (await pub("/q/" + token)).text(); assert.ok(page.includes("Quote accepted")); assert.ok(page.includes("We'll send the deposit invoice shortly"));
let h = await (await call(admin, "/api/home")).json(); assert.equal(h.attention.depositsToInvoice, 1); assert.equal(h.attention.quotesToBook, 1); assert.equal(h.quotes.acceptedThisMonth, 1); assert.equal(h.quotes.acceptedValue, 2530);
console.log("✓ accepted online (Baiting system $2,530). Xero not connected: acceptance still recorded, deposit flagged on home");
r = await pub(`/q/${token}/accept`, { option: "0", name: "Someone Else" }); assert.equal(r.status, 303); assert.match(r.headers.get("Location"), /answered/);
j = await (await call(admin, "/api/quotes/" + id)).json(); assert.equal(j.quote.accepted_option, 1);
console.log("✓ a second acceptance attempt changes nothing");

// deposit invoice once Xero is connected
connect();
r = await call(admin, `/api/quotes/${id}/deposit-invoice`, "POST"); j = await r.json(); assert.equal(r.status, 201, JSON.stringify(j));
assert.equal(j.invoice.total, 759); assert.equal(j.invoice.kind, "deposit"); assert.equal(j.invoice.due_date, today);
assert.match(xeroState.invoices.at(-1).sent.LineItems[0].Description, /Deposit \(30%\) for quote BPC-Q0001 – Termite protection \(Baiting system\)/);
r = await call(admin, `/api/quotes/${id}/deposit-invoice`, "POST"); assert.equal(r.status, 409);
page = await (await pub("/q/" + token)).text(); assert.ok(page.includes("View and pay deposit")); assert.ok(page.includes("$759.00"));
{ const href = (page.match(/href="([^"]+)">View and pay deposit/) || [])[1] || "";
  if (env.STRIPE_SECRET_KEY) assert.match(href, /\/p\/[2-9A-HJ-NP-Z]{8}$/, "deposit button opens Booma's invoice page: " + href);
  console.log("  deposit button →", href); }
console.log("✓ deposit invoice", j.invoice.invoice_number, "$" + j.invoice.total, "due today; customer page now shows 'View and pay deposit'");

// balance invoice: prefilled lines less deposit
const q = (await (await call(admin, "/api/quotes/" + id)).json());
const lines = q.quote.options[1].lineItems.concat([{ description: "Less deposit invoiced (" + j.invoice.invoice_number + ")", quantity: 1, unitPrice: -759 }]);
r = await call(admin, "/api/invoices", "POST", { customerId: "cus_wrong", quoteId: id, lineItems: lines }); assert.equal(r.status, 400);
r = await call(admin, "/api/invoices", "POST", { customerId: cust.id, quoteId: id, reference: "BPC-Q0001", lineItems: lines }); j = await r.json(); assert.equal(r.status, 201, JSON.stringify(j));
assert.equal(j.invoice.total, 1771); assert.equal(j.invoice.kind, "balance");
j = await (await call(admin, "/api/quotes/" + id)).json(); assert.equal(j.quote.status, "invoiced"); assert.equal(j.invoices.length, 2);
r = await call(admin, `/api/quotes/${id}/reopen`, "POST"); assert.equal(r.status, 409);
console.log("✓ balance invoice $1,771 ($2,530 less $759 deposit); quote marked invoiced and locked");

// second quote: fixed-amount deposit, accepted by staff with Xero connected -> deposit invoice raised automatically
j = await (await call(admin, "/api/quotes", "POST", { customerId: cust.id, title: "Rodent proofing", options: [{ lineItems: [{ description: "Seal entry points", quantity: 1, unitPrice: 640 }] }], depositType: "amount", depositValue: 200 })).json(); const id2 = j.quote.id;
assert.equal(j.quote.quote_number, "BPC-Q0002"); assert.equal(j.quote.options[0].deposit, 200);
r = await call(admin, `/api/quotes/${id2}/accept`, "POST", { option: 0, name: "Jasmin (by phone)" }); j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
assert.equal(j.depositInvoice.total, 200); assert.equal(j.quote.accepted_via, "staff");
console.log("✓ fixed $200 deposit: accepted by phone, deposit invoice", j.depositInvoice.invoice_number, "created automatically");
// reopen blocked (has invoice); decline + expiry on a third
j = await (await call(admin, "/api/quotes", "POST", { customerId: cust.id, options: [{ lineItems: [{ description: "General pest", quantity: 1, unitPrice: 285 }] }] })).json(); const id3 = j.quote.id;
j = await (await call(admin, `/api/quotes/${id3}/send`, "POST", { method: "link" })).json(); const t3 = j.link.split("/q/")[1];
env.DB.raw.prepare("UPDATE quotes SET valid_until = '2026-01-01' WHERE id = ?").run(id3);
page = await (await pub("/q/" + t3)).text(); assert.ok(page.includes("This quote expired")); assert.ok(!page.includes("Accept quote"));
r = await pub(`/q/${t3}/accept`, { option: "0", name: "X Y" }); assert.match(r.headers.get("Location"), /answered/);
j = await (await call(admin, "/api/quotes?status=expired")).json(); assert.equal(j.quotes.length, 1); assert.equal(j.quotes[0].display_status, "expired");
env.DB.raw.prepare("UPDATE quotes SET valid_until = ? WHERE id = ?").run(plus(5), id3);
r = await pub(`/q/${t3}/decline`, { reason: "Too expensive" }); assert.equal(r.status, 303);
j = await (await call(admin, "/api/quotes/" + id3)).json(); assert.equal(j.quote.status, "declined"); assert.equal(j.quote.decline_reason, "Too expensive");
r = await call(admin, `/api/quotes/${id3}/reopen`, "POST"); j = await r.json(); assert.equal(j.quote.status, "sent");
console.log("✓ expired quotes can't be accepted; decline records the reason; a declined quote can be reopened");
r = await call(admin, "/api/quotes/" + id3, "DELETE"); assert.equal(r.status, 409);

// timeline + list + booking marks the quote booked
j = await (await call(admin, "/api/customer-page/" + cust.id)).json(); assert.equal(j.counts.quote, 3);
assert.ok(j.entries.some((e) => e.type === "quote" && e.status === "Invoiced" && e.link === "#/quote/" + id && e.linkLabel === "Open quote"));
h = await (await call(admin, "/api/home")).json(); assert.equal(h.attention.quotesToBook, 1); assert.equal(h.quotes.open, 1); assert.equal(h.quotes.openValue, 285);
r = await call(admin, "/api/schedule", "POST", { contactId: "c_jasmin", calendarId: "cal_a", title: "Rodent proofing – Jasmin Spletter", date: plus(2), start: "09:00", end: "11:00", technicianId: "u_sam", address: "259 Brighton Road", quoteId: id2 });
j = await r.json(); assert.equal(r.status, 201, JSON.stringify(j));
const sent = outbound.filter((o) => o.method === "POST" && o.url.endsWith("/calendars/events/appointments")).pop().body;
assert.equal(sent.startTime, plus(2) + "T09:00:00+10:00"); assert.equal(sent.assignedUserId, "u_sam"); assert.equal(sent.toNotify, false); assert.equal(sent.appointmentStatus, "confirmed");
j = await (await call(admin, `/api/schedule?from=${plus(2)}&to=${plus(2)}`)).json(); assert.ok(j.jobs.some((x) => x.title.startsWith("Rodent proofing") && x.technician === "Sam Nguyen" && x.start === "09:00")); assert.ok(j.calendars.length >= 2);
h = await (await call(admin, "/api/home")).json(); assert.equal(h.attention.quotesToBook, 0);
console.log("✓ booked a job from the quote: appears in the schedule for Sam at 9:00am; quote no longer waiting to be booked");
r = await call(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "x", date: plus(2), start: "09:00", end: "08:00" }); assert.equal(r.status, 400);
r = await call(await login("tech@b.com"), "/api/schedule", "POST", { contactId: "c_jasmin", title: "x", date: plus(2), start: "09:00" }); assert.equal(r.status, 403);

// termite report recommending treatment -> needs a quote
env.DB.raw.prepare("INSERT INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, submitted_at) VALUES ('sub_t','termite-inspection-report',2,'TIR-000009',?, 'u_tech','submitted',?,?)").run(cust.id, JSON.stringify({ clientName: "Jasmin Spletter", treatmentRecommended: "Yes" }), new Date().toISOString());
h = await (await call(admin, "/api/home")).json(); assert.equal(h.attention.reportsNeedingQuote, 1);
j = await (await call(admin, "/api/submissions?status=submitted&filter=needsquote")).json(); assert.equal(j.submissions[0].id, "sub_t");
await call(admin, "/api/quotes", "POST", { customerId: cust.id, submissionId: "sub_t", options: [{ lineItems: [] }] });
h = await (await call(admin, "/api/home")).json(); assert.equal(h.attention.reportsNeedingQuote, 0);
console.log("✓ a termite report that recommends treatment is flagged until a quote exists for it");
r = await call(admin, "/api/settings/quotes", "PUT", { validDays: 14, prefix: "BPC-Q", terms: "Custom terms." }); assert.equal(r.status, 200);
j = await (await call(admin, "/api/quotes/defaults")).json(); assert.equal(j.validUntil, plus(14)); assert.equal(j.terms, "Custom terms.");
console.log("QUOTE TESTS PASSED");
