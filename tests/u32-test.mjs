import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, ghlState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { TWO_FACTOR_OFF: "1", DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_ABN: "98 288 297 436", BUSINESS_ADDRESS: "75 Finnie Rd, Deagon, Qld, 4017" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "michael@boomapests.com.au", "admin", "Michael Johnson"], ["u_tech", "sam@boomapests.com.au", "technician", "Sam Nguyen"], ["u_new", "new@b.com", "technician", "New Person"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,phone) VALUES (?,?,?,?,?,?)").run(id, email, name, role, pw, "0400 000 111");
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://ops.example/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const get = async (c, path) => { const r = await worker.fetch(new Request("https://ops.example" + path, { headers: { Cookie: c } }), env, ctx); return { status: r.status, type: r.headers.get("content-type"), disp: r.headers.get("content-disposition"), text: await r.text() }; };
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://ops.example" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const admin = await login("michael@boomapests.com.au"), tech = await login("sam@boomapests.com.au"), newbie = await login("new@b.com");
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10), tomorrow = new Date(Date.now() + 36e6 + 864e5).toISOString().slice(0, 10);
// data the sheet draws on
env.DB.raw.prepare("INSERT INTO customers (id, ghl_contact_id, name, phone, address, site_notes) VALUES ('cus_j','c_jasmin','Jasmin Spletter','0447 895 616','259 Brighton Road, Sandgate QLD 4017','Gate code 4471#. Dog in yard.')").run();
env.DB.raw.prepare("INSERT INTO customers (id, ghl_contact_id, name, phone, address) VALUES ('cus_p','c2','K. Patel','0411 222 333','12 Board St, Deagon QLD 4017'),('cus_c','c4','Shorncliffe Cafe','07 3269 0000','1 Pier Ave, Shorncliffe QLD 4017'),('cus_b','c3','L. Brown','0400 555 666','4 Rainbow St, Sandgate QLD 4017')").run();
env.DB.raw.prepare("INSERT INTO services (id,name,description,unit_price,sort_order) VALUES ('s1','General pest','General pest – standard house',285,1),('s2','Termite inspection','Termite inspection (AS 3660.2-2017)',330,2)").run();
env.DB.raw.prepare(`INSERT INTO form_submissions (id, template_key, template_version, technician_id, status, customer_id, report_number, data, submitted_at) VALUES
  ('sub1','pest-service-report',4,'u_admin','submitted','cus_j','PSR-000214', ?, '2026-08-12T02:00:00Z'),
  ('sub2','commercial-pest-service-report',1,'u_tech','submitted','cus_c','CPR-000031', ?, '2026-10-21T02:00:00Z')`).run(
  JSON.stringify({ serviceDate: "2026-08-12", technicianComments: "Reduce clutter in garage; seal gap under laundry door." }),
  JSON.stringify({ serviceDate: "2026-10-21", technicianComments: "Station 4 moderate activity.", baitStations: [{ number: "1", location: "Front entry – left", stationType: "Lockable bait station" }, { number: "4", location: "Rear door – external", stationType: "Lockable bait station" }] }));

// ---- Users: auto-linked by email (case-insensitive), not-linked shown; admin can link by hand
let us = await J(admin, "/api/users");
assert.deepEqual(us.users.filter((u) => u.active).map((u) => [u.id, u.ghl_user_id]).sort(), [["u_admin", "u_mj"], ["u_new", null], ["u_tech", "u_sam"]]);
assert.deepEqual(us.ghlUsers.map((g) => g.name), ["Michael Johnson", "Sam Nguyen"]);
await J(admin, "/api/users/u_tech", "PUT", { name: "Sam Nguyen", email: "sam@boomapests.com.au", role: "technician" }); // no ghlUserId sent → kept
assert.equal(env.DB.raw.prepare("SELECT ghl_user_id FROM users WHERE id='u_tech'").get().ghl_user_id, "u_sam");
console.log("✓ Booma users linked to their HighLevel jobs by email; saving without the field keeps the link");

// ---- Sam's sheet for today (technician: only his own, whatever he asks for)
let r = await get(tech, `/jobsheet?range=today&tech=u_mj`);
assert.equal(r.status, 200); assert.match(r.type, /text\/html/);
assert.match(r.text, /Job Sheet <small>[A-Za-z]+day \d+ [A-Za-z]+ \d{4} · Sam Nguyen<\/small>/);
assert.match(r.text, /Cockroach treatment – K\. Patel/); assert.doesNotMatch(r.text, /Jasmin|Termite inspection – L\. Brown/, "only Sam's jobs");
assert.match(r.text, /class="toolbar"/); assert.match(r.text, /data-print-pdf="\/jobsheet\?[^"]*format=pdf"[^>]*>Print \/ Save PDF</); assert.match(r.text, /<script src="\/forms\/print-pdf\.js"><\/script>/); // update 72: was window.print()
console.log("✓ technician view: their own jobs only (asking for someone else's is ignored), with Print / Download bar");

// ---- Michael's (admin chooses): details, site notes not printed, collect, last service, QR link
r = await get(admin, `/jobsheet?range=today&tech=u_mj`);
assert.match(r.text, /Jasmin Spletter/); assert.match(r.text, /Termite inspection – L\. Brown/);
assert.doesNotMatch(r.text, /4471|Dog in yard\./.source ? /4471/ : /x/, "gate code never printed");
assert.match(r.text, /Site notes on file/);
assert.match(r.text, /To collect: \$285\.00/); assert.match(r.text, /Not invoiced yet/);       // price list "General pest" in the title
assert.match(r.text, /To collect: \$330\.00/);                                                 // termite inspection price
assert.match(r.text, /Pest Service Report · 12 Aug 2026 \(PSR-000214\)|· 12 Aug 2026 \(PSR-000214\)/); assert.match(r.text, /Recommended: Reduce clutter in garage/);
assert.match(r.text, /Job notes<\/span><span>Dog in yard/, "the booking's own notes are shown (they're job notes, not site notes)");
assert.match(r.text, /<strong>\$615\.00<\/strong>to collect/);
assert.equal((r.text.match(/class="sheet"/g) || []).length, 3, "run sheet + 2 job pages");
assert.match(r.text, /Page 1 of 3/); assert.match(r.text, /Page 3 of 3/);
console.log("✓ admin view: run sheet + one page per job; $615 to collect; last service & recommendations; gate code NOT printed (just 'site notes on file')");

// ---- tomorrow, Sam's commercial job: bait station page from the last report
r = await get(admin, `/jobsheet?range=tomorrow&tech=u_sam`);
assert.match(r.text, /Rodent baiting – Shorncliffe Cafe/); assert.match(r.text, /Job 1 · bait stations/); assert.match(r.text, /Rear door – external/); assert.match(r.text, /CPR-000031 · 21\/10\/2026/);
assert.match(r.text, /No price on file: check with the office/);
console.log("✓ commercial job: bait station page listing last report's stations (CPR-000031) plus blank rows");

// ---- week for everyone: a run sheet per technician per day; cancelled jobs left out; empty day message
r = await get(admin, `/jobsheet?range=week&date=${today}&tech=all`);
assert.doesNotMatch(r.text, /Ant treatment – D\. Wong/, "cancelled job left off");
let weekText = r.text;
if (new Date(today + "T00:00:00Z").getUTCDay() === 0) weekText += (await get(admin, `/jobsheet?range=week&date=${tomorrow}&tech=all`)).text; // Sunday: tomorrow is next week
const runSheets = (weekText.match(/<h1>Job Sheet <small>/g) || []).length; assert.ok(runSheets >= 3, "several run sheets: " + runSheets);
r = await get(admin, `/jobsheet?range=date&date=2030-01-02&tech=u_sam`); assert.match(r.text, /No jobs booked for Sam Nguyen on this day/);
// unlinked technician gets a clear message
assert.equal((await get(newbie, "/jobsheet?range=today")).status, 409);
// PDF (Browser Rendering stand-in)
r = await get(admin, `/jobsheet?range=today&tech=u_mj&format=pdf`); assert.equal(r.status, 200); assert.equal(r.type, "application/pdf"); assert.match(r.disp, /attachment; filename="Job sheet Michael Johnson \d{4}-\d\d-\d\d\.pdf"/);
console.log("✓ week view for everyone, cancelled jobs left off, empty days say so, unlinked users told why, PDF download works");

// ---- email now: technician to self; admin to everyone with jobs (skips those without)
let before = outbound.length;
r = await J(tech, "/api/jobsheet/send", "POST", { range: "tomorrow", tech: "u_mj" });
assert.deepEqual(r.sent.map((x) => [x.name, x.jobs]), [["Sam Nguyen", 1]]);
const up = ghlState.upserts.at(-1); assert.deepEqual([up.email, up.firstName, up.lastName, up.tags], ["sam@boomapests.com.au", "Sam", "Nguyen", ["booma-staff"]]);
const em = outbound.slice(before).filter((o) => String(o.url).endsWith("/conversations/messages")).map((o) => o.body).at(-1);
assert.equal(em.contactId, "c_staff_sam"); assert.match(em.subject, /^Your job sheet: [A-Za-z]+day \d+ [A-Za-z]+ \d{4} \(1 job\)$/); assert.match(em.html, /first at 7:30am/);
const att = em.attachments[0]; assert.match(att, /^https:\/\/ops\.example\/sheet\/u_sam\.\d{4}-\d\d-\d\d\.\d{4}-\d\d-\d\d\.\d+\.[0-9a-f]{32}\/Job-sheet-Sam-Nguyen-\d{4}-\d\d-\d\d\.pdf$/);
let pdf = await worker.fetch(new Request(att), env, ctx); assert.equal(pdf.status, 200); assert.equal(pdf.headers.get("content-type"), "application/pdf");
assert.equal((await worker.fetch(new Request(att.replace(/[0-9a-f]{32}\//, "0".repeat(32) + "/")), env, ctx)).status, 404, "tampered link refused");
assert.equal(env.DB.raw.prepare("SELECT ghl_contact_id FROM users WHERE id='u_tech'").get().ghl_contact_id, "c_staff_sam");
r = await J(admin, "/api/jobsheet/send", "POST", { range: "today", tech: "all" });
assert.deepEqual(r.sent.filter((x) => !x.skipped).map((x) => x.name).sort(), ["Michael Johnson", "Sam Nguyen"]);
console.log("✓ email now: Sam to himself (HighLevel contact made, tagged booma-staff, PDF attached by signed link); admin to everyone with jobs");

// ---- 6pm: tomorrow's sheets, each once; off switch
const { sendEveningSheets } = await import(new URL("../src/routes/jobsheets.js", import.meta.url).pathname);
before = outbound.length;
let ev = await sendEveningSheets(Object.create(env, { REQUEST_ORIGIN: { value: "https://ops.example" } }), "https://ops.example");
assert.equal(ev.day, tomorrow); assert.deepEqual(ev.sent, [{ user: "Sam Nguyen", jobs: 1 }], "only technicians with jobs tomorrow");
ev = await sendEveningSheets(env, "https://ops.example"); assert.deepEqual(ev.sent, [], "not sent twice");
let st = await J(admin, "/api/settings/jobsheets"); assert.equal(st.auto, true); assert.equal(st.recent[0].name, "Sam Nguyen");
await J(admin, "/api/settings/jobsheets", "PUT", { auto: false }); env.DB.raw.prepare("DELETE FROM jobsheet_sends").run();
assert.equal((await sendEveningSheets(env, "https://ops.example")).skipped, true);
assert.equal((await J(tech, "/api/settings/jobsheets", "PUT", { auto: true })).__status, 403);
// the scheduled() entry point
await J(admin, "/api/settings/jobsheets", "PUT", { auto: true });
const waits = []; await worker.scheduled({ cron: "0 * * * *", scheduledTime: Date.parse(new Date().toISOString().slice(0, 10) + "T08:00:00Z") }, env, { waitUntil: (p) => waits.push(p) }); await Promise.all(waits);
assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM jobsheet_sends WHERE sheet_date = ?").get(tomorrow).n, 1);
console.log("✓ 6pm send: tomorrow's sheet to technicians with jobs, once each; can be turned off; runs from the cron trigger");
console.log("UPDATE 32 TESTS PASSED");
