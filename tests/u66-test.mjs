// Update 66: classic dashboard retired; Tools tab (termite plan builder + weather).
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", BUSINESS_NAME: "Booma Pest Control" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const get = (c, path, init = {}) => worker.fetch(new Request("https://t" + path, { redirect: "manual", ...init, headers: { Cookie: c, ...(init.headers || {}) } }), env, ctx);
const J = async (c, path, method = "GET", body) => { const r = await get(c, path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined }); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");

// ---------- classic dashboard retired ----------
for (const p of ["/", "/?classic=1", "/index.html"]) { const r = await get(admin, p); assert.equal(r.status, 302, p); assert.equal(r.headers.get("Location"), "/forms/", p); }
for (const p of ["/api/calendar/slots", "/api/calendar/book", "/api/customers/create", "/api/customers/get", "/api/jobs/upcoming", "/api/jobs/complete", "/api/postcode", "/api/suburb-search"]) {
  const r = await J(admin, p); assert.equal(r.__status, 404, p); assert.match(r.error, /not found/i, p);
}
let r = await J(admin, "/api/customers/search?q=jasmin"); assert.equal(r.__status, 200); assert.ok(r.contacts.length, "customer search still works");
assert.notEqual((await J(admin, "/api/address-search?q=1 Brighton")).error, "Not found.", "address search still answered by the old code");
assert.notEqual((await J(admin, "/api/weather?suburb=Sandgate")).error, "Not found.", "weather still answered by the old code");
const page = readFileSync(ROOT + "/public/forms/index.html", "utf8"), js = readFileSync(ROOT + "/public/forms/app.js", "utf8");
assert.doesNotMatch(page, /Classic/); assert.doesNotMatch(js, /\?classic=1/);
console.log("✓ /, /?classic=1 and /index.html open the app; the classic-only API routes are gone; customer search, address search and weather still work");

// ---------- Tools ----------
assert.match(js, /items\.push\(\["tools", "Tools", "tools", true\]\)/, "Tools on the tab bar");
assert.doesNotMatch(js.slice(js.indexOf("function showMore()"), js.indexOf("function showMore()") + 1500), /#\/weather/, "Weather moved out of More");
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
env.DB.raw.prepare("INSERT INTO customers (id, name, ghl_contact_id) VALUES ('cus_other', 'Someone Else', 'c_else')").run();
assert.deepEqual((await J(tech, "/api/plans")).plans, [], "no plans yet");
const p1 = await J(tech, "/api/plans", "POST", { customerId: cust.id, title: "Perimeter" });
await new Promise((res) => setTimeout(res, 15));
const p2 = await J(tech, "/api/plans", "POST", { customerId: "cus_other" });
r = await J(tech, "/api/plans");
assert.equal(r.plans.length, 2); assert.equal(r.plans[0].id, p2.id, "latest first"); assert.equal(r.plans[0].customerName, "Someone Else"); assert.equal(r.plans[1].customerName, cust.name);
assert.ok(r.plans[1].number && r.plans[1].customerId === cust.id);
assert.equal((await J(tech, "/api/plans?customer=" + cust.id)).plans.length, 1, "a customer's own list unchanged");
console.log("✓ Tools: termite plans listed across all customers (latest first, with names) for everyone; the customer's own list unchanged");
console.log("\nAll update 66 checks passed.");
