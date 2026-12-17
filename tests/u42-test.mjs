import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, ghlState, xeroState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_ABN: "12 345 678 901", BUSINESS_EMAIL: "office@boomapests.com.au", STRIPE_SECRET_KEY: "rk_test_booma" };
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.settings.read')").run();
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const P = async (path, method = "GET", form) => worker.fetch(new Request("https://t" + path, { method, headers: form ? { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "1.2.3.4" } : {}, body: form ? new URLSearchParams(form) : undefined, redirect: "manual" }), env, ctx);
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const msgs = () => outbound.filter((o) => o.url.endsWith("/conversations/messages")).map((o) => o.body);
const SIG = "data:image/png;base64," + "iVBORw0KGgo" + "A".repeat(400);
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const plusD = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// ---- settings
let r = await J(admin, "/api/settings/agreement");
assert.equal(r.settings.inspectionType, "Visual Timber Pest Inspection (AS4349.3-2010)"); assert.match(r.settings.terms, /^1: Agreement\n1\.1 Agreement parts/); assert.ok(!/Formitize/.test(r.settings.terms));
assert.equal(r.settings.autoSend, true); assert.equal(r.settings.reminders, true);
assert.equal((await J(tech, "/api/settings/agreement")).__status, 403);
assert.equal((await J(admin, "/api/settings/agreement", "PUT", { price: 275, terms: "too short", inspectionType: "x" })).__status, 400);
r = await J(admin, "/api/settings/agreement", "PUT", { price: 275, terms: r.settings.terms, inspectionType: r.settings.inspectionType });
assert.equal(r.settings.price, 275); assert.equal(r.settings.termsCustomised, false);
console.log("✓ settings: your Formitize wording is the default, price saved, admin only");

// ---- book a termite inspection with the agreement → texted + emailed
const before = msgs().length;
const job = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "Termite inspection – Spletter", date: plusD(today, 1), start: "09:00", technicianId: "u_mj", calendarId: "cal_a",
  address: "259 Brighton Road", agreement: { price: 299, specialConditions: "Includes the detached shed" } });
assert.equal(job.__status, 201, JSON.stringify(job)); assert.ok(job.agreement, JSON.stringify(job)); assert.equal(job.agreementError, null);
const a = job.agreement;
assert.equal(a.number, "BPC-A0001"); assert.equal(a.status, "sent"); assert.equal(a.price, 299); assert.equal(a.inspectionDate, plusD(today, 1));
const sent = msgs().slice(before);
assert.equal(sent.length, 2); assert.equal(sent[0].type, "SMS"); assert.match(sent[0].message, /^Hi Jasmin, it's Booma Pest Control\. Before your termite inspection on .+, please read and sign the inspection agreement here: https:\/\/t\/a\/[2-9A-HJ-NP-Z]{8}$/);
assert.equal(sent[1].type, "Email"); assert.match(sent[1].html, /Read and sign the agreement/); assert.match(sent[1].html, /\$299\.00/);
const code = a.link.split("/a/")[1];
console.log("✓ booking a termite inspection sends the agreement (SMS + email), number", a.number);

// ---- the job sees it; resend keeps the price
r = await J(tech, "/api/agreements?job=" + job.id); assert.equal(r.agreement.id, a.id);
r = await J(tech, "/api/agreements", "POST", { contactId: "c_jasmin", appointmentId: job.id });
assert.equal(r.agreement.id, a.id, "resend reuses it"); assert.equal(r.agreement.price, 299); assert.equal(r.agreement.specialConditions, "Includes the detached shed");
assert.deepEqual(r.sentVia, ["SMS", "email"]);

// ---- the customer's page
let res = await P("/a/" + code); let page = await res.text();
assert.equal(res.status, 200);
assert.match(page, /Termite Inspection Agreement/); assert.match(page, /Visual Timber Pest Inspection \(AS4349\.3-2010\)/); assert.match(page, /\$299\.00 \(including GST\)/);
assert.match(page, /Includes the detached shed/); assert.match(page, /<h3>3\. Scope of Inspection<\/h3>/); assert.match(page, /<h4>3\.1 Compliance with Australian Standard<\/h4>/);
assert.match(page, /ABN 12 345 678 901/); assert.match(page, /Make a payment now\?/); assert.match(page, /name="robots" content="noindex"/);
assert.ok(env.DB.raw.prepare("SELECT opened_at FROM agreements WHERE id = ?").get(a.id).opened_at, "opened recorded");
assert.equal((await P("/a/ZZZZZZZZ")).status, 404);
// validation
res = await P("/a/" + code + "/sign", "POST", { name: "Jasmin Spletter", signature: SIG }); assert.equal(res.status, 400); assert.match(await res.text(), /tick the box/);
res = await P("/a/" + code + "/sign", "POST", { name: "Jasmin Spletter", agree: "1", signature: "" }); assert.equal(res.status, 400); assert.match(await res.text(), /draw your signature/);
// sign, ask for a copy, no payment
const m0 = msgs().length;
res = await P("/a/" + code + "/sign", "POST", { name: "Jasmin Spletter", agree: "1", signature: SIG, copy: "yes", pay: "no" });
assert.equal(res.status, 303); assert.equal(res.headers.get("Location"), "/a/" + code + "?m=signed");
const row = env.DB.raw.prepare("SELECT * FROM agreements WHERE id = ?").get(a.id);
assert.deepEqual([row.status, row.signed_name, row.signed_via, row.signed_ip, row.copy_requested], ["signed", "Jasmin Spletter", "online", "1.2.3.4", 1]);
assert.ok(row.signature_key && await env.FILES.get(row.signature_key));
assert.match(msgs().slice(m0)[0].subject, /Your signed inspection agreement BPC-A0001/);
assert.ok(outbound.some((o) => /\/contacts\/c_jasmin\/notes$/.test(o.url) && /Inspection agreement BPC-A0001 signed online by Jasmin Spletter/.test(o.body.body)));
page = await (await P("/a/" + code + "?m=signed")).text();
assert.match(page, /Your agreement is signed/); assert.match(page, /Download PDF/); // update 46 assert.match(page, /signature\.png/);
assert.equal((await P("/a/" + code + "/signature.png")).headers.get("Content-Type"), "image/png");
// signing twice does nothing
res = await P("/a/" + code + "/sign", "POST", { name: "Someone Else", agree: "1", signature: SIG }); assert.equal(res.status, 303);
assert.equal(env.DB.raw.prepare("SELECT signed_name FROM agreements WHERE id = ?").get(a.id).signed_name, "Jasmin Spletter");
assert.equal((await J(admin, "/api/agreements", "POST", { contactId: "c_jasmin", appointmentId: job.id })).__status, 409);
assert.equal((await J(admin, `/api/agreements/${a.id}/void`, "POST")).__status, 409);
console.log("✓ customer reads, signs (name + tick + drawn signature), gets a copy; HighLevel note added; can't re-sign");

// ---- the report for that job answers the agreement questions
r = await J(tech, "/api/submissions", "POST", { templateKey: "termite-inspection-report", ghlContactId: "c_jasmin", appointmentId: job.id });
assert.deepEqual([r.submission.data.agreementSigned, r.submission.data.agreementRef, r.submission.data.agreementDate], ["Yes", "BPC-A0001", today]);
console.log("✓ termite report from the job: agreement signed Yes, date and reference filled");

// ---- pay now: invoice in Xero, then the card payment page
const job2 = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "Termite inspection 2", date: plusD(today, 5), start: "09:00", technicianId: "u_mj", calendarId: "cal_a", address: "259 Brighton Road", agreement: {} });
assert.equal(job2.agreement.price, 275, "standard price when none given");
const code2 = job2.agreement.link.split("/a/")[1];
res = await P("/a/" + code2 + "/sign", "POST", { name: "Jasmin Spletter", agree: "1", signature: SIG, copy: "no", pay: "yes" });
assert.equal(res.status, 303); assert.match(res.headers.get("Location"), /^\/p\/[2-9A-HJ-NP-Z]{8}$/);
const inv = env.DB.raw.prepare("SELECT * FROM invoices WHERE id = (SELECT invoice_id FROM agreements WHERE id = ?)").get(job2.agreement.id);
assert.equal(inv.total, 275); assert.equal(inv.appointment_id, job2.id); assert.equal(inv.reference, job2.jobNumber + " · " + job2.agreement.number); // update 45: job number first
assert.match(JSON.parse(inv.line_items)[0].description, /^Visual Timber Pest Inspection \(AS4349\.3-2010\) – 259 Brighton Road/);
console.log("✓ pay now: invoice raised against the job, customer sent to the card payment page");

// ---- on site: no message sent, link opens in sign-on-site mode; staff can't sign twice
const job3 = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "Termite inspection 3", date: today, start: "13:00", technicianId: "u_mj", calendarId: "cal_a", address: "259 Brighton Road" });
assert.equal(job3.agreement, null);
const m1 = msgs().length;
r = await J(tech, "/api/agreements/on-site", "POST", { contactId: "c_jasmin", appointmentId: job3.id });
assert.match(r.url, /\/a\/[2-9A-HJ-NP-Z]{8}\?onsite=1$/); assert.equal(msgs().length, m1, "nothing sent");
const code3 = r.url.split("/a/")[1].split("?")[0];
page = await (await P("/a/" + code3 + "?onsite=1")).text(); assert.match(page, /action="\/a\/[A-Z0-9]+\/sign\?onsite=1"/);
res = await P("/a/" + code3 + "/sign?onsite=1", "POST", { name: "Jasmin Spletter", agree: "1", signature: SIG, pay: "no" });
assert.equal(env.DB.raw.prepare("SELECT signed_via FROM agreements WHERE code = ?").get(code3).signed_via, "on site");
console.log("✓ sign on this phone: no message, recorded as signed on site");

// ---- reminders at 6pm the day before (job 1 tomorrow is signed; add an unsigned one for tomorrow)
const job4 = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "Termite inspection 4", date: plusD(today, 1), start: "15:00", technicianId: "u_mj", calendarId: "cal_a", address: "1 X St", agreement: {} });
const { sendAgreementReminders } = await import(new URL("../src/routes/agreements.js", import.meta.url).pathname);
const m2 = msgs().length;
r = await sendAgreementReminders(env, "https://t");
assert.equal(r.reminded, 1);
assert.match(msgs()[m2].message, /^Hi Jasmin, a reminder from Booma Pest Control: please sign the inspection agreement/);
assert.equal((await sendAgreementReminders(env, "https://t")).reminded, 0, "only once");
console.log("✓ evening reminder for tomorrow's unsigned agreement, sent once");

// ---- void an unsigned one; link stops working
const v = await J(admin, `/api/agreements/${job4.agreement.id}/void`, "POST"); assert.equal(v.__status, 200);
assert.equal((await P("/a/" + job4.agreement.link.split("/a/")[1])).status, 404);
assert.equal((await J(tech, `/api/agreements/${job4.agreement.id}/void`, "POST")).__status, 403);
r = await J(admin, "/api/agreements?customer=" + env.DB.raw.prepare("SELECT id FROM customers WHERE ghl_contact_id='c_jasmin'").get().id);
assert.equal(r.agreements.length, 3);
console.log("✓ cancelling an unsigned agreement turns its link off");
console.log("\nALL UPDATE 42 TESTS PASSED");
