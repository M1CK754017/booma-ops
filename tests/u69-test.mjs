// Update 69: generic starter pack, first-run setup, the new-copy script's pieces.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const B = await import(ROOT + "/src/lib/brand.js");
const L = await import(ROOT + "/scripts/new-copy-lib.mjs");
const ctx = { waitUntil() {} };
const base = { FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a" };
function client(env) {
  const login = async (email, password) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie")?.split(";")[0];
  const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json().catch(() => ({})); j.__status = r.status; j.__text = JSON.stringify(j); return j; };
  return { login, J };
}
const respOptions = (t) => t.template.sections.flatMap((s) => s.fields || []).flatMap((f) => [f, ...(f.fields || [])]).find((f) => f.key === "issues")?.fields?.find((f) => f.key === "responsibility")?.options
  || JSON.stringify(t).match(/"responsibility","type":"select","label":"Who needs to act","required":true,"options":(\[[^\]]*\])/)?.[1];

// ---------- Booma's copy: nothing changes ----------
const boomaEnv = { ...base, DB: makeD1(), BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017" };
const pw = await hashPassword("password-123");
boomaEnv.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES ('u_a','admin@b.com','Michael Johnson','admin',?)").run(pw);
B.forgetBrand();
let { login, J } = client(boomaEnv);
let admin = await login("admin@b.com", "password-123");
assert.equal((await J(admin, "/api/me")).setup, "done");
let s = await J(admin, "/api/setup"); assert.equal(s.status, "done"); assert.equal(s.pack, "booma");
assert.equal((await J(admin, "/api/home")).setupLeft, undefined);
let w = await J(admin, "/api/settings/wording/inspection");
assert.match(w.text, /Disclaimer to third parties/); assert.equal(w.isDefault, true); assert.equal(w.notSet, false);
assert.match((await J(admin, "/api/settings/wording/pestservice")).text, /IPM recommendations/);
assert.match((await J(admin, "/api/settings/agreement")).settings.terms, /Agreement/); assert.equal((await J(admin, "/api/settings/agreement")).settings.termsNotSet, false);
assert.match((await J(admin, "/api/settings/advice")).__text, /Booma Pest Control/);
let tpl = await J(admin, "/api/forms/templates/commercial-pest-service-report");
assert.match(tpl.__text, /"Client","Booma Pest Control","Building owner \/ landlord"/);
assert.match((await J(admin, "/api/forms/templates/termite-inspection-report")).__text, /Disclaimer to third parties/);
// the inspection terms can now be edited (they were fixed before)
assert.equal((await J(admin, "/api/settings/wording/inspection", "PUT", { text: "# Our terms\n\nEdited for testing." })).__status, 200);
assert.match((await J(admin, "/api/forms/templates/termite-inspection-report")).__text, /Edited for testing/);
await J(admin, "/api/settings/wording/inspection", "PUT", { reset: true });
console.log("✓ Booma's copy: no setup checklist, all its own wording as before; inspection and pest report terms are now editable");

// ---------- a new business's copy, as the script makes it ----------
const genEnv = { ...base, DB: makeD1() };
const temp = L.randomPassword();
assert.match(temp, /^[A-HJ-NP-Za-km-z2-9]{16}$/);
genEnv.DB.raw.exec(L.seedSql({ business: "Coastal Termite Co", shortName: L.shortNameFor("Coastal Termite Co"), prefix: L.prefixFor("Coastal Termite Co"), adminId: "usr_1",
  adminEmail: "Owner@Coastal.example", adminName: "Sam Owner", passwordHash: await hashPassword(temp), now: "2026-12-03T00:00:00.000Z" }));
B.forgetBrand();
({ login, J } = client(genEnv));
admin = await login("owner@coastal.example", temp);
assert.ok(admin, "the first admin signs in with the printed password");
assert.equal((await J(admin, "/api/me")).setup, "pending");
s = await J(admin, "/api/setup");
assert.equal(s.status, "pending"); assert.equal(s.pack, "generic");
assert.deepEqual(s.steps.map((x) => x.key), ["business", "highlevel", "xero", "payments", "terms", "wording", "lists", "team"]);
assert.equal(s.steps[0].done, false, "business details still to check, though the script saved the name");
assert.equal(s.steps[1].done, true, "HighLevel (this test has keys)"); assert.equal(s.total, 6); assert.equal(s.left, 5);
assert.equal((await J(admin, "/api/home")).setupLeft, 5);
const brand = await J(admin, "/api/settings/brand");
assert.equal(brand.business.name, "Coastal Termite Co"); assert.equal(brand.business.prefix, "CTC"); assert.equal(brand.branding.shortName, "Coastal");
console.log("✓ new copy: the first admin signs in, Home shows 5 setup steps left, the checklist has 8 steps (2 optional); name, CTC prefix and short name already in");

// generic starter pack
for (const [k, label] of [["inspection", "Inspection report terms"], ["pestservice", "Pest report terms"], ["certificate", "Certificate wording"], ["newconstruction", "New construction wording"]]) {
  w = await J(admin, "/api/settings/wording/" + k);
  assert.equal(w.text, "", k); assert.equal(w.notSet, true, k); assert.equal(w.defaultText, "", k);
}
for (const key of ["termite-inspection-report", "pest-service-report", "commercial-pest-service-report", "termite-installation-certificate", "termite-preconstruction-certificate"]) {
  const t = await J(admin, "/api/forms/templates/" + key);
  assert.match(t.__text, /Terms and conditions not set up yet\. Enter your own in Settings/, key);
  assert.doesNotMatch(t.__text, /Disclaimer to third parties|IPM recommendations/, key);
}
const at = await J(admin, "/api/settings/wording/activetermite"); assert.equal(at.notSet, false); assert.ok(at.text.length > 200, "active termite wording carried over");
assert.doesNotMatch(at.text, /Booma/);
const agr = await J(admin, "/api/settings/agreement");
assert.equal(agr.settings.terms, ""); assert.equal(agr.settings.termsNotSet, true); assert.equal(agr.defaultTerms, "");
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
let x = await J(admin, "/api/agreements", "POST", { customerId: cust.id, price: 250 });
assert.equal(x.__status, 400); assert.match(x.error, /agreement wording isn't set up yet/);
const adv = await J(admin, "/api/settings/advice");
assert.match(adv.__text, /Coastal Termite Co/); assert.doesNotMatch(adv.__text, /Booma|boomapests|1300 004 017/);
tpl = await J(admin, "/api/forms/templates/commercial-pest-service-report");
assert.match(tpl.__text, /"Client","Coastal Termite Co","Building owner \/ landlord"/);
assert.doesNotMatch((await J(admin, "/api/forms/templates/pest-service-report")).__text, /Booma/);
console.log("✓ generic pack: terms start blank with a 'not set up yet' note on every form, agreements can't be sent until there's wording; advice, active termite wording and the commercial report use the business's own name");

// working through the checklist
assert.equal((await J(admin, "/api/settings/brand", "PUT", { business: { ...brand.business, phone: "07 3000 0000" }, branding: { appName: "Coastal Ops", shortName: "Coastal", colour: "#1d4ed8", accent: "#f59e0b" } })).__status, 200);
const agreementText = "1: Agreement\n" + "Our own pre-inspection agreement wording for testing. ".repeat(6);
assert.equal((await J(admin, "/api/settings/agreement", "PUT", { inspectionType: "Visual Timber Pest Inspection", price: 250, terms: agreementText, autoSend: true, reminders: true })).__status, 200);
for (const k of ["inspection", "pestservice", "certificate"]) await J(admin, "/api/settings/wording/" + k, "PUT", { text: "# Terms\n\nOur own " + k + " terms." });
s = await J(admin, "/api/setup");
assert.equal(s.steps[0].done, true, "business saved");
const terms = s.steps.find((z) => z.key === "terms"); assert.equal(terms.done, false); assert.match(terms.hint, /Still to do: New construction wording\./);
assert.deepEqual(terms.items.map((i) => i.done), [true, true, true, true, false]);
await J(admin, "/api/settings/wording/newconstruction", "PUT", { text: "# Terms\n\nOur own new construction terms." });
assert.match((await J(admin, "/api/forms/templates/termite-preconstruction-certificate")).__text, /Our own new construction terms/);
x = await J(admin, "/api/agreements", "POST", { customerId: cust.id, price: 250 }); assert.notEqual(x.__status, 400, "agreements can go out now: " + x.error);
assert.equal((await J(admin, "/api/setup/tick", "POST", { step: "highlevel" })).__status, 400, "automatic steps can't be ticked");
for (const step of ["wording", "lists", "team"]) await J(admin, "/api/setup/tick", "POST", { step });
s = await J(admin, "/api/setup"); assert.equal(s.left, 0);
genEnv.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES ('u_off','o@c.example','Olive','office',?)").run(pw);
const office = await login("o@c.example", "password-123");
assert.equal((await J(office, "/api/setup")).__status, 200, "office can see the list"); assert.equal((await J(office, "/api/setup/finish", "POST", {})).__status, 403, "only an admin finishes");
assert.equal((await J(admin, "/api/setup/finish", "POST", {})).status, "done");
assert.equal((await J(admin, "/api/me")).setup, "done"); assert.equal((await J(admin, "/api/home")).setupLeft, undefined);
assert.equal((await J(admin, "/api/setup")).pack, "generic", "still the generic pack after setup");
console.log("✓ checklist: saving Business & branding, the agreement and each set of terms ticks them off; the rest are ticked by hand; an admin finishes it and Home stops asking");

// ---------- the script's wrangler.toml ----------
// The real wrangler.toml (its [vars] has PUBLIC_BASE_URL and the business details, [triggers] the crons), plus a custom-domain route.
const boomaToml = readFileSync(ROOT + "/wrangler.toml", "utf8") + '\n[[routes]]\npattern = "app.boomapests.com"\ncustom_domain = true\n';
assert.match(boomaToml, /\[vars\][\s\S]*PUBLIC_BASE_URL[\s\S]*\[triggers\]/);
const toml = L.buildToml(boomaToml, { worker: "pest-ops-coastal", db: "pest-ops-coastal", dbId: "11111111-2222-4333-8444-555555555555", bucket: "pest-ops-coastal-files" });
assert.match(toml, /^name = "pest-ops-coastal"$/m); assert.match(toml, /^main = "\.\.\/\.\.\/src\/index\.js"$/m);
assert.match(toml, /^directory = "\.\.\/\.\.\/public"$/m); assert.match(toml, /^migrations_dir = "\.\.\/\.\.\/migrations"$/m);
assert.match(toml, /^database_name = "pest-ops-coastal"$/m); assert.match(toml, /^database_id = "11111111-2222-4333-8444-555555555555"$/m); assert.match(toml, /^bucket_name = "pest-ops-coastal-files"$/m);
assert.equal(toml.match(/^crons = .*$/m)?.[0], boomaToml.match(/^crons = .*$/m)[0], "same crons as Booma"); assert.match(toml, /^workers_dev = true$/m);
assert.ok(toml.indexOf("workers_dev = true") < toml.indexOf("[assets]"), "workers_dev before the first table");
assert.doesNotMatch(toml, /booma-ops|55c2c703|BUSINESS_|Booma Pest Control|boomapests|custom_domain/);
assert.equal(L.parseDatabaseId('✅ Created\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "x"\ndatabase_id = "abcdef01-2345-4678-9abc-def012345678"'), "abcdef01-2345-4678-9abc-def012345678");
assert.equal(L.parseDatabaseId('{"d1_databases":[{"binding":"DB","database_name":"x","database_id":"abcdef01-2345-4678-9abc-def012345678"}]}'), "abcdef01-2345-4678-9abc-def012345678");
assert.equal(L.shortNameFor("Coastal Termite Co"), "Coastal", "14 characters at most"); assert.equal(L.shortNameFor("Bug Busters Pest Control Pty Ltd"), "Bug Busters");
assert.equal(L.prefixFor("Coastal Termite Co"), "CTC"); assert.ok(L.SLUG.test("coastal") && !L.SLUG.test("Coastal") && !L.SLUG.test("ab"));
assert.ok(!L.nameOk('Bob "the" Bug'));
console.log("✓ new-copy script: its wrangler.toml has its own Worker, database, files and paths, keeps the cron, and carries nothing of Booma's (details, database, domain)");
console.log("\nAll update 69 checks passed.");

// ---------- logo and icon on a new copy before they upload theirs ----------
B.forgetBrand();
({ login, J } = client(genEnv));
admin = await login("owner@coastal.example", temp);
const get = (p, c) => worker.fetch(new Request("https://t" + p, { headers: c ? { Cookie: c } : {} }), genEnv, ctx);
let r = await get("/brand/logo.png", admin);
assert.equal(r.headers.get("Content-Type"), "image/svg+xml"); const svg = await r.text();
assert.match(svg, /<text[^>]*fill="#1d4ed8">Coastal Termite Co<\/text>/, "text logo in the brand colour");
r = await get("/icon-512.png"); assert.deepEqual(new Uint8Array(await r.arrayBuffer()), new Uint8Array(readFileSync(ROOT + "/public/generic/icon-512.png")), "neutral icon, not Booma's");
r = await get("/e/logo.png"); assert.equal(r.headers.get("Content-Type"), "image/png"); assert.ok((await r.arrayBuffer()).byteLength < 100, "emails get an invisible pixel");
B.forgetBrand();
({ login, J } = client(boomaEnv));
r = await worker.fetch(new Request("https://t/icon-512.png"), boomaEnv, ctx);
assert.deepEqual(new Uint8Array(await r.arrayBuffer()), new Uint8Array(readFileSync(ROOT + "/public/icon-512.png")), "Booma keeps its emblem");
console.log("✓ a new copy without a logo shows its name as a text logo and a neutral app icon (never Booma's); Booma keeps its own");
console.log("All update 69 logo checks passed.");
