import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const { totpAt } = await import(new URL("../src/lib/totp.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
// a tiny cookie jar per "phone"
const phone = () => {
  const jar = {};
  const send = async (path, { method = "GET", form, json: body } = {}) => {
    const headers = { Cookie: Object.entries(jar).map(([k, v]) => k + "=" + v).join("; ") };
    if (form) headers["Content-Type"] = "application/x-www-form-urlencoded"; if (body) headers["Content-Type"] = "application/json";
    const r = await worker.fetch(new Request("https://ops.example" + path, { method, headers, body: form ? new URLSearchParams(form) : body ? JSON.stringify(body) : undefined, redirect: "manual" }), env, ctx);
    for (const c of r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get("Set-Cookie")].filter(Boolean)) { const [kv] = c.split(";"); const [k, v] = kv.split("="); if (/Max-Age=0/.test(c)) delete jar[k]; else jar[k] = v; }
    return { status: r.status, loc: r.headers.get("location"), text: await r.text() };
  };
  return { jar, send };
};
const step = () => Math.floor(Date.now() / 30000);

// ---- first sign-in: password → set-up page (QR + key) → code → backup codes → in
const a = phone();
let r = await a.send("/login?next=/forms/%23/invoices", { method: "POST", form: { email: "admin@b.com", password: "password-123" } });
assert.equal(r.loc, "/login/2fa"); assert.ok(a.jar.boomops_2fa); assert.ok(!a.jar.boomops_session, "no session after password alone");
assert.equal((await a.send("/api/home")).status, 401);
r = await a.send("/login/2fa"); assert.match(r.text, /Set up two-step sign-in/); assert.match(r.text, /<svg /); assert.match(r.text, /Google Authenticator/);
const secret = r.text.match(/<div class="secret">([A-Z2-7 ]+)<\/div>/)[1].replace(/ /g, "");
assert.equal(secret.length, 32);
r = await a.send("/login/2fa", { method: "POST", form: { code: "000000" } }); assert.equal(r.status, 401); assert.match(r.text, /didn(&#39;|')t match/);
r = await a.send("/login/2fa", { method: "POST", form: { code: await totpAt(secret, step()) } });
assert.match(r.text, /Now save your backup codes/);
const codes = [...r.text.matchAll(/<span>([a-z0-9]{4}-[a-z0-9]{4})<\/span>/g)].map((m) => m[1]); assert.equal(codes.length, 10);
r = await a.send("/login/2fa", { method: "POST", form: { saved: "on" } });
assert.equal(r.loc, "/forms/#/invoices"); assert.ok(a.jar.boomops_session); assert.ok(a.jar.boomops_trust, "this phone remembered");
assert.equal((await a.send("/api/home")).status, 200);
const secretRow = env.DB.raw.prepare("SELECT totp_secret FROM users WHERE id = 'u_admin'").get().totp_secret;
assert.match(secretRow, /^v1:/); assert.ok(!secretRow.includes(secret), "secret stored encrypted");
console.log("✓ first sign-in: password alone isn't enough; set-up with QR code and typed key; wrong code refused; 10 backup codes; then in, phone remembered");

// ---- same phone later: remembered → no code
await a.send("/logout");
r = await a.send("/login", { method: "POST", form: { email: "admin@b.com", password: "password-123" } });
assert.equal(r.loc, "/forms/"); assert.ok(a.jar.boomops_session);
console.log("✓ remembered phone: signs in with just the password for 30 days");

// ---- another device: code needed; replay of an old code refused; next code works; untick remember
const b = phone();
r = await b.send("/login", { method: "POST", form: { email: "admin@b.com", password: "password-123" } }); assert.equal(r.loc, "/login/2fa");
r = await b.send("/login/2fa"); assert.match(r.text, /Enter your code/);
r = await b.send("/login/2fa", { method: "POST", form: { code: await totpAt(secret, step()) } }); assert.equal(r.status, 401, "the code already used at set-up can't be reused");
r = await b.send("/login/2fa", { method: "POST", form: { code: await totpAt(secret, step() + 1) } }); assert.equal(r.loc, "/forms/"); assert.ok(b.jar.boomops_session); assert.ok(!b.jar.boomops_trust, "not remembered (box unticked)");
console.log("✓ new device: asks for a code; a used code can't be replayed; 'remember' unticked means it'll ask again");

// ---- backup code works once; 5 wrong tries ends the attempt; trust cookie belongs to its user only
const c = phone();
await c.send("/login", { method: "POST", form: { email: "admin@b.com", password: "password-123" } });
r = await c.send("/login/2fa", { method: "POST", form: { code: codes[0].toUpperCase(), remember: "on" } }); assert.equal(r.loc, "/forms/");
const d = phone();
await d.send("/login", { method: "POST", form: { email: "admin@b.com", password: "password-123" } });
r = await d.send("/login/2fa", { method: "POST", form: { code: codes[0] } }); assert.equal(r.status, 401, "backup code is single use");
for (let i = 0; i < 3; i++) await d.send("/login/2fa", { method: "POST", form: { code: "123456" } });
r = await d.send("/login/2fa", { method: "POST", form: { code: "654321" } }); assert.match(r.text, /Too many wrong codes/);
r = await d.send("/login/2fa", { method: "POST", form: { code: await totpAt(secret, step() + 1) } }); assert.match(r.text, /timed out|Too many/, "challenge is dead after 5 tries");
console.log("✓ backup code signs in once only; five wrong codes ends the attempt");

// tech on admin's remembered phone still needs their own set-up
r = await a.send("/logout"); r = await a.send("/login", { method: "POST", form: { email: "tech@b.com", password: "password-123" } });
assert.equal(r.loc, "/login/2fa"); assert.match((await a.send("/login/2fa")).text, /Set up two-step sign-in/);
console.log("✓ a remembered phone only skips the code for the person who was remembered");

// the wrong codes above count toward the 15-minute lockout (8 per address)
await phone().send("/login", { method: "POST", form: { email: "tech@b.com", password: "wrong-password" } }); // 8th failure from this address
r = await phone().send("/login", { method: "POST", form: { email: "tech@b.com", password: "password-123" } }); assert.match(r.text, /Too many failed attempts/);
console.log("✓ wrong codes count toward the 15-minute lockout");
env.DB.raw.prepare("DELETE FROM login_attempts").run();
// ---- users screen, reset (lost phone), new backup codes
const users = JSON.parse((await c.send("/api/users")).text).users;
const adm = users.find((u) => u.id === "u_admin"); assert.ok(adm.totp_enabled_at); assert.equal(adm.backup_left, 9);
assert.equal(users.find((u) => u.id === "u_tech").totp_enabled_at, null);
r = await c.send("/api/me/backup-codes", { method: "POST" }); const fresh = JSON.parse(r.text).codes; assert.equal(fresh.length, 10);
const e = phone(); await e.send("/login", { method: "POST", form: { email: "admin@b.com", password: "password-123" } });
r = await e.send("/login/2fa", { method: "POST", form: { code: codes[1] } }); assert.equal(r.status, 401); assert.match(r.text, /That code didn/, "old backup codes stopped working");
r = await e.send("/login/2fa", { method: "POST", form: { code: fresh[0] } }); assert.equal(r.loc, "/forms/", "new backup code works");
// tech sets up, then loses phone; admin resets
const t = phone(); await t.send("/login", { method: "POST", form: { email: "tech@b.com", password: "password-123" } });
const tsec = (await t.send("/login/2fa")).text.match(/<div class="secret">([A-Z2-7 ]+)<\/div>/)[1].replace(/ /g, "");
await t.send("/login/2fa", { method: "POST", form: { code: await totpAt(tsec, step()) } }); await t.send("/login/2fa", { method: "POST", form: { saved: "on" } });
assert.equal((await t.send("/api/home")).status, 200);
assert.equal((await t.send("/api/users/u_tech/reset-2fa", { method: "POST" })).status, 403, "only admin can reset");
r = await c.send("/api/users/u_tech/reset-2fa", { method: "POST" }); assert.equal(JSON.parse(r.text).success, true);
assert.equal((await t.send("/api/home")).status, 401, "signed out everywhere");
r = await t.send("/login", { method: "POST", form: { email: "tech@b.com", password: "password-123" } });
assert.equal(r.loc, "/login/2fa", "remembered phone forgotten too"); assert.match((await t.send("/login/2fa")).text, /Set up two-step sign-in/);
console.log("✓ admin sees who has it on; new backup codes replace the old ones; reset signs the person out and they set up again");

// ---- emergency switch
env.TWO_FACTOR_OFF = "1"; const f = phone();
r = await f.send("/login", { method: "POST", form: { email: "admin@b.com", password: "password-123" } }); assert.equal(r.loc, "/forms/"); assert.ok(f.jar.boomops_session);
console.log("✓ emergency switch TWO_FACTOR_OFF=1 lets password-only sign-in through");
console.log("UPDATE 31 TESTS PASSED");
