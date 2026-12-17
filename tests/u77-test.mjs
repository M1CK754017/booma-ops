// Update 77: the technician's job screen data – /api/my-run gives every detail for each job.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a" };
const db = env.DB.raw;
db.prepare("INSERT INTO users (id,email,name,role,password_hash,ghl_user_id) VALUES ('u_tech','tech@b.com','Michael Tech','technician',?,'u_mj')").run(await hashPassword("password-123"));
db.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES ('u_sam','sam@b.com','Sam Nguyen','technician',?)").run(await hashPassword("password-123"));
const today = new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 10);
const day = (n) => new Date(Date.parse(today + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
// Jasmin (c_jasmin, job e1 at 8am) is a known customer with a second site, notes, a past report, advice and an overdue invoice.
db.prepare("INSERT INTO customers (id, name, phone, email, address, ghl_contact_id, site_notes) VALUES ('cu_j','Jasmin Spletter','0447 895 616','j@example.com','259 Brighton Road, Sandgate QLD 4017','c_jasmin','Customer-level note')").run();
db.prepare("INSERT INTO customer_sites (id, customer_id, name, address, contact_name, contact_role, contact_phone, notes, notes_updated_at, is_primary) VALUES ('site_cu_j','cu_j','Main','259 Brighton Road','','','',NULL,NULL,1)").run();
db.prepare("INSERT INTO customer_sites (id, customer_id, name, address, contact_name, contact_role, contact_phone, notes, notes_updated_at, is_primary) VALUES ('st_unit','cu_j','Unit 2','2/259 Brighton Road','Amy','Tenant','0400 111 222','Dog in the backyard.\nLockbox code 4721.','2026-09-12T01:00:00Z',0)").run();
db.prepare("INSERT INTO job_records (appointment_id, kind, site_id) VALUES ('e1','job','st_unit')").run();
db.prepare("INSERT INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, submitted_at) VALUES ('sub_old','pest-service-report',1,'BPC-GPR-000100','cu_j','u_sam','submitted',?, ?)")
  .run(JSON.stringify({ serviceType: ["Internal", "External"], targetPests: ["Cockroaches", "Spiders"], technicianComments: "Activity under the fridge   and dishwasher. " + "x".repeat(300) }), day(-84) + "T02:00:00Z");
db.prepare("INSERT INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, submitted_at) VALUES ('sub_older','pest-service-report',1,'BPC-GPR-000050','cu_j','u_sam','submitted','{}', ?)").run(day(-200) + "T02:00:00Z");
for (const [p, n] of [["p1", "Advion cockroach gel"], ["p2", "Temprid 75"], ["p2", "Temprid 75"]])
  db.prepare("INSERT INTO chemical_applications (submission_id, applied_on, technician_id, product_id, product_name, active_constituent, area, rate, total_applied, unit) VALUES ('sub_old', ?, 'u_sam', ?, ?, 'x', 'Kitchen', '1', 1, 'g')").run(day(-84), p, n);
db.prepare("INSERT INTO service_advice (id, number, code, kind, customer_id, appointment_id, status, details, wording, sent_at, ack_at) VALUES ('adv1','BPC-PS0001','ABCDEFGH','general-pest','cu_j','e1','acknowledged','{}','w', ?, ?)").run(day(-2) + "T01:00:00Z", day(-1) + "T01:00:00Z");
db.prepare("INSERT INTO invoices (id, customer_id, invoice_number, status, issued_on, due_date, total, amount_due) VALUES ('i1','cu_j','BPC-INV2702','awaiting_payment',?,?,165,165)").run(day(-20), day(-9));
db.prepare("INSERT INTO invoices (id, customer_id, invoice_number, status, issued_on, due_date, total, amount_due) VALUES ('i2','cu_j','BPC-INV2800','awaiting_payment',?,?,55,55)").run(day(-1), day(5));
db.prepare("INSERT INTO invoices (id, customer_id, invoice_number, status, issued_on, due_date, total, amount_due) VALUES ('i3','cu_j','BPC-INV2600','paid',?,?,99,0)").run(day(-60), day(-50));

const ctx = { waitUntil() {} };
const cookie = (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email: "tech@b.com", password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const r = await (await worker.fetch(new Request("https://t/api/my-run?date=" + today, { headers: { Cookie: cookie } }), env, ctx)).json();
assert.equal(r.linked, true);
const j = r.jobs.find((x) => x.id === "e1"), k = r.jobs.find((x) => x.id === "e3");
assert.ok(j && k, JSON.stringify(r.jobs.map((x) => x.id)));
assert.deepEqual([j.customer, j.service, j.start, j.end, j.confirmed, j.notes, j.jobNumber.startsWith("BPC-J")], ["Jasmin Spletter", "General pest", "08:00", "09:00", true, "Dog in yard", true]);
assert.deepEqual([j.customerId, j.phone, j.customerKind], ["cu_j", "0447 895 616", "Residential"]);
assert.deepEqual(j.site, { name: "Unit 2", primary: false, contactName: "Amy", contactRole: "Tenant", contactPhone: "0400 111 222" });
assert.equal(j.siteNotes, "Dog in the backyard.\nLockbox code 4721.", "the job's own site notes win over the customer's");
assert.equal(j.siteNotesUpdated, "2026-09-12");
const lv = j.lastVisit;
assert.deepEqual([lv.id, lv.date, lv.technician, lv.report, lv.number, lv.service, lv.pests], ["sub_old", day(-84), "Sam Nguyen", lv.report, "BPC-GPR-000100", "Internal, External", "Cockroaches, Spiders"]);
assert.deepEqual(lv.products, ["Advion cockroach gel", "Temprid 75"]);
assert.ok(lv.comments.startsWith("Activity under the fridge and dishwasher.") && lv.comments.length === 238 && lv.comments.endsWith("…"), "comments tidied and cut: " + lv.comments.length);
assert.deepEqual(j.advice, { status: "acknowledged", sentAt: day(-2), ackAt: day(-1), opened: false });
assert.deepEqual(j.owing, { total: 220, invoices: 2, overdue: 1, oldest: { number: "BPC-INV2702", daysOverdue: 9 } });
console.log("✓ known customer: phone, the job's site + site contact + its notes, last visit (products, pests, comments), advice, owing with the oldest overdue");
// c3 (L. Brown) isn't in Booma: name and phone come from HighLevel; nothing else is made up
assert.equal(k.customer, "Jasmin Spletter", "HighLevel stand-in answers every contact as Jasmin");
assert.deepEqual([k.phone, k.siteNotes, k.lastVisit, k.owing, k.advice], ["+61447895616", "", null, null, null]);
console.log("✓ customer only in HighLevel: name and phone from HighLevel");
// customer-level notes when the job has no site of its own
db.prepare("DELETE FROM job_records WHERE appointment_id = 'e1'").run();
db.prepare("UPDATE customer_sites SET active = 0 WHERE id = 'st_unit'").run();
const r2 = await (await worker.fetch(new Request("https://t/api/my-run?date=" + today, { headers: { Cookie: cookie } }), env, ctx)).json();
const j2 = r2.jobs.find((x) => x.id === "e1");
assert.equal(j2.siteNotes, "Customer-level note"); assert.equal(j2.site.name, "Main"); assert.equal(j2.site.primary, true);
console.log("✓ no job site: the main site and the customer's own notes");
console.log("UPDATE 77 TESTS PASSED");
