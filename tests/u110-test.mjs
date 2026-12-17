// Update 110: company work leaves the "no invoice" lists, one invoice for several company reports, linking reports/jobs to an
// existing invoice, and "No invoice needed".
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, xeroState, outbound } from "./shims.mjs";
stubFetch();
const ROOT = process.env.BOOMA_ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l",
  XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.payments accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const run = (sql, ...a) => env.DB.raw.prepare(sql).run(...a);
const ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
const dayAgo = (d) => new Date(Date.now() + 10 * 3600e3 - d * 864e5).toISOString().slice(0, 10);
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("ok -", m); };

run("INSERT INTO companies (id, name, abn, email, report_email, ghl_contact_id) VALUES ('co1','Conquest Pest Control','51824753556','accounts@conquest.com.au','reports@conquest.com.au','ghl_conq')");
run("INSERT INTO companies (id, name, report_email) VALUES ('co2','Other Pests','r@other.com')");
run("INSERT INTO customers (id, ghl_contact_id, name, email) VALUES ('cu1','c_jas','Jasmin Spletter','jas@example.com')");
const rep = (id, n, days, opts = {}) => run(`INSERT INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, created_at, updated_at, submitted_at, company_id, appointment_id)
  VALUES (?, 'pest-service-report', 1, ?, ?, 'u_tech', 'submitted', ?, ?, ?, ?, ?, ?)`, id, n, opts.customer || null, JSON.stringify({ siteAddress: opts.addr || "12 Smith St, Sandgate QLD 4017", clientName: opts.client || "A Client" }), ago(days), ago(days), ago(days), opts.company || null, opts.appt || null);
let seq = 26010;
const job = (appt, contact, days, sub) => run("INSERT INTO job_records (appointment_id, contact_id, completed_at, completed_on, title, submission_id, job_date, job_seq) VALUES (?, ?, ?, ?, 'General pest', ?, ?, ?)", appt, contact, ago(days), dayAgo(days), sub || null, dayAgo(days), ++seq);
rep("s_c1", "PSR-000101", 10, { company: "co1", appt: "ap_c1", addr: "1 Beach Rd, Sandgate QLD 4017" }); job("ap_c1", "c_conq_client1", 10, "s_c1");
rep("s_c2", "PSR-000102", 8, { company: "co1", appt: "ap_c2", addr: "2 Beach Rd, Shorncliffe QLD 4017" }); job("ap_c2", "c_conq_client2", 8, "s_c2");
rep("s_c3", "PSR-000103", 6, { company: "co1", addr: "3 Beach Rd, Deagon QLD 4017" });
rep("s_o1", "PSR-000104", 5, { company: "co2" });
rep("s_j1", "PSR-000105", 4, { customer: "cu1", appt: "ap_j1" }); job("ap_j1", "c_jas", 4, "s_j1");
rep("s_j2", "PSR-000106", 3, { customer: "cu1", appt: "ap_j2" }); job("ap_j2", "c_jas", 3, "s_j2");
job("ap_j3", "c_jas", 2, null);

// ---- company work leaves the "no invoice" lists ----
let h = await J(admin, "/api/home");
ok(h.attention.uninvoicedReports === 2, "Reports with no invoice counts only the customer's 2, not the 4 company reports: " + h.attention.uninvoicedReports);
ok(h.attention.companyWork === 4, "Company work to bill: 4");
let jl = await J(admin, "/api/jobs/uninvoiced");
ok(jl.jobs.map((j) => j.appointment_id).sort().join() === "ap_j1,ap_j2,ap_j3", "Jobs not invoiced leaves out the company jobs: " + jl.jobs.map((j) => j.appointment_id));
let rl = await J(admin, "/api/submissions?status=submitted&filter=uninvoiced");
ok(rl.__status === 200 && (rl.submissions || rl.items || []).every((s) => !String(s.id).startsWith("s_c")), "reports list filter agrees");
// ---- company work list ----
const cw = await J(admin, "/api/company-work");
ok(cw.count === 4 && cw.companies.length === 2 && cw.companies[0].name === "Conquest Pest Control" && cw.companies[0].count === 3, "grouped by company, Conquest 3");
const c1 = cw.companies[0].reports[0];
ok(/^\d\d\/\d\d\/\d{4} · Pest Service Report PSR-000101 · 1 Beach Rd, Sandgate · BPC-J/.test(c1.description), "line wording: " + c1.description);
ok((await J(tech, "/api/company-work")).__status === 403, "technicians can't see it");
// ---- invoice Conquest for 2 of its 3 ----
let r = await J(admin, "/api/companies/co1/invoice", "POST", { lines: [{ submissionId: "s_c1", description: c1.description, unitPrice: 180 }, { submissionId: "s_c2", description: cw.companies[0].reports[1].description, unitPrice: 165.5 }] });
ok(r.success && r.invoice.total === 345.5, "one invoice for two company jobs: $" + r.invoice?.total);
const sent = xeroState.invoices.at(-1).sent;
ok(sent.Contact.Name === "Conquest Pest Control" && sent.Contact.EmailAddress === "accounts@conquest.com.au" && sent.LineItems.length === 2, "Xero contact is the company, 2 lines");
ok(/^Work completed /.test(sent.Reference), "reference: " + sent.Reference);
const invId = r.invoice.id;
ok(env.DB.raw.prepare("SELECT company_id, customer_id FROM invoices WHERE id = ?").get(invId).company_id === "co1", "invoice stored against the company");
ok(env.DB.raw.prepare("SELECT xero_contact_id FROM companies WHERE id = 'co1'").get().xero_contact_id, "company's Xero contact remembered");
h = await J(admin, "/api/home");
ok(h.attention.companyWork === 2, "Company work now 2 (Conquest 1 + Other 1)");
ok((await J(admin, "/api/companies/co1/invoice", "POST", { lines: [{ submissionId: "s_c1", description: "again", unitPrice: 10 }] })).__status === 409, "can't invoice the same report twice");
ok((await J(admin, "/api/companies/co1/invoice", "POST", { lines: [{ submissionId: "s_o1", description: "x", unitPrice: 10 }] })).__status === 409, "another company's report refused");
let bs = await J(tech, "/api/billing-state?submissionId=s_c1");
ok(bs.invoices.length === 1 && bs.invoices[0].linked && bs.company === "Conquest Pest Control", "report shows it's on the company invoice");
bs = await J(tech, "/api/billing-state?appointmentId=ap_c2");
ok(bs.invoices.length === 1, "…and so does its job");
// ---- link the third Conquest report to that invoice later ----
let lk = await J(admin, "/api/invoices/" + invId + "/links");
ok(lk.links.length === 2 && lk.candidates.reports.length === 1 && lk.candidates.reports[0].id === "s_c3", "invoice lists its 2 reports and offers the 3rd");
r = await J(admin, "/api/invoices/" + invId + "/links", "POST", { submissionIds: ["s_c3"] });
ok(r.added === 1 && r.links.length === 3, "linked the 3rd report");
ok((await J(admin, "/api/invoices/" + invId + "/links", "POST", { submissionIds: ["s_o1"] })).__status === 400, "another company's report can't be linked");
// ---- customer invoice: link several jobs ----
r = await J(admin, "/api/invoices", "POST", { customerId: "cu1", billTo: "customer", lineItems: [{ description: "Quarterly service x2", quantity: 1, unitPrice: 330 }] });
ok(r.invoice && r.invoice.id, "customer invoice made");
const cInv = r.invoice.id;
lk = await J(admin, "/api/invoices/" + cInv + "/links");
ok(lk.candidates.reports.length === 2 && lk.candidates.jobs.map((j) => j.appointmentId).join() === "ap_j3", "offers the customer's 2 reports and the job with no report: " + JSON.stringify(lk.candidates.jobs));
r = await J(admin, "/api/invoices/" + cInv + "/links", "POST", { submissionIds: ["s_j1", "s_j2"], appointmentIds: ["ap_j3"] });
ok(r.added === 3, "linked 2 reports and a job");
ok((await J(admin, "/api/invoices/" + cInv + "/links", "POST", { submissionIds: ["s_c3"] })).__status === 400, "a company report can't go on a customer's invoice");
h = await J(admin, "/api/home"); jl = await J(admin, "/api/jobs/uninvoiced");
ok(h.attention.uninvoicedReports === 0 && jl.jobs.length === 0, "nothing left in the no-invoice lists");
// unlink one: it comes back
const oneLink = r.links.find((l) => l.appointmentId === "ap_j3" && !l.submissionId);
ok((await J(admin, "/api/invoice-links/" + oneLink.id, "DELETE")).success, "unlink");
jl = await J(admin, "/api/jobs/uninvoiced");
ok(jl.jobs.map((j) => j.appointment_id).join() === "ap_j3", "unlinked job is back in Jobs not invoiced");
// ---- No invoice needed ----
ok((await J(admin, "/api/no-invoice", "POST", { appointmentId: "ap_j3", reason: "other" })).__status === 400, "Other needs a note");
r = await J(admin, "/api/no-invoice", "POST", { appointmentId: "ap_j3", reason: "warranty", note: "Callback for ants" });
ok(r.success, "marked No invoice needed (warranty)");
ok((await J(admin, "/api/no-invoice", "POST", { appointmentId: "ap_j3", reason: "warranty" })).__status === 409, "not twice");
jl = await J(admin, "/api/jobs/uninvoiced");
ok(jl.jobs.length === 0, "…and it leaves Jobs not invoiced");
bs = await J(admin, "/api/billing-state?appointmentId=ap_j3");
ok(bs.waiver && bs.waiver.reasonLabel === "Warranty or callback" && bs.waiver.note === "Callback for ants" && bs.waiver.by === "Michael Johnson", "job shows why, and who");
ok((await J(tech, "/api/no-invoice", "POST", { appointmentId: "ap_j3", reason: "warranty" })).__status === 403, "technicians can't mark it");
r = await J(admin, "/api/no-invoice/" + bs.waiver.id, "DELETE");
jl = await J(admin, "/api/jobs/uninvoiced");
ok(r.success && jl.jobs.length === 1, "Undo puts it back");
// a company report marked No invoice needed leaves Company work
r = await J(admin, "/api/no-invoice", "POST", { submissionId: "s_o1", reason: "billed_elsewhere" });
ok((await J(admin, "/api/company-work")).count === 0, "Company work empty after the last one is marked No invoice needed");
// ---- company invoice is emailed to the company ----
xeroState.invoices.at(-2); 
r = await J(admin, "/api/invoices/" + invId + "/send", "POST", { method: "sms" });
ok(r.__status === 400, "company invoices aren't texted");
r = await J(admin, "/api/invoices/" + invId + "/send", "POST", { method: "email" });
const em = outbound.filter((o) => String(o.url).includes("/conversations/messages")).pop();
ok(r.success && em.body.contactId === "ghl_conq" && /Hi there/.test(em.body.html), "emailed to the company's contact, “Hi there”");
console.log(pass + " passed");
