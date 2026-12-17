import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, xeroState, ghlState } from "./shims.mjs";
// Update 92: how each product was applied – surface/situation, treatment, target pests, rate (bigger box), where treated – and label rates.
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,licence_numbers) VALUES (?,?,?,?,?,?)").run(id, email, name, role, pw, "PMT14286925");
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; j.__headers = r.headers; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);

// ---- label rates on a product (admin/office)
let r = await J(admin, "/api/settings/products", "POST", { name: "Seclira WSG", active_constituent: "Dinotefuran 400 g/kg", apvma_number: "12345", default_unit: "L", default_area: "Internal",
  label_rates: JSON.stringify([
    { situation: "Porous surface", treatment: "Initial clean-out", pest: "Cockroaches", rate: "RATE-A per 10 L" },
    { situation: "Non-porous surface", treatment: "", pest: "", rate: "RATE-B per 10 L" },
    { situation: "", treatment: "", pest: "", rate: "" },                       // empty lines are dropped
    { situation: "Porous surface", treatment: "Maintenance", pest: "", rate: "  RATE-C   per 10 L " }
  ]) });
assert.equal(r.__status, 201, JSON.stringify(r));
const prod = r.product;
const saved = JSON.parse(prod.label_rates);
assert.equal(saved.length, 3); assert.equal(saved[2].rate, "RATE-C per 10 L");
const tplMod = await import(new URL("../src/forms/templates/pest-service-report.js", import.meta.url).pathname);
const tpl = tplMod.default || Object.values(tplMod).find((x) => x && x.sections);
const fields = tpl.sections.find((s) => s.id === "products").fields[0].fields.map((f) => [f.key, f.type]);
assert.deepEqual(fields.map((f) => f[0]), ["productId", "area", "situation", "treatment", "pests", "rate", "whereTreated", "totalApplied", "unit"]);
assert.deepEqual(fields.find((f) => f[0] === "rate"), ["rate", "textarea"]);
console.log("✓ label rates saved on the product; report has surface, treatment, pests, a big rate box and where treated");

// ---- a report with the same product twice at different rates
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const sub = (await J(tech, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general" })).submission;
const rows = [
  { productId: prod.id, area: ["Internal"], situation: "Porous surface", treatment: "Initial clean-out", pests: ["Cockroaches", "Silverfish"], rate: "RATE-A per 10 L\n(heavy infestation behind the fridge)", whereTreated: "Kitchen skirting, behind fridge and dishwasher\nLaundry tub cupboard", totalApplied: 5, unit: "L" },
  { productId: prod.id, area: ["External"], situation: "Non-porous surface", treatment: "Initial clean-out", pests: ["Cockroaches"], rate: "RATE-B per 10 L", whereTreated: "Painted eaves and window frames", totalApplied: 3, unit: "L" }
];
r = await J(tech, `/api/submissions/${sub.id}/submit`, "POST", { data: { ...sub.data, serviceDate: today, finishTime: "10:00", windDirection: "N", windSpeed: 5, temperature: 25, products: rows } });
assert.equal(r.__status, 200, JSON.stringify(r).slice(0, 600));
const chem = env.DB.raw.prepare("SELECT situation, treatment, target_pests, where_treated, rate, total_applied FROM chemical_applications WHERE submission_id = ? ORDER BY total_applied DESC").all(sub.id);
assert.deepEqual(chem.map((c) => [c.situation, c.treatment, c.target_pests, c.total_applied]), [["Porous surface", "Initial clean-out", "Cockroaches, Silverfish", 5], ["Non-porous surface", "Initial clean-out", "Cockroaches", 3]]);
assert.match(chem[0].where_treated, /behind fridge/); assert.match(chem[0].rate, /heavy infestation/);
console.log("✓ both applications go in the chemical record with surface, treatment, pests and where treated");

// ---- report and register
const html = await (await worker.fetch(new Request(`https://t/reports/${sub.id}`, { headers: { Cookie: tech } }), env, ctx)).text();
assert.equal((html.match(/class="product-block"/g) || []).length, 2, "one block per product line");
assert.match(html, /Surface \/ situation<\/th><td>Porous surface/); assert.match(html, /Target pest\(s\)<\/th><td>Cockroaches, Silverfish/);
assert.match(html, /RATE-A per 10 L<br>\(heavy infestation/); assert.match(html, /Where treated<\/th><td>Kitchen skirting, behind fridge and dishwasher<br>Laundry tub cupboard/);
assert.match(html, /Total mix applied<\/th><td>5 L/);
const csv = await (await worker.fetch(new Request(`https://t/api/chemical-register.csv?from=${today}&to=${today}`, { headers: { Cookie: admin } }), env, ctx)).text();
assert.match(csv.split("\r\n")[0], /Area,Surface \/ situation,Treatment,Target pests,Where treated,Rate/);
assert.match(csv, /Porous surface,Initial clean-out,"Cockroaches, Silverfish"/);
console.log("✓ the report shows each product as a block with the details; the chemical register CSV has the new columns");

// ---- older reports (no details) still show
const old = (await J(tech, "/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general" })).submission;
r = await J(tech, `/api/submissions/${old.id}/submit`, "POST", { data: { ...old.data, serviceDate: today, finishTime: "11:00", windDirection: "N", windSpeed: 5, temperature: 25, products: [{ productId: prod.id, area: ["Internal"], rate: "RATE-A", totalApplied: 1, unit: "L" }] } });
assert.equal(r.__status, 200, JSON.stringify(r).slice(0, 400));
console.log("✓ surface, treatment, pests and where treated are optional");
console.log("ALL u92 OK");
