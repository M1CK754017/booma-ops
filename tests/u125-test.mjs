// Update 125: what's coming up for a customer (customer page › Timeline, above "Today").
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, ghlState } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { runReminders } = await import(ROOT + "/src/routes/reminders.js");
const { addDays } = await import(ROOT + "/src/routes/jobs.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_off", "office@b.com", "office", "Sarah Office"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => {
  const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx);
  return Object.assign(await r.json(), { __status: r.status });
};
const admin = await login("admin@b.com"), office = await login("office@b.com"), tech = await login("tech@b.com");
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const at = (d, t) => Date.parse(`${d}T${t}:00+10:00`);
const dow = (d) => new Date(d + "T00:00:00Z").getUTCDay();
const weekdayAfter = (d) => { let x = d; while ([0, 6].includes(dow(x))) x = addDays(x, 1); return x; };
const q = (sql, ...a) => env.DB.raw.prepare(sql).all(...a).map((r) => ({ ...r }));
const msgs = () => outbound.filter((o) => o.url.endsWith("/conversations/messages")).map((o) => o.body);

// a booked job 5 days out, then recurring (3 planned visits after it), reminders on
const d0 = weekdayAfter(addDays(today, 5));
const first = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "General pest – Spletter", date: d0, start: "09:00", end: "10:00", technicianId: "u_mj", calendarId: "cal_a", address: "259 Brighton Road" });
assert.equal(first.__status, 201);
const ser = await J(admin, "/api/schedule/series", "POST", { appointmentId: first.id, contactId: "c_jasmin", calendarId: "cal_a", technicianId: "u_mj", title: "General pest – Spletter", address: "259 Brighton Road", date: d0, start: "09:00", end: "10:00", frequency: "quarterly", count: 4 });
assert.equal(ser.__status, 201, JSON.stringify(ser));
// the series makes the job confirmed? make sure the HighLevel event is confirmed so "24 hours before a booked job" applies
for (const e of ghlState.events) if (e.id === first.id) e.appointmentStatus = "confirmed";
assert.equal((await J(admin, "/api/settings/reminders/on", "PUT", { on: true })).on, true);

let cust = q("SELECT * FROM customers WHERE ghl_contact_id = 'c_jasmin'")[0];
if (!cust) { await J(admin, "/api/customers/ghl/c_jasmin"); cust = q("SELECT * FROM customers WHERE ghl_contact_id = 'c_jasmin'")[0]; }
if (!cust) { env.DB.raw.prepare("INSERT INTO customers (id, name, ghl_contact_id, phone, email) VALUES ('cust_j','Jasmin Spletter','c_jasmin','+61400000001','jasmin@example.com')").run(); cust = q("SELECT * FROM customers WHERE id = 'cust_j'")[0]; }
env.DB.raw.prepare("UPDATE customers SET phone = COALESCE(phone, '+61400000001'), email = COALESCE(email, 'jasmin@example.com') WHERE id = ?").run(cust.id);

// a completed job with a next service due, a sent quote, an unpaid invoice
const due = addDays(today, 200);
env.DB.raw.prepare(`INSERT INTO job_records (appointment_id, contact_id, title, service_type, completed_at, completed_on, next_due, kind) VALUES ('ap_old','c_jasmin','General pest – Spletter','General pest', ?, ?, ?, 'job')`)
  .run(new Date(Date.now() - 60 * 864e5).toISOString(), addDays(today, -60), due);
env.DB.raw.prepare(`INSERT INTO quotes (id, quote_number, customer_id, status, title, valid_until, sent_at, created_at) VALUES ('q1','BPC-Q0001', ?, 'sent', 'Termite baiting', ?, ?, ?)`)
  .run(cust.id, addDays(today, 20), new Date().toISOString(), new Date().toISOString());

let r = await J(tech, `/api/customers/${cust.id}/upcoming`);
assert.equal(r.__status, 200, JSON.stringify(r));
const items = r.items;
const job24 = items.find((i) => i.ruleId === "rr_job24");
assert.ok(job24, "the 24-hours-before reminder for the booked job: " + JSON.stringify(items.map((i) => [i.kind, i.title, i.ruleId])));
assert.match(job24.preview, /Jasmin/, "wording filled in");
assert.equal(job24.label, "Text");
assert.ok(Date.parse(job24.date) < at(d0, "09:00") && Date.parse(job24.date) > Date.now(), "before the job, in the future");
assert.ok(items.some((i) => i.ruleId === "rr_visit14" || i.ruleId === "rr_visit7"), "reminders before the planned visits");
assert.ok(items.some((i) => i.kind === "due" && new Date(Date.parse(i.date) + 36e6).toISOString().startsWith(due)), "service due");
assert.ok(items.some((i) => i.kind === "quote" && /BPC-Q0001 expires/.test(i.title)), "quote expiry");
assert.ok(!items.some((i) => i.ruleId === "rr_pest11m"), "the 11-month after-job text is left out: another job is already booked (as the hourly run would)");
const sorted = items.map((i) => i.date); assert.deepEqual(sorted, [...sorted].sort(), "in date order");
assert.equal(r.remindersPaused, false);
assert.equal(msgs().length, 0, "looking ahead sends nothing");
console.log(`✓ coming up: ${items.length} items – reminder texts with their wording, service due, quote expiry, in date order; nothing sent`);

// a service-due rule that doesn't stop for bookings shows, with its subject for email
const nr = await J(admin, "/api/settings/reminders", "POST", { name: "Service due soon", jobType: "all", recurring: "any", anchor: "service_due", offsetValue: 2, offsetUnit: "weeks", sendTime: "10:00",
  action: "email", recipient: "customer", skipIfBooked: false, subject: "Your {service} is due", message: "Hi {first name}, your {service} is due on {date}." });
assert.equal(nr.__status, 201, JSON.stringify(nr));
r = await J(admin, `/api/customers/${cust.id}/upcoming`);
const sd = r.items.find((i) => i.ruleId === nr.rule.id);
assert.ok(sd, "service-due email listed"); assert.equal(sd.label, "Email"); assert.match(sd.subject, /^Your general pest service is due/); assert.match(sd.preview, /^Hi Jasmin, your general pest service is due on /);
console.log("✓ a service-due email shows with its subject and wording");

// skip one, then the hourly run doesn't send it
assert.equal((await J(tech, `/api/customers/${cust.id}/upcoming/skip`, "POST", { ruleId: "rr_job24", key: job24.key })).__status, 403, "technicians can't skip");
r = await J(office, `/api/customers/${cust.id}/upcoming/skip`, "POST", { ruleId: "rr_job24", key: job24.key });
assert.equal(r.__status, 200, JSON.stringify(r));
r = await J(admin, `/api/customers/${cust.id}/upcoming`);
const sk = r.items.find((i) => i.ruleId === "rr_job24");
assert.equal(sk.skipped, true); assert.match(sk.skippedNote, /Skipped by Sarah Office/);
const runAt = Date.parse(job24.date) + 5 * 60e3;
let n0 = msgs().length;
let res = await runReminders(env, "https://t", { now: runAt });
assert.equal(msgs().slice(n0).filter((m) => /Jasmin/.test(m.message || "") && /tomorrow|24|reminder/i.test(m.message || "")).length, 0, "skipped one not sent: " + JSON.stringify(res));
assert.equal(q("SELECT status FROM reminder_log WHERE rule_id = 'rr_job24' AND target_key = ?", job24.key)[0].status, "skipped");
console.log("✓ Skip this one: office can, technicians can't; the hourly run leaves it alone");

// undo
r = await J(admin, `/api/customers/${cust.id}/upcoming/skip`, "DELETE", { ruleId: "rr_job24", key: job24.key });
assert.equal(r.__status, 200);
assert.equal(q("SELECT COUNT(*) n FROM reminder_log WHERE rule_id = 'rr_job24' AND target_key = ?", job24.key)[0].n, 0);
r = await J(admin, `/api/customers/${cust.id}/upcoming`);
assert.equal(r.items.find((i) => i.ruleId === "rr_job24").skipped, false);
console.log("✓ Undo skip puts it back");

// a sent reminder can't be "skipped" after the fact; it leaves the list
env.DB.raw.prepare("INSERT INTO reminder_log (id, rule_id, target_key, customer_id, contact_id, action, status) VALUES ('rlx','rr_job24',?,?,'c_jasmin','sms','sent')").run(job24.key, cust.id);
assert.equal((await J(admin, `/api/customers/${cust.id}/upcoming/skip`, "POST", { ruleId: "rr_job24", key: job24.key })).__status, 409);
r = await J(admin, `/api/customers/${cust.id}/upcoming`);
assert.ok(!r.items.some((i) => i.ruleId === "rr_job24"), "already sent: gone from coming up");
console.log("✓ a reminder that has gone can't be skipped and leaves Coming up");

// a company's customer: no marketing (after-job / service-due) reminders shown
env.DB.raw.prepare("INSERT INTO companies (id, name, report_email) VALUES ('co1','Conquest','r@c.example')").run();
env.DB.raw.prepare("UPDATE customers SET owner_company_id = 'co1' WHERE id = ?").run(cust.id);
r = await J(admin, `/api/customers/${cust.id}/upcoming`);
assert.ok(!r.items.some((i) => i.ruleId === nr.rule.id), "no service-due email for a company's customer");
assert.ok(!r.items.some((i) => i.ruleId && i.label !== "To do task"), "update 126: no texts or emails at all for a company's customer");
env.DB.raw.prepare("UPDATE customers SET owner_company_id = NULL WHERE id = ?").run(cust.id);
console.log("✓ a company's customer: no reminder texts or emails (the company contacts them)");

// paused
await J(admin, "/api/settings/reminders/on", "PUT", { on: false });
r = await J(admin, `/api/customers/${cust.id}/upcoming`);
assert.equal(r.remindersPaused, true);
assert.equal((await J(admin, "/api/customers/nope/upcoming")).__status, 404);
console.log("✓ paused reminders are flagged; unknown customer 404");
console.log("\nupdate 125 API checks passed");
