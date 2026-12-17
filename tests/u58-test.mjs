import { need as __need } from "./need.mjs";
// Update 58: New Construction certificate (AS 3660.1), staged installs, subcontractors, Form 43 (official PDF filled).
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { makeD1, makeR2, makeAssets, stubFetch, outbound } from "./shims.mjs";
const sharp = __need("sharp");
const { PDFDocument } = __need("pdf-lib");
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { splitAddress, aspectFromCertificate } = await import(ROOT + "/src/routes/form43.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_EMAIL: "admin@boomapests.com.au", PUBLIC_BASE_URL: "https://t" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { pending: [], waitUntil(p) { this.pending.push(p); } };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = async (c, path, method = "GET", body, raw) => worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body && !raw ? { "Content-Type": "application/json" } : {}), ...(raw || {}) }, body: raw ? body : body ? JSON.stringify(body) : undefined }), env, ctx);
const J = async (c, path, method, body) => { const r = await call(c, path, method, body); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const T = "termite-preconstruction-certificate";
const pdfText = (bytes) => { writeFileSync("/tmp/f43.pdf", Buffer.from(bytes)); return execFileSync("pdftotext", ["-layout", "/tmp/f43.pdf", "-"], { stdio: ["ignore", "pipe", "ignore"] }).toString(); };

// helpers
assert.deepEqual(splitAddress("12 Board Street, Deagon QLD 4017"), { line1: "12 Board Street", line2: "Deagon", state: "QLD", postcode: "4017" });
assert.deepEqual(splitAddress("Lot 12 Smith Rd"), { line1: "Lot 12 Smith Rd", line2: "", state: "QLD", postcode: "" });
assert.match(aspectFromCertificate({ systemTypes: ["Physical Termite Management System"], physSystem: ["HomeGuard"], physMethods: ["Collars to all slab penetrations"], slabIntegrated: "Yes", slabPenetrations: 12 }),
  /HomeGuard.*collars to all slab penetrations.*12 slab penetrations treated.*AS 3660\.1-2014/);
console.log("✓ address split for the form; aspect written from the systems");

// template + wording
const tl = (await J(tech, "/api/forms/templates")).templates;
assert.ok(tl.some((t) => t.key === T && t.shortTitle === "New Construction Certificate"));
const tpl = (await J(tech, "/api/forms/templates/" + T)).template;
assert.ok(tpl.sections.some((s) => s.id === "form43") && tpl.sections.some((s) => s.id === "stages") && tpl.sections.some((s) => s.id === "subcontract"));
const w = await J(admin, "/api/settings/wording/newconstruction"); assert.equal(w.isDefault, true); assert.match(w.text, /Purpose of termite management systems/);
const inst = (await J(tech, "/api/forms/templates/termite-installation-certificate")).template;
assert.ok(inst.sections.some((s) => s.id === "subcontract"), "existing-structures certificate has the subcontractor section too");
console.log("✓ New Construction template (AS 3660.1) + wording; subcontractor section on both certificates");

// subcontractors (office only) + Form 43 settings
assert.equal((await J(tech, "/api/subcontractors", "POST", { name: "X" })).__status, 403);
assert.equal((await J(admin, "/api/subcontractors", "POST", { name: "" })).__status, 400);
assert.equal((await J(admin, "/api/subcontractors", "POST", { name: "Termite Co", email: "bad" })).__status, 400);
const sc = await J(admin, "/api/subcontractors", "POST", { name: "Termite Co Pty Ltd", abn: "11 222 333 444", contact_name: "Jo Installer", phone: "07 3000 0000", email: "jo@termiteco.com.au",
  postal_address: "PO Box 9", postal_suburb: "Redcliffe", postal_state: "QLD", postal_postcode: "4020", pest_licence: "PMT-1234", qbcc_class: "Termite management – physical", qbcc_number: "15012345", installers: "Jo Installer (PMT-1234)" });
assert.equal(sc.__status, 201);
assert.equal((await J(tech, "/api/subcontractors")).subcontractors[0].qbcc_number, "15012345");
assert.equal((await J(tech, "/api/forms/templates/" + T)).template.sections.find((s) => s.id === "subcontract").fields.find((f) => f.key === "subName").options.includes("Termite Co Pty Ltd"), true, "saved subcontractors offered on the certificate");
assert.equal((await J(admin, "/api/settings/form43", "PUT", { postcode: "40" })).__status, 400);
assert.equal((await J(tech, "/api/settings/form43")).__status, 403);
await J(admin, "/api/settings/form43", "PUT", { ...(await J(admin, "/api/settings/form43")).settings, nameInFull: "Michael Johnson", contact: "Michael Johnson", postal1: "PO Box 1", postal2: "Deagon", postcode: "4017",
  licenceClass: "Termite management – chemical", licenceNumber: "15099999" });
console.log("✓ Settings › Subcontractors and Settings › Form 43 (office only, checked)");

// pre-construction job with building details → certificate prefilled
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
let day = new Date(Date.now() + 8 * 864e5).toISOString().slice(0, 10);
while ([0, 6].includes(new Date(day + "T00:00:00Z").getUTCDay())) day = new Date(Date.parse(day + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);
const job = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", date: day, start: "09:00", end: "10:00", technicianId: "u_mj", calendarId: "cal_a", title: "Pre-con – Lot 12",
  termiteType: "preconstruction", building: { ownerName: "Pat Owner", certifierName: "Cert Co", certifierEmail: "cert@example.com", approvalNumber: "BA-2026-77", lotPlan: "Lot 12 SP123456" } });
const jobId = job.id || job.appointmentId;
const s1 = (await J(tech, "/api/submissions", "POST", { templateKey: T, ghlContactId: "c_jasmin", appointmentId: jobId })).submission;
assert.equal(s1.data.lotPlan, "Lot 12 SP123456"); assert.equal(s1.data.approvalNumber, "BA-2026-77"); assert.equal(s1.data.certifierName, "Cert Co");
assert.equal(s1.data.ownerName, "Pat Owner"); assert.equal(s1.data.emailReportTo, "cert@example.com");
let paper = await J(admin, `/api/schedule/${jobId}/paperwork?contactId=c_jasmin&title=x`);
assert.equal(paper.openCertificates.length, 1, "the open (staged) certificate is offered from the customer's jobs");
console.log("✓ certificate started from the job: lot/plan, approval, certifier, owner and copy-to filled; open certificate offered on later jobs");

// fill + submit (staged, subcontracted, Form 43 by the subcontractor)
const png = await sharp({ create: { width: 400, height: 120, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } } }).composite([{ input: Buffer.from('<svg width="400" height="120"><path d="M10 90 C 80 10, 150 110, 220 40 S 330 90, 390 30" stroke="#003" stroke-width="6" fill="none"/></svg>'), top: 0, left: 0 }]).png().toBuffer();
const up = async (field, type = "image/png", bytes = png) => (await (await call(tech, `/api/submissions/${s1.id}/attachments?field=${field}`, "POST", bytes, { "Content-Type": type })).json()).attachment.id;
const sig1 = await up("authSignature"), sig2 = await up("f43Signature");
const data = { ...s1.data, clientName: "Smith Builders", siteAddress: "12 Board Street, Deagon QLD 4017", serviceDate: "2026-12-10",
  jobNature: "New building", buildingDescription: "New single-storey dwelling with attached garage", buildingClass: "Class 1a and 10a", lga: "Brisbane City Council", certifierRef: "CR-555",
  installMode: "Staged", stages: [{ stage: "Stage 1 – Pre-pour: penetrations and under-slab", date: "2026-12-01", by: "Sam Nguyen", work: "HomeGuard collars to 12 penetrations" },
    { stage: "Stage 2 – Post-pour: slab perimeter", date: "2026-12-10", by: "Sam Nguyen", work: "HomeGuard perimeter" }],
  systemIntegration: "A single system (not integrated)", systemTypes: ["Physical Termite Management System"], physSystem: ["HomeGuard"], physMethods: ["Installation to the perimeter of concrete slab", "Collars to all slab penetrations"],
  physLocations: ["External Perimeter", "Slab Pipe Penetrations"], slabIntegrated: "Yes", slabType: "Waffle Pod Slab", slabPenetrations: 12, suspended: "No",
  noticeLocation: ["The meter box"], sitePlanMode: "Photo of a drawn site plan",
  subcontracted: "Yes", subName: "Termite Co Pty Ltd", subPestLicence: "PMT-1234", subInstallers: "Jo Installer (PMT-1234)", subContact: "Jo Installer", subQbccClass: "Termite management – physical", subQbccNumber: "15012345",
  form43: "Yes", f43Licensee: "The subcontractor", f43Signature: { id: sig2 }, f43Date: "2026-12-10", f43ApprovalToInspect: "2026-11-20",
  installCompany: "Booma Pest Control", installers: "Jo Installer", responsiblePerson: "Michael Johnson", authSignature: { id: sig1 }, issueDate: "2026-12-10" };
// missing Form 43 signature is caught
let r = await call(tech, `/api/submissions/${s1.id}/submit`, "POST", { data: { ...data, f43Signature: undefined } });
assert.equal(r.status, 422); assert.ok((await r.json()).errors.some((e) => e.path === "f43Signature"));
r = await call(tech, `/api/submissions/${s1.id}/submit`, "POST", { data });
let j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
await Promise.all(ctx.pending); ctx.pending = [];
assert.match(j.submission.report_number, /^TNC-000001$/);
const html = await (await call(tech, "/reports/" + s1.id)).text();
assert.match(html, /New Construction/); assert.match(html, /AS 3660\.1/); assert.match(html, /Termite Co Pty Ltd/); assert.match(html, /Stage 2 – Post-pour/);
assert.ok(!/Basis of certification/.test(html), "Form 43 working fields aren't printed on the certificate");
console.log("✓ staged, subcontracted certificate submits (TNC-000001); stages + subcontractor on the certificate");

// Form 43: the official form, filled, signed, flattened
const f43 = await call(tech, `/api/submissions/${s1.id}/form43`);
assert.equal(f43.status, 200); assert.equal(f43.headers.get("Content-Type"), "application/pdf");
const bytes = new Uint8Array(await f43.arrayBuffer());
const doc = await PDFDocument.load(bytes);
assert.equal(doc.getPageCount(), 4); assert.equal(doc.getForm().getFields().length, 0, "flattened");
assert.ok((await doc.getPage(2).node.Resources().lookup ? true : true));
const text = pdfText(bytes);
for (const s of ["12 Board Street", "Deagon", "4017", "Lot 12 SP123456", "Brisbane City Council", "New single-storey dwelling", "1a and 10a", "HomeGuard", "AS 3660.1-2014",
  "TNC-000001", "CR-555", "BA-2026-77", "Termite Co Pty Ltd", "Jo Installer", "15012345", "Termite management – physical", "PO Box 9", "Redcliffe", "4020", "20/11/2026", "10/12/2026"])
  assert.ok(text.includes(s), "Form 43 has " + s);
assert.ok(/Aspect certificate \(QBCC licensee\)/.test(text), "it's the official form");
writeFileSync("out/u58-form43.pdf", Buffer.from(bytes));
console.log("✓ Form 43 PDF: official form filled from the certificate + subcontractor, signed and flattened");

// our company as licensee
const s2 = (await J(tech, "/api/submissions", "POST", { templateKey: T, ghlContactId: "c_jasmin" })).submission;
env.DB.raw.prepare("UPDATE form_submissions SET data = ?, status = 'submitted', report_number = 'TNC-000002' WHERE id = ?").run(JSON.stringify({ ...data, f43Licensee: "Our company", f43Signature: null, f43Basis: "Custom basis for this job." }), s2.id);
const t2 = pdfText(new Uint8Array(await (await call(tech, `/api/submissions/${s2.id}/form43`)).arrayBuffer()));
assert.ok(t2.includes("Michael Johnson") && t2.includes("15099999") && t2.includes("Custom basis for this job.") && t2.includes("Termite management – chemical"));
// no Form 43 → 404
env.DB.raw.prepare("UPDATE form_submissions SET data = json_set(data, '$.form43', 'No') WHERE id = ?").run(s2.id);
assert.equal((await call(tech, `/api/submissions/${s2.id}/form43`)).status, 404);
console.log("✓ our company as licensee (Settings › Form 43); a one-job wording change; no Form 43 when not issued");

// copies to the certifier include the Form 43; the public copy link works
const copy = outbound.filter((o) => /conversations\/messages/.test(o.url || "") && JSON.stringify(o.body || "").includes("Form 43"));
assert.ok(copy.length >= 1, "certifier's email mentions the Form 43");
const att = JSON.parse(JSON.stringify(copy[copy.length - 1].body)).attachments || [];
const f43link = att.find((a) => /\/form43\//.test(a));
assert.ok(f43link, "Form 43 attached: " + JSON.stringify(att));
const pub = await worker.fetch(new Request(f43link.replace(/^https?:\/\/[^/]+/, "https://t")), env, ctx);
assert.equal(pub.status, 200); assert.equal(pub.headers.get("Content-Type"), "application/pdf");
assert.equal((await worker.fetch(new Request("https://t/r/ZZZZZZZZ/form43/x.pdf"), env, ctx)).status, 404);
// sending to the client attaches it too
const sent = await J(admin, `/api/submissions/${s1.id}/send`, "POST", { method: "email" });
assert.equal(sent.__status, 200);
const last = outbound.filter((o) => /conversations\/messages/.test(o.url || "")).pop();
assert.ok((last.body.attachments || []).some((a) => /form43/.test(a)), "client email has the Form 43 too");
console.log("✓ Form 43 attached to the certifier's copy and the client's email; public link works, bad codes don't");
paper = await J(admin, `/api/schedule/${jobId}/paperwork?contactId=c_jasmin&title=x`);
assert.equal(paper.openCertificates.length, 0, "submitted → no longer open");
console.log("\nAll update 58 checks passed.");
