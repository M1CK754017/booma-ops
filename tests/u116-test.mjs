// Update 116: Customers report – statuses, recurring, money, open items, HighLevel sync, saved views, texting the list.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, ghlState } from "./shims.mjs";
stubFetch();
const ROOT = process.env.BOOMA_ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const CR = await import(ROOT + "/src/routes/custreport.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l" };
const db = env.DB.raw;
db.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES ('u_adm','a@b.com','Ada','admin',?)").run(await hashPassword("password-123"));
db.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES ('u_tech','t@b.com','Tom','technician',?)").run(await hashPassword("password-123"));
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const A = await login("a@b.com"), T = await login("t@b.com");
const call = async (cookie, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: cookie, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const J = async (path, method, body) => (await call(A, path, method, body)).body;
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("ok -", m); };

const today = new Date(Date.now() + 10 * 36e5).toISOString().slice(0, 10);
const day = (n) => new Date(Date.parse(today + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const cust = (id, name, contact, address, extra = {}) => db.prepare("INSERT INTO customers (id, ghl_contact_id, name, phone, email, address, kind, is_builder, customer_type, ghl_tags, review_left_at, review_asked_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
  .run(id, contact, name, extra.phone === undefined ? "0400000" + id.slice(-3) : extra.phone, extra.email || null, address, extra.kind || "person", extra.builder ? 1 : 0, extra.type || null, JSON.stringify(extra.tags || []), extra.left || null, extra.asked || null);
const job = (appt, contact, d, service, extra = {}) => db.prepare("INSERT INTO job_records (appointment_id, contact_id, completed_at, completed_on, service_type, kind, series_id, next_due, job_date) VALUES (?,?,?,?,?,?,?,?,?)")
  .run(appt, contact, d ? d + "T02:00:00Z" : null, d, service, "job", extra.series || null, extra.nextDue || null, extra.jobDate || d);
const inv = (id, cust, total, due, dueDate, status = "awaiting_payment") => db.prepare("INSERT INTO invoices (id, customer_id, invoice_number, status, issued_on, due_date, total, amount_due) VALUES (?,?,?,?,?,?,?,?)")
  .run(id, cust, "BPC-" + id, status, day(-40), dueDate, total, due);

// Ann: monthly recurring, last done 20 days ago, next visit planned
cust("cus_ann", "Ann Recurring", "c_ann", "12 Main Street, Sandgate QLD 4017", { type: "Commercial", kind: "business" });
db.prepare("INSERT INTO job_series (id, contact_id, customer_id, calendar_id, title, frequency, job_count, start_date, start_time) VALUES ('ser_ann','c_ann','cus_ann','cal1','Rodent monitoring','monthly',12,?, '08:00')").run(day(-200));
job("ap_ann1", "c_ann", day(-50), "Rodent", { series: "ser_ann" }); job("ap_ann2", "c_ann", day(-20), "Rodent", { series: "ser_ann" });
db.prepare("INSERT INTO planned_visits (id, series_id, contact_id, customer_id, title, date, status) VALUES ('pv_ann','ser_ann','c_ann','cus_ann','Rodent monitoring',?,'planned')").run(day(10));
inv("i_ann", "cus_ann", 330, 0, day(-10), "paid");
// Bob: quarterly series stopped – last series job 300 days ago, nothing booked, owes money overdue
cust("cus_bob", "Bob Stopped", "c_bob", "4 Beach Road, Deagon QLD 4017", { type: "Residential" });
db.prepare("INSERT INTO job_series (id, contact_id, customer_id, calendar_id, title, frequency, job_count, start_date, start_time) VALUES ('ser_bob','c_bob','cus_bob','cal1','General pest','quarterly',4,?, '08:00')").run(day(-500));
job("ap_bob1", "c_bob", day(-300), "General Pest", { series: "ser_bob" });
inv("i_bob", "cus_bob", 220, 220, day(-5));
// Cara: one job 400 days ago → lapsed 12m; left a review
cust("cus_cara", "Cara Lapsed", "c_cara", "9 Hill St, Brighton QLD 4017", { type: "Residential", left: day(-300) + "T00:00:00Z" });
job("ap_cara", "c_cara", day(-400), "Termite Inspection");
// Dan: one job 10 days ago → new; report not invoiced; has a quote waiting
cust("cus_dan", "Dan New", "c_dan", "1 Ocean Pde, Sandgate QLD 4017", { type: "Property Manager", asked: day(-9) + "T00:00:00Z" });
job("ap_dan", "c_dan", day(-10), "General Pest");
db.prepare("INSERT INTO form_submissions (id, template_key, template_version, customer_id, technician_id, status, submitted_at) VALUES ('sub_dan','pest-report',1,'cus_dan','u_tech','submitted',?)").run(day(-10) + "T03:00:00Z");
db.prepare("INSERT INTO quotes (id, quote_number, customer_id, status, valid_until) VALUES ('q_dan','Q-1','cus_dan','sent',?)").run(day(20));
// Eve: due – last job 340 days ago with next_due in 10 days
cust("cus_eve", "Eve Due", "c_eve", "2 Park Lane, Shorncliffe QLD 4017", { type: "Residential", builder: true });
job("ap_eve1", "c_eve", day(-700), "General Pest"); job("ap_eve2", "c_eve", day(-340), "General Pest", { nextDue: day(10) });
// Fay: HighLevel contact only (never serviced); Gus: accounts contact (left out)
cust("cus_fay", "Fay Lead", "c_fay", "", {});
cust("cus_gus", "Gus Accounts", "c_gus", "", { tags: ["booma-accounts"] });
// Hal: active, booked in HighLevel in 5 days, no Booma plan
cust("cus_hal", "Hal Booked", "c_hal", "7 Crest Rd, Bracken Ridge QLD 4017", { phone: "" });
job("ap_hal", "c_hal", day(-200), "Spider");
const cal = (ghlState.events[0] || {}).calendarId;
ghlState.events.push({ id: "ev_hal", calendarId: cal, contactId: "c_hal", startTime: new Date(Date.parse(day(5) + "T09:00:00+10:00")).toISOString(), appointmentStatus: "confirmed", title: "Spider" });

let r = await call(T, "/api/customer-report");
ok(r.status === 403, "technicians can't open the customers report");
let d = await J("/api/customer-report");
const row = (id) => d.rows.find((x) => x.id === id);
ok(d.success && Array.isArray(d.types) && d.types.includes("Residential"), "the report loads with the customer types");
ok(!row("cus_gus"), "accounts contacts (booma-accounts tag) are left out");
ok(row("cus_ann").recurring && row("cus_ann").frequency === "Monthly" && row("cus_ann").recurringService === "Rodent monitoring", "Ann is recurring: monthly rodent monitoring");
ok(row("cus_ann").nextVisit === day(10) && row("cus_ann").status === "active", "Ann's next planned visit shows and she's active");
ok(row("cus_ann").kind === "Business" && row("cus_ann").type === "Commercial" && row("cus_ann").suburb === "Sandgate", "type, business and suburb come through");
ok(row("cus_ann").invoiced === 330 && row("cus_ann").owing === 0 && row("cus_ann").paid === 330 && row("cus_ann").jobs === 2 && row("cus_ann").avgJob === 165, "Ann's money: $330 invoiced, all paid, $165 a job");
ok(!row("cus_bob").recurring && row("cus_bob").lostRecurring && row("cus_bob").lostRecurring.frequency === "Quarterly", "Bob's quarterly visits stopped: flagged as recurring stopped");
ok(row("cus_bob").owing === 220 && row("cus_bob").overdue === 220, "Bob owes $220, overdue");
ok(row("cus_cara").status === "lapsed12" && row("cus_cara").review === "left", "Cara: lapsed 12 months, left a review");
ok(row("cus_dan").status === "new" && row("cus_dan").unbilledReports === 1 && row("cus_dan").quotesOpen === 1 && row("cus_dan").review === "asked", "Dan: new, a report not invoiced, a quote waiting, asked for a review");
ok(row("cus_eve").status === "due" && row("cus_eve").builder && row("cus_eve").jobs === 2 && row("cus_eve").firstJob === day(-700), "Eve: service due within 30 days, builder, first job shown");
ok(row("cus_fay").status === "never" && row("cus_fay").active === false, "Fay (HighLevel only): never serviced, not in the default customer list");
ok(row("cus_hal").nextVisit === day(5) && row("cus_hal").status === "active" && d.bookedChecked, "Hal's HighLevel booking shows as next booked");
ok(row("cus_ann").services.includes("Rodent") && row("cus_ann").service === "Rodent", "main service is the most common one");

// Sync from HighLevel: new contacts added, types/tags refreshed, accounts contacts not added, paged
ghlState.allContacts = [];
for (let i = 0; i < 230; i++) ghlState.allContacts.push({ id: "c_s" + i, firstName: "Sync", lastName: "Person" + i, phone: "+6140000" + String(i).padStart(4, "0"), address: i + " Sync St", city: "Deagon", state: "QLD", postalCode: "4017",
  tags: i === 3 ? ["booma-accounts"] : ["nurture-active"], customFields: [{ id: "hvtPe60LZgCAwn0TJ3Cs", value: i % 2 ? "Commercial" : "Residential" }], dateAdded: "2025-03-0" + (1 + (i % 9)) + "T00:00:00Z", dnd: i === 5 });
ghlState.allContacts.push({ id: "c_ann", firstName: "Ann", lastName: "Changed", tags: ["vip"], customFields: [{ id: "hvtPe60LZgCAwn0TJ3Cs", value: "Strata" }], dateAdded: "2024-01-01T00:00:00Z" });
r = await J("/api/customer-report/sync", "POST", { page: 1 });
ok(r.done && r.added === 229 && r.updated === 1 && r.skipped === 1 && r.total === 231, "Update from HighLevel: 229 new, 1 refreshed, the accounts contact skipped (" + JSON.stringify({ a: r.added, u: r.updated, s: r.skipped }) + ")");
const ann = db.prepare("SELECT name, customer_type, ghl_tags, ghl_added_at FROM customers WHERE id='cus_ann'").get();
ok(ann.name === "Ann Recurring" && ann.customer_type === "Strata" && JSON.parse(ann.ghl_tags)[0] === "vip" && ann.ghl_added_at.startsWith("2024-01-01"), "a known customer keeps Booma's name; type, tags and date added refreshed");
const s5 = db.prepare("SELECT name, address, customer_type, dnd FROM customers WHERE ghl_contact_id='c_s5'").get();
ok(s5.name === "Sync Person5" && s5.address === "5 Sync St, Deagon, QLD 4017" && s5.customer_type === "Commercial" && s5.dnd === 1, "a new contact is added with address, type and Do not disturb");
const r2 = await CR.syncCustomers(env, { startPage: 1, maxPages: 1 });
ok(!r2.done && r2.nextPage === 2 && r2.added === 0 && r2.updated === 99 && r2.skipped === 1, "a partial run says which page to carry on from, and adds no duplicates");
d = await J("/api/customer-report");
ok(d.syncedAt && d.rows.filter((x) => x.contactId && x.contactId.startsWith("c_s")).every((x) => x.active === false && x.status === "never"), "synced leads show only under “Everyone in HighLevel”");
ok(CR.customerSyncCron && (await CR.customerSyncCron(env, new Date("2026-12-15T05:00:00Z"))).ran === false, "the nightly copy only runs at 3am Brisbane");
ok((await CR.customerSyncCron(env, new Date("2026-12-15T17:00:00Z"))).ran === true, "…and runs at 3am Brisbane");

// Saved views
r = await J("/api/customer-report/views", "PUT", { views: [{ name: "Recurring commercial", filters: { recurring: "yes", type: ["Commercial"] } }, { name: "", filters: {} }] });
ok(r.views.length === 1 && (await J("/api/customer-report")).views[0].name === "Recurring commercial", "a saved view is kept (blank names dropped)");
ok((await call(T, "/api/customer-report/views", "PUT", { views: [] })).status === 403, "technicians can't save views");

// Texting the filtered list
const before = (ghlState.messages || []).length;
r = await J("/api/customer-report/text", "POST", { customerIds: ["cus_ann", "cus_bob"], message: "Hi {first name}, {business} here.", preview: true });
ok(r.preview && /^Hi Ann, .+ here\.$/.test(r.preview.sms) && r.preview.count === 2, "preview fills in {first name} and {business}: " + r.preview.sms);
r = await J("/api/customer-report/text", "POST", { customerIds: ["cus_ann", "cus_bob", "cus_hal", "cus_s5x"], message: "Hi {first name}" });
ok(r.sent === 2 && r.results.find((x) => x.customerId === "cus_hal").ok === false, "sends to those with a mobile; Hal (no mobile) and an unknown id are reported, not sent");
const dndId = db.prepare("SELECT id FROM customers WHERE ghl_contact_id='c_s5'").get().id;
r = await J("/api/customer-report/text", "POST", { customerIds: [dndId], message: "Hi" });
ok(r.sent === 0 && /Do not disturb/.test(r.results[0].error), "Do not disturb in HighLevel is respected");
r = await call(A, "/api/customer-report/text", "POST", { customerIds: Array.from({ length: 51 }, (_, i) => "x" + i), message: "Hi" });
ok(r.status === 400 && /up to 50/.test(r.body.error), "more than 50 at once is refused");

// Customer page keeps the type in Booma
await J("/api/customer-page/cus_dan");
console.log(`\n${pass} checks passed`);
