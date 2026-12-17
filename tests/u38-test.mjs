import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const { termiteAccess } = await import(new URL("../src/forms/auto-sections.js", import.meta.url).pathname);
const env = { TWO_FACTOR_OFF: "1", DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", BUSINESS_NAME: "Booma Pest Control" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json(); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");

const areas = env.DB.raw.prepare("SELECT value, group_name FROM option_lists WHERE list_key = 'termite_areas'").all();
const z = Object.fromEntries(areas.map((a) => [a.value, a.group_name]));
assert.equal(z["Kitchen"], "Internal"); assert.equal(z["Front of house"], "External"); assert.equal(z["Roof void – main"], "Roof void"); assert.equal(z["Subfloor – main"], "Subfloor");
assert.ok(areas.every((a) => ["External", "Internal", "Roof void", "Subfloor"].includes(a.group_name)), "every area has a type");
const t = await J(tech, "/api/forms/templates/termite-inspection-report");
const areaField = t.template.sections.find((s) => s.id === "areas").fields[0];
assert.deepEqual(areaField.fields.map((f) => f.key).slice(0, 7), ["area", "zone", "photos", "access", "accessReasons", "conditionItems", "observations"]);
assert.equal(areaField.fields.find((f) => f.key === "conditionItems").label, "Observations");
assert.ok(areaField.fields[0].optionGroups.find((o) => o.value === "Kitchen").group === "Internal");
console.log("✓ " + areas.length + " areas typed: " + ["External", "Internal", "Roof void", "Subfloor"].map((k) => k + " " + areas.filter((a) => a.group_name === k).length).join(", ") + "; form order area → type → photos → access → observations");

env.DB.raw.prepare("UPDATE condition_library SET active = CASE WHEN id LIKE 'OBS-%' THEN 0 ELSE 1 END").run(); // update 96 hid this list; these checks are for the pre-96 list
const lib = (await J(tech, "/api/condition-library")).items;
const forZ = (k) => lib.filter((i) => i.zones.includes(k));
const names = (k) => forZ(k).map((i) => i.condition);
assert.ok(names("Internal").includes("Leaking water supply pipe") && names("Internal").includes("Moisture damaged skirting") && !names("Internal").includes("Leaking external tap"));
assert.ok(names("External").includes("Leaking external tap") && !names("External").includes("Moisture damaged skirting"));
assert.ok(names("Subfloor").includes("Inadequate subfloor ventilation") && names("Roof void").includes("Roof condensation"));
assert.ok(lib.every((i) => i.zones.length), "every observation has at least one type");
console.log("✓ observations by type: " + ["External", "Internal", "Roof void", "Subfloor"].map((k) => k + " " + forZ(k).length).join(", ") + "\n  Internal: " + names("Internal").join(", "));
// editing the types
let r = await J(admin, "/api/condition-library/MOI-001", "PUT", { zones: ["External", "Internal"] }); assert.equal(r.__status, 200);
assert.deepEqual((await J(tech, "/api/condition-library")).items.find((i) => i.id === "MOI-001").zones, ["External", "Internal"]);
r = await J(admin, "/api/condition-library/MOI-001", "PUT", { zones: [] }); assert.equal(r.__status, 400);
r = await J(admin, "/api/condition-library/MOI-001", "PUT", { zones: ["External"] });
console.log("✓ area types editable in Settings (at least one required)");

// report: grouped access table with a furnished/occupied lead-in
const html = termiteAccess({ furnished: "Fully furnished", occupied: "Occupied", areas: [
  { area: "Kitchen", access: "Hindered (temporary obstruction)", accessReasons: ["Wall and floor coverings", "Furniture and stored items"] },
  { area: "Bedroom 1 (main)", access: "Hindered (temporary obstruction)", accessReasons: ["Wall and floor coverings", "Furniture and stored items"] },
  { area: "Laundry", access: "Restricted (permanent / locked)", accessReasons: ["Built-in cabinetry"] },
  { area: "Front of house", access: "Accessible" }] });
assert.match(html, /occupied and fully furnished/); assert.equal((html.match(/<tr><td>/g) || []).length, 2);
assert.match(html, /Kitchen, Bedroom 1 \(main\)/);
console.log("✓ report access section: furnished/occupied sentence; rooms with the same reasons share one row");
console.log("UPDATE 38 TESTS PASSED");
