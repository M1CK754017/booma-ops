import { need as __need } from "./need.mjs";
// Update 52: Certificate of Installation (existing structures) – template, lists from settings, wording, plan drawing, submit, register, copies.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { makeD1, makeR2, makeAssets, stubFetch, outbound } from "./shims.mjs";
const sharp = __need("sharp");
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { textToBlocks, blocksToText } = await import(ROOT + "/src/routes/certificate.js");
const { CERTIFICATE_TERMS } = await import(ROOT + "/src/forms/templates/termite-installation-certificate.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_EMAIL: "info@boomapests.com.au", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name, lic] of [["u_admin", "admin@b.com", "admin", "Michael Johnson", "PMT14286925"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen", "PMT555"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,licence_numbers) VALUES (?,?,?,?,?,?)").run(id, email, name, role, pw, lic);
const ctx = { waitUntil(p) { ctx.pending.push(p); }, pending: [] };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = async (c, path, method = "GET", body, raw) => worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body && !raw ? { "Content-Type": "application/json" } : {}), ...(raw || {}) }, body: raw ? body : body ? JSON.stringify(body) : undefined }), env, ctx);
const J = async (c, path, method, body) => { const r = await call(c, path, method, body); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");

// ---- wording text <-> blocks keeps headings, paragraphs and bullets
const round = textToBlocks(blocksToText(CERTIFICATE_TERMS));
assert.deepEqual(round, CERTIFICATE_TERMS, "supplied wording survives editing unchanged");
assert.deepEqual(textToBlocks("# Title\n\nOne\ntwo\n\n- a\n- b"), [{ type: "h", text: "Title" }, { type: "p", text: "One two" }, { type: "ul", items: ["a", "b"] }]);
console.log("✓ wording format");

// ---- template + lists from settings
const tl = await J(tech, "/api/forms/templates");
assert.ok(tl.templates.some((t) => t.key === "termite-installation-certificate" && t.shortTitle === "Installation Certificate"));
const tpl = (await J(tech, "/api/forms/templates/termite-installation-certificate")).template;
const fld = (k) => tpl.sections.flatMap((s) => s.fields || []).find((f) => f.key === k);
assert.ok(fld("chemProduct").options.includes("Termidor HE") && fld("chemProduct").options.includes("Biflex"));
assert.ok(fld("physSystem").options.includes("HomeGuard") && fld("physSystem").options.includes("TermSeal"));
assert.ok(fld("reticSystem").options.includes("TermX reticulation"));
assert.deepEqual(fld("responsiblePerson").options, ["Michael Johnson", "Sam Nguyen"], "responsible person picks from staff");
assert.deepEqual(fld("noticeLocation").options, ["The meter box", "The subfloor access door", "Other"]);
console.log("✓ template: product lists from Termite products, staff list, durable notice + Other");

// ---- product label details
const lbl = { activeConstituent: "Fipronil 100 g/L", serviceLife: "[service life from label]", replenish: "[interval]", maxPressure: "[kPa]", inspectionScope: "Inspect at least every 12 months.", maintenance: "Don't disturb treated soil." };
assert.equal((await J(admin, "/api/termite-products/tp_termidor", "PUT", { name: "Termidor HE", code: "TD", kind: "chemical", colour: "#15803d", pattern: "hatch", active: true, sort: 1, label: lbl })).__status, 200);
assert.equal((await J(admin, "/api/termite-products/tp_termx", "PUT", { name: "TermX reticulation", code: "TX", kind: "reticulation", colour: "#6d28d9", pattern: "dashdot", active: true, sort: 9, label: { serviceLife: "[TX life]", replenish: "[TX interval]", maxPressure: "[TX pressure]" } })).__status, 200);
const prods = (await J(tech, "/api/termite-products")).products;
assert.equal(prods.find((p) => p.id === "tp_termidor").label.activeConstituent, "Fipronil 100 g/L");
console.log("✓ product label details saved");

// ---- wording settings
assert.equal((await J(tech, "/api/settings/wording/certificate")).__status, 403);
let w = await J(admin, "/api/settings/wording/certificate");
assert.equal(w.isDefault, true); assert.match(w.text, /# Purpose of termite management systems/);
assert.equal((await J(admin, "/api/settings/wording/certificate", "PUT", { text: "   " })).__status, 400);
assert.equal((await J(admin, "/api/settings/wording/certificate", "PUT", { text: w.text + "\n\n- Keep gardens below the treated zone." })).__status, 200);
w = await J(admin, "/api/settings/wording/certificate"); assert.equal(w.isDefault, false);
console.log("✓ wording editable (office only)");

// ---- a plan to fill from
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const plan = await J(tech, "/api/plans", "POST", { customerId: cust.id, stage: "treated" });
const pdata = { chains: [{ id: "c1", closed: true, pts: [{ x: 0, y: 8 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }] }],
  treats: [0, 1, 2, 3].map((i) => ({ id: "t" + i, chain: "c1", seg: i, side: "ext", method: "trench", product: "tp_termidor" })).concat([{ id: "r1", chain: "c1", seg: 1, side: "ext", method: "retic", product: "tp_termx", loop: 1 }]),
  piers: [], marks: [{ id: "f1", kind: "fill", x: -1, y: -1, label: "FP1", loop: 1, litres: 25 }, { id: "x1", kind: "pen", x: 5, y: 0, label: "X1", treat: "collar", product: "tp_homeguard", dia: 100, count: 2 }], areas: [] };
await J(tech, "/api/plans/" + plan.id, "PUT", { data: pdata, rev: 1 });
const planNo = (await J(tech, "/api/plans/" + plan.id)).plan.number;

// ---- certificate draft: prefill company + installer
let j = await J(tech, "/api/submissions", "POST", { templateKey: "termite-installation-certificate", ghlContactId: "c_jasmin" });
const sub = j.submission;
assert.equal(sub.data.installCompany, "Booma Pest Control"); assert.equal(sub.data.installers, "Sam Nguyen"); assert.equal(sub.data.companyEmail, "info@boomapests.com.au");
const img = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 120, g: 90, b: 60 } } }).jpeg().toBuffer();
const up = async (field) => (await (await call(tech, `/api/submissions/${sub.id}/attachments?field=${field}`, "POST", img, { "Content-Type": "image/jpeg" })).json()).attachment.id;
const sig = await up("authSignature"), notice = await up("noticePhotos"), doc = await up("documents");
const base = { ...sub.data, planId: plan.id, planNumber: planNo, systemIntegration: "An integrated system",
  systemTypes: ["Chemically Treated Soil Termite Management System", "A Chemical Reticulation Termite Management System", "Physical Termite Management System"],
  chemProduct: ["Termidor HE"], chemServiceLife: "[service life from label]", chemLocations: ["External Perimeter"], chemLinealMetres: 36, chemVolume: 360,
  reticSystem: "TermX reticulation", reticLocations: ["External Perimeter"], reticServiceLife: "[TX life]", reticReplenish: "[TX interval]", reticMaxPressure: "[TX pressure]",
  fillPoints: [{ fillPoint: "FP1", runLength: 10, volume: 25 }], reticTotalVolume: 25,
  physSystem: ["HomeGuard"], physMethods: ["Collars to all slab penetrations"], physLocations: ["Slab Pipe Penetrations"],
  slabIntegrated: "Yes", slabType: "Infill Slab", slabPenetrations: 2, suspended: "No",
  products: [{ productId: "prd_goliath_gel", area: ["External perimeter"], rate: "[label rate]", totalApplied: 360, unit: "L", batch: "B12345" }],
  noticeLocation: ["The meter box", "Other"], noticeOther: "Laundry cupboard", noticePhotos: [{ id: notice }],
  sitePlanMode: "Use the termite plan drawing", documents: [{ id: doc }], responsiblePerson: "Michael Johnson", responsibleLicence: "PMT14286925",
  authSignature: { id: sig }, issueDate: "2026-11-28", emailReportTo: "builder@example.com, not-an-email, agent@example.com" };

// required details are checked
let r = await call(tech, `/api/submissions/${sub.id}/submit`, "POST", { data: { ...base, noticeOther: "", fillPoints: [{ runLength: 3 }], physSystem: [] } });
j = await r.json(); assert.equal(r.status, 422);
for (const p of ["noticeOther", "fillPoints.0.fillPoint", "physSystem"]) assert.ok(j.errors.some((e) => e.path === p), p);
// hidden systems aren't required (bait not ticked)
assert.ok(!j.errors.some((e) => e.path === "baitSystem"));
console.log("✓ checks: Other notice location, fill point #, physical system; bait not required unless ticked");

outbound.length = 0; ctx.pending = [];
r = await call(tech, `/api/submissions/${sub.id}/submit`, "POST", { data: base });
j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
assert.equal(j.submission.report_number, "TMC-000001");
await Promise.all(ctx.pending);
// copies to the extra addresses, with the PDF
const copies = outbound.filter((o) => o.url.endsWith("/conversations/messages") && o.body.type === "Email").map((o) => o.body);
assert.equal(copies.length, 2, "two valid extra addresses"); if (!copies[0].subject) console.log(JSON.stringify(copies[0]).slice(0, 400)); assert.match(copies[0].subject, /Certificate of Installation TMC-000001/); assert.match(copies[0].attachments[0], /TMC-000001\.pdf$/);
assert.ok(outbound.some((o) => o.url.endsWith("/contacts/upsert") && o.body.email === "builder@example.com" && o.body.tags.includes("booma-report-copy")));
// chemical register
const reg = env.DB.raw.prepare("SELECT * FROM chemical_applications WHERE submission_id = ?").all(sub.id);
assert.equal(reg.length, 1); assert.equal(reg[0].total_applied, 360); assert.equal(reg[0].applied_on, sub.data.serviceDate);
console.log("✓ submitted TMC-000001 · copies emailed to 2 addresses · chemical register entry");

// the certificate
const page = await (await call(tech, `/reports/${sub.id}`)).text();
writeFileSync("out/u52-certificate.html", page);
for (const s of ["Certificate of Installation", "Termite Management System – Existing Structures (AS 3660.2)", "Installation completed", planNo, "An integrated system",
  "Chemically Treated Soil Termite Management System", "Termidor HE", "[service life from label]", "FP1", "HomeGuard", "Collars to all slab penetrations", "Infill Slab",
  "Laundry cupboard", "Diagram showing the location of the termite management system", "TX 10.00 m", "Purpose of termite management systems", "Keep gardens below the treated zone",
  "Michael Johnson", "PMT14286925", "B12345", "We confirm that this document certifies"]) assert.ok(page.includes(s), "certificate shows " + s);
assert.ok(!page.includes("Relevant documents"), "documents are kept on file, not printed");
assert.ok(!page.includes(plan.id), "internal plan id not printed");
assert.ok(!/Baiting &amp; monitoring system details/.test(page), "sections for systems not installed are left out");
console.log("✓ certificate: all sections, plan drawing + legend, edited wording, documents not printed");

// wording frozen at issue
await J(admin, "/api/settings/wording/certificate", "PUT", { reset: true });
const again = await (await call(tech, `/reports/${sub.id}`)).text();
assert.ok(again.includes("Keep gardens below the treated zone"), "issued certificate keeps its wording");
// the plan drawing is frozen too
await J(tech, "/api/plans/" + plan.id, "PUT", { data: { ...pdata, treats: [] }, rev: 2 });
assert.ok((await (await call(tech, `/reports/${sub.id}`)).text()).includes("TX 10.00 m"), "issued certificate keeps its plan drawing");
console.log("✓ wording and plan drawing frozen at issue");
console.log("\nAll update 52 checks passed.");
