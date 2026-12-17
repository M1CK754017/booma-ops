// Update 70: work day (time, travel, job steps), vehicles, timesheets, logbook, team today, View as, texting the customer.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { brisbaneToday } = await import(ROOT + "/src/lib/http.js");
const W = await import(ROOT + "/src/routes/workday.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_off", "office@b.com", "office", "Olive Office"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"], ["u_tech2", "t2@b.com", "technician", "Lee Park"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body, extra = {}) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t }; } j.__status = r.status; j.__type = r.headers.get("Content-Type"); return j; };
const admin = await login("admin@b.com"), office = await login("office@b.com"), tech = await login("tech@b.com"), tech2 = await login("t2@b.com");
const today = brisbaneToday();

// ---------- how time adds up ----------
const T = (h) => `2026-12-01T${h}:00+10:00`;
const ev = (kind, h, appt, label) => ({ kind, at: new Date(T(h)).toISOString(), appointment_id: appt || null, job_label: label || null, deleted: 0 });
const s = W.summarise({ date: "2026-12-01", ended_at: "x", odo_start: 1000, odo_end: 1082 }, [
  ev("day_start", "07:00"), ev("travel", "07:10", "a1", "Spletter, Sandgate"), ev("arrive", "07:40", "a1"), ev("job_start", "07:45", "a1"), ev("job_finish", "08:45", "a1"),
  ev("travel", "08:50", "a2", "Jones, Redcliffe"), ev("break_start", "09:05"), ev("break_end", "09:35"), ev("arrive", "09:50", "a2"), ev("job_start", "09:50", "a2"), ev("job_finish", "11:20", "a2"), ev("day_end", "12:00")]);
assert.deepEqual(s.minutes, { travel: 60, job: 155, break: 30, other: 55, total: 300, paid: 270 });
assert.deepEqual(s.jobs.map((j) => [j.label, j.travel, j.onsite, j.work]), [["Spletter, Sandgate", 30, 65, 60], ["Jones, Redcliffe", 30, 90, 90]], "a break during travel isn't travel");
assert.equal(s.km, 82); assert.equal(s.state, "off");
console.log("✓ time adds up: travel, on site, working, breaks and other time per day and per job; km from the odometer");

// ---------- vehicles ----------
assert.equal((await J(tech, "/api/vehicles", "POST", { name: "Ute 1", rego: "123abc" })).__status, 403);
let x = await J(admin, "/api/vehicles", "POST", { name: "Ute 1", rego: "123abc", make: "Toyota", model: "Hilux", year: 2022, engine: "2.8 L", ownership: "company", assignedUserId: "u_tech", odometer: 45000 });
const ute = x.id; assert.ok(ute);
const car = (await J(office, "/api/vehicles", "POST", { name: "Lee's car", rego: "LEE 01", ownership: "personal", ownerUserId: "u_tech2", assignedUserId: "u_tech2" })).id;
assert.equal((await J(admin, "/api/vehicles", "POST", { name: "Mine", rego: "X1", ownership: "personal" })).__status, 400, "a personal car needs its owner");
let v = (await J(tech, "/api/vehicles")).vehicles; assert.equal(v.length, 2); assert.equal(v[0].make, undefined, "technicians see the short version");
v = (await J(admin, "/api/vehicles")).vehicles.find((z) => z.id === ute); assert.equal(v.rego, "123ABC"); assert.equal(v.assignedName, "Sam Nguyen"); assert.equal(v.engine, "2.8 L");
console.log("✓ vehicles: company or personal (with owner), allocated to a technician; only admin/office add or change them");

// ---------- a technician's day ----------
let d = await J(tech, "/api/workday");
assert.equal(d.day, null); assert.equal(d.vehicles[0].id, ute, "their own vehicle first");
assert.equal((await J(tech, "/api/workday/event", "POST", { kind: "travel", appointmentId: "e1" })).__status, 409, "start the day first");
x = await J(tech, "/api/workday/start", "POST", { vehicleId: ute, odometer: 44990 });
assert.equal(x.__status, 409); assert.equal(x.code, "odo_lower");
d = await J(tech, "/api/workday/start", "POST", { vehicleId: ute, odometer: 45012, lat: -27.32, lng: 153.07, accuracy: 12 });
assert.equal(d.__status, 200); assert.equal(d.day.odoStart, 45012); assert.equal(d.day.vehicle.name, "Ute 1"); assert.equal(d.summary.state, "other");
assert.equal(d.events[0].kind, "day_start"); assert.equal(d.events[0].lat, -27.32);
assert.equal((await J(tech, "/api/workday/start", "POST", { vehicleId: ute, odometer: 45012 })).__status, 409, "only one start a day");
for (const [kind, extra] of [["travel", { appointmentId: "e1", jobLabel: "Jasmin Spletter, Sandgate" }], ["arrive", { appointmentId: "e1" }], ["job_start", { appointmentId: "e1" }]]) d = await J(tech, "/api/workday/event", "POST", { kind, ...extra, lat: -27.33, lng: 153.08 });
assert.equal(d.summary.state, "work"); assert.equal(d.summary.currentJob.label, "Jasmin Spletter, Sandgate"); assert.deepEqual(Object.keys(d.jobSteps.e1), ["travel", "arrive", "job_start"]);
x = await J(tech, "/api/workday/event", "POST", { kind: "arrive", appointmentId: "e1" }); assert.equal(x.__status, 409); assert.match(x.error, /Already recorded at \d\d:\d\d/);
d = await J(tech, "/api/workday/event", "POST", { kind: "break_start" }); assert.equal(d.summary.state, "break");
assert.equal((await J(tech, "/api/workday/event", "POST", { kind: "break_start" })).__status, 409);
d = await J(tech, "/api/workday/event", "POST", { kind: "break_end" }); assert.equal(d.summary.state, "work", "back to the job after the break");
d = await J(tech, "/api/workday/event", "POST", { kind: "job_finish", appointmentId: "e1" }); assert.equal(d.summary.state, "other");
// fixing a time
const arrived = d.events.find((e) => e.kind === "arrive");
assert.equal((await J(tech, "/api/workday/events/" + arrived.id, "PATCH", { time: "07:30" })).__status, 400, "a reason is needed");
assert.equal((await J(tech2, "/api/workday/events/" + arrived.id, "PATCH", { time: "07:30", reason: "test" })).__status, 403, "not someone else's");
x = await J(tech, "/api/workday/events/" + arrived.id, "PATCH", { time: "00:05", reason: "forgot to tap Arrived" });
assert.equal(x.__status, 400); assert.match(x.error, /before the day started/);
await J(tech, "/api/workday/events/" + d.events.find((e) => e.kind === "day_start").id, "PATCH", { time: "00:01", reason: "started early" });
d = await J(tech, "/api/workday/events/" + arrived.id, "PATCH", { time: "00:05", reason: "forgot to tap Arrived" });
const fixed = d.events.find((e) => e.id === arrived.id); assert.equal(fixed.time, "00:05"); assert.equal(fixed.edited, true); assert.equal(fixed.reason, "forgot to tap Arrived");
d = await J(tech, `/api/workday/${d.day.id}/missed`, "POST", { kind: "arrive", appointmentId: "e2", jobLabel: "Other job", time: "00:10", reason: "phone was flat" });
assert.ok(d.events.find((e) => e.job === "Other job" && e.edited));
assert.equal((await J(tech, "/api/workday/end", "POST", { odometer: 45000 })).__status, 400, "lower than this morning");
d = await J(tech, "/api/workday/end", "POST", { odometer: 45088, lat: -27.32, lng: 153.07 });
assert.equal(d.day.open, false); assert.equal(d.summary.km, 76); assert.equal(d.summary.state, "off");
assert.equal((await J(admin, "/api/vehicles")).vehicles.find((z) => z.id === ute).odometer, 45088, "vehicle's odometer kept up to date");
assert.equal((await J(tech, "/api/workday/event", "POST", { kind: "break_start" })).__status, 409, "day ended");
assert.equal((await J(tech2, "/api/workday?user=u_tech")).__status, 403); assert.equal((await J(office, "/api/workday?user=u_tech")).day.odoEnd, 45088);
console.log("✓ technician's day: start with vehicle + odometer (a lower reading needs confirming), On my way → Arrived → Start → Finish with location, breaks, fix a time or add a missed step with a reason, end with odometer");

// ---------- View as (admin only) ----------
const asTech = { "X-View-As": "u_tech2" };
let me = await J(admin, "/api/me", "GET", null, asTech);
assert.equal(me.user.id, "u_tech2"); assert.equal(me.user.role, "technician"); assert.equal(me.user.viewAs, true); assert.equal(me.user.realUser.name, "Michael Johnson");
assert.equal((await J(admin, "/api/timesheets", "GET", null, asTech)).__status, 403, "sees exactly what the technician sees");
assert.equal((await J(admin, "/api/view-as/users", "GET", null, asTech)).__status, 200, "can still switch");
d = await J(admin, "/api/workday/start", "POST", { vehicleId: car, odometer: 1200 }, asTech);
assert.equal(d.__status, 200);
const row = env.DB.raw.prepare("SELECT user_id, created_by FROM work_days WHERE id = ?").get(d.day.id);
assert.deepEqual({ ...row }, { user_id: "u_tech2", created_by: "u_admin" }, "done on Lee's behalf, recorded as the admin");
assert.equal(d.events[0].byOther, true);
assert.equal((await J(office, "/api/me", "GET", null, { "X-View-As": "u_tech" })).user.id, "u_off", "office can't view as");
assert.equal((await J(tech, "/api/me", "GET", null, { "X-View-As": "u_admin" })).user.id, "u_tech", "nor can technicians");
assert.deepEqual((await J(admin, "/api/view-as/users")).users.map((u) => u.name), ["Lee Park", "Sam Nguyen", "Olive Office"]);
assert.equal((await J(tech, "/api/view-as/users")).__status, 403);
console.log("✓ View as: an admin sees and acts as a technician (their own admin screens are hidden); what they do is recorded as done by the admin; office and technicians can't");

// ---------- team today ----------
const team = await J(office, "/api/team-today");
const sam = team.people.find((p) => p.name === "Sam Nguyen"), lee = team.people.find((p) => p.name === "Lee Park");
assert.equal(sam.state, "ended"); assert.equal(lee.state, "other"); assert.ok(sam.lastLocation && sam.lastLocation.lat === -27.32);
assert.equal((await J(tech, "/api/team-today")).__status, 403);
console.log("✓ Team today: who's started, travelling, on a job, on a break or finished, with the last location");

// ---------- timesheets, job costing, logbook ----------
// two earlier days for the ute, with private kms between them
const mk = (id, date, s1, e1, o1, o2) => {
  env.DB.raw.prepare("INSERT INTO work_days (id, user_id, date, vehicle_id, odo_start, odo_end, started_at, ended_at) VALUES (?,?,?,?,?,?,?,?)").run(id, "u_tech", date, ute, o1, o2, new Date(`${date}T${s1}:00+10:00`).toISOString(), new Date(`${date}T${e1}:00+10:00`).toISOString());
  for (const [k, h, a, l] of [["day_start", s1], ["travel", "07:30", "x" + id, "Kim Lee, Deagon"], ["arrive", "08:00", "x" + id, "Kim Lee, Deagon"], ["job_start", "08:00", "x" + id], ["job_finish", "09:00", "x" + id], ["day_end", e1]])
    env.DB.raw.prepare("INSERT INTO time_events (id, day_id, user_id, kind, at, appointment_id, job_label) VALUES (?,?,?,?,?,?,?)").run(id + k, id, "u_tech", k, new Date(`${date}T${h}:00+10:00`).toISOString(), a || null, l || null);
};
mk("wdA", "2026-11-24", "07:00", "15:00", 44700, 44800);
mk("wdB", "2026-11-25", "07:00", "15:30", 44850, 44990);
const ts = await J(office, "/api/timesheets?from=2026-11-24&to=2026-11-25");
const p = ts.people[0]; assert.equal(p.name, "Sam Nguyen"); assert.equal(p.days.length, 2);
assert.deepEqual(p.days[0].minutes, { travel: 30, job: 60, break: 0, other: 390, total: 480, paid: 480 }); assert.equal(p.totals.km, 240);
assert.equal(ts.jobs.length, 2); assert.equal(ts.jobs[0].job, "Kim Lee, Deagon"); assert.equal(ts.jobs[0].travel, 30); assert.equal(ts.jobs[0].work, 60);
let r = await worker.fetch(new Request("https://t/api/timesheets.csv?from=2026-11-24&to=2026-11-25", { headers: { Cookie: office } }), env, ctx);
let body = await r.text(); assert.match(r.headers.get("Content-Type"), /text\/csv/);
assert.match(body, /^Technician,Date,Start,Finish,Paid hours,/); assert.match(body, /Sam Nguyen,2026-11-24,07:00,15:00,8\.00,0\.50,1\.00,6\.50,0\.00,Ute 1 \(123ABC\),100,1,0/);
r = await worker.fetch(new Request("https://t/api/timesheets.csv?kind=jobs&from=2026-11-24&to=2026-11-25", { headers: { Cookie: office } }), env, ctx);
assert.match(await r.text(), /2026-11-24,Sam Nguyen,"Kim Lee, Deagon",30,60,60,08:00,09:00/);
assert.equal((await J(tech, "/api/timesheets")).__status, 403);
const lb = await J(admin, `/api/logbook?vehicle=${ute}&from=2026-11-24&to=${today}`);
assert.equal(lb.vehicle.rego, "123ABC"); assert.equal(lb.vehicle.engine, "2.8 L");
assert.equal(lb.odoStart, 44700); assert.equal(lb.odoEnd, 45088); assert.equal(lb.totalKm, 388); assert.equal(lb.businessKm, 100 + 140 + 76); assert.equal(lb.privateKm, 72);
assert.equal(lb.businessPercent, 81.4);
assert.deepEqual(lb.rows.map((z) => [z.type, z.km]), [["business", 100], ["private", 50], ["business", 140], ["private", 22], ["business", 76]]);
assert.match(lb.rows[0].purpose, /Kim Lee, Deagon/); assert.equal(lb.rows[0].driver, "Sam Nguyen");
r = await worker.fetch(new Request(`https://t/api/logbook.csv?vehicle=${ute}&from=2026-11-24&to=${today}`, { headers: { Cookie: admin } }), env, ctx);
body = await r.text();
assert.match(body, /Registration,123ABC/); assert.match(body, /Engine capacity,2\.8 L/); assert.match(body, /Odometer at start of period,44700/); assert.match(body, /Business use %,81\.4/);
assert.match(body, /2026-11-25,,,44800,44850,50,Private use \/ not recorded/);
console.log("✓ timesheets (paid/travel/job/other/break hours, km) and job times as CSV; ATO-style logbook per vehicle: period, odometer, each day's journey and purpose, private km between days, business-use %");

// ---------- texting the customer ----------
outbound.length = 0;
x = await J(tech, "/api/schedule/e1/text-customer", "POST", { kind: "late", minutes: 15, contactId: "c_jasmin" });
assert.equal(x.__status, 200); assert.match(x.message, /^Hi Jasmin, it's Sam from Booma Pest Control\. Sorry, I'm running about 15 minutes late and should be there around \d+:\d\d[ap]m\. Thanks for your patience\.$/);
x = await J(tech, "/api/schedule/e1/text-customer", "POST", { kind: "onmyway", minutes: 20, contactId: "c_jasmin" }); assert.match(x.message, /on my way and should be there in about 20 minutes/);
x = await J(tech, "/api/schedule/e1/text-customer", "POST", { kind: "custom", message: "Hi Jasmin, can you leave the side gate unlocked? Thanks, Sam", contactId: "c_jasmin" });
assert.equal(x.message, "Hi Jasmin, can you leave the side gate unlocked? Thanks, Sam");
assert.equal(outbound.filter((o) => String(o.url).includes("/conversations/messages")).length, 3, "three texts sent");
assert.equal((await J(tech, "/api/schedule/e1/text-customer", "POST", { kind: "late", minutes: 2, contactId: "c_jasmin" })).__status, 400);
assert.equal((await J(tech, "/api/schedule/e1/text-customer", "POST", { kind: "custom", message: "", contactId: "c_jasmin" })).__status, 400);
assert.match((await J(tech, "/api/message-templates/job.late/text")).sms, /running about \{minutes\} minutes late/);
assert.ok((await J(admin, "/api/message-templates")).__type && JSON.stringify(await J(admin, "/api/message-templates")).includes("Running late"), "editable in Message templates");
console.log("✓ texting the customer from a job: On my way, Running late (editable template) or their own words");
console.log("\nAll update 70 checks passed.");
