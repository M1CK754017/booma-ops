import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, ghlState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { TWO_FACTOR_OFF: "1", DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_ABN: "98 288 297 436", BUSINESS_ADDRESS: "75 Finnie Rd, Deagon, Qld, 4017", PUBLIC_BASE_URL: "https://ops.example" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name, lic] of [["u_admin", "admin@b.com", "admin", "Michael Johnson", "PMT-12345"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen", "PMT-999"], ["u_office", "office@b.com", "office", "Olive", ""]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,licence_numbers) VALUES (?,?,?,?,?,?)").run(id, email, name, role, pw, lic);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = (c, path, method = "GET", body, headers = {}) => worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body && !(body instanceof Uint8Array) ? { "Content-Type": "application/json" } : {}), ...headers }, body: body instanceof Uint8Array ? body : body ? JSON.stringify(body) : undefined }), env, ctx);
const J = async (c, path, method, body, headers) => { const r = await call(c, path, method, body, headers); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com"), office = await login("office@b.com");

// ---- Settings › Companies
let r = await J(office, "/api/companies", "POST", { name: "X", reportEmail: "a@b.com" }); assert.equal(r.__status, 403);
r = await J(admin, "/api/companies", "POST", { name: "Conquest Pest and Termite Control", reportEmail: "nope" }); assert.equal(r.__status, 400);
r = await J(admin, "/api/companies", "POST", { name: "Conquest Pest and Termite Control", reportEmail: "a@b.com", brandColour: "purple" }); assert.equal(r.__status, 400);
r = await J(admin, "/api/companies", "POST", { name: "Conquest Pest and Termite Control", reportEmail: "Reports@Conquest.example", abn: "81 686 871 079", phone: "07 3882 4656",
  email: "admin@conquest.example", website: "www.conquest.example", address: "1 Example St, Strathpine QLD 4500", brandColour: "#5b2a86", accentColour: "#e0a800" });
assert.equal(r.__status, 201); const co = r.company; assert.equal(co.reportEmail, "reports@conquest.example");
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137]);
r = await J(admin, `/api/companies/${co.id}/logo`, "POST", png, { "Content-Type": "image/gif" }); assert.equal(r.__status, 415);
r = await J(admin, `/api/companies/${co.id}/logo`, "POST", png, { "Content-Type": "image/png" }); assert.equal(r.__status, 200); assert.ok(r.company.hasLogo);
const firstLogoKey = env.DB.raw.prepare("SELECT logo_key FROM companies WHERE id = ?").get(co.id).logo_key;
r = await J(tech, "/api/companies"); assert.equal(r.companies.length, 1); assert.equal(r.companies[0].abn, undefined, "technicians get the list, not the details");
r = await J(admin, "/api/companies", "POST", { name: "Hidden Co", reportEmail: "h@h.example", active: false });
assert.equal((await J(tech, "/api/companies")).companies.length, 1); assert.equal((await J(admin, "/api/companies?all=1")).companies.length, 2);
console.log("✓ companies: admin only, checks email/colours, logo PNG/JPEG/WebP only, technicians see active names only");

// ---- a report issued for Conquest
const mk = async () => {
  const j = await J(tech, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general" });
  return j.submission;
};
const sub = await mk();
r = await J(tech, `/api/submissions/${sub.id}/company`, "POST", { companyId: "co_nope" }); assert.equal(r.__status, 400);
r = await J(tech, `/api/submissions/${sub.id}/company`, "POST", { companyId: r.__status && (await J(admin, "/api/companies?all=1")).companies.find((c) => !c.active).id }); assert.equal(r.__status, 400, "hidden company refused");
r = await J(tech, `/api/submissions/${sub.id}/company`, "POST", { companyId: co.id }); assert.equal(r.companyId, co.id);
let g = await J(tech, `/api/submissions/${sub.id}`); assert.equal(g.submission.company.name, "Conquest Pest and Termite Control");
let draftHtml = await (await call(tech, `/reports/${sub.id}`)).text();
assert.ok(draftHtml.includes("Conquest Pest and Termite Control") && draftHtml.includes("--brand: #5b2a86") && !draftHtml.includes("98 288 297 436"), "draft preview uses the company");
const data = { ...sub.data, finishTime: "10:00", windDirection: "N", windSpeed: 5, temperature: 24 };
r = await J(tech, `/api/submissions/${sub.id}/submit`, "POST", { data }); assert.equal(r.__status, 200, JSON.stringify(r).slice(0, 300));
const row = env.DB.raw.prepare("SELECT snapshot FROM form_submissions WHERE id = ?").get(sub.id), snap = JSON.parse(row.snapshot);
assert.equal(snap.business.name, "Conquest Pest and Termite Control"); assert.equal(snap.business.brand, "#5b2a86"); assert.equal(snap.business.logoKey, firstLogoKey);
// change the company afterwards: the issued report doesn't change
await J(admin, `/api/companies/${co.id}/logo`, "POST", png, { "Content-Type": "image/png" });
await J(admin, `/api/companies/${co.id}`, "PUT", { ...co, phone: "07 0000 0000", brandColour: "#000000" });
const html = await (await call(admin, `/reports/${sub.id}`)).text();
assert.ok(html.includes("--brand: #5b2a86") && html.includes("07 3882 4656") && !html.includes("07 0000 0000"), "issued report keeps the details it was issued with");
assert.ok(html.includes("data:image/png;base64,") && !html.includes("1300 004 017") && !html.includes("75 Finnie Rd"), "company logo, none of Booma's details");
assert.ok(html.includes("PMT-999") && html.includes("Sam Nguyen"), "the inspector/technician stays the person who did the job");
assert.ok(html.includes('class="cover-page"') && html.includes("Prepared for") && html.includes("cv-wave"), "wave classic cover");
console.log("✓ report for Conquest: their name, colours, logo and details; locked at submit; technician + licence stay; wave cover");

// ---- sending goes to the company's email as a PDF, never to the homeowner
let before = outbound.length;
r = await J(tech, `/api/submissions/${sub.id}/send`, "POST", { method: "sms" });
assert.equal(r.__status, 200, JSON.stringify(r)); assert.equal(r.sentTo, "reports@conquest.example");
const up = ghlState.upserts.at(-1); assert.equal(up.email, "reports@conquest.example"); assert.deepEqual(up.tags, ["booma-partner"]);
const msgs = outbound.slice(before).filter((o) => String(o.url).endsWith("/conversations/messages")).map((o) => o.body);
assert.equal(msgs.length, 1); assert.equal(msgs[0].type, "Email"); assert.equal(msgs[0].contactId, up.email && ("c_staff_reports"));
assert.match(msgs[0].attachments[0], /^https:\/\/ops\.example\/r\/[^/]+\/pdf\/[A-Za-z0-9-]+-PSR-\d+\.pdf$/); assert.match(msgs[0].subject, /PSR-\d+/);
before = outbound.length; await J(tech, `/api/submissions/${sub.id}/send`, "POST", { method: "email" });
assert.equal(outbound.slice(before).filter((o) => String(o.url).endsWith("/contacts/upsert")).length, 0, "contact reused");
assert.equal(outbound.slice(before).filter((o) => String(o.url).endsWith("/conversations/messages"))[0].body.contactId, "c_staff_reports");
const pdfRes = await worker.fetch(new Request(msgs[0].attachments[0]), env, ctx); assert.equal(pdfRes.status, 200);
console.log("✓ sending: PDF emailed to reports@conquest.example (HighLevel contact tagged booma-partner, reused); homeowner not messaged");

// ---- Booma stays the default, and unticking goes back to Booma
const sub2 = await mk(); g = await J(tech, `/api/submissions/${sub2.id}`); assert.equal(g.submission.company, null);
await J(tech, `/api/submissions/${sub2.id}/company`, "POST", { companyId: co.id }); await J(tech, `/api/submissions/${sub2.id}/company`, "POST", { companyId: null });
r = await J(tech, `/api/submissions/${sub2.id}/submit`, "POST", { data: { ...sub2.data, finishTime: "10:00", windDirection: "N", windSpeed: 5, temperature: 24 } });
const s2 = JSON.parse(env.DB.raw.prepare("SELECT snapshot FROM form_submissions WHERE id = ?").get(sub2.id).snapshot);
assert.equal(s2.business.name, "Booma Pest Control"); assert.equal(s2.business.brand, "#159447");
const h2 = await (await call(admin, `/reports/${sub2.id}`)).text(); assert.ok(h2.includes("98 288 297 436") && h2.includes("--brand: #159447"));
console.log("✓ Booma is the default; unticking goes back to Booma");

// ---- subcontract customers stay out of nurture
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
env.DB.raw.prepare("INSERT INTO customers (id, ghl_contact_id, name) VALUES ('cu_x','c_x','Sub Customer'), ('cu_y','c_y','Own Customer')").run();
env.DB.raw.prepare("INSERT INTO job_records (appointment_id, contact_id, completed_at, completed_by, completed_on, service_type, next_due, submission_id) VALUES ('ap_x','c_x',?, 'u_admin', ?, 'General pest', ?, ?), ('ap_y','c_y',?, 'u_admin', ?, 'General pest', ?, NULL)")
  .run(new Date().toISOString(), today, today, sub.id, new Date().toISOString(), today, today);
const due = await J(admin, "/api/services-due?days=30");
assert.ok(due.due.some((d) => d.contactId === "c_y") && !due.due.some((d) => d.contactId === "c_x"), "subcontract job not in services due");
console.log("✓ jobs done for another company stay out of services due / nurture");
console.log("UPDATE 37 TESTS PASSED");
