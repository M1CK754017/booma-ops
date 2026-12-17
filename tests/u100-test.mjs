// Update 100: hazardous chemicals register – SDS/label upload (office), open from the phone (anyone), problems, register page, tile.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, makeAI } from "./shims.mjs";
stubFetch();
const ROOT = process.env.BOOMA_ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l",
  PUBLIC_BASE_URL: "https://app.example.com", BUSINESS_NAME: "Booma Pest Control" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_office", "office@b.com", "office", "Kim Office"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const raw = (c, path, method = "GET", body, type) => worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(type ? { "Content-Type": type } : {}) }, body }), env, ctx);
const J = async (c, path, method = "GET", body) => { const r = await raw(c, path, method, body ? JSON.stringify(body) : undefined, body ? "application/json" : undefined); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), office = await login("office@b.com"), tech = await login("tech@b.com");

let r = await J(tech, "/api/hazchem");
assert.equal(r.__status, 200); assert.equal(r.canEdit, false);
const n = r.products.length; assert.ok(n >= 3, "starter products listed: " + n);
assert.ok(r.products.every((p) => p.problems.includes("No safety data sheet") && p.problems.includes("No label")));
assert.equal((await J(office, "/api/hazchem")).canEdit, true);
assert.equal((await J(office, "/api/tiles")).hazchem, n);
console.log(`✓ Everyone sees the list (${n} active products); none have an SDS or label yet; office tile shows ${n}`);

const p = r.products[0];
const pdf = new TextEncoder().encode("%PDF-1.4 fake sds");
assert.equal((await raw(tech, `/api/hazchem/${p.id}/docs?kind=sds&issued=2024-03-01`, "POST", pdf, "application/pdf")).status, 403, "technicians can't upload");
assert.equal((await raw(office, `/api/hazchem/${p.id}/docs?kind=sds&issued=2099-01-01`, "POST", pdf, "application/pdf")).status, 400, "future date refused");
assert.equal((await raw(office, `/api/hazchem/${p.id}/docs?kind=sds`, "POST", new TextEncoder().encode("x"), "text/plain")).status, 415);
let up = await raw(office, `/api/hazchem/${p.id}/docs?kind=sds&issued=2019-06-01`, "POST", pdf, "application/pdf"); assert.equal(up.status, 201);
r = await J(tech, "/api/hazchem"); let q = r.products.find((x) => x.id === p.id);
assert.ok(q.problems.some((x) => /over 5 years old/.test(x)), JSON.stringify(q.problems));
const oldId = q.sds.id;
up = await raw(office, `/api/hazchem/${p.id}/docs?kind=sds&issued=2024-03-01`, "POST", new TextEncoder().encode("%PDF-1.4 new sds"), "application/pdf"); assert.equal(up.status, 201);
up = await raw(admin, `/api/hazchem/${p.id}/docs?kind=label`, "POST", new Uint8Array([0xff, 0xd8, 0xff, 1, 2]), "image/jpeg"); assert.equal(up.status, 201);
r = await J(tech, "/api/hazchem"); q = r.products.find((x) => x.id === p.id);
assert.deepEqual(q.problems, []); assert.equal(q.sds.issued_on, "2024-03-01"); assert.notEqual(q.sds.id, oldId);
assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM product_docs WHERE product_id = ? AND kind = 'sds'").get(p.id).n, 2, "old SDS kept");
console.log("✓ Office uploads SDS (with issue date) and label; a 2019 SDS is flagged as over 5 years old; a newer one replaces it (old kept)");

let f = await raw(tech, `/api/hazchem/docs/${q.sds.id}/file`);
assert.equal(f.status, 200); assert.equal(f.headers.get("Content-Type"), "application/pdf"); assert.match(await f.text(), /new sds/);
assert.match(f.headers.get("Content-Disposition"), /inline; filename=".*Safety data sheet\.pdf"/);
console.log("✓ A technician opens the SDS on the phone (inline PDF)");

// SDS with no date, then date added later
const p2 = r.products[1];
await raw(office, `/api/hazchem/${p2.id}/docs?kind=sds`, "POST", pdf, "application/pdf");
q = (await J(office, "/api/hazchem")).products.find((x) => x.id === p2.id);
assert.ok(q.problems.includes("SDS issue date not entered"));
assert.equal((await J(office, `/api/hazchem/docs/${q.sds.id}`, "PUT", { issued_on: "2025-01-15" })).__status, 200);
q = (await J(office, "/api/hazchem")).products.find((x) => x.id === p2.id);
assert.equal(q.sds.issued_on, "2025-01-15"); assert.deepEqual(q.problems, ["No label"]);
console.log("✓ An SDS uploaded without a date is flagged until the date is added");

// details
assert.equal((await J(tech, `/api/hazchem/${p.id}`, "PUT", { hazard_class: "x" })).__status, 403);
assert.equal((await J(office, `/api/hazchem/${p.id}`, "PUT", { hazard_class: "Acute toxicity Cat 4; Eye irritation Cat 2A", dg_class: "9", un_number: "un3082", storage_location: "Locked box – ute 1", qty_held: "2 × 5 L" })).__status, 200);
q = (await J(tech, "/api/hazchem")).products.find((x) => x.id === p.id);
assert.equal(q.un_number, "UN3082"); assert.equal(q.dg_class, "9"); assert.equal(q.storage_location, "Locked box – ute 1");
console.log("✓ Hazard class, dangerous goods class, UN number, storage and quantity saved (office only)");

// printable register
f = await raw(tech, "/api/hazchem/register.html");
const html = await f.text();
assert.equal(f.status, 200); assert.match(html, /Hazardous chemicals register/); assert.match(html, /UN3082/); assert.match(html, /Yes – issued 1 Mar 2024/); assert.match(html, /<b>Missing<\/b>/);
assert.equal((await J(office, "/api/tiles")).hazchem, n - 1, "one product now complete (the other still has no label)");
console.log("✓ Printable register lists every product with SDS date or Missing; tile count drops as SDSs go in");

// inactive products are left off; signed-out can't open
env.DB.raw.prepare("UPDATE products SET active = 0 WHERE id = ?").run(r.products[2].id);
assert.equal((await J(tech, "/api/hazchem")).products.length, n - 1);
assert.equal((await J(office, "/api/hazchem?all=1")).products.length, n);
assert.notEqual((await worker.fetch(new Request(`https://t/api/hazchem/docs/${q.sds.id}/file`), env, ctx)).status, 200, "needs sign-in");
console.log("✓ Inactive products drop off the register; files need sign-in");
console.log("u100: all passed");
