// Update 121: a company's customers (no marketing, reports for the company), "No quote needed" and company reports out of the
// needs-quote list, more detail in Company work rows.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, ghlState, outbound } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_office", "office@b.com", "office", "Olivia Office"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const admin = await login("admin@b.com"), office = await login("office@b.com"), tech = await login("tech@b.com");
const run = (sql, ...a) => env.DB.raw.prepare(sql).run(...a), row = (sql, ...a) => env.DB.raw.prepare(sql).get(...a);
const ago = (d) => new Date(Date.now() - d * 864e5).toISOString(), dayAgo = (d) => ago(d).slice(0, 10);
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("ok -", m); };

run("INSERT INTO companies (id, name, report_email, active) VALUES ('co1','Conquest Pest Control','reports@conquest.com.au',1)");

// ---- A company's customer from the new-customer form
let r = await J(office, "/api/customers/new", "POST", { firstName: "Connie", lastName: "Quest", phone: "0400 222 333", ownerCompanyId: "co1", leadSource: "referral", ignoreDuplicates: true });
ok(r.__status === 201, "new customer created: " + r.__status);
const connie = r.customer.id;
ok((ghlState.created.at(-1).tags || []).includes("booma-subcontract"), "tagged booma-subcontract in HighLevel");
const cr = row("SELECT owner_company_id, lead_source FROM customers WHERE id = ?", connie);
ok(cr.owner_company_id === "co1" && !cr.lead_source, "belongs to Conquest; no Booma lead source recorded");
r = await J(office, "/api/customers/new", "POST", { firstName: "X", phone: "0400 999 111", ownerCompanyId: "nope", ignoreDuplicates: true });
ok(r.__status === 400, "unknown company refused");

// ---- Change it on an existing customer (Jasmin) – tag added and removed in HighLevel
const jas = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
r = await J(office, `/api/customers/${jas.id}/owner`);
ok(r.companyId === null && r.companies.some((c) => c.id === "co1"), "owner card: Booma's own, companies listed");
r = await J(tech, `/api/customers/${jas.id}/owner`, "PUT", { companyId: "co1" });
ok(r.__status === 403, "technicians can't change it");
r = await J(office, `/api/customers/${jas.id}/owner`, "PUT", { companyId: "co1" });
ok(r.companyName === "Conquest Pest Control" && ghlState.tagsAdded.some((t) => t.contactId === "c_jasmin" && t.tags.includes("booma-subcontract")), "set to Conquest's: tag added");
r = await J(office, `/api/customers/${jas.id}/owner`, "PUT", { companyId: null });
ok(r.companyId === null && (ghlState.tagsRemoved || []).some((t) => t.contactId === "c_jasmin" && t.tags.includes("booma-subcontract")), "back to Booma's: tag removed");
await J(office, `/api/customers/${jas.id}/owner`, "PUT", { companyId: "co1" });

// ---- Reports for them are Conquest's
r = await J(tech, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin" });
ok(r.__status === 201 && row("SELECT company_id FROM form_submissions WHERE id = ?", r.submission.id).company_id === "co1", "a new report for them is for Conquest");

// ---- Job completion: no review or nurture
r = await J(admin, "/api/schedule/appt_q1/complete-info?contactId=c_jasmin&date=" + dayAgo(0));
ok(r.defaults.review === false && r.defaults.nurture === false && r.defaults.owner === "Conquest Pest Control", "completion: review and nurture off, says whose customer");
const tagsBefore = ghlState.tagsAdded.length;
r = await J(admin, "/api/schedule/appt_q1/complete", "POST", { contactId: "c_jasmin", completedOn: dayAgo(0), serviceType: "General pest control", review: true, nurture: true, pipeline: false });
ok(ghlState.tagsAdded.length === tagsBefore, "ticked review/nurture are ignored: no tags added in HighLevel");

// ---- No marketing
run("INSERT INTO job_records (appointment_id, contact_id, completed_at, completed_on, kind, title, next_due) VALUES ('ap_old','c_jasmin', ?, ?, 'job', 'General pest', ?)", ago(400), dayAgo(400), dayAgo(35));
r = await J(office, "/api/nurture/lapsed?months=12");
ok(!r.lapsed.some((x) => x.customerId === jas.id), "not in Lapsed (win-back)");
r = await J(office, "/api/nurture/winback/send", "POST", { customerIds: [jas.id] });
ok(r.results[0].ok === false && /company/.test(r.results[0].error), "win-back refused");
r = await J(office, "/api/nurture/reviews/send", "POST", { items: [{ customerId: jas.id }] });
ok(r.__status !== 200 || r.results?.[0]?.ok === false, "review request refused");
r = await J(office, "/api/services-due?days=60");
ok(!(r.due || []).some((x) => x.customerId === jas.id), "not in Services due");
r = await J(office, "/api/customer-report/text", "POST", { customerIds: [jas.id], message: "Hi {first name}" });
ok(r.__status === 400 || (r.results && r.results[0] && r.results[0].ok === false), "bulk text refused");
r = await J(office, "/api/customer-report");
ok(r.rows.find((x) => x.id === jas.id).owner === "Conquest Pest Control", "Customers report marks them");
r = await J(office, "/api/schedule?from=" + dayAgo(0) + "&to=" + dayAgo(-7));
ok(r.__status === 200, "schedule still loads");

// ---- Needs a quote: company reports drop out; "No quote needed" with Undo
const rep = (id, n, opts = {}) => run(`INSERT INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, created_at, updated_at, submitted_at, company_id, appointment_id)
  VALUES (?, 'termite-inspection-report', 1, ?, ?, 'u_tech', 'submitted', ?, ?, ?, ?, ?, ?)`, id, n, opts.customer || connie, JSON.stringify({ siteAddress: "4 Ocean St, Sandgate QLD 4017", clientName: opts.client || "Connie Quest", treatmentRecommended: "Yes", findings: "Subterranean termites in the garage", targetPests: ["Termites"] }),
  ago(3), ago(3), ago(3), opts.company || null, opts.appt || null);
rep("tq1", "TIR-000501");
rep("tq2", "TIR-000502", { company: "co1", appt: "ap_tq2", client: "Conquest Job" });
run("INSERT INTO job_records (appointment_id, contact_id, completed_at, completed_on, kind, title, job_seq) VALUES ('ap_tq2','c_x', ?, ?, 'job', 'Termite inspection – Smith', 27001)", ago(3), dayAgo(3));
r = await J(office, "/api/submissions?status=submitted&filter=needsquote");
ok(r.submissions.some((x) => x.id === "tq1") && !r.submissions.some((x) => x.id === "tq2"), "company report isn't in Treatment recommended, no quote");
let h = await J(admin, "/api/home"); const nq = h.attention.needsQuote ?? h.attention.reportsNeedingQuote;
r = await J(tech, "/api/submissions/tq1/quote-waiver", "POST", { reason: "company" });
ok(r.__status === 403, "No quote needed: admin/office only");
r = await J(office, "/api/submissions/tq1/quote-waiver", "POST", { reason: "other" });
ok(r.__status === 400, "Other needs a note");
r = await J(office, "/api/submissions/tq1/quote-waiver", "POST", { reason: "company", note: "Conquest quoting" });
ok(r.waiver.label === "The company prepares the quote" && r.waiver.by === "Olivia Office", "marked No quote needed");
r = await J(office, "/api/submissions?status=submitted&filter=needsquote");
ok(!r.submissions.some((x) => x.id === "tq1"), "…and it leaves the list");
h = await J(admin, "/api/home");
if (nq !== undefined) ok((h.attention.needsQuote ?? h.attention.reportsNeedingQuote) === nq - 1, "Home count drops by one");
r = await J(office, "/api/submissions/tq2/quote-waiver");
ok(r.company === "Conquest Pest Control" && r.waiver === null && r.reasons.length === 4, "report shows it's the company's to quote");
await J(office, "/api/submissions/tq1/quote-waiver", "DELETE");
r = await J(office, "/api/submissions?status=submitted&filter=needsquote");
ok(r.submissions.some((x) => x.id === "tq1"), "Undo puts it back");

// ---- Company work rows: enough to identify the job
r = await J(admin, "/api/company-work");
const row2 = r.companies.find((c) => c.id === "co1").reports.find((x) => x.id === "tq2");
ok(row2.client === "Conquest Job" && row2.technician === "Sam Nguyen" && row2.jobTitle === "Termite inspection – Smith" && /Termites/.test(row2.summary) && /garage/.test(row2.summary) && row2.address.startsWith("4 Ocean St"),
  "company work row: customer, address, technician, job title and what was found: " + JSON.stringify([row2.client, row2.technician, row2.jobTitle, row2.summary]));
console.log(`u121: all ${pass} checks passed`);
