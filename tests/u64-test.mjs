// Update 64: observations written for specific areas.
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

const lib = await J(tech, "/api/condition-library?all=1"); lib.items = lib.items.filter((i) => !i.id.startsWith("OBS-")); // update 96 hid these (kept for old reports)
const area = lib.items.filter((i) => i.areas.length);
assert.equal(area.length, 57, "57 area-specific observations");
assert.equal(lib.items.filter((i) => !i.areas.length).length, 124, "the 124 general ones are unchanged");
const forArea = (a) => area.filter((i) => i.areas.includes(a)).map((i) => i.condition);
assert.deepEqual(forArea("Kitchen").sort(), ["Leaking sink waste or trap", "Dishwasher or fridge water connection leak", "Failed benchtop or splashback seal", "Swollen kitchen cabinet base",
  "Kitchen kickboards and cabinetry conceal wall base", "Elevated moisture in wall beside wet area"].sort());
assert.ok(forArea("Kitchen").every((c) => !/slab|fence/i.test(c)), "nothing about slabs or fences for the kitchen");
assert.deepEqual(forArea("Fences – rear").sort(), ["Timber fence posts in soil", "Fence palings in contact with soil", "Soil or garden beds built up against fence", "Decayed fence posts or rails", "Timber sleepers along fence line"].sort());
const areaNames = new Set(env.DB.raw.prepare("SELECT value FROM option_lists WHERE list_key = 'termite_areas'").all().map((r) => r.value));
assert.ok(area.every((i) => i.areas.every((a) => areaNames.has(a))), "every area named exists in the termite areas list");
const listed = new Set(area.flatMap((i) => i.areas));
assert.equal([...areaNames].filter((a) => !listed.has(a)).length, 4, "every area except roof void/subfloor (2 each) has its own");
const k = area.find((i) => i.condition === "Leaking sink waste or trap");
assert.deepEqual([k.zones, k.priority, k.kind, k.category], [["Internal"], "Action required", "conducive", "Moisture and drainage"]);
assert.match(k.finding, /\[LOCATION\]/);
assert.deepEqual(area.find((i) => i.condition === "Cracked garage slab").zones, ["External", "Internal"]);
console.log("✓ 57 area observations loaded (Kitchen 6, rear fence 5, all areas real), general list unchanged");

// Settings: change and create with areas
let r = await J(admin, `/api/condition-library/${k.id}`, "PUT", { areas: ["Kitchen", "Laundry"] });
assert.deepEqual(r.item.areas, ["Kitchen", "Laundry"]); assert.equal(r.item.finding, k.finding, "other fields kept");
r = await J(admin, `/api/condition-library/${k.id}`, "PUT", { areas: [] });
assert.deepEqual(r.item.areas, [], "can be made general");
r = await J(admin, "/api/condition-library", "POST", { category: "Moisture and drainage", condition: "Rangehood duct leak", finding: "Water at the rangehood duct at [LOCATION].", recommendation: "Repair.", priority: "Monitor", kind: "conducive", zones: ["Internal"], areas: ["Kitchen", " Kitchen ", ""] });
assert.equal(r.__status, 201); assert.deepEqual(r.item.areas, ["Kitchen"]);
assert.equal((await J(tech, `/api/condition-library/${k.id}`, "PUT", { areas: ["Kitchen"] })).__status, 403);
console.log("✓ Settings › Termite comments: areas saved, cleared (general again) and set on new comments; technicians can't change them");

// a termite report accepts an area observation
const sub = (await J(tech, "/api/submissions", "POST", { templateKey: "termite-inspection-report", ghlContactId: "c_jasmin" })).submission;
const fence = area.find((i) => i.condition === "Timber fence posts in soil");
const d = (await J(tech, `/api/submissions/${sub.id}`)).submission.data;
d.areas = [{ area: "Fences – rear", zone: "External", access: "Accessible", concern: "Monitor", conditionItems: [{ id: fence.id, category: fence.category, condition: fence.condition, finding: fence.finding.replace("[LOCATION]", "fences – rear"), recommendation: fence.recommendation, priority: "Monitor", kind: "conducive" }] }];
r = await J(tech, `/api/submissions/${sub.id}`, "PUT", { data: d });
assert.equal(r.__status, 200, JSON.stringify(r).slice(0, 300));
const html = await (await worker.fetch(new Request(`https://t/reports/${sub.id}`, { headers: { Cookie: tech } }), env, ctx)).text();
assert.match(html, /Timber fence posts at fences – rear were set directly in soil/);
console.log("✓ an area observation saves on a termite report and prints with its location");
console.log("\nAll update 64 checks passed.");
