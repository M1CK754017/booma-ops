// Update 57: termite job types, building details on jobs, builder customers, open programs list.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { termiteTypeFor, cleanBuilding } = await import(ROOT + "/src/routes/termitejobs.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_EMAIL: "info@boomapests.com.au" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = async (c, path, method = "GET", body) => worker.fetch(new Request("https://t" + path, { method, redirect: "manual", headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx);
const J = async (c, path, method, body) => { const r = await call(c, path, method, body); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");

// guesses from the title
assert.equal(termiteTypeFor("Pre-con termite – Lot 12"), "preconstruction");
assert.equal(termiteTypeFor("Form 43 renovation"), "preconstruction");
assert.equal(termiteTypeFor("Active termite treatment – Smith"), "active");
assert.equal(termiteTypeFor("HomeGuard barrier install"), "installation");
assert.equal(termiteTypeFor("General pest – Smith"), "");
assert.equal(cleanBuilding({ ownerName: "  ", lotPlan: "" }), null);
assert.throws(() => cleanBuilding({ certifierEmail: "nope" }), /certifier/);
console.log("✓ type guessed from the title; building details tidied and checked");

// booking a pre-construction job with building details
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
let day = new Date(Date.now() + 8 * 864e5).toISOString().slice(0, 10);
while ([0, 6].includes(new Date(day + "T00:00:00Z").getUTCDay())) day = new Date(Date.parse(day + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);
const base = { contactId: "c_jasmin", date: day, start: "09:00", end: "10:00", technicianId: "u_mj", calendarId: "cal_a" };
let r = await J(admin, "/api/schedule", "POST", { ...base, title: "Pre-con – Lot 12", termiteType: "preconstruction", building: { certifierEmail: "bad" } });
assert.equal(r.__status, 400, "bad certifier email stops the booking");
r = await J(admin, "/api/schedule", "POST", { ...base, title: "Pre-con – Lot 12", termiteType: "bogus" });
assert.equal(r.__status, 400);
r = await J(admin, "/api/schedule", "POST", { ...base, title: "Pre-con – Lot 12", termiteType: "preconstruction",
  building: { ownerName: "Pat Owner", certifierName: "Cert Co", certifierEmail: "cert@example.com", approvalNumber: "BA-2026-77", lotPlan: "Lot 12 SP123456" } });
assert.equal(r.__status, 201, JSON.stringify(r));
const jobId = r.id || r.appointmentId || r.appointment?.id;
let paper = await J(admin, `/api/schedule/${jobId}/paperwork?contactId=c_jasmin&title=${encodeURIComponent("Pre-con – Lot 12")}`);
assert.equal(paper.termiteType, "preconstruction"); assert.equal(paper.building.approvalNumber, "BA-2026-77"); assert.equal(paper.builder, false);
console.log("✓ booking saves the termite type and owner/certifier/approval details");

// changing it on the job; technicians can set the type but not building details
r = await J(tech, `/api/schedule/${jobId}/termite`, "PUT", { contactId: "c_jasmin", termiteType: "installation" });
assert.equal(r.__status, 200); assert.equal(r.termiteType, "installation");
assert.equal((await J(tech, `/api/schedule/${jobId}/termite`, "PUT", { building: { ownerName: "X" } })).__status, 403);
r = await J(admin, `/api/schedule/${jobId}/termite`, "PUT", { building: { ownerName: "Pat Owner", certifierEmail: "cert@example.com" } });
assert.deepEqual(r.building, { ownerName: "Pat Owner", certifierEmail: "cert@example.com" });
// a HighLevel-made job (no record yet) gets one
r = await J(admin, `/api/schedule/appt_from_ghl/termite`, "PUT", { contactId: "c_jasmin", termiteType: "active" });
assert.equal(r.termiteType, "active");
// unset
r = await J(admin, `/api/schedule/appt_from_ghl/termite`, "PUT", { termiteType: null }); assert.equal(r.termiteType, null);
// guess when not set
paper = await J(admin, `/api/schedule/appt_none/paperwork?contactId=c_jasmin&title=${encodeURIComponent("Termite bait treatment")}`);
assert.equal(paper.termiteType, null); assert.equal(paper.termiteGuess, "active");
console.log("✓ job window: change type (anyone), building details (office), guesses for unset jobs");

// certificate started from the job: certifier as copy recipient, owner's name filled
const sub = (await J(tech, "/api/submissions", "POST", { templateKey: "termite-installation-certificate", ghlContactId: "c_jasmin", appointmentId: jobId })).submission;
assert.equal(sub.data.emailReportTo, "cert@example.com"); assert.equal(sub.data.ownerName, "Pat Owner");
const pest = (await J(tech, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", appointmentId: jobId })).submission;
assert.equal(pest.data.emailReportTo, undefined, "only forms with that field");
console.log("✓ starting the certificate from the job fills the certifier's email and the owner's name");

// builder customers
assert.equal((await J(tech, `/api/customers/${cust.id}/builder`, "PUT", { builder: true })).__status, 403);
assert.equal((await J(admin, `/api/customers/${cust.id}/builder`, "PUT", { builder: true })).builder, true);
assert.equal((await J(admin, `/api/customer-page/${cust.id}`)).customer.is_builder, 1);
paper = await J(admin, `/api/schedule/${jobId}/paperwork?contactId=c_jasmin&title=x`); assert.equal(paper.builder, true);
assert.equal((await J(admin, `/api/customers/cus_nope/builder`, "PUT", { builder: true })).__status, 404);
console.log("✓ mark a customer as a builder (office only)");

// open programs: overdue when the next visit date has passed and isn't booked
const ins = env.DB.raw.prepare("INSERT INTO termite_programs (id, seq, number, customer_id, status, planned_visits, started_on, last_visit_on, next_visit_on) VALUES (?,?,?,?,?,?,?,?,?)");
ins.run("tmp_a", 1, "BPC-TMP0001", cust.id, "active", 4, "2026-10-01", "2026-10-22", "2026-11-12");
ins.run("tmp_b", 2, "BPC-TMP0002", cust.id, "active", null, "2026-11-20", "2026-11-20", "2099-01-01");
ins.run("tmp_c", 3, "BPC-TMP0003", cust.id, "complete", 3, "2026-01-01", "2026-03-01", null);
let open = (await J(tech, "/api/termite-programs/open")).programs;
assert.deepEqual(open.map((g) => g.number), ["BPC-TMP0001", "BPC-TMP0002"]);
assert.equal(open[0].overdue, true); assert.equal(open[1].overdue, false); assert.equal(open[0].customerName.length > 0, true);
env.DB.raw.prepare("INSERT INTO planned_visits (id, contact_id, customer_id, title, date, start_time, duration_min, status) VALUES ('pv_a','c_jasmin',?, 'visit 3', '2026-11-12', '08:00', 60, 'booked')").run(cust.id);
env.DB.raw.prepare("UPDATE termite_programs SET next_planned_id = 'pv_a' WHERE id = 'tmp_a'").run();
open = (await J(tech, "/api/termite-programs/open?customer=" + cust.id)).programs;
assert.equal(open[0].overdue, false, "booked → not overdue"); assert.equal(open[0].nextBooked, true);
paper = await J(admin, `/api/schedule/${jobId}/paperwork?contactId=c_jasmin&title=x`); assert.equal(paper.programs.length, 2);
console.log("✓ open programs list: overdue unless the next visit is booked; on the job window too");
console.log("\nAll update 57 checks passed.");
