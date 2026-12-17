import { register as __reg } from "node:module"; __reg(new URL("./loader.mjs", import.meta.url).href); // update 122: cloudflare:sockets stand-in
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, xeroState, ghlState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"], ["u_office", "office@b.com", "office", "Olive Office"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
env.DB.raw.prepare("INSERT INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = async (c, path, method = "GET", body) => worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx);
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const submit = async () => {
  let j = await (await call(tech, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general" })).json();
  j = await (await call(tech, `/api/submissions/${j.submission.id}/submit`, "POST", { data: { ...j.submission.data, finishTime: "10:00", windDirection: "N", windSpeed: 5, temperature: 24 } })).json();
  return j.submission;
};

// empty system
let h = await (await call(admin, "/api/home")).json();
assert.deepEqual(h.attention, { unsentReports: 0, uninvoicedReports: 0, draftReports: 0, draftInvoices: 0, draftInvoicesTotal: 0, overdueInvoices: 0, overdueTotal: 0, quotesToBook: 0, depositsToInvoice: 0, reportsNeedingQuote: 0, jobsNotInvoiced: 0, jobsNoReport: 0, paymentsNotInXero: 0, openTasks: 0, visitsToBook: 0, companyWork: 0, invoiceChanges: 0, reviewsToMatch: 0, invoicesNotViewed: 0, emailLeads: 0, emailsWaiting: 0, invoicesUndelivered: 0, workOrderJobs: 0 }); // update 48 (118: invoice tracking): To do counts
assert.equal(h.money.months.length, 6); assert.equal(h.money.invoicedThisMonth, 0);
console.log("✓ empty system: no alerts, six months of zero");

const s1 = await submit(), s2 = await submit(), s3 = await submit();
await call(tech, "/api/submissions", "POST", { templateKey: "termite-inspection-report", ghlContactId: "c_jasmin" }); // a draft
// s1: sent + invoiced + paid; s2: invoiced, overdue; s3: nothing
let r = await call(tech, `/api/submissions/${s1.id}/send`, "POST", { method: "sms" }); assert.equal(r.status, 200, await r.clone().text());
let j = await (await call(tech, "/api/invoices", "POST", { submissionId: s1.id, lineItems: [{ description: "General pest", quantity: 1, unitPrice: 285 }] })).json(); const inv1 = j.invoice;
j = await (await call(tech, "/api/invoices", "POST", { submissionId: s2.id, lineItems: [{ description: "General pest", quantity: 1, unitPrice: 300 }] })).json(); const inv2 = j.invoice;
env.DB.raw.prepare("UPDATE invoices SET due_date = '2026-01-01' WHERE id = ?").run(inv2.id);
xeroState.invoices[0].Status = "PAID"; xeroState.invoices[0].AmountDue = 0; await call(tech, "/api/invoices/refresh", "POST");
await call(tech, `/api/invoices/${inv2.id}/send`, "POST", { method: "email" });
const cust = env.DB.raw.prepare("SELECT id FROM customers").get().id;
await call(tech, "/api/invoice-drafts", "POST", { customerId: cust, lineItems: [{ description: "Call-out", quantity: 1, unitPrice: 99 }] });

h = await (await call(admin, "/api/home")).json();
assert.equal(h.attention.unsentReports, 2); assert.equal(h.attention.uninvoicedReports, 1); assert.equal(h.attention.overdueInvoices, 1); assert.equal(h.attention.overdueTotal, 300);
assert.equal(h.attention.draftInvoices, 1); assert.equal(h.attention.draftInvoicesTotal, 99); assert.equal(h.attention.draftReports, 1);
assert.equal(h.money.invoicedThisMonth, 585); assert.equal(h.money.paidThisMonth, 285); assert.equal(h.money.owing, 300); assert.equal(h.money.months[5].count, 2);
assert.equal(h.forms.thisWeek, 3); assert.deepEqual(h.forms.byTemplate, [{ title: "Pest Service Report", count: 3 }]);
console.log("✓ home:", JSON.stringify(h.attention), "| invoiced $" + h.money.invoicedThisMonth, "paid $" + h.money.paidThisMonth, "owing $" + h.money.owing);
const ht = await (await call(tech, "/api/home")).json();
assert.equal(ht.money, undefined); assert.equal(ht.attention.draftReports, 1);
console.log("✓ technician login: no money figures; sees own report in progress");

j = await (await call(tech, "/api/submissions?status=submitted&filter=unsent")).json(); assert.deepEqual(j.submissions.map((s) => s.id).sort(), [s2.id, s3.id].sort());
j = await (await call(tech, "/api/submissions?status=submitted&filter=uninvoiced")).json(); assert.deepEqual(j.submissions.map((s) => s.id), [s3.id]);
j = await (await call(tech, "/api/submissions?status=submitted")).json(); assert.equal(j.submissions.length, 3);
console.log("✓ report filters match the home counts (not sent: 2, not invoiced: 1)");

// customer timeline
j = await (await call(tech, "/api/customer-page")).json(); assert.equal(j.customers[0].reports, 3); assert.equal(j.customers[0].invoices, 2);
const t = await (await call(tech, "/api/customer-page/" + cust)).json();
assert.equal(t.customer.name, "Jasmin Spletter"); assert.equal(t.glance.lifetimePaid, 285); assert.equal(t.glance.owing, 300);
assert.equal(t.glance.lastServiceType, "General Pest"); assert.equal(t.glance.nextServiceDue, "2027-05-12"); assert.deepEqual(t.glance.tags, ["nurture-active"]);
assert.deepEqual(t.counts, { all: 11, job: 1, quote: 0, report: 4, invoice: 3, message: 2, customer: 1 });
const by = (type) => t.entries.filter((e) => e.type === type);
assert.ok(by("report").some((e) => e.status === "Sent" && e.link === "#/done/" + s1.id && e.linkLabel === "Open report"));
assert.ok(by("report").some((e) => e.status === "Draft" && e.link.startsWith("#/edit/")));
assert.ok(by("invoice").some((e) => e.status === "Paid" && e.link === "#/invoice/" + inv1.id));
assert.ok(by("invoice").some((e) => e.status === "Overdue" && e.tone === "danger"));
assert.ok(by("invoice").some((e) => e.status === "Draft" && e.link.startsWith("#/invoice/draft/")));
assert.ok(by("message").some((e) => /sent to customer/.test(e.title) && e.detail === "By SMS"));
assert.ok(by("job")[0].link.startsWith("#/schedule/day/") && by("job")[0].linkLabel === "Open job");
assert.ok(t.entries.every((e, i) => i === 0 || String(t.entries[i - 1].date) >= String(e.date)));
console.log("✓ timeline:", JSON.stringify(t.counts), "· every entry links to its record · newest first");
// update 34: office sees no money; completed job with no report; nurture; next due per service; today's run
const office = await login("office@b.com");
const ho = await (await call(office, "/api/home")).json(); assert.equal(ho.money, undefined); assert.ok(ho.attention);
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10), plus = (n) => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
env.DB.raw.prepare("INSERT INTO job_records (appointment_id, contact_id, completed_at, completed_by, completed_on, service_type, next_due) VALUES ('ap_nr','c_jasmin',?, 'u_admin', ?, 'Termite inspection', ?)").run(new Date().toISOString(), today, plus(40));
assert.equal((await (await call(admin, "/api/home")).json()).attention.jobsNoReport, 1);
j = await (await call(admin, "/api/jobs/no-report")).json(); assert.equal(j.jobs[0].appointment_id, "ap_nr"); assert.equal(j.jobs[0].name, "Jasmin Spletter");
const tn = await (await call(tech, "/api/customer-page/" + cust)).json(); assert.equal(tn.glance.nextTermiteDue, plus(40));
assert.equal((await call(tech, "/api/home/nurture")).status, 403);
// unbooked customers: lapsed (100 days over), overdue 20 days, due in 10, due in 45, termite due in 60, and one far off
const seed = [["n1", -100, "General pest control"], ["n2", -20, "General pest control"], ["n3", 10, "General pest control"], ["n4", 45, "General pest control"], ["n5", 60, "Termite inspection"], ["n6", 200, "General pest control"]];
for (const [id, d, type] of seed) {
  env.DB.raw.prepare("INSERT INTO customers (id, ghl_contact_id, name) VALUES (?, ?, ?)").run("cust_" + id, "c_" + id, "Customer " + id);
  env.DB.raw.prepare("INSERT INTO job_records (appointment_id, contact_id, completed_at, completed_by, completed_on, service_type, next_due, submission_id) VALUES (?, ?, ?, 'u_admin', ?, ?, ?, NULL)").run("ap_" + id, "c_" + id, new Date().toISOString(), plus(-300), type, plus(d));
}
const nu = await (await call(admin, "/api/home/nurture")).json();
assert.equal(nu.lapsed, 1); assert.equal(nu.due30, 2 + (plus(60).slice(0, 7) === today.slice(0, 7) ? 0 : 0)); assert.equal(nu.termiteDue90, 1);
assert.equal(nu.due60, 2); // n4 (45 days) and n5 (termite, 60 days, latest job for that customer)
assert.equal(nu.dueThisMonth, 1 + (plus(10).slice(0, 7) === today.slice(0, 7) ? 1 : 0)); // overdue 20 days, plus due in 10 if still this month
console.log("✓ office: no money · completed job with no report counted and listed · next termite due on the customer · nurture:", JSON.stringify(nu));
let run = await (await call(tech, "/api/my-run")).json(); assert.equal(run.linked, false);
env.DB.raw.prepare("UPDATE users SET ghl_user_id = 'u_mj' WHERE id = 'u_tech'").run();
run = await (await call(tech, "/api/my-run")).json(); assert.equal(run.linked, true);
assert.ok(run.jobs.length >= 1 && run.jobs.every((x) => x.id && x.templateKey));
const jas = run.jobs.find((x) => x.contactId === "c_jasmin"); if (jas) { assert.equal(jas.customer, "Jasmin Spletter"); assert.equal(jas.service, "General pest"); }
assert.ok(run.jobs.some((x) => /termite/i.test(x.title) && x.templateKey === "termite-inspection-report"));
console.log("✓ today's run:", run.jobs.map((x) => x.start + " " + (x.customer || x.title) + " [" + x.service + "] " + x.templateKey + (x.report ? " report:" + x.report.status : "")).join(" | "));
ghlState.calendarsFail = true;
const t2 = await (await call(tech, "/api/customer-page/" + cust)).json(); assert.equal(t2.jobsUnavailable, true); assert.equal(t2.counts.job, 0); assert.equal(t2.counts.report, 4);
r = await call(tech, "/api/customer-page/nope"); assert.equal(r.status, 404);
console.log("✓ HighLevel jobs unavailable: reports and invoices still shown, with a warning");
console.log("HOME TESTS PASSED");
