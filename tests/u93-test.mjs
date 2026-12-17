import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, xeroState, ghlState } from "./shims.mjs";
stubFetch();
// Update 93: link an invoice to a job at any time – from the invoice (change/unlink) or from the job (link an existing invoice).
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
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const plusD = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
// two jobs, booked at different times
const jobA = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "General pest – Spletter", date: plusD(today, 1), start: "09:00", technicianId: "u_mj", calendarId: "cal_a" });
const jobB = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "Rodent follow-up – Spletter", date: plusD(today, 3), start: "10:00", technicianId: "u_mj", calendarId: "cal_a" });
// an invoice entered on its own, before anyone linked it
const inv = (await J(admin, "/api/invoices", "POST", { customerId: cust.id, lineItems: [{ description: "General pest treatment", quantity: 1, unitPrice: 220 }] })).invoice;
assert.ok(inv && inv.id, JSON.stringify(inv));
await J(admin, `/api/invoices/${inv.id}/send`, "POST", { method: "none" }).catch(() => {});
let r = await J(admin, `/api/invoices/${inv.id}`); assert.equal(r.invoice.appointment_id, null);

// from the job: it's offered, then linked
r = await J(admin, `/api/schedule/${jobA.id}/linkable-invoices?contactId=c_jasmin`);
assert.deepEqual(r.invoices.map((i) => i.id), [inv.id], "the customer's unlinked invoice is offered");
assert.equal((await J(tech, `/api/schedule/${jobA.id}/linkable-invoices?contactId=c_jasmin`)).__status, 403, "not technicians");
r = await J(admin, `/api/invoices/${inv.id}/job`, "PUT", { appointmentId: jobA.id, contactId: "c_jasmin" });
assert.equal(r.__status, 200, JSON.stringify(r)); assert.match(r.message, /Linked to job/);
let pwA = await J(admin, `/api/schedule/${jobA.id}/paperwork?contactId=c_jasmin&title=x`);
assert.deepEqual(pwA.invoices.map((i) => i.id), [inv.id], "the invoice shows on job A");
assert.equal((await J(admin, `/api/schedule/${jobB.id}/linkable-invoices?contactId=c_jasmin`)).invoices.length, 0, "a linked invoice isn't offered again");
const row = env.DB.raw.prepare("SELECT job_linked_by, job_linked_at FROM invoices WHERE id = ?").get(inv.id);
assert.equal(row.job_linked_by, "u_admin"); assert.ok(row.job_linked_at);
console.log("✓ from the job: the customer's unlinked invoices are offered and one is linked (who and when kept)");

// from the invoice: change to job B, then unlink
r = await J(admin, `/api/invoices/${inv.id}/job`, "PUT", { appointmentId: jobB.id });
assert.equal(r.invoice.appointment_id, jobB.id);
pwA = await J(admin, `/api/schedule/${jobA.id}/paperwork?contactId=c_jasmin&title=x`);
const pwB = await J(admin, `/api/schedule/${jobB.id}/paperwork?contactId=c_jasmin&title=x`);
assert.deepEqual([pwA.invoices.length, pwB.invoices.length], [0, 1], "moved from A to B");
assert.ok(r.invoice.job_number, "the job number comes back");
r = await J(admin, `/api/invoices/${inv.id}/job`, "PUT", { appointmentId: null });
assert.equal(r.invoice.appointment_id, null); assert.match(r.message, /No longer linked/);
console.log("✓ from the invoice: change the job, or unlink it");

// guards
assert.equal((await J(tech, `/api/invoices/${inv.id}/job`, "PUT", { appointmentId: jobA.id })).__status, 403);
const other = await J(admin, "/api/schedule", "POST", { contactId: "c_other", title: "Someone else", date: plusD(today, 2), start: "11:00", technicianId: "u_mj", calendarId: "cal_a" });
if (other && other.id) {
  env.DB.raw.prepare("INSERT OR IGNORE INTO job_records (appointment_id, contact_id) VALUES (?, 'c_other')").run(other.id);
  r = await J(admin, `/api/invoices/${inv.id}/job`, "PUT", { appointmentId: other.id });
  assert.equal(r.__status, 409); assert.match(r.error, /different customer/);
}
assert.equal((await J(admin, `/api/invoices/${inv.id}/job`, "PUT", { appointmentId: "nope" })).__status, 400, "an unknown job without a contact is refused");
console.log("✓ admin/office only; a job for a different customer is refused");

// a report's invoice moved to another job no longer shows on the report's job
const sub = (await J(tech, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general", appointmentId: jobA.id })).submission;
// (older invoices were tied to the job only through their report)
const inv2 = (await J(admin, "/api/invoices", "POST", { customerId: cust.id, lineItems: [{ description: "Service", quantity: 1, unitPrice: 180 }] })).invoice;
env.DB.raw.prepare("UPDATE invoices SET submission_id = ?, appointment_id = NULL WHERE id = ?").run(sub.id, inv2.id);
pwA = await J(admin, `/api/schedule/${jobA.id}/paperwork?contactId=c_jasmin&title=x`);
assert.ok(pwA.invoices.some((i) => i.id === inv2.id), "the report's invoice is on the report's job");
await J(admin, `/api/invoices/${inv2.id}/job`, "PUT", { appointmentId: jobB.id });
pwA = await J(admin, `/api/schedule/${jobA.id}/paperwork?contactId=c_jasmin&title=x`);
assert.ok(!pwA.invoices.some((i) => i.id === inv2.id), "moved to job B → gone from job A");
console.log("✓ an invoice moved to another job isn't shown on its report's job any more");
console.log("ALL u93 OK");
