// Update 45: job numbers (BPC-J26001…) linked to invoices, and the site contact saved from the booking form.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { makeD1, makeR2, makeAssets, stubFetch, ghlState, xeroState } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");

// ---- the migration numbers existing jobs in date order, from BPC-J26001
{
  const db = new DatabaseSync(":memory:");
  const files = readdirSync(ROOT + "/migrations").sort();
  for (const f of files.filter((f) => f < "0025")) db.exec(readFileSync(ROOT + "/migrations/" + f, "utf8"));
  const ins = db.prepare("INSERT INTO job_records (appointment_id, contact_id, job_date, completed_on, created_at) VALUES (?, ?, ?, ?, ?)");
  ins.run("late", "c1", "2026-11-20", null, "2026-11-01T00:00:00Z");
  ins.run("early", "c1", "2026-03-02", null, "2026-03-01T00:00:00Z");
  ins.run("nodate", "c2", null, "2026-06-10", "2026-06-10T00:00:00Z");
  ins.run("same-day-2", "c3", "2026-03-02", null, "2026-03-05T00:00:00Z");
  db.exec(readFileSync(ROOT + "/migrations/0025_job_numbers.sql", "utf8"));
  const got = Object.fromEntries(db.prepare("SELECT appointment_id, job_seq FROM job_records").all().map((r) => [r.appointment_id, r.job_seq]));
  assert.deepEqual(got, { early: 26001, "same-day-2": 26002, nodate: 26003, late: 26004 });
  assert.throws(() => db.prepare("UPDATE job_records SET job_seq = 26001 WHERE appointment_id = 'late'").run(), /UNIQUE/);
  console.log("✓ migration numbers existing jobs oldest first from BPC-J26001; numbers are unique");
}

const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  XERO_CLIENT_ID: "cid", XERO_CLIENT_SECRET: "sec", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017" };
env.DB.raw.prepare("INSERT INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.settings.read')").run();
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const plusD = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const seq = (id) => env.DB.raw.prepare("SELECT job_seq FROM job_records WHERE appointment_id = ?").get(id)?.job_seq;

// ---- jobs made in HighLevel get numbers the first time they show on the schedule (cancelled ones don't)
let r = await J(tech, `/api/schedule?from=${today}&to=${plusD(today, 3)}`);
const byId = Object.fromEntries(r.jobs.map((j) => [j.id, j]));
assert.equal(byId.e1.jobNumber, "BPC-J26001"); assert.equal(byId.e2.jobNumber, "BPC-J26002"); assert.equal(byId.e3.jobNumber, "BPC-J26003");
assert.equal(byId.e5.jobNumber, "", "cancelled job not numbered"); assert.equal(seq("e5"), undefined);
assert.equal(env.DB.raw.prepare("SELECT title FROM job_records WHERE appointment_id = 'e1'").get().title, "General pest – Jasmin Spletter");
r = await J(tech, `/api/schedule?from=${today}&to=${plusD(today, 3)}`);
assert.equal(r.jobs.find((j) => j.id === "e1").jobNumber, "BPC-J26001", "numbers never change");
console.log("✓ HighLevel jobs numbered when first seen (BPC-J26001…), cancelled jobs skipped, numbers stay put");

// ---- book a job: the next number; the site contact typed on the form is saved to the site
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const main = (await J(admin, `/api/customers/${cust.id}/sites`)).sites[0];
const book = (extra) => J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "General pest – Spletter", date: plusD(today, 4), start: "09:00", technicianId: "u_mj", calendarId: "cal_a", address: main.address, ...extra });
const before = ghlState.events.length;
r = await book({ siteId: main.id, site: { new: false, contactName: "Tom", contactPhone: "123", contactEmail: "" } });
assert.equal(r.__status, 400); assert.match(r.error || r.message || r.text, /too short/);
assert.equal(ghlState.events.length, before, "nothing booked when the site contact is wrong");
r = await book({ siteId: main.id, site: { new: false, contactName: "Tom Lee", contactRole: "Tenant", contactPhone: "0411 222 333", contactEmail: "Tom@Lee.com" } });
assert.equal(r.__status, 201, JSON.stringify(r));
const j1 = r; const n1 = Number(j1.jobNumber.slice(5));
assert.match(j1.jobNumber, /^BPC-J260\d\d$/); assert.equal(seq(j1.id), n1);
let site = (await J(admin, `/api/customers/${cust.id}/sites`)).sites[0];
assert.deepEqual([site.contactName, site.contactRole, site.contactPhone, site.contactEmail], ["Tom Lee", "Tenant", "0411 222 333", "tom@lee.com"]);
assert.equal(env.DB.raw.prepare("SELECT site_id, title FROM job_records WHERE appointment_id = ?").get(j1.id).site_id, main.id);
// unchanged details: nothing rewritten (HighLevel site contact kept)
env.DB.raw.prepare("UPDATE customer_sites SET contact_ghl_id = 'gh_tom' WHERE id = ?").run(main.id);
r = await book({ siteId: main.id, site: { new: false, contactName: "Tom Lee", contactRole: "Tenant", contactPhone: "0411 222 333", contactEmail: "tom@lee.com" } });
assert.equal(r.jobNumber, "BPC-J" + (n1 + 1));
assert.equal(env.DB.raw.prepare("SELECT contact_ghl_id FROM customer_sites WHERE id = ?").get(main.id).contact_ghl_id, "gh_tom");
// changed mobile: new HighLevel contact next time
await book({ siteId: main.id, site: { new: false, contactName: "Tom Lee", contactRole: "Tenant", contactPhone: "0499 000 111", contactEmail: "tom@lee.com" } });
assert.equal(env.DB.raw.prepare("SELECT contact_ghl_id FROM customer_sites WHERE id = ?").get(main.id).contact_ghl_id, null);
// a new site from the booking form
r = await book({ siteId: "", site: { new: true, name: "Bakery", address: "", contactName: "Dave" } });
assert.equal(r.__status, 400, "new site needs an address");
r = await book({ siteId: "", address: "12 Bay Rd, Sandgate", site: { new: true, name: "Bakery", address: "12 Bay Rd, Sandgate", contactName: "Dave Brown", contactRole: "Site manager", contactPhone: "0400 111 222" } });
assert.equal(r.__status, 201);
const sites = (await J(admin, `/api/customers/${cust.id}/sites`)).sites, bakery = sites.find((s) => s.name === "Bakery");
assert.ok(bakery); assert.equal(bakery.contactName, "Dave Brown"); assert.equal(r.siteId, bakery.id);
assert.equal(env.DB.raw.prepare("SELECT site_id FROM job_records WHERE appointment_id = ?").get(r.id).site_id, bakery.id);
const jBakery = r;
// technicians can't book
assert.equal((await J(tech, "/api/schedule", "POST", { contactId: "c_jasmin", title: "x", date: plusD(today, 4), start: "09:00" })).__status, 403);
console.log("✓ booking: next job number; site contact saved to the site for future jobs; new site from the booking; bad details stop the booking");

// ---- job window, job sheets and Today's run show the number
r = await J(admin, `/api/schedule/${j1.id}/paperwork?contactId=c_jasmin&title=x`);
assert.equal(r.jobNumber, j1.jobNumber);
const { sheetSections } = await import(ROOT + "/src/routes/jobsheets.js");
const sec = await sheetSections(env, plusD(today, 4), plusD(today, 4), "all");
const sj = sec.sections.flatMap((s) => s.jobs).find((x) => x.id === jBakery.id);
assert.equal(sj.jobNumber, jBakery.jobNumber); assert.equal(sj.siteContact, "Dave Brown, Site manager");
const { jobSheetHtml } = await import(ROOT + "/src/forms/jobsheet.js");
assert.match(jobSheetHtml({ business: { name: "Booma" }, logo: "", sections: sec.sections, jobLink: () => "https://t/x", toolbar: "" }), new RegExp("Job number</span><span><strong>" + jBakery.jobNumber));
console.log("✓ job number on the job window and printed job sheets");

// ---- the customer's jobs for the invoice's job picker: not-invoiced first
r = await J(admin, `/api/customers/${cust.id}/jobs`);
assert.ok(r.jobs.length >= 5);
const e1 = r.jobs.find((x) => x.appointmentId === "e1");
assert.equal(e1.jobNumber, "BPC-J26001"); assert.equal(e1.title, "General pest – Jasmin Spletter");
assert.ok(!r.jobs.some((x) => x.appointmentId === "e2"), "other customers' jobs not listed");

// ---- invoice linked to a job: the job number goes on the Xero reference
const lines = [{ description: "General pest", quantity: 1, unitPrice: 285 }];
r = await J(admin, "/api/invoices", "POST", { customerId: cust.id, appointmentId: "e2", lineItems: lines });
assert.equal(r.__status, 400); assert.match(r.error || r.message, /another customer/);
r = await J(admin, "/api/invoices", "POST", { customerId: cust.id, appointmentId: j1.id, reference: "PO 778", lineItems: lines });
assert.equal(r.__status, 201, JSON.stringify(r));
assert.equal(r.invoice.reference, j1.jobNumber + " · PO 778");
assert.equal(xeroState.invoices.at(-1).sent.Reference, j1.jobNumber + " · PO 778");
assert.equal(r.invoice.job_number, j1.jobNumber); assert.equal(r.invoice.appointment_id, j1.id);
const inv1 = r.invoice;
r = await J(admin, `/api/invoices/${inv1.id}`); assert.equal(r.invoice.job_number, j1.jobNumber);
r = await J(admin, "/api/invoices"); assert.equal(r.invoices.find((i) => i.id === inv1.id).job_number, j1.jobNumber);
// no reference typed: just the job number
r = await J(admin, "/api/invoices", "POST", { customerId: cust.id, appointmentId: jBakery.id, lineItems: lines });
assert.equal(r.invoice.reference, jBakery.jobNumber);
// the picker now shows those jobs as invoiced, listed after the others
r = await J(admin, `/api/customers/${cust.id}/jobs`);
assert.equal(r.jobs.find((x) => x.appointmentId === j1.id).invoiceNumber, inv1.invoice_number);
assert.ok(r.jobs.findIndex((x) => x.appointmentId === j1.id) > r.jobs.findIndex((x) => x.appointmentId === "e1"));
// the paperwork on the job shows the invoice
r = await J(admin, `/api/schedule/${j1.id}/paperwork?contactId=c_jasmin&title=x`);
assert.equal(r.invoices[0].id, inv1.id);
console.log("✓ invoices: choose a job → job number on the Xero reference and the invoice; another customer's job refused; picker marks invoiced jobs");

// ---- drafts remember the chosen job (standalone and report drafts)
r = await J(admin, "/api/invoice-drafts", "POST", { customerId: cust.id, appointmentId: "e1", lineItems: lines });
const dr = r.draft; assert.equal(dr.appointment_id, "e1"); assert.equal(dr.job_number, "BPC-J26001");
r = await J(admin, `/api/invoice-drafts/${dr.id}`, "PUT", { customerId: cust.id, appointmentId: jBakery.id, lineItems: lines });
assert.equal(r.draft.appointment_id, jBakery.id);
const sub = (await J(tech, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin" })).submission;
env.DB.raw.prepare("UPDATE form_submissions SET status = 'submitted', report_number = 'BPC-R9001', submitted_at = ? WHERE id = ?").run(new Date().toISOString(), sub.id);
r = await J(tech, `/api/submissions/${sub.id}/invoice-draft`, "PUT", { lineItems: lines, appointmentId: "e1" });
assert.equal(r.draft.appointment_id, "e1"); assert.equal(r.draft.job_number, "BPC-J26001");
r = await J(tech, `/api/submissions/${sub.id}/invoice`); assert.equal(r.draft.job_number, "BPC-J26001");
console.log("✓ drafts keep the chosen job");

// ---- completed-job lists show the number
env.DB.raw.prepare("UPDATE job_records SET completed_at = ?, completed_on = ?, service_type = 'General pest' WHERE appointment_id = 'e1'").run(new Date().toISOString(), today);
r = await J(admin, "/api/jobs/uninvoiced"); assert.equal(r.jobs.find((x) => x.appointment_id === "e1").job_number, "BPC-J26001");
r = await J(admin, "/api/jobs/no-report"); assert.equal(r.jobs.find((x) => x.appointment_id === "e1").job_number, "BPC-J26001");
console.log("✓ Not invoiced / No report lists show job numbers");

console.log("\nALL UPDATE 45 TESTS PASSED");
