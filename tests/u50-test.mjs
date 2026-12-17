// Update 50: email signature – settings, preview, copy HTML, applied to every email (sender + business footer), test send, public logo.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { withSignature, signatureHtml, applySignature } = await import(ROOT + "/src/lib/signature.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_EMAIL: "info@boomapests.com.au", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name, lic] of [["u_admin", "admin@b.com", "admin", "Michael Johnson", "PMT 12345"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen", null]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,phone,licence_numbers) VALUES (?,?,?,?,?,?,?)").run(id, email, name, role, pw, "0400 111 222", lic);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const emails = () => outbound.filter((o) => o.url.endsWith("/conversations/messages") && o.body.type === "Email").map((o) => o.body);

// ---- the sign-off is replaced, not duplicated
const sig = "<table>SIG</table>";
assert.equal(withSignature("<p>Hi</p><p>Kind regards,<br>Booma Pest Control<br>1300</p>", sig), "<p>Hi</p><!--booma-signature--><p>Kind regards,</p><table>SIG</table>");
assert.equal(withSignature("<p>Hi</p><p>Body</p>", sig), "<p>Hi</p><p>Body</p><!--booma-signature--><p>Kind regards,</p><table>SIG</table>");
const once = withSignature("<p>Hi</p>", sig); assert.equal(withSignature(once, sig), once, "never added twice");
assert.ok(withSignature("<p>Kind regards, early</p><p>More</p><p>Kind regards,<br>X</p>", sig).startsWith("<p>Kind regards, early</p><p>More</p><!--"), "only the last sign-off");
console.log("✓ sign-off handling");

// ---- defaults + escaping, no data: images, logo from the public address
let s = await J(admin, "/api/signature");
assert.equal(s.__status, 200); assert.equal(s.canEditBusiness, true); assert.equal(s.business.name, "Booma Pest Control");
assert.equal(s.me.mobile, "0400 111 222", "mobile defaults to the user's phone"); assert.equal(s.me.licence, "PMT 12345");
assert.match(s.html, /Michael Johnson/); assert.match(s.html, /Licence PMT 12345/); assert.match(s.html, /https:\/\/app\.boomapests\.com\/e\/logo\.png/);
assert.ok(!/data:/.test(s.html), "no embedded images (Gmail blocks them)");
const x = signatureHtml({ name: "<b>x</b>", logo: false, colour: "#159447" }, { on: true, name: "A<script>" }, "");
assert.ok(!x.includes("<script>") && !x.includes("<b>x</b>"));
console.log("✓ signature HTML");

// ---- saving
assert.equal((await J(tech, "/api/signature/business", "PUT", { name: "Hacked" })).__status, 403, "technicians can't change the business footer");
assert.equal((await J(admin, "/api/signature/business", "PUT", { name: "Booma Pest Control", reviewUrl: "javascript:alert(1)" })).__status, 400);
assert.equal((await J(admin, "/api/signature/business", "PUT", { name: "Booma Pest Control", colour: "red" })).__status, 400);
assert.equal((await J(admin, "/api/signature/business", "PUT", { name: "" })).__status, 400);
let put = await J(admin, "/api/signature/business", "PUT", { on: true, logo: true, name: "Booma Pest Control", tagline: "Protecting Brisbane homes", phone: "1300 004 017", email: "info@boomapests.com.au",
  website: "boomapests.com.au", abn: "12 345 678 901", licence: "QLD PMB 999", area: "Brisbane North & Moreton Bay", reviewUrl: "https://g.page/r/booma/review", reviewText: "Leave us a Google review", facebookUrl: "https://facebook.com/boomapests", colour: "#159447" });
assert.equal(put.__status, 200, JSON.stringify(put));
assert.equal((await J(tech, "/api/signature/me", "PUT", { title: "Technician", mobile: "not a phone!!" })).__status, 400);
assert.equal((await J(tech, "/api/signature/me", "PUT", { title: "Pest Technician", mobile: "0411 222 333", showLicence: true, on: true })).__status, 200);
s = await J(tech, "/api/signature");
assert.equal(s.canEditBusiness, false); assert.match(s.html, /Pest Technician/); assert.match(s.html, /0411 222 333/); assert.match(s.html, /ABN 12 345 678 901/);
assert.match(s.html, /href="https:\/\/boomapests\.com\.au"/); assert.match(s.html, /Leave us a Google review/); assert.match(s.html, /Brisbane North/);
const pv = await J(tech, "/api/signature/preview", "POST", { me: { title: "Senior Tech", mobile: "0411 222 333" }, business: { name: "Ignored for techs" } });
assert.match(pv.html, /Senior Tech/); assert.ok(!/Ignored for techs/.test(pv.html));
console.log("✓ settings: business (admin/office) + my details (everyone) + preview");

// ---- applied to real emails: the sender's signature during a request
const cust = await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" });
const cid = cust.customer.id;
outbound.length = 0;
let m = await J(tech, "/api/customers/" + cid + "/message", "POST", { type: "email", subject: "Hello", message: "Thanks for having us today." });
assert.equal(m.__status, 200, JSON.stringify(m));
let em = emails().at(-1);
assert.match(em.html, /Thanks for having us today/); assert.match(em.html, /Sam Nguyen/); assert.match(em.html, /Pest Technician/); assert.match(em.html, /Booma Pest Control/);
assert.equal((em.html.match(/Kind regards/g) || []).length, 1, "one sign-off");
console.log("✓ customer email carries the sender's signature");

// automatic emails (no one signed in): business footer only
await applySignature(env, "<p>x</p>").then((h) => { assert.ok(!/Sam Nguyen|Michael Johnson/.test(h)); assert.match(h, /Booma Pest Control/); });
// person turned their details off
await J(tech, "/api/signature/me", "PUT", { title: "Pest Technician", mobile: "0411 222 333", on: false });
outbound.length = 0;
await J(tech, "/api/customers/" + cid + "/message", "POST", { type: "email", subject: "Hi", message: "Body" });
em = emails().at(-1); assert.ok(!/Sam Nguyen/.test(em.html)); assert.match(em.html, /Booma Pest Control/);
// whole signature off: emails unchanged
await J(admin, "/api/signature/business", "PUT", { ...put.business, on: false });
outbound.length = 0;
await J(admin, "/api/customers/" + cid + "/message", "POST", { type: "email", subject: "Hi", message: "Body" });
em = emails().at(-1); assert.ok(!/booma-signature/.test(em.html)); assert.match(em.html, /Kind regards,<br>Booma Pest Control/);
await J(admin, "/api/signature/business", "PUT", { ...put.business, on: true });
// SMS untouched
outbound.length = 0;
await J(admin, "/api/customers/" + cid + "/message", "POST", { type: "sms", message: "On our way" });
assert.equal(outbound.filter((o) => o.url.endsWith("/conversations/messages")).at(-1).body.message, "On our way");
console.log("✓ automatic emails, turned off, SMS unchanged");

// ---- send me a test (makes the staff contact once)
outbound.length = 0;
const t = await J(admin, "/api/signature/test", "POST", {});
assert.equal(t.__status, 200, JSON.stringify(t)); assert.equal(t.sentTo, "admin@b.com");
em = emails().at(-1); assert.match(em.subject, /Test/); assert.match(em.html, /Michael Johnson/);
assert.ok(env.DB.raw.prepare("SELECT ghl_contact_id FROM users WHERE id = 'u_admin'").get().ghl_contact_id);
console.log("✓ send me a test");

// ---- public logo for mail apps
const logo = await worker.fetch(new Request("https://t/e/logo.png"), env, ctx);
assert.equal(logo.status, 200); assert.match(logo.headers.get("Content-Type"), /image/);
console.log("✓ public email logo");
console.log("\nAll update 50 checks passed.");
