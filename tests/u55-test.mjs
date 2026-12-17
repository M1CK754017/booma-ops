import { need as __need } from "./need.mjs";
// Update 54: Active Termite Treatment & Service Report – one-off and program visits, stations, plan, terms, planned next visit.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
const sharp = __need("sharp");
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_EMAIL: "info@boomapests.com.au", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil(p) { ctx.pending.push(p); }, pending: [] };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = async (c, path, method = "GET", body, raw) => worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body && !raw ? { "Content-Type": "application/json" } : {}), ...(raw || {}) }, body: raw ? body : body ? JSON.stringify(body) : undefined }), env, ctx);
const J = async (c, path, method, body) => { const r = await call(c, path, method, body); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const T = "active-termite-service-report";

// ---- template
const tl = await J(tech, "/api/forms/templates");
assert.ok(tl.templates.some((t) => t.key === T && t.shortTitle === "Active Termite Report"));
const tpl = (await J(tech, "/api/forms/templates/" + T)).template;
assert.ok(tpl.terms.some((b) => b.type === "h" && /Baiting and monitoring programs/.test(b.text)), "termite terms, not the general pest IPM wording");
assert.ok(!JSON.stringify(tpl.terms).includes("This treatment has no effect on termites"));
assert.ok(JSON.stringify(tpl.terms).includes("General payment terms"));
const fld = (k) => tpl.sections.flatMap((s) => s.fields || []).find((f) => f.key === k);
assert.deepEqual(fld("treatmentMethods").options, ["Baiting & monitoring", "Dusting", "Foam / direct injection", "Soil / perimeter treatment"]);
console.log("✓ template + termite-specific terms");

// ---- wording editable, used by the form
assert.equal((await J(tech, "/api/settings/wording/activetermite")).__status, 403);
let w = await J(admin, "/api/settings/wording/activetermite");
assert.equal(w.isDefault, true); assert.match(w.text, /# What this treatment does/);
await J(admin, "/api/settings/wording/activetermite", "PUT", { text: w.text + "\n\n- Stations remain in place for 12 months." });
assert.ok(JSON.stringify((await J(tech, "/api/forms/templates/" + T)).template.terms).includes("Stations remain in place for 12 months."), "form shows the edited wording");
console.log("✓ Settings › Active termite wording");

// ---- visit 1 of a program
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const plan = await J(tech, "/api/plans", "POST", { customerId: cust.id });
await J(tech, "/api/plans/" + plan.id, "PUT", { rev: 1, data: { chains: [{ id: "c1", closed: true, pts: [{ x: 0, y: 6 }, { x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }] }], treats: [], piers: [], areas: [],
  marks: [{ id: "s1", kind: "station", x: -1, y: 1, label: "S1", text: "Side fence" }, { id: "s2", kind: "station", x: 9, y: 1, label: "S2" }, { id: "a1", kind: "live", x: 4, y: 6, label: "A1", text: "Laundry door frame" }] } });

const img = await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 120, g: 90, b: 60 } } }).jpeg().toBuffer();
const newDraft = async () => (await J(tech, "/api/submissions", "POST", { templateKey: T, ghlContactId: "c_jasmin" })).submission;
const s1 = await newDraft();
const up = async (sub, field) => (await (await call(tech, `/api/submissions/${sub.id}/attachments?field=${field}`, "POST", img, { "Content-Type": "image/jpeg" })).json()).attachment.id;
const prod = (await J(tech, "/api/products")).products[0].id;
const base = (sub, extra) => ({ ...sub.data, serviceDate: "2026-11-28", startTime: "08:00", finishTime: "09:30", serviceType: ["Initial treatment"], propertyType: ["Domestic"], buildingType: ["Lowset"],
  windDirection: "SE", windSpeed: 12, temperature: 26, liveTermites: "Yes", species: "Coptotermes acinaciformis", damageFound: "No",
  activityAreas: [{ location: "Laundry door frame", findings: ["Live termites", "Workings in timber"], level: "Moderate" }],
  treatmentMethods: ["Baiting & monitoring", "Dusting"], dustLocations: "Laundry door frame workings", dustPoints: 3,
  termiteStations: [{ number: "1", stationType: "In-ground", location: "Side fence", activity: "Live termites", baitEaten: "Under 25%", actions: ["Inspected", "Bait added"], baitAmount: "2 cartridges" },
    { number: "2", stationType: "Above-ground", location: "Laundry", activity: "No activity", actions: ["Station installed"] }],
  products: [{ productId: prod, area: ["Stations"], rate: "[label rate]", totalApplied: 2, unit: "each" }],
  spillKit: "Yes", msds: "Yes", ppeAvailable: "Yes", ppeUsed: ["Gloves"], firstAid: "Yes", safeToCommence: "Yes", technicianComments: "Live termites at the laundry. Stations installed.",
  planId: plan.id, planNumber: "", showPlan: "Yes", ...extra });

// required program answers are checked
let r = await call(tech, `/api/submissions/${s1.id}/submit`, "POST", { data: base(s1, { jobKind: "Management program (multiple visits)", visitNumber: 1, programOutcome: "Continue – termites still active" }) });
let j = await r.json(); assert.equal(r.status, 422); assert.ok(j.errors.some((x) => x.path === "nextVisitDate"), JSON.stringify(j.errors));
// one-off needs its follow-up answer
r = await call(tech, `/api/submissions/${s1.id}/submit`, "POST", { data: base(s1, { jobKind: "One-off treatment" }) });
j = await r.json(); assert.ok(j.errors.some((x) => x.path === "followUp"));

r = await call(tech, `/api/submissions/${s1.id}/submit`, "POST", { data: base(s1, { jobKind: "Management program (multiple visits)", visitNumber: 1, plannedVisits: 4, visitFrequency: "3 weeks",
  programOutcome: "Continue – termites still active", nextVisitDate: "2026-12-19", reportPhoto: [{ id: await up(s1, "reportPhoto") }] }) });
j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
await Promise.all(ctx.pending);
const sub1 = j.submission;
assert.match(sub1.report_number, /^ATR-000001$/);
assert.match(sub1.data.programNumber, /^BPC-TMP0001$/);
let progs = (await J(tech, "/api/termite-programs?customer=" + cust.id)).programs;
assert.equal(progs.length, 1); assert.equal(progs[0].status, "active"); assert.equal(progs[0].nextVisitOn, "2026-12-19"); assert.equal(progs[0].visits.length, 1); assert.equal(progs[0].planId, plan.id);
let pv = env.DB.raw.prepare("SELECT * FROM planned_visits WHERE customer_id = ?").all(cust.id);
assert.equal(pv.length, 1); assert.equal(pv[0].date, "2026-12-19"); assert.match(pv[0].title, /visit 2 of 4 – BPC-TMP0001/);
console.log("✓ visit 1: program BPC-TMP0001 started, next visit put on the schedule as a planned visit");

// chemical register gets the product
assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM chemical_applications WHERE submission_id = ?").get(sub1.id).n, 1);

// report
let html = await (await call(tech, "/reports/" + sub1.id)).text();
assert.match(html, /Active Termites/); assert.match(html, /BPC-TMP0001/); assert.match(html, /Visit 1 of about 4/);
assert.match(html, /live termites in 1/); assert.match(html, /Bait added: 2 cartridges/);
assert.match(html, /Termite Management Plan BPC-TP0001/); assert.match(html, /Stations remain in place for 12 months/);
assert.ok(!/This treatment has no effect on termites/.test(html));
console.log("✓ report: program box, stations (live termites, bait), plan drawing, edited terms");

// ---- visit 2: picks up the program, history printed, last stations copied
const s2 = await newDraft();
const ls = await J(tech, `/api/submissions/${s2.id}/last-stations?field=termiteStations`);
assert.deepEqual(ls.stations.map((x) => x.number), ["1", "2"]); assert.equal(ls.reportNumber, "ATR-000001");
assert.equal((await J(tech, `/api/submissions/${s2.id}/last-stations`)).stations.length, 0, "rodent station copy unaffected");
progs = (await J(tech, "/api/termite-programs?customer=" + cust.id + "&except=" + s2.id)).programs;
r = await call(tech, `/api/submissions/${s2.id}/submit`, "POST", { data: base(s2, { serviceDate: "2026-12-19", jobKind: "Management program (multiple visits)", programId: progs[0].id, visitNumber: 2, plannedVisits: 4,
  programOutcome: "Continue – no activity this visit", nextVisitDate: "2027-01-09", liveTermites: "No", serviceType: ["Follow-up visit"], treatmentMethods: ["Baiting & monitoring"], showPlan: "No" }) });
j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
pv = env.DB.raw.prepare("SELECT * FROM planned_visits WHERE customer_id = ? AND status = 'planned'").all(cust.id);
assert.equal(pv.length, 1, "one open next visit per program"); assert.equal(pv[0].date, "2027-01-09"); assert.match(pv[0].title, /visit 3 of 4/);
const snap2 = (await J(tech, "/api/submissions/" + j.submission.id)).submission.snapshot;
assert.equal(snap2.program.history.length, 1); assert.equal(snap2.program.history[0].reportNumber, "ATR-000001");
html = await (await call(tech, "/reports/" + j.submission.id)).text();
(await import("node:fs")).writeFileSync("out/u54-report.html", html);
assert.match(html, /ATR-000001/); assert.match(html, /This report/); assert.ok(!/Termite Management Plan BPC-TP0001/.test(html), "plan left off when not printed");
console.log("✓ visit 2: same program, earlier visit listed, stations copied from the last visit");

// ---- visit 3: activity ceased → program complete, planned visit cancelled
const s3 = await newDraft();
r = await call(tech, `/api/submissions/${s3.id}/submit`, "POST", { data: base(s3, { serviceDate: "2027-01-09", jobKind: "Management program (multiple visits)", programId: progs[0].id, visitNumber: 3,
  programOutcome: "Activity ceased – program complete", liveTermites: "No", treatmentMethods: ["Baiting & monitoring"], showPlan: "No" }) });
assert.equal(r.status, 200);
progs = (await J(tech, "/api/termite-programs?customer=" + cust.id)).programs;
assert.equal(progs[0].status, "complete"); assert.equal(progs[0].endedOn, "2027-01-09"); assert.equal(progs[0].visits.length, 3);
const third = env.DB.raw.prepare("SELECT status FROM planned_visits WHERE title LIKE '%visit 3%'").get();
assert.equal(third.status, "cancelled", "the next visit is cancelled when the program ends");
console.log("✓ visit 3: program complete, next planned visit cancelled");

// ---- one-off: no program, a stale programId is dropped
const s4 = await newDraft();
r = await call(tech, `/api/submissions/${s4.id}/submit`, "POST", { data: base(s4, { jobKind: "One-off treatment", followUp: "Follow-up inspection recommended", followUpDate: "2027-02-01", programId: progs[0].id, treatmentMethods: ["Foam / direct injection"], foamLocations: "Wall cavity, laundry", foamPoints: 6 }) });
j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
assert.equal(j.submission.data.programId, undefined);
assert.equal((await J(tech, "/api/termite-programs?customer=" + cust.id)).programs[0].visits.length, 3, "one-off not counted as a program visit");
html = await (await call(tech, "/reports/" + j.submission.id)).text();
assert.match(html, /One-off treatment/); assert.match(html, /Follow-up inspection recommended/); assert.match(html, /Wall cavity, laundry/);
console.log("✓ one-off treatment: no program, follow-up printed");

// another customer's program is refused
env.DB.raw.prepare("INSERT INTO customers (id, name, ghl_contact_id) VALUES ('cus_x', 'Other', 'c_x')").run();
env.DB.raw.prepare("INSERT INTO termite_programs (id, seq, number, customer_id) VALUES ('tmp_x', 99, 'BPC-TMP0099', 'cus_x')").run();
const s5 = await newDraft();
r = await call(tech, `/api/submissions/${s5.id}/submit`, "POST", { data: base(s5, { jobKind: "Management program (multiple visits)", programId: "tmp_x", visitNumber: 1, programOutcome: "Activity ceased – program complete" }) });
assert.equal(r.status, 400);
console.log("✓ another customer's program refused");
// a product's usual area from the pest reports ("Internal") isn't a termite choice: dropped, not "invalid choice"
{
  const s6 = await newDraft();
  const r6 = await call(tech, `/api/submissions/${s6.id}/submit`, "POST", { data: base(s6, { jobKind: "One-off treatment", followUp: "No follow-up needed",
    products: [{ productId: prod, area: ["Internal", "Active workings", "Subfloor"], rate: "[label rate]", totalApplied: 2, unit: "each" }] }) });
  const j6 = await r6.json(); assert.equal(r6.status, 200, JSON.stringify(j6));
  assert.deepEqual(j6.submission.data.products[0].area, ["Active workings", "Subfloor"]);
  const s7 = await newDraft();
  const r7 = await call(tech, `/api/submissions/${s7.id}/submit`, "POST", { data: base(s7, { jobKind: "One-off treatment", followUp: "No follow-up needed",
    products: [{ productId: prod, area: ["Internal"], rate: "x", totalApplied: 2, unit: "each" }] }) });
  const j7 = await r7.json(); assert.equal(r7.status, 422); assert.ok(j7.errors.some((x) => /Area applied to is required/.test(x.message)), JSON.stringify(j7.errors));
  console.log("✓ hidden 'usual area' from another report type no longer blocks submitting");
}
// update 54's PDF photo links still work in the merged forms.js
{
  const { createHmac } = await import("node:crypto");
  const att = env.DB.raw.prepare("SELECT id, submission_id FROM attachments LIMIT 1").get();
  const payload = `${att.submission_id}.${Date.now() + 600000}`;
  const tok = `img.${payload}.${createHmac("sha256", env.SESSION_SECRET).update("pdfimg:" + payload).digest("hex")}`;
  const ok = await worker.fetch(new Request(`https://t/r/${tok}/a/${att.id}`), env, ctx);
  assert.equal(ok.status, 200); assert.equal(ok.headers.get("Content-Type"), "image/jpeg");
  const bad = await worker.fetch(new Request(`https://t/r/${tok.slice(0, -2)}00/a/${att.id}`), env, ctx);
  assert.equal(bad.status, 404);
  console.log("✓ update 54 PDF photo links still work after the merge");
}
console.log("\nAll update 55 checks passed.");
