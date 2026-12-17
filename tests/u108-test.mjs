// Update 108: the home activity timeline – Booma's own records plus HighLevel messages, linked to the record; managers see everyone's.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, makeAI, ghlState } from "./shims.mjs";
stubFetch();
const ROOT = process.env.BOOMA_ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", PUBLIC_BASE_URL: "https://app.example.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"], ["u_tech2", "tech2@b.com", "technician", "Lee Park"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path) => { const r = await worker.fetch(new Request("https://t" + path, { headers: { Cookie: c } }), env, ctx); const j = await r.json(); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const run = (sql, ...a) => env.DB.raw.prepare(sql).run(...a);
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("ok -", m); };

run("INSERT INTO customers (id, ghl_contact_id, name) VALUES ('cu1','c_jasmin','Jasmin Spletter')");
run("INSERT INTO form_submissions (id, template_key, template_version, customer_id, technician_id, status, data, updated_at, created_at) VALUES ('s_draft','pest-service-report',1,'cu1','u_tech','draft','{}',?,?)", ago(1), ago(2));
run("INSERT INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, updated_at, created_at, submitted_at) VALUES ('s_done','pest-service-report',1,'R-0101','cu1','u_tech','submitted','{}',?,?,?)", ago(5), ago(6), ago(5));
run("INSERT INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, updated_at, created_at, submitted_at) VALUES ('s_other','pest-service-report',1,'R-0102','cu1','u_tech2','submitted','{}',?,?,?)", ago(7), ago(8), ago(7));
run("INSERT INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, updated_at, created_at, submitted_at) VALUES ('s_old','pest-service-report',1,'R-0001','cu1','u_tech','submitted','{}',?,?,?)", ago(24 * 40), ago(24 * 40), ago(24 * 40));
run("INSERT INTO job_events (submission_id, user_id, type, detail, created_at) VALUES ('s_done','u_tech','report.sent','{\"method\":\"email\"}',?)", ago(4));
run("INSERT INTO invoices (id, customer_id, invoice_number, status, issued_on, due_date, total, amount_due, created_by, created_at) VALUES ('i1','cu1','INV-0042','paid','2026-12-10','2026-12-17',299,0,'u_admin',?)", ago(30));
run("INSERT INTO payments (id, invoice_id, method, amount, paid_on, created_at) VALUES ('p1','i1','stripe',299,'2026-12-12',?)", ago(20));
run("INSERT INTO invoice_drafts (id, customer_id, line_items, total, updated_by, updated_at) VALUES ('d1','cu1','[]',150,'u_admin',?)", ago(3));
run("INSERT INTO quotes (id, quote_number, customer_id, status, title, valid_until, accepted_total, accepted_via, accepted_at, created_by, created_at, updated_at) VALUES ('q1','Q-0007','cu1','accepted','Termite barrier','2027-01-31',3200,'online',?,'u_admin',?,?)", ago(10), ago(50), ago(10));
run("INSERT INTO job_records (appointment_id, contact_id, job_date, title, created_at) VALUES ('ap0','c_jasmin','2026-12-14','Seen in HighLevel',?)", ago(1)); // only noticed, not booked here
run("INSERT INTO job_records (appointment_id, contact_id, job_date, title, completed_at) VALUES ('ap2','c_jasmin','2026-12-12','Termite inspection',?)", ago(26));
run("INSERT INTO job_events (user_id, type, detail, created_at) VALUES ('u_admin','job.booked',?,?)", JSON.stringify({ appointmentId: "ap1", date: "2026-12-18", start: "09:00", title: "General pest", contactId: "c_jasmin" }), ago(12));
run("INSERT INTO tasks (id, title, customer_id, due_date, created_at) VALUES ('t1','Call back about bees','cu1','2026-12-15',?)", ago(2));

const a = await J(admin, "/api/activity");
ok(a.success && a.manager, "admin gets the activity feed");
const titles = a.entries.map((e) => e.title);
ok(titles.some((t) => /Report in progress/.test(t)) && a.entries.find((e) => /in progress/.test(e.title) && e.type === "report").link === "#/edit/s_draft", "draft report → opens where you left off");
ok(a.entries.find((e) => e.title === "Pest Service Report R-0101 submitted" || /R-0101 submitted/.test(e.title)).link === "#/done/s_done", "submitted report → opens the report");
ok(titles.some((t) => /R-0101 sent to the customer/.test(t)), "report sent to the customer shows");
ok(a.entries.find((e) => /Invoice in progress/.test(e.title)).link === "#/invoice/draft/d1", "draft invoice → continue it");
ok(titles.some((t) => /Payment received · \$299\.00/.test(t)), "payment received shows");
ok(a.entries.find((e) => /Q-0007.*accepted/.test(e.title)).link === "#/quote/q1", "accepted quote → opens the quote");
const bk = a.entries.find((e) => /Job booked/.test(e.title));
ok(bk.link === "#/schedule/day/2026-12-18?job=ap1" && bk.who === "Jasmin Spletter" && /For 18\/12\/2026 09:00 · by Michael Johnson/.test(bk.detail), "job booked in Booma → opens it on the schedule, says who booked it");
ok(!titles.some((t) => /Seen in HighLevel/.test(t)), "a job Booma only noticed in HighLevel isn't called 'booked'");
ok(titles.some((t) => /Job completed · Termite inspection/.test(t)), "completed job shows");
ok(titles.some((t) => /Task · Call back about bees/.test(t)), "task shows");
ok(!titles.some((t) => /R-0001/.test(t)), "older than 14 days is left out");
ok(a.entries.every((e, i, l) => i === 0 || String(l[i - 1].at) >= String(e.at)), "newest first");

const t = await J(tech, "/api/activity");
ok(!t.manager && t.entries.some((e) => /R-0101/.test(e.title)) && !t.entries.some((e) => /R-0102/.test(e.title)), "technician sees only their own reports");
ok(!t.entries.some((e) => /Payment|Task|Job booked/.test(e.title)), "technician doesn't see payments, tasks or bookings");

const m = await J(admin, "/api/activity/messages");
ok(m.messages.length === 3, "3 conversations (HighLevel activity entries left out): " + m.messages.length);
const j = m.messages[0];
ok(j.title === "SMS from Jasmin Spletter" && j.unread && j.link === "#/customer/cu1?conversation=1&reply=sms" && j.action === "Reply", "known customer: unread SMS opens their page with the reply box");
const p = m.messages[1];
ok(p.link === "#/customer/ghl/c_newlead?conversation=1&reply=email" && p.detail === "Hi, do you treat for termites in Wynnum?", "HighLevel-only contact: email, tags stripped, opens via HighLevel");
ok(m.messages[2].title === "Facebook to Dan Ho" && m.messages[2].action === "Open", "Facebook (Booma can't reply there) just opens");
ok((await J(tech, "/api/activity/messages")).messages.length === 0, "technicians don't get the business inbox");
ghlState.convFail = true;
const f = await J(admin, "/api/activity/messages");
ok(f.success && f.messages.length === 0 && /View Conversations/.test(f.note), "no permission: says which box to tick, rest still works");
ghlState.convFail = false;
console.log(pass + " passed");
