// API test: create customer in HighLevel with duplicate check and tags
import { register } from "node:module";
register(new URL("./loader.mjs", import.meta.url).href);
import { makeD1, makeR2, makeAssets, stubFetch, ghlState, outbound } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const { normalisePhone } = await import(new URL("../src/routes/customers.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "y".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l" };
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES ('u1','tech@b.au','Tech','technician',?)").run(await hashPassword("pw-pw-pw-pw"));
const login = await worker.fetch(new Request("http://x/login", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "email=tech@b.au&password=pw-pw-pw-pw" }), env, { waitUntil() {} });
const cookie = login.headers.get("set-cookie").split(";")[0];
const call = async (m, path, body) => { const r = await worker.fetch(new Request("http://x" + path, { method: m, headers: { cookie, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} }); return { status: r.status, j: await r.json() }; };
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.log("FAIL", m, JSON.stringify(a), "!=", JSON.stringify(b)); process.exit(1); } };
eq([normalisePhone("0412 345 678"), normalisePhone("+61 412 345 678"), normalisePhone("61412345678"), normalisePhone("(07) 3269 1234"), normalisePhone("")], ["+61412345678", "+61412345678", "+61412345678", "+61732691234", ""], "phones");
let r = await call("GET", "/api/customers/tags"); eq([r.j.available, r.j.tags], [true, ["nurture-active", "real estate", "vip"]], "tags");
ghlState.tagsFail = true; r = await call("GET", "/api/customers/tags"); eq([r.status, r.j.available, r.j.tags.length > 0, r.j.types.length], [200, false, false, 7], "tags unavailable"); ghlState.tagsFail = false;
r = await call("POST", "/api/customers/new", { firstName: "Ann" }); eq([r.status, r.j.error], [400, "Enter a phone number or an email address."], "needs contact");
r = await call("POST", "/api/customers/new", { phone: "0412345678" }); eq(r.status, 400, "needs name");
r = await call("POST", "/api/customers/new", { firstName: "Ann", email: "nope" }); eq(r.status, 400, "bad email");
// technician (everyone) can create
r = await call("POST", "/api/customers/new", { firstName: "Ann", lastName: "Lee", phone: "0412 345 678", address: { street: "12 Board Street", suburb: "Deagon", state: "QLD", postcode: "4017" }, customerType: "Residential", tags: ["vip", "vip", " new lead "] });
eq(r.status, 201, "created");
const sent = ghlState.created[0];
eq([sent.phone, sent.firstName, sent.address1, sent.postalCode, sent.tags, sent.customFields, sent.source], ["+61412345678", "Ann", "12 Board Street", "4017", ["vip", "new lead"], [{ id: "hvtPe60LZgCAwn0TJ3Cs", fieldValue: "Residential" }], "Booma Operations"], "payload");
eq([r.j.customer.name, r.j.customer.address], ["Ann Lee", "12 Board Street Deagon QLD 4017"], "linked customer");
const row = env.DB.raw.prepare("SELECT * FROM customers WHERE ghl_contact_id = ?").get(sent.id); eq(row.id, r.j.customer.id, "saved locally");
// duplicate by phone written differently
r = await call("POST", "/api/customers/new", { firstName: "Annie", phone: "+61 412 345 678" });
eq([r.status, r.j.duplicates.map((d) => d.id)], [409, [sent.id]], "duplicate caught");
eq(ghlState.created.length, 1, "nothing created on duplicate");
// override
ghlState.dupeReject = true;
r = await call("POST", "/api/customers/new", { firstName: "Annie", phone: "0412345678", ignoreDuplicates: true });
eq([r.status, r.j.details.duplicates[0].id], [409, sent.id], "HighLevel refusing duplicates is explained");
ghlState.dupeReject = false;
r = await call("POST", "/api/customers/new", { firstName: "Annie", phone: "0412345678", ignoreDuplicates: true }); eq(r.status, 201, "override creates");
r = await call("POST", "/api/customers/new", { firstName: "Bob", email: "BOB@Example.com" }); eq([r.status, ghlState.created[2].email, ghlState.created[2].phone], [201, "bob@example.com", undefined], "email only");
r = await call("GET", "/api/address-search?q=12 board"); eq(r.j.suggestions[0].suburb, "Deagon", "address search");
console.log("CUSTOMER TESTS PASSED");
