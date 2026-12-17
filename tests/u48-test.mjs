// Update 48: planned visits for recurring jobs, reminder rules (hourly), To do tasks, confirm page.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, ghlState } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { runReminders, fillIn } = await import(ROOT + "/src/routes/reminders.js");
const { addDays } = await import(ROOT + "/src/routes/jobs.js");
const { jobTypesOf } = await import(ROOT + "/src/lib/jobtypes.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const P = (path, form) => worker.fetch(new Request("https://t" + path, form ? { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form), redirect: "manual" } : {}), env, ctx);
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const msgs = () => outbound.filter((o) => o.url.endsWith("/conversations/messages")).map((o) => o.body);
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const at = (d, t) => Date.parse(`${d}T${t}:00+10:00`);
const dow = (d) => new Date(d + "T00:00:00Z").getUTCDay();
const weekdayAfter = (d) => { let x = d; while ([0, 6].includes(dow(x))) x = addDays(x, 1); return x; };
const q = (sql, ...a) => env.DB.raw.prepare(sql).all(...a).map((r) => ({ ...r }));

assert.deepEqual(jobTypesOf("Rodent baiting – Shorncliffe Cafe"), ["rodent", "commercial"]);
assert.deepEqual(jobTypesOf("Termite barrier treatment – Lee"), ["termite-management"]);
assert.deepEqual(jobTypesOf("Termite inspection – Brown"), ["termite-inspection"]);
assert.equal(fillIn("Hi {first name}, your {Service} is on {date}. {nope}", { "first name": "Jas", service: "general pest service", date: "Tuesday 3 March" }), "Hi Jas, your general pest service is on Tuesday 3 March. {nope}");
console.log("✓ job types and fill-ins");

// ---- make a job recurring: only the first job is booked in HighLevel
const d0 = weekdayAfter(addDays(today, 3));
const first = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "General pest – Spletter", date: d0, start: "09:00", end: "10:00", technicianId: "u_mj", calendarId: "cal_a", address: "259 Brighton Road" });
assert.equal(first.__status, 201);
const evBefore = ghlState.events.length;
let r = await J(admin, "/api/schedule/series", "POST", { appointmentId: first.id, contactId: "c_jasmin", calendarId: "cal_a", technicianId: "u_mj", title: "General pest – Spletter", address: "259 Brighton Road", date: d0, start: "09:00", end: "10:00", frequency: "monthly", count: 4 });
assert.equal(r.__status, 201); assert.equal(r.planned, 3); assert.equal(r.dates.length, 4);
assert.equal(ghlState.events.length, evBefore, "nothing booked in HighLevel for the rest");
const visits = q("SELECT * FROM planned_visits WHERE series_id = ? ORDER BY series_index", r.seriesId);
assert.deepEqual(visits.map((v) => [v.series_index, v.date, v.start_time, v.technician_id, v.status]), r.dates.slice(1).map((d, i) => [i + 1, d, "09:00", "u_mj", "planned"]));
const seriesId = r.seriesId;
console.log("✓ recurring: first job booked, 3 planned visits in Booma, nothing new in HighLevel");

// ---- schedule shows them (faded) but job sheets, Today's run and clash checks don't
const v1 = visits[0];
r = await J(admin, `/api/schedule?from=${v1.date}&to=${v1.date}`);
const pj = r.jobs.find((j) => j.planned);
assert.ok(pj); assert.equal(pj.id, "pv_" + v1.id); assert.equal(pj.plannedId, v1.id); assert.equal(pj.seriesCount, 4); assert.equal(pj.jobNumber, undefined, "no job number until booked");
r = await J(admin, `/api/schedule?planned=0&from=${v1.date}&to=${v1.date}`); assert.ok(!r.jobs.some((j) => j.planned));
const { sheetSections } = await import(ROOT + "/src/routes/jobsheets.js");
assert.ok(!(await sheetSections(env, v1.date, v1.date, "all")).sections.flatMap((s) => s.jobs).some((j) => String(j.id).startsWith("pv_")));
assert.equal(q("SELECT COUNT(*) n FROM job_records WHERE appointment_id LIKE 'pv_%'")[0].n, 0);
r = await J(admin, `/api/planned/${v1.id}`); assert.equal(r.visit.end, "10:00"); assert.equal(r.visit.customerName, "Jasmin Spletter");
console.log("✓ planned visits on the schedule only (not job sheets, run or job numbers)");

// ---- reminders paused by default; turning on doesn't catch up
let res = await runReminders(env, "https://t", { now: at(addDays(v1.date, -14), "09:05") });
assert.deepEqual(res, { paused: true });
r = await J(admin, "/api/settings/reminders");
assert.equal(r.on, false); assert.equal(r.rules.length, 6); assert.deepEqual(r.rules.map((x) => x.id), ["rr_visit14", "rr_visit7", "rr_job24", "rr_rodent4w", "rr_pest11m", "rr_termite11m"]);
assert.equal((await J(tech, "/api/settings/reminders")).__status, 403);
assert.equal((await J(admin, "/api/settings/reminders/on", "PUT", { on: true })).on, true);
console.log("✓ six starter rules, paused until turned on (admin only)");

// ---- 14 days before the planned visit: SMS + email with the confirm link
const due14 = (() => { let d = addDays(v1.date, -14); if (dow(d) === 0) d = addDays(d, -1); return d; })();
let n0 = msgs().length;
res = await runReminders(env, "https://t", { now: at(due14, "08:30") });
assert.equal(res.sent, 0, "not before the send time");
res = await runReminders(env, "https://t", { now: at(due14, "09:05") });
assert.equal(res.sent, 1, JSON.stringify(res));
let sent = msgs().slice(n0);
assert.equal(sent.length, 2); assert.equal(sent[0].type, "SMS");
assert.match(sent[0].message, /^Hi Jasmin, it's Booma Pest Control\. Your general pest service is due around \w+day \d+ \w+\. We'll be in touch to lock in a time\. Does that date suit\? https:\/\/app\.boomapests\.com\/v\/[2-9A-HJ-NP-Z]{8} Or call us on 1300 004 017\.$/);
assert.equal(sent[1].type, "Email"); assert.match(sent[1].subject, /^Your general pest service is due around /); assert.match(sent[1].html, /<a href="https:\/\/app\.boomapests\.com\/v\//);
res = await runReminders(env, "https://t", { now: at(due14, "10:05") });
assert.equal(res.sent, 0, "never twice");
const code = q("SELECT confirm_code FROM planned_visits WHERE id = ?", v1.id)[0].confirm_code;
console.log("✓ 14 days before: SMS + email once, at the send time, with the confirm link");

// ---- the customer taps "That date works"
let page = await (await P("/v/" + code)).text();
assert.match(page, /planned for around/); assert.match(page, /That date works/);
let resp = await P("/v/" + code, { answer: "works", note: "Mornings please" });
assert.equal(resp.status, 303);
assert.deepEqual(q("SELECT confirm_response r, confirm_note n FROM planned_visits WHERE id = ?", v1.id)[0], { r: "works", n: "Mornings please" });
r = await J(admin, "/api/todo");
const replyTask = r.tasks.find((t) => t.plannedId === v1.id);
assert.match(replyTask.title, /^Jasmin says .+ works: book it$/); assert.equal(replyTask.detail, "Their note: Mornings please");
assert.ok(r.visits.some((v) => v.id === v1.id) || v1.date > addDays(today, 30));
assert.ok(outbound.some((o) => /\/contacts\/c_jasmin\/notes$/.test(o.url) && /That date works/.test(o.body.body)));
resp = await P("/v/" + code, { answer: "call" }); assert.equal(q("SELECT confirm_response r FROM planned_visits WHERE id = ?", v1.id)[0].r, "works", "first answer kept");
assert.equal((await P("/v/ZZZZZZZZ")).status, 404);
console.log("✓ confirm page: answer recorded, task added, HighLevel note; only once");

// ---- 7 days before: a Book task (with an optional HighLevel task)
await J(admin, "/api/settings/reminders/rr_visit7", "PUT", { name: "Book the recurring visit", jobType: "all", recurring: "recurring", anchor: "before_planned", offsetValue: 7, offsetUnit: "days", sendTime: "08:00", action: "task", ghlTask: true, message: "Book {first name}'s {service} (planned for {date})." });
const due7 = (() => { let d = addDays(v1.date, -7); if (dow(d) === 0) d = addDays(d, -1); return d; })();
res = await runReminders(env, "https://t", { now: at(due7, "08:10") });
assert.equal(res.sent, 1);
r = await J(admin, "/api/todo");
const bookTask = r.tasks.find((t) => /^Book Jasmin's general pest service/.test(t.title));
assert.ok(bookTask); assert.equal(bookTask.plannedId, v1.id);
assert.equal(ghlState.tasks.at(-1).title, bookTask.title, "HighLevel task too");
console.log("✓ 7 days before: Book task on To do (and in HighLevel)");

// ---- booking the planned visit: becomes a real job in the series; its tasks are done
const evB = ghlState.events.length;
r = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: v1.title, date: v1.date, start: "08:00", end: "09:00", technicianId: "u_mj", calendarId: "cal_a", address: v1.address, plannedId: v1.id });
assert.equal(r.__status, 201); assert.equal(ghlState.events.length, evB + 1);
assert.deepEqual(q("SELECT status, appointment_id a FROM planned_visits WHERE id = ?", v1.id)[0], { status: "booked", a: r.id });
assert.deepEqual(q("SELECT series_id s, series_index i FROM job_records WHERE appointment_id = ?", r.id)[0], { s: seriesId, i: 1 });
assert.equal(q("SELECT COUNT(*) n FROM tasks WHERE planned_id = ? AND status = 'open'", v1.id)[0].n, 0, "its tasks are done");
assert.match(r.jobNumber, /^BPC-J260\d\d$/);
const bookedV1 = r.id;
r = await J(admin, `/api/schedule?from=${v1.date}&to=${v1.date}`);
assert.ok(!r.jobs.some((j) => j.planned && j.plannedId === v1.id)); assert.equal(r.jobs.find((j) => j.id === bookedV1).seriesIndex, 1);
console.log("✓ booking a planned visit: one HighLevel job, keeps its place in the series, tasks closed");

// ---- day-before reminder for that (confirmed) job; never on a Sunday (Monday jobs: Saturday)
let dayBefore = addDays(v1.date, -1); if (dow(dayBefore) === 0) dayBefore = addDays(dayBefore, -1);
n0 = msgs().length;
res = await runReminders(env, "https://t", { now: at(dayBefore, "07:30") });
assert.equal(res.sent, 0, "not due yet");
// it was booked (job record created) "now", after its reminder time → would be skipped; pretend it was booked earlier
env.DB.raw.prepare("UPDATE job_records SET created_at = ? WHERE appointment_id = ?").run(new Date(at(addDays(v1.date, -10), "10:00")).toISOString(), bookedV1);
res = await runReminders(env, "https://t", { now: at(dayBefore, "08:10") });
assert.equal(res.sent, 1, JSON.stringify(res));
const sms = msgs().slice(n0).find((m) => m.type === "SMS");
assert.match(sms.message, /^Hi Jasmin, a reminder that Michael from Booma Pest Control is booked for 8:00am on \w+day \d+ \w+ at 259 Brighton Road\. Questions\? Call 1300 004 017\.$/);
console.log("✓ day before (Saturday for Monday jobs): SMS with technician, time and address");

// ---- a job booked after its reminder time gets no day-before reminder
const late = await J(admin, "/api/schedule", "POST", { contactId: "c2", title: "Cockroach treatment – Patel", date: addDays(today, 1), start: "15:00", technicianId: "u_mj", calendarId: "cal_a" });
res = await runReminders(env, "https://t", { now: Date.now() + 60e3 });
assert.equal(q("SELECT COUNT(*) n FROM reminder_log WHERE target_key = ? AND status = 'sent'", "job:" + late.id)[0].n, 0);
console.log("✓ late bookings don't get a day-before reminder");

// ---- after a completed rodent job: 4-week task; annual general pest skipped when another job is booked
env.DB.raw.prepare("INSERT INTO job_records (appointment_id, contact_id, job_date, completed_at, completed_on, service_type, title) VALUES ('rod1','c9',?,?,?, 'Rodent control', 'Rodent baiting – Shorncliffe Cafe')").run(addDays(today, -60), new Date().toISOString(), addDays(today, -60));
env.DB.raw.prepare("INSERT INTO customers (id, ghl_contact_id, name, phone) VALUES ('cus_c9','c9','Shorncliffe Cafe','0400 000 004')").run();
let rodDue = addDays(addDays(today, -60), 28); if (dow(rodDue) === 0) rodDue = addDays(rodDue, 1);
res = await runReminders(env, "https://t", { now: at(rodDue, "08:05") });
assert.ok(q("SELECT 1 FROM tasks WHERE title LIKE 'Rodent follow-up / bait check due for Shorncliffe%'").length, "rodent task");
env.DB.raw.prepare("INSERT INTO job_records (appointment_id, contact_id, job_date, completed_at, completed_on, service_type, title) VALUES ('gp1','c5',?,?,?, 'General pest', 'Ant treatment – D. Wong')").run(addDays(today, -340), new Date().toISOString(), addDays(today, -340));
env.DB.raw.prepare("INSERT INTO customers (id, ghl_contact_id, name, phone, email) VALUES ('cus_c5','c5','D. Wong','0400 000 005','d@w.com')").run();
env.DB.raw.prepare("INSERT INTO job_records (appointment_id, contact_id, job_date) VALUES ('gp2','c5',?)").run(addDays(today, 20));
const { addMonths } = await import(ROOT + "/src/routes/jobs.js");
let pestDue = addMonths(addDays(today, -340), 11); if (dow(pestDue) === 0) pestDue = addDays(pestDue, 1);
res = await runReminders(env, "https://t", { now: at(pestDue, "09:05") });
assert.equal(q("SELECT COUNT(*) n FROM reminder_log WHERE target_key = 'done:gp1'")[0].n, 0, "skipped: another job booked");
env.DB.raw.prepare("DELETE FROM job_records WHERE appointment_id = 'gp2'").run();
n0 = msgs().length;
res = await runReminders(env, "https://t", { now: at(pestDue, "10:05") });
assert.equal(q("SELECT status FROM reminder_log WHERE target_key = 'done:gp1'")[0].status, "sent");
assert.match(msgs().slice(n0)[0].message, /^Hi D\., it's Booma Pest Control\. It's nearly 12 months since your last ant treatment\./);
console.log("✓ after-job rules: rodent task at 4 weeks; annual reminder only when nothing else is booked");

// ---- settings validation, preview, test
assert.equal((await J(admin, "/api/settings/reminders", "POST", { name: "x", anchor: "after_job", offsetValue: 5, offsetUnit: "hours", action: "sms", message: "hi" })).__status, 400);
assert.equal((await J(admin, "/api/settings/reminders", "POST", { name: "x", anchor: "before_job", offsetValue: 1, offsetUnit: "days", sendTime: "21:00", action: "sms", message: "hi" })).__status, 400);
assert.equal((await J(admin, "/api/settings/reminders", "POST", { name: "x", anchor: "before_job", offsetValue: 1, offsetUnit: "days", action: "email", message: "hi" })).__status, 400, "email needs a subject");
r = await J(admin, "/api/settings/reminders", "POST", { name: "Termite system check", jobType: "termite-management", anchor: "service_due", offsetValue: 2, offsetUnit: "weeks", sendTime: "10:00", action: "sms", message: "Hi {first name}, your termite system check is due." });
assert.equal(r.__status, 201); assert.equal(r.rule.anchor, "service_due");
r = await J(admin, "/api/settings/reminders/rr_visit14/preview");
assert.ok(r.upcoming.length >= 1 || visits[1].date > addDays(today, 74)); if (r.upcoming[0]) assert.match(r.upcoming[0].message, /^Hi Jasmin/);
env.DB.raw.prepare("UPDATE users SET ghl_contact_id = 'c_staff_mj', phone = '0400 999 999' WHERE id = 'u_admin'").run();
n0 = msgs().length;
r = await J(admin, "/api/settings/reminders/rr_job24/test", "POST");
assert.equal(r.result.status, "sent"); assert.equal(msgs().slice(n0)[0].contactId, "c_staff_mj"); assert.match(msgs().slice(n0)[0].message, /^Hi Michael, a reminder that Michael from/);
console.log("✓ settings: validation, preview of who's next, test to yourself");

// ---- skip, stop and convert
const v3 = visits[2];
r = await J(admin, `/api/planned/${v3.id}/skip`, "POST"); assert.equal(r.__status, 200);
assert.equal((await J(tech, `/api/planned/${visits[1].id}/skip`, "POST")).__status, 403);
r = await J(admin, `/api/schedule/series/${seriesId}/stop`, "POST", { fromIndex: 2 });
assert.equal(q("SELECT status FROM planned_visits WHERE id = ?", visits[1].id)[0].status, "cancelled");
// an old-style series (booked in HighLevel): unconfirmed future jobs become planned visits
const o0 = await J(admin, "/api/schedule", "POST", { contactId: "c3", title: "General pest – Brown", date: d0, start: "11:00", technicianId: "u_mj", calendarId: "cal_a" });
r = await J(admin, "/api/schedule/series", "POST", { appointmentId: o0.id, contactId: "c3", calendarId: "cal_a", technicianId: "u_mj", title: "General pest – Brown", date: d0, start: "11:00", end: "12:00", frequency: "monthly", count: 3, mode: "booked" });
const oldSeries = r.seriesId;
const j1 = await J(admin, `/api/schedule/series/${oldSeries}/jobs`, "POST", { index: 1, date: r.dates[1] });
const j2 = await J(admin, `/api/schedule/series/${oldSeries}/jobs`, "POST", { index: 2, date: r.dates[2] });
ghlState.events.find((e) => e.id === j2.id).appointmentStatus = "confirmed";   // the office confirmed this one
r = await J(admin, `/api/schedule/series/${oldSeries}/plan`, "POST");
assert.deepEqual([r.planned, r.kept, r.failed.length], [1, 1, 0]);
assert.equal(ghlState.events.find((e) => e.id === j1.id).appointmentStatus, "cancelled");
assert.equal(ghlState.events.find((e) => e.id === j2.id).appointmentStatus, "confirmed");
assert.deepEqual(q("SELECT series_index i, date FROM planned_visits WHERE series_id = ?", oldSeries)[0], { i: 1, date: q("SELECT job_date d FROM job_records WHERE appointment_id = ?", j1.id)[0].d });
console.log("✓ skip a visit, stop the rest, change an old booked series to planned visits (confirmed jobs kept)");

// ---- customer page, To do done, cron
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
r = await J(admin, `/api/customer-page/${cust.id}`);
assert.ok(r.entries.some((e) => e.title.startsWith("Reminder: Recurring visit coming up")));
r = await J(admin, "/api/todo");
const t0 = r.tasks[0];
r = await J(admin, `/api/tasks/${t0.id}/done`, "POST"); assert.equal(r.__status, 200);
assert.equal((await J(admin, `/api/tasks/${t0.id}/done`, "POST")).__status, 404);
r = await J(admin, "/api/tasks", "POST", { title: "Call about the shed", dueDate: today }); assert.equal(r.__status, 201);
r = await J(admin, "/api/home"); assert.ok(r.attention.openTasks >= 1);
let ran = [];
const fakeCtx = { waitUntil: (p) => ran.push(p) };
env.DB.raw.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('app_origin','https://t')").run();
await worker.scheduled({ scheduledTime: Date.parse("2026-12-01T02:00:00Z") }, env, fakeCtx); assert.equal(ran.length, 10, "hourly: invoice message status (update 118) + customer copy (update 116) + monthly checks (update 104) + review requests (update 102) + draft alerts (update 99) + HR reminders (update 82) + social research check (update 81) + social check (update 80) + Xero payment check (update 73) + reminders");
ran = []; await worker.scheduled({ scheduledTime: Date.parse("2026-12-01T08:00:00Z") }, env, fakeCtx); assert.equal(ran.length, 12, "6pm: invoice message status + customer copy + monthly checks + review requests + draft alerts + HR reminders + social research check + social check + Xero payment check + reminders + job sheets + agreement reminders");
await Promise.allSettled(ran);
console.log("✓ customer timeline shows reminders; To do tasks; hourly cron (job sheets still at 6pm)");

console.log("\nALL UPDATE 48 TESTS PASSED");
