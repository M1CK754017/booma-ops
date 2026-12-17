// Update 96: termite observations regrouped – area groups, "caused by" choices, access defaults per group, bridging summary.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", BUSINESS_NAME: "Booma Pest Control" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");

// ---- the new list ----
const lib = await J(tech, "/api/condition-library");
assert.equal(lib.items.length, 35, "35 observations in use");
assert.deepEqual(lib.categories, ["Moisture and drainage", "Subfloor ventilation", "Bridging and breaching", "Timber in contact with soil or damp", "Other conditions", "Termite management system", "Timber damage (not termites)"]);
assert.equal(lib.groups.length, 13);
const byGroup = (g) => lib.items.filter((i) => i.areaGroups.includes(g));
assert.ok(byGroup("Kitchen").every((i) => !/\broof\b|fence|slab edge|weep/i.test(i.condition)), "nothing about roofs, fences, slab edges or weep holes in the kitchen");
assert.deepEqual(byGroup("Fences").map((i) => i.id).sort(), ["OBS-B06", "OBS-D01", "OBS-O03", "OBS-T02", "OBS-T03"]);
const counts = Object.fromEntries(lib.groups.map((g) => [g, byGroup(g).length]));
assert.ok(Object.entries(counts).every(([g, n]) => n >= 3 && (n <= 12 || g === "Outside walls")), JSON.stringify(counts));
const weep = lib.items.find((i) => i.id === "OBS-B02");
assert.deepEqual(weep.choices.slice(0, 3), ["soil", "mulch", "paving"]);
assert.match(weep.finding, /\{choices\}/);
const all = await J(admin, "/api/condition-library?all=1");
assert.equal(all.items.length, 216, "the 181 old observations are kept (hidden) for old reports");
console.log("✓ 35 observations under 7 headings, 13 groups (counts " + JSON.stringify(counts) + "); 181 old ones hidden, not deleted");

// ---- the report form gets each area's group and the access defaults per group ----
const tpl = (await J(tech, "/api/forms/templates/termite-inspection-report")).template;
const areasF = tpl.sections.find((s) => s.id === "areas").fields[0];
const areaF = areasF.fields.find((f) => f.key === "area"), reasonsF = areasF.fields.find((f) => f.key === "accessReasons");
const grp = (a) => areaF.optionGroups.find((o) => o.value === a)?.obsGroup;
assert.deepEqual(["Kitchen", "Ensuite", "Bedroom 2", "Roof void – main", "Fences – rear", "Rear of house"].map(grp), ["Kitchen", "Wet areas", "Living & bedrooms", "Roof void", "Fences", "Outside walls"]);
const dft = reasonsF.defaultTickedFor;
assert.deepEqual(dft["Living & bedrooms"].sort(), ["Fixed building linings (walls and ceilings)", "Furniture and stored items", "Wall and floor coverings"]);
assert.deepEqual(dft.Kitchen.sort(), ["Built-in cabinetry", "Fixed building linings (walls and ceilings)", "Fixed fittings (baths, shower bases, appliances)", "Furniture and stored items", "Wall and floor coverings"]);
assert.deepEqual(dft["Wet areas"].sort(), dft.Kitchen.sort());
assert.deepEqual(dft["Roof void"].sort(), ["Ducting and services", "Insulation in roof void", "Low clearance / small crawl space"]);
assert.ok(!dft["Outside walls"] && !dft.Fences, "outside areas start Accessible");
assert.ok(reasonsF.options.includes("Built-in wardrobes") && reasonsF.options.includes("Stored goods in roof void") && !reasonsF.options.includes("Fixed ceiling/wall linings"));
console.log("✓ each area carries its group; access reasons start ticked per group (kitchen/wet areas add cabinetry + fixed fittings; roof void insulation, ducting, low clearance)");

// ---- a report with "caused by" choices, and the bridging summary ----
const sub = (await J(tech, "/api/submissions", "POST", { templateKey: "termite-inspection-report", ghlContactId: "c_jasmin" })).submission;
const d = (await J(tech, `/api/submissions/${sub.id}`)).submission.data;
const barrier = lib.items.find((i) => i.id === "OBS-B04");
d.areas = [{ area: "Rear of house", zone: "External", access: "Accessible", concern: "Action required", findings: ["No visible evidence of termites"], conditionItems: [
  { id: weep.id, category: weep.category, condition: weep.condition, choices: ["mulch", "paving"], finding: "Weep holes at rear of house were obstructed by mulch and paving. Covered weep holes allow hidden termite entry into the wall cavity.", recommendation: weep.recommendation, priority: "Action required", kind: "conducive" },
  { id: barrier.id, category: barrier.category, condition: barrier.condition, choices: ["Bridged: soil or landscaping built up over the barrier"], finding: "The physical termite barrier at rear of house was compromised: bridged – soil or landscaping built up over the barrier.", recommendation: barrier.recommendation, priority: "Action required", kind: "conducive" }
] }];
let r = await J(tech, `/api/submissions/${sub.id}`, "PUT", { data: d });
assert.equal(r.__status, 200, JSON.stringify(r).slice(0, 300));
// an unfinished one is refused at submit
const bad = JSON.parse(JSON.stringify(d)); bad.areas[0].conditionItems[0].finding = "Weep holes at rear of house were obstructed by [tap what caused it].";
bad.areas[0].conditionItems[0].choices = "mulch";
r = await J(tech, `/api/submissions/${sub.id}/submit`, "POST", { data: bad });
assert.equal(r.__status, 422);
assert.ok(r.errors.some((e) => /tap what caused it/.test(e.message)) && r.errors.some((e) => /"caused by" choices are invalid/.test(e.message)), JSON.stringify(r.errors).slice(0, 400));
const html = await (await worker.fetch(new Request(`https://t/reports/${sub.id}`, { headers: { Cookie: tech } }), env, ctx)).text();
assert.match(html, /Was bridging or breaching of a termite barrier or inspection zone found\?/);
assert.match(html, /Weep holes obstructed – Rear of house; Physical barrier bridged or breached – Rear of house/);
assert.match(html, /<h3 class="cond-cat">Bridging and breaching<\/h3>/);
assert.match(html, /obstructed by mulch and paving/);
console.log("✓ choices save with the observation; '[tap what caused it]' is refused; the summary lists bridging/breaching and the report groups by heading");

// ---- Settings: edit an observation's groups and choices; rename a group ----
r = await J(admin, "/api/condition-library/OBS-B02", "PUT", { choices: ["soil", "mulch", "paving", "render", "plants", "debris", "less clearance than required", "pot plants"], areaGroups: ["Outside walls", "Garage"] });
assert.equal(r.__status, 200); assert.equal(r.item.choices.at(-1), "pot plants"); assert.deepEqual(r.item.areaGroups, ["Outside walls", "Garage"]);
r = await J(admin, "/api/condition-library", "POST", { category: "Bridging and breaching", condition: "Termite mesh at pipe disturbed", finding: "Mesh at [LOCATION] was disturbed ({choices}).", recommendation: "Have it repaired.", priority: "Action required", kind: "conducive", areaGroups: ["Wet areas"], choices: ["shower waste", " ", "floor waste"] });
assert.equal(r.__status, 201); assert.deepEqual(r.item.choices, ["shower waste", "floor waste"]); assert.deepEqual(r.item.zones, ["External"]);
assert.equal((await J(tech, "/api/condition-library/OBS-B02", "PUT", { choices: [] })).__status, 403);
const groups = await J(admin, "/api/settings/lists/termite_obs_groups");
const wet = groups.items.find((i) => i.value === "Wet areas");
r = await J(admin, `/api/settings/lists/item/${wet.id}`, "PUT", { value: "Bathrooms & laundry", sort_order: wet.sort_order, active: true });
assert.equal(r.__status, 200);
assert.equal(env.DB.raw.prepare("SELECT obs_group FROM option_lists WHERE list_key = 'termite_areas' AND value = 'Laundry'").get().obs_group, "Bathrooms & laundry");
assert.match(env.DB.raw.prepare("SELECT default_for FROM option_lists WHERE value = 'Built-in cabinetry'").get().default_for, /Bathrooms & laundry/);
assert.ok((await J(tech, "/api/condition-library")).items.find((i) => i.id === "OBS-M02").areaGroups.includes("Bathrooms & laundry"));
console.log("✓ Settings: choices and groups edited and added; renaming a group carries its areas, access defaults and observations");

// ---- Lists: area group and access defaults editable ----
const areasList = await J(admin, "/api/settings/lists/termite_areas");
assert.ok(areasList.info.obsGroups.includes("Kitchen"));
const pantry = areasList.items.find((i) => i.value === "Pantry");
assert.equal(pantry.obs_group, "Kitchen");
r = await J(admin, `/api/settings/lists/item/${pantry.id}`, "PUT", { value: "Pantry", group_name: "Internal", sort_order: pantry.sort_order, active: true, obs_group: "Living & bedrooms" });
assert.equal(env.DB.raw.prepare("SELECT obs_group FROM option_lists WHERE id = ?").get(pantry.id).obs_group, "Living & bedrooms");
const reasons = await J(admin, "/api/settings/lists/termite_access_reasons");
const wardrobes = reasons.items.find((i) => i.value === "Built-in wardrobes");
assert.deepEqual(wardrobes.default_for, []);
r = await J(admin, `/api/settings/lists/item/${wardrobes.id}`, "PUT", { value: "Built-in wardrobes", sort_order: wardrobes.sort_order, active: true, default_for: ["Living & bedrooms"] });
const tpl2 = (await J(tech, "/api/forms/templates/termite-inspection-report")).template;
assert.ok(tpl2.sections.find((s) => s.id === "areas").fields[0].fields.find((f) => f.key === "accessReasons").defaultTickedFor["Living & bedrooms"].includes("Built-in wardrobes"));
r = await J(admin, `/api/settings/lists/item/${wardrobes.id}`, "PUT", { value: "Built-in wardrobes", sort_order: wardrobes.sort_order, active: true });
assert.deepEqual((await J(admin, "/api/settings/lists/termite_access_reasons")).items.find((i) => i.id === wardrobes.id).default_for, ["Living & bedrooms"], "leaving default_for out keeps it");
console.log("✓ Settings › Lists: each area's group and each reason's 'starts ticked for' groups are editable");
console.log("\nAll update 96 checks passed.");
