import { register as __reg } from "node:module"; __reg(new URL("./loader.mjs", import.meta.url).href); // update 122: cloudflare:sockets stand-in
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t" };
const pw = await hashPassword("password-123");
for (const [id, email, role] of [["u_admin", "admin@b.com", "admin"], ["u_tech", "tech@b.com", "technician"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, role, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = async (c, path, method = "GET", body) => worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx);
const admin = await login("admin@b.com"), tech = await login("tech@b.com");

// products
let r = await call(tech, "/api/settings/products"); assert.equal(r.status, 403);
r = await call(admin, "/api/settings/products", "POST", { name: "Advion Ant Gel", active_constituent: "Indoxacarb 0.5 g/kg", apvma_number: "61234", label_rate: "Apply small spots along ant trails", default_unit: "g", default_area: "External" });
let j = await r.json(); assert.equal(r.status, 201, JSON.stringify(j)); const pid = j.product.id;
r = await call(admin, "/api/settings/products/prd_temprid_75", "PUT", { name: "Temprid 75", active_constituent: "Beta-cyfluthrin 25 g/L & Imidacloprid 50 g/L", apvma_number: "64269", default_unit: "L", default_area: "Internal", active: false });
assert.equal(r.status, 200);
j = await (await call(tech, "/api/products")).json();
assert.ok(j.products.some((p) => p.id === pid)); assert.ok(!j.products.some((p) => p.id === "prd_temprid_75"), "hidden product not offered");
r = await call(admin, "/api/settings/products", "POST", { name: "" }); assert.equal(r.status, 400);
console.log("✓ products: add, edit APVMA, hide; technicians can't change settings; new product offered:", j.products.map((p) => p.name).join(", "));

// comments
r = await call(admin, "/api/settings/comments", "POST", { title: "Ant trails", body: "Ant trails treated with gel." }); assert.equal(r.status, 201);
const cid = (await r.json()).id;
j = await (await call(tech, "/api/comments?template=pest-service-report&field=technicianComments")).json();
assert.ok(j.comments.some((c) => c.title === "Ant trails"));
r = await call(admin, `/api/settings/comments/${cid}`, "DELETE"); assert.equal(r.status, 200);
console.log("✓ saved comments: add, appears in picker, delete");

// presets
j = await (await call(tech, "/api/presets?template=pest-service-report")).json();
assert.equal(j.presets[0].name, "Standard general pest");
r = await call(tech, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general" });
j = await r.json(); const d = j.submission.data;
assert.equal(d.clientName, "Jasmin Spletter"); assert.equal(d.products.length, 4); assert.deepEqual(d.propertyType, ["Domestic"]);
assert.equal(d.safeToCommence, "Yes"); assert.ok(!d.finishTime && !d.windSpeed && !d.reportPhoto);
console.log("✓ report from preset: customer from HighLevel + 4 products, pests, PPE, risk and comments filled in");
// submit with multi-choice values
const full = { ...d, finishTime: "10:00", windDirection: "N", windSpeed: 8, temperature: 24, buildingType: ["Double storey", "Highset"],
  products: d.products.map((p, i) => i === 2 ? { ...p, area: ["External", "Perimeter"] } : p) };
// Temprid is now hidden but still a valid product on this report
r = await call(tech, `/api/submissions/${j.submission.id}/submit`, "POST", { data: full }); let s = await r.json();
assert.equal(r.status, 200, JSON.stringify(s));
const chem = env.DB.raw.prepare("SELECT product_name, area FROM chemical_applications").all();
assert.equal(chem.find((c) => c.product_name === "Biflex Aqua Max").area, "External, Perimeter");
const page = await (await call(tech, `/reports/${j.submission.id}`)).text();
assert.match(page, /Double storey, Highset/); assert.match(page, /External, Perimeter/);
console.log("✓ multiple choice saved, in chemical records ('External, Perimeter') and on the report ('Double storey, Highset')");

// older draft with single values still loads and submits
r = await call(tech, "/api/submissions", "POST", { templateKey: "pest-service-report" }); const old = (await r.json()).submission;
await call(tech, `/api/submissions/${old.id}`, "PUT", { data: { ...full, clientName: "Old", siteAddress: "x", propertyType: "Domestic", products: [{ ...full.products[0], area: "Internal" }] } });
j = await (await call(tech, `/api/submissions/${old.id}`)).json();
assert.deepEqual(j.submission.data.propertyType, ["Domestic"]); assert.deepEqual(j.submission.data.products[0].area, ["Internal"]);
console.log("✓ older drafts with single answers are converted automatically");

// save as preset (admin) excludes customer/date/weather/photos
r = await call(admin, "/api/presets", "POST", { name: "Ant treatment", submissionId: s.submission.id, data: { ...full, targetPests: ["Ants"] } });
assert.equal(r.status, 201);
const saved = JSON.parse(env.DB.raw.prepare("SELECT data FROM form_presets WHERE name = 'Ant treatment'").get().data);
for (const k of ["clientName", "siteAddress", "clientPhone", "serviceDate", "startTime", "finishTime", "windSpeed", "reportPhoto", "photos"]) assert.ok(!(k in saved), k + " should not be in preset");
assert.deepEqual(saved.targetPests, ["Ants"]);
r = await call(admin, "/api/presets", "POST", { name: "ant treatment", submissionId: s.submission.id, data: full }); assert.equal((await r.json()).updated, true);
r = await call(tech, "/api/presets", "POST", { name: "x", submissionId: s.submission.id }); assert.equal(r.status, 403);
console.log("✓ save as preset: only job answers kept; same name updates; technicians can't create presets");
console.log("\nSETTINGS/PRESET TESTS PASSED");
