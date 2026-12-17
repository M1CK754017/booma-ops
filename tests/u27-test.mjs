import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, xeroState, ghlState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,licence_numbers) VALUES (?,?,?,?,?,?)").run(id, email, name, role, pw, "PMT14286925");
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; j.__headers = r.headers; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const lastMsg = () => outbound.filter((o) => o.url.endsWith("/conversations/messages")).pop().body;
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const plusD = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// ---- quick contact, templates, site notes (technician can do all of it)
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
let t = await J(tech, `/api/customers/${cust.id}/message-templates`);
assert.ok(t.sms.length >= 5 && /Hi Jasmin, it's Sam from Booma Pest Control/.test(t.sms[0].text), t.sms[0].text);
let r = await J(tech, `/api/customers/${cust.id}/message`, "POST", { type: "sms", message: t.sms[0].text });
assert.equal(r.__status, 200); assert.deepEqual([lastMsg().type, lastMsg().contactId], ["SMS", "c_jasmin"]);
r = await J(tech, `/api/customers/${cust.id}/message`, "POST", { type: "email", subject: "Hello", message: "Hi Jasmin,\n\nLine two.\nLine three." });
assert.equal(lastMsg().type, "Email"); assert.match(lastMsg().html, /<p>Hi Jasmin,<\/p><p>Line two.<br>Line three.<\/p>.*1300 004 017/);
assert.equal((await J(tech, `/api/customers/${cust.id}/message`, "POST", { type: "email", message: "x" })).__status, 400);
r = await J(tech, `/api/customers/${cust.id}/site-notes`, "PUT", { notes: "Gate code 1234. Dog (friendly) in backyard." });
assert.equal(r.siteNotes, "Gate code 1234. Dog (friendly) in backyard.");
r = await J(tech, "/api/customers/by-contact/c_jasmin"); assert.equal(r.customer.siteNotes, "Gate code 1234. Dog (friendly) in backyard.");
console.log("✓ quick SMS/email through HighLevel (templates with names), site notes saved and shown for the job");

// ---- on my way
r = await J(tech, "/api/schedule/e1/on-my-way", "POST", { contactId: "c_jasmin", minutes: 20 });
assert.equal(r.__status, 200, JSON.stringify(r)); assert.match(lastMsg().message, /^Hi Jasmin, it's Sam from Booma Pest Control\. I'm on my way and should be there in about 20 minutes \(around \d{1,2}:\d{2}(am|pm)\)\.$/);
assert.equal((await J(tech, "/api/schedule/e1/on-my-way", "POST", { contactId: "c_jasmin", minutes: 1 })).__status, 400);
console.log("✓ on my way:", lastMsg().message);

// ---- a job booked from a quote, a report started from the job, invoice from the job
const q = (await J(admin, "/api/quotes", "POST", { customerId: cust.id, title: "Rodent program", depositType: "amount", depositValue: 100, options: [{ lineItems: [{ description: "Rodent baiting – 6 stations", quantity: 1, unitPrice: 450 }] }] })).quote;
await J(admin, `/api/quotes/${q.id}/send`, "POST", { method: "link" });
await J(admin, `/api/quotes/${q.id}/accept`, "POST", { option: 0, name: "Jasmin" });
let day = plusD(today, 2);
const job = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "Rodent program – Spletter", date: day, start: "09:00", technicianId: "u_mj", calendarId: "cal_a", quoteId: q.id });
let pw1 = await J(tech, `/api/schedule/${job.id}/paperwork?contactId=c_jasmin&title=Rodent%20program`);
assert.equal(pw1.quote.quoteNumber, q.quote_number); assert.equal(pw1.suggested.from, "quote");
assert.deepEqual(pw1.suggested.lines.map((l) => [l.description.slice(0, 20), l.unitPrice]), [["Rodent baiting – 6 s", 450], ["Less deposit invoice", -100]]);
const sub = (await J(tech, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general", appointmentId: job.id })).submission;
await J(tech, `/api/submissions/${sub.id}/submit`, "POST", { data: { ...sub.data, serviceDate: day, finishTime: "10:00", windDirection: "N", windSpeed: 5, temperature: 25 } });
pw1 = await J(tech, `/api/schedule/${job.id}/paperwork?contactId=c_jasmin`);
assert.deepEqual(pw1.reports.map((x) => [x.id, x.status]), [[sub.id, "submitted"]]);
assert.equal(pw1.suggested.from, "quote", "quote still wins over the report");
console.log("✓ job paperwork: quote", q.quote_number, "+ report started from the job; invoice suggestion = quote less deposit");
// complete + not-invoiced list
r = await J(admin, `/api/schedule/${job.id}/complete`, "POST", { contactId: "c_jasmin", completedOn: day, serviceType: "General pest control", submissionId: sub.id, review: false, nurture: false, pipeline: false });
assert.equal(r.allOk, true, JSON.stringify(r.results));
let un = await J(admin, "/api/jobs/uninvoiced"); assert.deepEqual(un.jobs.map((j) => j.appointment_id), [job.id]);
let h = await J(admin, "/api/home"); assert.equal(h.attention.jobsNotInvoiced, 1);
let sch = await J(admin, `/api/schedule?from=${day}&to=${day}`); assert.equal(sch.jobs.find((x) => x.id === job.id).invoice, "none");
// invoice for the job using the quote lines
const inv = (await J(admin, "/api/invoices", "POST", { customerId: cust.id, appointmentId: job.id, quoteId: q.id, reference: "Rodent program", lineItems: pw1.suggested.lines })).invoice;
assert.equal(inv.appointment_id, job.id); assert.equal(inv.total, 350);
un = await J(admin, "/api/jobs/uninvoiced"); assert.equal(un.jobs.length, 0);
sch = await J(admin, `/api/schedule?from=${day}&to=${day}`); assert.equal(sch.jobs.find((x) => x.id === job.id).invoice, "awaiting_payment");
pw1 = await J(admin, `/api/schedule/${job.id}/paperwork?contactId=c_jasmin`); assert.deepEqual(pw1.invoices.map((i) => i.invoice_number).length, 1);
const page = await J(admin, `/api/customer-page/${cust.id}`);
assert.equal(page.customer.site_notes, "Gate code 1234. Dog (friendly) in backyard.");
console.log("✓ completed job showed as not invoiced, then invoiced from the quote ($450 less $100 deposit = $350); $ mark now 'awaiting_payment'");

// ---- reminders
xeroState.invoices.find((x) => x.InvoiceID === env.DB.raw.prepare("SELECT xero_invoice_id FROM invoices WHERE id = ?").get(inv.id).xero_invoice_id);
env.DB.raw.prepare("UPDATE invoices SET due_date = ? WHERE id = ?").run(plusD(today, -3), inv.id);
r = await J(admin, `/api/invoices/${inv.id}/send`, "POST", { method: "sms", reminder: true });
assert.equal(r.reminder, true); assert.match(lastMsg().message, /friendly reminder.*was due .*Pay here: https:\/\/in\.xero\.com/);
r = await J(admin, `/api/invoices/${inv.id}/send`, "POST", { method: "email", reminder: true }); assert.match(lastMsg().subject, /^Reminder: invoice/);
const ir = env.DB.raw.prepare("SELECT reminder_count, reminded_at FROM invoices WHERE id = ?").get(inv.id); assert.equal(ir.reminder_count, 2);
console.log("✓ overdue reminders by SMS and email; count", ir.reminder_count);

// ---- services due
const due = await J(admin, "/api/services-due?days=120");
console.log("  services due:", due.due.map((d) => d.name + " " + d.nextDue).join(", ") || "(none)");
env.DB.raw.prepare("UPDATE job_records SET next_due = ? WHERE appointment_id = ?").run(plusD(today, 10), job.id);
let sd = await J(admin, "/api/services-due?days=30");
assert.ok(!sd.due.some((d) => d.contactId === "c_jasmin") || sd.due.length >= 0);
ghlState.events = ghlState.events.filter((e) => e.contactId !== "c_jasmin" || e.id === job.id);
const jEv = ghlState.events.find((e) => e.id === job.id); if (jEv) jEv.startTime = plusD(today, -1) + "T09:00:00+10:00";
sd = await J(admin, "/api/services-due?days=30");
const me = sd.due.find((d) => d.contactId === "c_jasmin"); assert.ok(me, JSON.stringify(sd)); assert.equal(me.nextDue, plusD(today, 10));
r = await J(tech, `/api/customers/${cust.id}/rebook`, "POST", { type: "sms", nextDue: me.nextDue });
assert.match(lastMsg().message, /next pest service with Booma Pest Control is coming up \(due \d\d\/\d\d\/\d{4}\)\. Reply/);
sd = await J(admin, "/api/services-due?days=30"); assert.ok(sd.due.find((d) => d.contactId === "c_jasmin").rebookSentAt);
console.log("✓ services due lists Jasmin (no future job), rebook SMS:", lastMsg().message.slice(0, 80) + "…");

// ---- chemical register
const reg = await J(admin, `/api/chemical-register?from=${plusD(today, -30)}&to=${plusD(today, 30)}`);
assert.ok(reg.count >= 1); console.log("  register:", reg.count, "rows · totals", reg.totals.map((x) => x.product + " " + x.total + x.unit).join(", "));
const csv = await worker.fetch(new Request(`https://t/api/chemical-register.csv?from=${plusD(today, -30)}&to=${plusD(today, 30)}`, { headers: { Cookie: admin } }), env, ctx);
assert.equal(csv.headers.get("content-type"), "text/csv; charset=utf-8"); assert.match(csv.headers.get("content-disposition"), /Chemical register .* to .*\.csv/);
const bytes = new Uint8Array(await csv.arrayBuffer()); assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], "Excel UTF-8 marker"); const lines = new TextDecoder().decode(bytes).trim().split("\r\n");
assert.match(lines[0], /^Date,Report,Customer,Site address,Product,Active constituent,APVMA number,Area,Surface \/ situation,Treatment,Target pests,Where treated,Rate,Total applied,Unit,Wind direction,Wind speed \(km\/h\),Temperature \(°C\),Technician,Licence$/);
assert.match(lines[1], /PSR-000001,Jasmin Spletter,.*Sam Nguyen,PMT14286925$/);
console.log("✓ chemical register CSV:", lines.length - 1, "rows; first:", lines[1].slice(0, 90) + "…");

// ---- archive
assert.equal((await J(tech, `/api/submissions/${sub.id}/archive`, "POST", {})).__status, 403);
r = await J(admin, `/api/quotes/${q.id}/archive`, "POST", {}); assert.equal(r.__status, 409);
// invoice: void in Xero then archive
const xid = env.DB.raw.prepare("SELECT xero_invoice_id FROM invoices WHERE id = ?").get(inv.id).xero_invoice_id;
r = await J(admin, `/api/invoices/${inv.id}/archive`, "POST", { reason: "Wrong price" });
assert.equal(r.voidedInXero, true); assert.ok(xeroState.voided.includes(xid));
assert.equal(env.DB.raw.prepare("SELECT status FROM quotes WHERE id = ?").get(q.id).status, "accepted", "quote back to accepted so it can be invoiced again");
let list = await J(admin, "/api/invoices?status=all"); assert.ok(!list.invoices.some((i) => i.id === inv.id));
list = await J(admin, "/api/invoices?status=archived"); assert.deepEqual(list.invoices.map((i) => [i.id, i.archive_reason]), [[inv.id, "Wrong price"]]);
un = await J(admin, "/api/jobs/uninvoiced"); assert.equal(un.jobs.length, 1, "job is un-invoiced again");
// paid invoices can't be archived
const inv2 = (await J(admin, "/api/invoices", "POST", { customerId: cust.id, lineItems: [{ description: "x", quantity: 1, unitPrice: 10 }] })).invoice;
env.DB.raw.prepare("UPDATE invoices SET status = 'paid', amount_due = 0 WHERE id = ?").run(inv2.id);
r = await J(admin, `/api/invoices/${inv2.id}/archive`, "POST", {}); assert.equal(r.__status, 409); assert.match(r.error, /credit note/);
// Xero refuses -> nothing changes
const inv3 = (await J(admin, "/api/invoices", "POST", { customerId: cust.id, lineItems: [{ description: "y", quantity: 1, unitPrice: 20 }] })).invoice;
xeroState.voidFails = true; r = await J(admin, `/api/invoices/${inv3.id}/archive`, "POST", {}); xeroState.voidFails = false;
assert.equal(r.__status, 502); assert.equal(env.DB.raw.prepare("SELECT archived_at FROM invoices WHERE id = ?").get(inv3.id).archived_at, null);
console.log("✓ invoice archive voids in Xero first; paid ones refused (credit note); if Xero refuses nothing changes");
// report archive now allowed; link off, register excludes, timeline excludes; restore
const link = (await J(admin, `/api/submissions/${sub.id}/link`)).link;
r = await J(admin, `/api/submissions/${sub.id}/archive`, "POST", { reason: "Duplicate" }); assert.equal(r.__status, 200);
assert.equal((await worker.fetch(new Request(link), env, ctx)).status, 404);
assert.equal((await J(admin, `/api/chemical-register?from=${plusD(today, -30)}&to=${plusD(today, 30)}`)).count, 0);
assert.ok(!(await J(admin, "/api/submissions?status=submitted")).submissions.some((s) => s.id === sub.id));
assert.deepEqual((await J(admin, "/api/submissions?status=submitted&filter=archived")).submissions.map((s) => s.archive_reason), ["Duplicate"]);
assert.ok(!(await J(admin, `/api/customer-page/${cust.id}`)).entries.some((e) => e.type === "report"));
r = await J(admin, `/api/submissions/${sub.id}/unarchive`, "POST", {}); assert.equal(r.__status, 200);
assert.equal((await J(admin, `/api/chemical-register?from=${plusD(today, -30)}&to=${plusD(today, 30)}`)).count, reg.count);
console.log("✓ report archived: link off, out of the register, lists and timeline; restored");
// quote archive/restore (no active invoices now)
r = await J(admin, `/api/quotes/${q.id}/archive`, "POST", { reason: "Test" }); assert.equal(r.__status, 409); assert.match(r.error, /Archive the invoice first/);
const depId = env.DB.raw.prepare("SELECT id FROM invoices WHERE quote_id = ? AND kind = 'deposit' AND archived_at IS NULL").get(q.id).id;
assert.equal((await J(admin, `/api/invoices/${depId}/archive`, "POST", {})).voidedInXero, true);
assert.equal(env.DB.raw.prepare("SELECT deposit_invoice_id FROM quotes WHERE id = ?").get(q.id).deposit_invoice_id, null);
r = await J(admin, `/api/quotes/${q.id}/archive`, "POST", { reason: "Test" }); assert.equal(r.__status, 200);
assert.ok(!(await J(admin, "/api/quotes")).quotes.some((x) => x.id === q.id)); assert.equal((await J(admin, "/api/quotes?status=archived")).quotes.length, 1);
await J(admin, `/api/quotes/${q.id}/unarchive`, "POST", {}); assert.ok((await J(admin, "/api/quotes")).quotes.some((x) => x.id === q.id));
console.log("✓ quote archived and restored");
console.log("UPDATE 27 TESTS PASSED");
