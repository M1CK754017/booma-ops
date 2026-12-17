import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const { renderReport } = await import(new URL("../src/forms/report.js", import.meta.url).pathname).catch(() => ({}));
const env = { TWO_FACTOR_OFF: "1", DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,licence_numbers) VALUES (?,?,?,?,?,?)").run(id, email, name, role, pw, "PMT1");
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");

// library loaded from Booma's file
env.DB.raw.prepare("UPDATE condition_library SET active = CASE WHEN id LIKE 'OBS-%' THEN 0 ELSE 1 END").run(); // update 96 hid this list; these checks are for the pre-96 list
let lib = await J(tech, "/api/condition-library");
lib.items = lib.items.filter((c) => !(c.areas || []).length); assert.equal(lib.items.length, 124); assert.equal(lib.categories.length, 12); assert.equal(lib.categories[1], "Soil levels and slab edges");
const slab = lib.items.filter((i) => i.category === "Soil levels and slab edges" || i.alsoIn.includes("Soil levels and slab edges"));
console.log("  slab edge picker shows", slab.length, "conditions:", slab.slice(0, 4).map((i) => i.condition).join(", "), "…");
assert.ok(slab.some((i) => i.id === "VEG-004") && slab.some((i) => i.id === "SLB-005"));
const counts = (k) => lib.items.filter((i) => i[k[0]] === k[1]).length;
assert.deepEqual([counts(["priority", "Action required"]), counts(["priority", "Monitor"]), counts(["kind", "limitation"]), counts(["kind", "deterioration"])], [82, 42, 8, 8]);
const mulch = lib.items.find((i) => i.id === "SLB-005"); assert.equal(mulch.priority, "Monitor");
const soil = lib.items.find((i) => i.id === "SLB-001"); assert.match(soil.finding, /\[LOCATION\]/);
console.log("✓ 124 comments in 12 categories; High/Assessment → Action required (82), Moderate/Low → Monitor (42); 8 limitations, 8 deterioration");

// a termite report with library conditions
const sub = (await J(tech, "/api/submissions", "POST", { templateKey: "termite-inspection-report" })).submission;
const item = (it, area, pri, extra = {}) => ({ id: it.id, category: it.category, condition: it.condition, finding: it.finding.replace(/\[LOCATION\]/g, area), recommendation: it.recommendation, priority: pri || it.priority, kind: it.kind, ...extra });
const lim = lib.items.find((i) => i.id === "LIM-005"), dec = lib.items.find((i) => i.id === "DEC-003"), leak = lib.items.find((i) => i.id === "MOI-001");
const areas = [
  { area: "Front garden bed", access: "Accessible", concern: "Action required", findings: ["No visible evidence of termites"], conditionItems: [item(soil, "front garden bed"), item(mulch, "front garden bed")] },
  { area: "Bedroom 2", access: "Hindered (temporary obstruction)", accessReasons: ["Furniture"], concern: "Monitor", findings: ["No visible evidence of termites"], conditionItems: [item(lim, "bedroom 2")] },
  { area: "Eaves", access: "Accessible", concern: "Monitor", findings: ["No visible evidence of termites"], conditionItems: [item(dec, "eaves"), item(leak, "rear tap", "Monitor")] }];
// [LOCATION] left in → refused at submit
const draftBad = { ...sub.data, areas: [{ ...areas[0], conditionItems: [{ ...item(soil, "x"), finding: soil.finding }] }] };
let r = await J(tech, `/api/submissions/${sub.id}/submit`, "POST", { data: draftBad });
assert.equal(r.__status, 422); assert.ok(JSON.stringify(r).includes("replace [LOCATION]"), JSON.stringify(r).slice(0, 300));
r = await J(tech, `/api/submissions/${sub.id}/submit`, "POST", { data: { ...draftBad, areas: [{ ...areas[0], conditionItems: [{ ...item(soil, "x"), priority: "Critical" }] }] } });
assert.ok(JSON.stringify(r).includes("choose Monitor or Action required"));
console.log("✓ submitting with [LOCATION] still in, or an unknown priority, is refused with a clear message");
// full valid submit (fill the rest from a filled template answer set if available)
const errs = (await J(tech, `/api/submissions/${sub.id}/submit`, "POST", { data: { ...sub.data, areas } }));
const condErrs = JSON.stringify(errs).match(/conditionItems[^"]*/g) || [];
assert.deepEqual(condErrs, [], "no errors on the condition items");
console.log("  (other required report fields left empty in this test:", (errs.errors || []).length, "errors, none about conditions)");
// render the report from the saved answers
await J(tech, `/api/submissions/${sub.id}`, "PUT", { data: { ...sub.data, areas } });
const page = await worker.fetch(new Request(`https://t/reports/${sub.id}`, { headers: { Cookie: tech } }), env, ctx);
const html = await page.text();
assert.equal(page.status, 200);
const cond = html.slice(html.lastIndexOf("Conducive conditions to termite attack"), html.indexOf("Site assessment") > 0 ? html.lastIndexOf("Site assessment") : undefined);
assert.match(cond, /<h3 class="cond-cat">Soil levels and slab edges<\/h3>/);
assert.match(cond, /Elevated soil against wall<\/span> <span class="badge red"><svg[^>]*>.*?<\/svg>Action required<\/span>/);
assert.match(cond, /Soil was observed built up against the external wall at front garden bed\./);
assert.match(cond, /Found at:<\/span> Front garden bed/);
assert.match(cond, /<h3 class="cond-cat">Timber deterioration<\/h3>/);
assert.match(cond, /Leaking external tap<\/span> <span class="badge amber">Monitor<\/span>/, "technician changed priority to Monitor");
assert.ok(cond.indexOf("Elevated soil") < cond.indexOf("Mulch above slab edge"), "action required first in category");
assert.doesNotMatch(cond, /Furniture obstructing inspection/, "limitation not in conducive conditions");
const acc = html.slice(html.indexOf("Areas we were unable to inspect"), html.lastIndexOf("Conducive conditions to termite attack"));
assert.match(acc, /Inspection limitations recorded/); assert.match(acc, /Furniture obstructing inspection/);
assert.match(html, /Conducive conditions found<\/span><span class="badge grey">4<\/span>.*?1 action required/s);
assert.match(html, /<span class="k">Observations<\/span><span class="v"><div class="obs-line"><span>Elevated soil against wall/);
console.log("✓ report: grouped by category (Soil levels and slab edges, Moisture…, Timber deterioration), urgent first, area filled in, badges; limitation under 'unable to inspect'; summary 4 conditions · 1 action required");

// settings editor (admin/office only)
assert.equal((await J(tech, "/api/condition-library/SLB-005", "PUT", { priority: "Action required" })).__status, 403);
r = await J(admin, "/api/condition-library/SLB-005", "PUT", { recommendation: "Remove or lower mulch to keep a visible inspection zone of at least 75 mm (AS 3660).", alsoIn: ["Weep holes and inspection zones"] });
assert.match(r.item.recommendation, /75 mm/); assert.deepEqual(r.item.alsoIn, ["Weep holes and inspection zones"]);
r = await J(admin, "/api/condition-library", "POST", { category: "Soil levels and slab edges", condition: "Pavers stacked on slab edge", finding: "Pavers were stacked against the slab edge at [LOCATION].", recommendation: "Move the pavers away from the building.", priority: "Monitor", kind: "conducive" });
assert.equal(r.__status, 201); assert.equal(r.item.id, "SOI-001");
r = await J(admin, "/api/condition-library", "POST", { category: "Pool area", condition: "Timber pool deck on soil", finding: "x", recommendation: "y", priority: "Monitor" });
assert.equal(r.item.categoryOrder, 13, "new category goes last");
await J(admin, "/api/condition-library/SLB-012", "PUT", { active: false });
lib = await J(tech, "/api/condition-library"); assert.equal(lib.items.length, 125 + 57); assert.ok(!lib.items.some((i) => i.id === "SLB-012"));
assert.equal((await J(admin, "/api/condition-library?all=1")).items.length, 126 + 57 + 35); // + the 35 update-96 observations
assert.equal((await J(admin, "/api/condition-library/SLB-001", "PUT", { priority: "Critical" })).__status, 400);
console.log("✓ Settings: edit wording (e.g. add the 75 mm zone), add comments and categories, hide one from new reports; technicians can't edit");
console.log("UPDATE 33 TESTS PASSED");
