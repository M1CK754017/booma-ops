import { register } from "node:module";
register(new URL("./loader.mjs", import.meta.url).href);
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "y".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l" };
const add = async (id, email, role) => env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, id, role, await hashPassword("pw-pw-pw-pw"));
await add("u_admin", "boss@b.au", "admin"); await add("u_office", "office@b.au", "office");
const ctx = { waitUntil() {} };
async function login(email, pw) {
  const r = await worker.fetch(new Request("http://x/login", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "email=" + encodeURIComponent(email) + "&password=" + encodeURIComponent(pw || "pw-pw-pw-pw") }), env, ctx);
  const c = r.headers.get("set-cookie"); return c && c.includes("boomops_session=") && !c.includes("boomops_session=;") ? c.split(";")[0] : null;
}
const callAs = (cookie) => async (m, path, body) => { const r = await worker.fetch(new Request("http://x" + path, { method: m, headers: { cookie, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), env, ctx); return { status: r.status, j: await r.json() }; };
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.log("FAIL", m, JSON.stringify(a), "!=", JSON.stringify(b)); process.exit(1); } };
const admin = callAs(await login("boss@b.au")), office = callAs(await login("office@b.au"));
eq((await office("GET", "/api/users")).status, 403, "office can't list users");
eq((await office("POST", "/api/users", { name: "X", email: "x@b.au", role: "admin", password: "aaaaaaaaaaaa" })).status, 403, "office can't add");
let r = await admin("GET", "/api/users"); eq([r.j.users.length, r.j.me], [2, "u_admin"], "list");
eq((await admin("POST", "/api/users", { name: "Sam", email: "sam@b.au", role: "technician", password: "short" })).j.error, "The password needs at least 10 characters.", "password length");
eq((await admin("POST", "/api/users", { name: "Sam", email: "bad", role: "technician", password: "long-enough-1" })).status, 400, "email check");
eq((await admin("POST", "/api/users", { name: "Sam", email: "sam@b.au", role: "boss", password: "long-enough-1" })).status, 400, "role check");
r = await admin("POST", "/api/users", { name: "Sam Nguyen", email: "Sam@B.au ", role: "technician", phone: "0412", licence: "PMT1", password: "long-enough-1" });
eq([r.status, r.j.user.email, r.j.user.role, r.j.user.licence_numbers], [201, "sam@b.au", "technician", "PMT1"], "created");
const samId = r.j.user.id;
eq((await admin("POST", "/api/users", { name: "Sam 2", email: "SAM@b.au", role: "technician", password: "long-enough-1" })).status, 409, "duplicate email");
const samCookie = await login("sam@b.au", "long-enough-1"); eq(!!samCookie, true, "sam can sign in");
const sam = callAs(samCookie);
eq((await sam("GET", "/api/me")).j.user.role, "technician", "sam is technician");
r = await admin("GET", "/api/users"); eq(!!r.j.users.find((u) => u.id === samId).last_sign_in, true, "last sign-in shown");
// edit
r = await admin("PUT", "/api/users/" + samId, { name: "Samuel Nguyen", email: "sam@b.au", role: "office", phone: "", licence: "PMT1, QBCC2" });
eq([r.j.user.name, r.j.user.role, r.j.user.phone, r.j.user.licence_numbers], ["Samuel Nguyen", "office", null, "PMT1, QBCC2"], "edited");
eq((await admin("PUT", "/api/users/" + samId, { name: "S", email: "office@b.au", role: "office" })).status, 409, "email taken on edit");
// guard rails
eq((await admin("PUT", "/api/users/u_admin", { name: "Boss", email: "boss@b.au", role: "office" })).j.error, "You can't remove your own admin access.", "own admin");
eq((await admin("POST", "/api/users/u_admin/active", { active: false })).j.error, "You can't turn off your own account.", "own account");
// reset password signs sam out
r = await admin("POST", "/api/users/" + samId + "/password", { password: "brand-new-pass" }); eq(r.status, 200, "reset");
eq((await sam("GET", "/api/me")).status, 401, "old session ended");
eq(await login("sam@b.au", "long-enough-1"), null, "old password refused");
const sam2 = callAs(await login("sam@b.au", "brand-new-pass")); eq((await sam2("GET", "/api/me")).status, 200, "new password works");
// turn off / on
r = await admin("POST", "/api/users/" + samId + "/active", { active: false }); eq(r.j.user.active, 0, "off");
eq((await sam2("GET", "/api/me")).status, 401, "signed out when turned off");
eq(await login("sam@b.au", "brand-new-pass"), null, "can't sign in when off");
await admin("POST", "/api/users/" + samId + "/active", { active: true });
eq(!!(await login("sam@b.au", "brand-new-pass")), true, "back on");
// own password reset keeps own session
eq((await admin("POST", "/api/users/u_admin/password", { password: "boss-new-pass-1" })).status, 200, "own reset");
eq((await admin("GET", "/api/users")).status, 200, "still signed in after own reset");
console.log("USER TESTS PASSED");
