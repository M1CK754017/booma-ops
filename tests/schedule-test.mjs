import { register as __reg } from "node:module"; __reg(new URL("./loader.mjs", import.meta.url).href); // update 122: cloudflare:sockets stand-in
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, ghlState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a" };
const pw = await hashPassword("password-123");
for (const [id, email, role] of [["u_admin", "admin@b.com", "admin"], ["u_tech", "tech@b.com", "technician"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, role, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = async (c, path, method = "GET", body) => worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx);
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const plus = (n) => new Date(Date.parse(today + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

let r = await call(tech, "/api/schedule?from=bad&to=x"); assert.equal(r.status, 400);
r = await call(tech, `/api/schedule?from=${today}&to=${plus(60)}`); assert.equal(r.status, 400);
let j = await (await call(tech, `/api/schedule?from=${today}&to=${plus(6)}`)).json();
assert.deepEqual(j.jobs.map((x) => x.id), ["e1", "e2", "e3", "e4", "e5", "e6"]);
assert.equal(j.jobs[0].date, today); assert.equal(j.jobs[0].start, "08:00"); assert.equal(j.jobs[0].end, "09:00"); assert.equal(j.jobs[0].technician, "Michael Johnson");
assert.equal(j.jobs[2].calendar, "Termite inspections"); assert.equal(j.jobs[4].cancelled, true); assert.equal(j.jobs[5].technician, "Unassigned");
assert.deepEqual(j.technicians.map((t) => t.name), ["Michael Johnson", "Sam Nguyen", "Unassigned"]);
console.log("✓ week:", j.jobs.length, "jobs from 2 calendars; technicians:", j.technicians.map((t) => t.name).join(", "));
j = await (await call(tech, `/api/schedule?from=${today}&to=${today}`)).json(); assert.equal(j.jobs.length, 3);
console.log("✓ day view range returns only that day's", j.jobs.length, "jobs");

// move to another day keeps the time; technicians can't edit
r = await call(tech, "/api/schedule/e1", "PUT", { date: plus(2), start: "08:00", end: "09:00" }); assert.equal(r.status, 403);
r = await call(admin, "/api/schedule/e1", "PUT", { date: plus(2), start: "08:00", end: "09:00" }); assert.equal(r.status, 200);
const sent = outbound.filter((o) => o.method === "PUT").pop().body;
assert.equal(sent.startTime, plus(2) + "T08:00:00+10:00"); assert.equal(sent.endTime, plus(2) + "T09:00:00+10:00"); assert.equal(sent.toNotify, false); assert.equal(sent.title, undefined);
j = await (await call(tech, `/api/schedule?from=${plus(2)}&to=${plus(2)}`)).json(); assert.ok(j.jobs.some((x) => x.id === "e1" && x.start === "08:00"));
console.log("✓ moved job e1 to", plus(2), "same time; only date/time sent to HighLevel; technician login can't edit");
// full edit
r = await call(admin, "/api/schedule/e6", "PUT", { title: "Termite inspection – R. Singh (pre-purchase)", date: plus(3), start: "12:30", end: "14:30", technicianId: "u_sam", status: "confirmed", address: "88 Lascelles St, Brighton QLD" }); assert.equal(r.status, 200);
j = await (await call(tech, `/api/schedule?from=${plus(3)}&to=${plus(3)}`)).json();
assert.equal(j.jobs[0].technician, "Sam Nguyen"); assert.equal(j.jobs[0].start, "12:30"); assert.match(j.jobs[0].title, /pre-purchase/);
console.log("✓ edit: title, time, technician, status and address saved");
r = await call(admin, "/api/schedule/e6", "PUT", { date: plus(3), start: "12:30", end: "11:00" }); assert.equal(r.status, 400);
r = await call(admin, "/api/schedule/e6", "PUT", { status: "banana" }); assert.equal(r.status, 400);
r = await call(admin, "/api/schedule/e6", "PUT", {}); assert.equal(r.status, 400);
r = await call(admin, "/api/schedule/nope", "PUT", { title: "x" }); assert.equal(r.status, 404);
console.log("✓ bad times, bad status, empty change and missing job are refused:", (await r.json()).error);
// team calendars need a technician who is on the team
j = await (await call(tech, `/api/schedule?from=${today}&to=${plus(1)}`)).json();
const cb = j.calendars.find((c) => c.id === "cal_b");
assert.deepEqual(j.staff.map((u) => u.name), ["Jarrod Booma", "Michael Johnson", "Sam Nguyen"]);
assert.deepEqual([cb.needsTechnician, cb.team.slice(0, 1), j.calendars.find((c) => c.id === "cal_a").needsTechnician, j.calendars.find((c) => c.id === "cal_a").isDefault], [true, ["u_mj"], false, true]);
const book = (extra) => call(admin, "/api/schedule", "POST", Object.assign({ contactId: "c_jasmin", title: "Termite treatment", date: plus(1), start: "09:00", calendarId: "cal_b" }, extra));
r = await book({}); assert.equal(r.status, 400); const e1 = (await r.json()).error; assert.ok(/Choose a technician/.test(e1) && /Termite inspections/.test(e1));
r = await book({ technicianId: "u_sam" }); assert.equal(r.status, 400); assert.ok(/isn't a team member/.test((await r.json()).error));
r = await book({ technicianId: "u_mj" }); assert.equal(r.status, 201);
r = await book({ calendarId: "cal_a" }); assert.equal(r.status, 201);
console.log("✓ team calendar:", e1);
// fallbacks when HighLevel won't list calendars or users
ghlState.calendarsFail = true; ghlState.usersFail = true;
j = await (await call(tech, `/api/schedule?from=${today}&to=${plus(6)}`)).json();
assert.ok(j.jobs.length >= 2); assert.ok(j.jobs.every((x) => x.calendar === "Jobs")); assert.deepEqual(j.technicians.map((t) => t.name), ["Jobs"]);
r = await call(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "x", date: plus(1), start: "09:00", calendarId: "cal_b" });
assert.equal(r.status, 400); assert.ok(/Choose a technician/.test((await r.json()).error));
console.log("✓ fallback: default calendar only, grouped by calendar when staff names can't be read");
console.log("SCHEDULE TESTS PASSED");
