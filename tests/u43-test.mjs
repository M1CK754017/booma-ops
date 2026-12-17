import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, ghlState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", BUSINESS_NAME: "Booma Pest Control" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");

const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
// details come from HighLevel
let r = await J(tech, `/api/customers/${cust.id}/details`);
assert.deepEqual([r.details.firstName, r.details.lastName, r.details.phone, r.details.street, r.details.suburb, r.details.postcode, r.details.tags], ["Jasmin", "Spletter", "+61447895616", "259 Brighton Road", "Sandgate", "4017", ["nurture-active"]]);
assert.equal(r.refreshed, false);
console.log("✓ details loaded from HighLevel");

// Booma's copy was stale → refreshed on load
env.DB.raw.prepare("UPDATE customers SET phone = '+61400000000', address = '1 Old St' WHERE id = ?").run(cust.id);
env.DB.raw.prepare("UPDATE customer_sites SET address = '1 Old St' WHERE customer_id = ? AND is_primary = 1").run(cust.id);
await J(tech, `/api/customers/${cust.id}/sites`); // make sure main site exists
env.DB.raw.prepare("UPDATE customer_sites SET address = '1 Old St' WHERE customer_id = ? AND is_primary = 1").run(cust.id);
r = await J(tech, `/api/customers/${cust.id}/details`);
assert.equal(r.refreshed, true);
let row = env.DB.raw.prepare("SELECT phone, address FROM customers WHERE id = ?").get(cust.id);
assert.deepEqual([row.phone, row.address], ["+61447895616", "259 Brighton Road Sandgate QLD 4017"]);
assert.equal(env.DB.raw.prepare("SELECT address FROM customer_sites WHERE customer_id = ? AND is_primary = 1").get(cust.id).address, "259 Brighton Road Sandgate QLD 4017", "main site follows");
console.log("✓ stale Booma copy refreshed from HighLevel (main site address follows)");

// edit: technicians can't; validation
const body = { firstName: "Jasmine", lastName: "Spletter-Wood", phone: "0411 222 333", email: "Jas@Example.com", address: { street: "7 New St", suburb: "Deagon", state: "QLD", postcode: "4017" }, customerType: "Residential", tags: ["vip"] };
assert.equal((await J(tech, `/api/customers/${cust.id}/details`, "PUT", body)).__status, 403);
assert.equal((await J(admin, `/api/customers/${cust.id}/details`, "PUT", { ...body, email: "nope" })).__status, 400);
assert.equal((await J(admin, `/api/customers/${cust.id}/details`, "PUT", { ...body, firstName: "", lastName: "" })).__status, 400);
// duplicate phone → 409 (search shim returns c_new contacts created earlier)
ghlState.created.push({ id: "c_other", firstName: "Other", lastName: "Person", phone: "+61411222333", email: "" });
r = await J(admin, `/api/customers/${cust.id}/details`, "PUT", body);
assert.equal(r.__status, 409); assert.equal(r.duplicates[0].id, "c_other");
ghlState.created.pop();
// save
const ups0 = ghlState.contactUpdates.length;
r = await J(admin, `/api/customers/${cust.id}/details`, "PUT", body);
assert.equal(r.__status, 200, JSON.stringify(r));
const put = ghlState.contactUpdates[ups0];
assert.equal(put.path, "/contacts/c_jasmin");
assert.deepEqual([put.body.firstName, put.body.lastName, put.body.phone, put.body.email, put.body.address1, put.body.city, put.body.postalCode], ["Jasmine", "Spletter-Wood", "+61411222333", "jas@example.com", "7 New St", "Deagon", "4017"]);
assert.deepEqual(put.body.customFields, [{ id: "hvtPe60LZgCAwn0TJ3Cs", fieldValue: "Residential" }]);
assert.ok(!("tags" in put.body), "tags never overwritten in one go");
assert.deepEqual(r.tagsAdded, ["vip"]); assert.deepEqual(r.tagsRemoved, ["nurture-active"]);
assert.deepEqual(ghlState.tagsRemoved.at(-1), { contactId: "c_jasmin", tags: ["nurture-active"] });
row = env.DB.raw.prepare("SELECT name, phone, email, address FROM customers WHERE id = ?").get(cust.id);
assert.deepEqual(Object.values(row), ["Jasmine Spletter-Wood", "+61411222333", "jas@example.com", "7 New St Deagon QLD 4017"]);
assert.equal(env.DB.raw.prepare("SELECT address FROM customer_sites WHERE customer_id = ? AND is_primary = 1").get(cust.id).address, "7 New St Deagon QLD 4017");
assert.ok(env.DB.raw.prepare("SELECT 1 FROM job_events WHERE type = 'customer.edited'").get());
console.log("✓ saved to HighLevel (fields + type; tags added/removed individually) and Booma (customer + main site), change logged");

// re-load shows the new details; the same phone again doesn't trip the duplicate check
r = await J(admin, `/api/customers/${cust.id}/details`);
assert.deepEqual([r.details.firstName, r.details.customerType, r.details.tags.sort()], ["Jasmine", "Residential", ["vip"]]);
ghlState.created.push({ id: "c_other", firstName: "Other", lastName: "Person", phone: "+61411222333", email: "" });
r = await J(admin, `/api/customers/${cust.id}/details`, "PUT", { ...body, tags: ["vip"], address: { street: "8 New St", suburb: "Deagon", state: "QLD", postcode: "4017" } });
assert.equal(r.__status, 200, "unchanged phone isn't re-checked");
ghlState.created.pop();
// a business site with its own address doesn't move
const bak = (await J(admin, `/api/customers/${cust.id}/sites`, "POST", { name: "Bakery", address: "12 Bay Rd" })).site;
await J(admin, `/api/customers/${cust.id}/details`, "PUT", { ...body, tags: ["vip"], address: { street: "9 New St", suburb: "Deagon", state: "QLD", postcode: "4017" } });
assert.equal(env.DB.raw.prepare("SELECT address FROM customer_sites WHERE id = ?").get(bak.id).address, "12 Bay Rd");
console.log("✓ reloads from HighLevel; unchanged phone isn't flagged; other sites untouched");

// main site with its own different address isn't overwritten
env.DB.raw.prepare("UPDATE customer_sites SET address = 'Lot 5 Farm Rd' WHERE customer_id = ? AND is_primary = 1").run(cust.id);
await J(admin, `/api/customers/${cust.id}/details`, "PUT", { ...body, tags: ["vip"], address: { street: "10 New St", suburb: "Deagon", state: "QLD", postcode: "4017" } });
assert.equal(env.DB.raw.prepare("SELECT address FROM customer_sites WHERE customer_id = ? AND is_primary = 1").get(cust.id).address, "Lot 5 Farm Rd");
console.log("✓ a main site with its own address is left alone");
console.log("\nALL UPDATE 43 TESTS PASSED");
