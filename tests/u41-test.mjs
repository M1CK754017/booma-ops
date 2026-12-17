import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, ghlState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const { renderReport } = await import(new URL("../src/forms/report.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const lastMsg = () => outbound.filter((o) => o.url.endsWith("/conversations/messages")).pop().body;

// ---- existing customer: the migration-style main site appears from their address and site notes
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
await J(tech, `/api/customers/${cust.id}/site-notes`, "PUT", { notes: "Gate code 1234." });
let r = await J(tech, `/api/customers/${cust.id}/sites`);
assert.equal(r.sites.length, 1); assert.equal(r.sites[0].primary, true); assert.equal(r.sites[0].notes, "Gate code 1234.");
const main = r.sites[0];
// the old site-notes route keeps the main site in step
await J(tech, `/api/customers/${cust.id}/site-notes`, "PUT", { notes: "Gate code 9999." });
assert.equal((await J(tech, `/api/customers/${cust.id}/sites`)).sites[0].notes, "Gate code 9999.");
console.log("✓ main site made automatically from the customer's address and site notes");

// ---- add a business site with a site manager
assert.equal((await J(tech, `/api/customers/${cust.id}/sites`, "POST", { name: "Bakery", address: "1 Main St" })).__status, 403, "techs can't add sites");
assert.equal((await J(admin, `/api/customers/${cust.id}/sites`, "POST", { name: "Bakery" })).__status, 400, "address required");
assert.equal((await J(admin, `/api/customers/${cust.id}/sites`, "POST", { name: "Bakery", address: "1 Main St", contactEmail: "nope" })).__status, 400);
r = await J(admin, `/api/customers/${cust.id}/sites`, "POST", { name: "Spletter's Bakery", address: "12 Bay Rd, Sandgate QLD 4017", contactName: "Dave Brown", contactRole: "Site manager", contactPhone: "0400 111 222", contactEmail: "Dave@Bakery.com" });
assert.equal(r.__status, 201); const bakery = r.site; assert.equal(bakery.contactEmail, "dave@bakery.com");
r = await J(tech, `/api/sites/${bakery.id}/notes`, "PUT", { notes: "Key in lockbox 4411. Enter via lane." });
assert.equal(r.site.notes, "Key in lockbox 4411. Enter via lane.");
assert.equal((await J(tech, `/api/customers/${cust.id}/sites`)).sites[0].notes, "Gate code 9999.", "other site's notes untouched");
const page = await J(tech, `/api/customer-page/${cust.id}`);
assert.deepEqual(page.sites.map((s) => s.name), ["Main", "Spletter's Bakery"]);
console.log("✓ second site with site contact + its own notes; on the customer page");

// ---- report for the bakery: address and site contact filled in; cover shows the site contact
r = await J(tech, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", siteId: bakery.id });
let sub = r.submission;
assert.equal(sub.site_id, bakery.id);
assert.equal(sub.data.siteAddress, "12 Bay Rd, Sandgate QLD 4017"); assert.equal(sub.data.siteContact, "Dave Brown"); assert.equal(sub.data.siteContactRole, "Site manager"); assert.equal(sub.data.siteContactPhone, "0400 111 222");
assert.equal(sub.data.clientName, "Jasmin Spletter", "still prepared for the customer");
// a report with no site picked goes to the main site
const sub2 = (await J(tech, "/api/submissions", "POST", { templateKey: "termite-inspection-report", ghlContactId: "c_jasmin" })).submission;
assert.equal(sub2.site_id, main.id); assert.equal(sub2.data.siteContact, undefined);
// switch the termite report to the bakery
r = await J(tech, `/api/submissions/${sub2.id}/site`, "POST", { siteId: bakery.id });
assert.equal(r.__status, 200); assert.equal(r.data.siteContact, "Dave Brown"); assert.equal(r.data.siteAddress, "12 Bay Rd, Sandgate QLD 4017");
assert.equal((await J(tech, `/api/submissions/${sub2.id}/site`, "POST", { siteId: "site_nope" })).__status, 400);
// render the cover
const { getTemplate } = await import(new URL("../src/forms/engine.js", import.meta.url).pathname);
const html = renderReport({ template: getTemplate("termite-inspection-report"), submission: { ...sub2, data: r.data, report_number: "T-1" }, snapshot: { business: { name: "Booma Pest Control" }, technician: { name: "Sam" } }, data: r.data });
assert.match(html, /Site contact<\/span><span class="v">Dave Brown<span class="cv-role"> · Site manager/); assert.match(html, /cv-details five/);
assert.match(html, /Prepared for<\/span><span class="v">Jasmin Spletter/);
console.log("✓ reports: site address + site contact filled from the site, cover shows Prepared for + Site contact");

// ---- booking at the bakery stores the site; on my way goes to the site manager; job sheet shows the site contact
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const plusD = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const job = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "General pest – Bakery", date: plusD(today, 2), start: "09:00", technicianId: "u_mj", calendarId: "cal_a", address: bakery.address, siteId: bakery.id });
assert.ok(job.id, JSON.stringify(job));
assert.equal(env.DB.raw.prepare("SELECT site_id FROM job_records WHERE appointment_id = ?").get(job.id).site_id, bakery.id);
// a report started from that job picks the bakery without being told
const sub3 = (await J(tech, "/api/submissions", "POST", { templateKey: "commercial-pest-service-report", ghlContactId: "c_jasmin", appointmentId: job.id })).submission;
assert.equal(sub3.site_id, bakery.id); assert.equal(sub3.data.siteContact, "Dave Brown"); assert.equal(sub3.data.siteContactPhone, "0400 111 222");
// today's job e1 at the bakery
env.DB.raw.prepare("INSERT OR REPLACE INTO job_records (appointment_id, contact_id, job_date, site_id) VALUES ('e1','c_jasmin',?,?)").run(today, bakery.id);
r = await J(tech, "/api/customers/by-contact/c_jasmin?job=e1");
assert.equal(r.customer.site.contactName, "Dave Brown"); assert.equal(r.customer.siteNotes, "Key in lockbox 4411. Enter via lane.");
const upserts0 = (ghlState.upserts || []).length;
r = await J(tech, "/api/schedule/e1/on-my-way", "POST", { contactId: "c_jasmin", minutes: 15 });
assert.equal(r.__status, 200, JSON.stringify(r));
assert.match(lastMsg().message, /^Hi Dave, it's Sam from Booma Pest Control\. I'm on my way to Spletter's Bakery and should be there in about 15 minutes/);
const up = ghlState.upserts[upserts0]; assert.deepEqual([up.firstName, up.lastName, up.phone, up.tags[0]], ["Dave", "Brown", "0400 111 222", "site-contact"]);
assert.equal(lastMsg().contactId, env.DB.raw.prepare("SELECT contact_ghl_id FROM customer_sites WHERE id = ?").get(bakery.id).contact_ghl_id);
// second text reuses the HighLevel contact
await J(tech, "/api/schedule/e1/on-my-way", "POST", { contactId: "c_jasmin", minutes: 10 });
assert.equal(ghlState.upserts.length, upserts0 + 1);
// a main-site job still texts the customer
env.DB.raw.prepare("UPDATE job_records SET site_id = ? WHERE appointment_id = 'e1'").run(main.id);
await J(tech, "/api/schedule/e1/on-my-way", "POST", { contactId: "c_jasmin", minutes: 10 });
assert.match(lastMsg().message, /^Hi Jasmin, it's Sam/); assert.equal(lastMsg().contactId, "c_jasmin");
env.DB.raw.prepare("UPDATE job_records SET site_id = ? WHERE appointment_id = 'e1'").run(bakery.id);
const sheet = await worker.fetch(new Request("https://t/jobsheet?range=today&tech=u_mj", { headers: { Cookie: admin } }), env, ctx);
const sh = await sheet.text();
assert.match(sh, /Site contact<\/span><span><strong>Dave Brown, Site manager<\/strong> · 0400 111 222/);
assert.match(sh, /Jasmin Spletter<\/strong> · Spletter&#39;s Bakery|Jasmin Spletter<\/strong> · Spletter's Bakery/);
assert.ok(!/lockbox/.test(sh), "site notes never printed");
console.log("✓ booking stores the site; report from the job picks it; on my way →", lastMsg().message.slice(0, 0) + "site manager (HighLevel contact tagged site-contact, reused); job sheet shows the site contact");

// ---- quote for the bakery: service address on the customer's quote page
let q = (await J(admin, "/api/quotes", "POST", { customerId: cust.id, siteId: bakery.id, title: "Rodent program", options: [{ lineItems: [{ description: "Baiting", quantity: 1, unitPrice: 300 }] }] })).quote;
assert.equal(q.site_id, bakery.id); assert.equal(q.site_address, "12 Bay Rd, Sandgate QLD 4017");
assert.equal((await J(admin, "/api/quotes", "POST", { customerId: cust.id, siteId: "site_other", title: "x", options: [{ lineItems: [{ description: "x", quantity: 1, unitPrice: 1 }] }] })).__status, 400);
const q2 = (await J(admin, "/api/quotes", "POST", { customerId: cust.id, submissionId: sub2.id, title: "Termite", options: [{ lineItems: [{ description: "x", quantity: 1, unitPrice: 1 }] }] })).quote;
assert.equal(q2.site_id, bakery.id, "quote from a report takes the report's site");
r = await J(admin, `/api/quotes/${q2.id}`, "PUT", { siteId: main.id, title: "Termite", options: [{ lineItems: [{ description: "x", quantity: 1, unitPrice: 1 }] }] });
assert.equal(r.quote.site_id, main.id);
r = await J(admin, `/api/quotes/${q2.id}`, "PUT", { title: "Termite 2", options: [{ lineItems: [{ description: "x", quantity: 1, unitPrice: 1 }] }] });
assert.equal(r.quote.site_id, main.id, "unchanged when not sent");
const sent = await J(admin, `/api/quotes/${q.id}/send`, "POST", { method: "link" });
const link = sent.link || (await J(admin, `/api/quotes/${q.id}`)).link;
const qp = await (await worker.fetch(new Request(link.replace(/^https?:\/\/[^/]+/, "https://t")), env, ctx)).text();
assert.match(qp, /For Jasmin Spletter<br>Service address: Spletter(&#39;|')s Bakery, 12 Bay Rd, Sandgate QLD 4017/);
console.log("✓ quotes: site chosen (or from the report), service address shown on the customer's quote");

// ---- services due are per site
const done = (id, site, on, next) => env.DB.raw.prepare("INSERT OR REPLACE INTO job_records (appointment_id, contact_id, job_date, completed_at, completed_on, service_type, next_due, site_id) VALUES (?, 'c_jasmin', ?, ?, ?, 'General pest control', ?, ?)").run(id, on, on + "T01:00:00Z", on, next, site);
env.DB.raw.prepare("DELETE FROM job_records").run();
done("old_main", main.id, plusD(today, -200), plusD(today, -20));
done("old_bak", bakery.id, plusD(today, -100), plusD(today, 10));
const booked = (site) => { for (const id of ["e1", job.id]) env.DB.raw.prepare("INSERT OR REPLACE INTO job_records (appointment_id, contact_id, job_date, site_id) VALUES (?, 'c_jasmin', ?, ?)").run(id, today, site); };
const dueFor = async () => (await J(admin, "/api/services-due?days=30")).due.filter((d) => d.customerId === cust.id);
booked(bakery.id);                       // upcoming jobs are both at the bakery → the house is still due
let mine = await dueFor();
assert.deepEqual(mine.map((d) => [d.siteName, d.overdue]), [[null, true]], JSON.stringify(mine));
booked(main.id);                         // now booked at the house → the bakery shows instead
mine = await dueFor();
assert.deepEqual(mine.map((d) => [d.siteName, d.address, d.siteId]), [["Spletter's Bakery", "12 Bay Rd, Sandgate QLD 4017", bakery.id]]);
env.DB.raw.prepare("UPDATE job_records SET site_id = NULL WHERE appointment_id IN ('e1', ?)").run(job.id);
assert.equal((await dueFor()).length, 0, "a booking with no site still counts as booked (older jobs)");
console.log("✓ services due worked out per site, and a booking at one site doesn't hide the other");

// ---- site edits: make main, hide, phone change resets the HighLevel contact
r = await J(admin, `/api/sites/${bakery.id}`, "PUT", { name: "Spletter's Bakery", address: bakery.address, contactName: "Dave Brown", contactRole: "Site manager", contactPhone: "0400 999 888" });
assert.equal(env.DB.raw.prepare("SELECT contact_ghl_id FROM customer_sites WHERE id = ?").get(bakery.id).contact_ghl_id, null);
r = await J(admin, `/api/sites/${main.id}`, "PUT", { name: "Main", address: main.address || "259 Brighton Road", active: false });
assert.equal(r.site.active, true, "main site can't be hidden");
r = await J(admin, `/api/sites/${bakery.id}`, "PUT", { name: "Spletter's Bakery", address: bakery.address, primary: true });
assert.equal(r.site.primary, true);
assert.equal(env.DB.raw.prepare("SELECT site_notes FROM customers WHERE id = ?").get(cust.id).site_notes, "Key in lockbox 4411. Enter via lane.");
r = await J(admin, `/api/sites/${main.id}`, "PUT", { name: "Home", address: "259 Brighton Road", active: false });
assert.equal((await J(tech, `/api/customers/${cust.id}/sites`)).sites.length, 1);
assert.equal((await J(tech, `/api/customers/${cust.id}/sites?all=1`)).sites.length, 2);
console.log("✓ site edits: make main (customer notes follow), hide old sites, new phone → new HighLevel contact");
const { invoiceServiceAddress } = await import(new URL("../src/routes/payments.js", import.meta.url).pathname);
assert.equal(await invoiceServiceAddress(env, { submission_id: sub3.id }), "12 Bay Rd, Sandgate QLD 4017", "bakery is now the main site, so no name prefix");
assert.equal(await invoiceServiceAddress(env, { quote_id: q2.id }), "Home, 259 Brighton Road");
assert.equal(await invoiceServiceAddress(env, {}), "");
console.log("✓ invoices show the service address of their report, quote or job");
console.log("\nALL UPDATE 41 TESTS PASSED");
