import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, xeroState, ghlState } from "./shims.mjs";
stubFetch();
// Update 94: a value for each job (incl GST) – when booking or later; on the schedule; on the HighLevel opportunity.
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
for (const [k, v] of [["job_pipeline_id", "pl_q"], ["job_stage_booked", "st_booked"], ["job_stage_completed", "st_done"]]) env.DB.raw.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)").run(k, v);
const day = plusD(today, 2);
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;

// booked with a value
let job = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "General pest – Spletter", date: day, start: "09:00", technicianId: "u_mj", calendarId: "cal_a", jobValue: "$1,250.50", jobValueNote: "Agreed on the phone" });
assert.ok(job.id, JSON.stringify(job));
let rec = env.DB.raw.prepare("SELECT job_value_cents, job_value_note, job_value_by FROM job_records WHERE appointment_id = ?").get(job.id);
assert.deepEqual([rec.job_value_cents, rec.job_value_note, rec.job_value_by], [125050, "Agreed on the phone", "u_admin"]);
let opp = ghlState.opps.find((o) => o.contactId === "c_jasmin" && o.pipelineId === "pl_q");
assert.ok(opp, "an opportunity exists"); assert.equal(opp.monetaryValue, 1250.5, "the HighLevel opportunity carries the value");
console.log("✓ booking with a value: saved in Booma and on the HighLevel opportunity");

// on the schedule, with what's been invoiced
let sch = await J(admin, `/api/schedule?from=${day}&to=${day}`);
let sj = (sch.jobs || []).find((x) => x.id === job.id);
assert.equal(sj.value, 1250.5); assert.equal(sj.valueNote, "Agreed on the phone");
const inv = (await J(admin, "/api/invoices", "POST", { customerId: cust.id, appointmentId: job.id, lineItems: [{ description: "Part payment", quantity: 1, unitPrice: 500 }] })).invoice;
await J(admin, `/api/invoices/${inv.id}/send`, "POST", { method: "none" }).catch(() => {});
env.DB.raw.prepare("UPDATE invoices SET status = 'awaiting_payment' WHERE id = ? AND status NOT IN ('awaiting_payment','paid')").run(inv.id);
sch = await J(admin, `/api/schedule?from=${day}&to=${day}`);
sj = (sch.jobs || []).find((x) => x.id === job.id);
assert.equal(sj.invoicedTotal, Number(inv.total), "what's been invoiced comes with it");
console.log("✓ the schedule has each job's value and invoiced total");

// changed later from the job window
let r = await J(admin, `/api/schedule/${job.id}/value`, "PUT", { value: "980", note: "Discount for 2 properties", contactId: "c_jasmin" });
assert.equal(r.__status, 200, JSON.stringify(r)); assert.equal(r.value, 980); assert.equal(r.ghl.action, "updated");
opp = ghlState.opps.find((o) => o.contactId === "c_jasmin" && o.pipelineId === "pl_q");
assert.equal(opp.monetaryValue, 980);
r = await J(admin, `/api/schedule/${job.id}/value`, "PUT", { value: "980", contactId: "c_jasmin" });
assert.equal(r.ghl.action, "already", "unchanged value isn't sent again");
// errors and access
assert.equal((await J(admin, `/api/schedule/${job.id}/value`, "PUT", { value: "-5" })).__status, 400);
assert.equal((await J(admin, `/api/schedule/${job.id}/value`, "PUT", { value: "abc" })).__status, 400);
assert.equal((await J(tech, `/api/schedule/${job.id}/value`, "PUT", { value: "10" })).__status, 403, "technicians can't");
assert.equal((await J(admin, `/api/schedule/${job.id}/value`, "PUT", { value: "10", contactId: "c_other" })).__status, 409);
// removed
r = await J(admin, `/api/schedule/${job.id}/value`, "PUT", { value: null, contactId: "c_jasmin" });
assert.equal(r.value, null); rec = env.DB.raw.prepare("SELECT job_value_cents, job_value_note FROM job_records WHERE appointment_id = ?").get(job.id);
assert.deepEqual([rec.job_value_cents, rec.job_value_note], [null, null]);
console.log("✓ change or remove the value later (admin/office); HighLevel follows; bad amounts refused");

// a HighLevel job Booma has no record of yet (e.g. booked in HighLevel)
r = await J(admin, `/api/schedule/e3/value`, "PUT", { value: 330, contactId: "c_jasmin", title: "Spider treatment" });
assert.equal(r.__status, 200); assert.equal(env.DB.raw.prepare("SELECT job_value_cents FROM job_records WHERE appointment_id = 'e3'").get().job_value_cents, 33000);
// without a pipeline chosen, Booma still saves and says HighLevel wasn't updated
env.DB.raw.prepare("DELETE FROM app_settings WHERE key = 'job_pipeline_id'").run();
r = await J(admin, `/api/schedule/e3/value`, "PUT", { value: 340, contactId: "c_jasmin" });
assert.equal(r.value, 340);
console.log("✓ works on jobs booked in HighLevel too; result:", r.ghl && (r.ghl.message || r.ghl.action));
console.log("ALL u94 OK");
