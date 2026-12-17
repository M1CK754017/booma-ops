// Update 78: SOPs – starter wording, publishing, signing once, re-signing after a change, the team's status.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const { sopHtml } = await import(ROOT + "/src/lib/sopmd.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l" };
const db = env.DB.raw;
const pw = await hashPassword("password-123");
for (const [id, email, name, role] of [["u_admin", "a@b.com", "Michael Johnson", "admin"], ["u_off", "o@b.com", "Olive Office", "office"], ["u_tech", "t@b.com", "Sam Nguyen", "technician"], ["u_book", "k@b.com", "Bea Books", "office"]])
  db.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const A = await login("a@b.com"), O = await login("o@b.com"), T = await login("t@b.com");
const call = async (cookie, path, method = "GET", body, headers = {}) => {
  const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: cookie, ...(body ? { "Content-Type": "application/json" } : {}), "User-Agent": "TestPhone/1.0", "CF-Connecting-IP": "203.0.113.9", ...headers }, body: body ? JSON.stringify(body) : undefined }), env, ctx);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, j, headers: r.headers };
};
const png = "data:image/png;base64," + Buffer.from(Uint8Array.from({ length: 600 }, (_, i) => (i * 37) % 256)).toString("base64");

// formatting
assert.equal(sopHtml("# Head\n- a **b**\n  - sub\n1. one\n2. <x>\ntext"), "<h3>Head</h3>\n<ul><li>a <strong>b</strong><ul><li>sub</li></ul></li></ul>\n<ol><li>one</li><li>&lt;x&gt;</li></ol>\n<p>text</p>");
console.log("✓ wording formats headings, bullets with sub-bullets, steps and bold; HTML is escaped");

// technicians see nothing until something is published; admin opening SOPs loads the 16 starters as unpublished drafts
// (update 83: the starter workplace policies are tested in u83-test – kept out of this one)
db.prepare("INSERT INTO app_settings (key, value) VALUES ('policies_seeded', 'test')").run();
let r = await call(T, "/api/sops"); assert.deepEqual([r.j.sops.length, r.j.toSign], [0, 0]);
r = await call(A, "/api/sops");
assert.equal(r.j.sops.length, 16); assert.ok(r.j.sops.every((s) => s.status === "unpublished" && s.changed));
assert.equal(r.j.sops[4].draft.title, "Entering roof spaces"); assert.equal(r.j.sops[4].draft.ref, "SOP 04");
assert.equal((await call(A, "/api/sops")).j.sops.length, 16, "seeded once only");
r = await call(T, "/api/sops/sop_roofspace"); assert.equal(r.status, 404);
assert.equal((await call(T, "/api/sops/sop_roofspace", "PUT", { title: "x", body: "y" })).status, 403, "technicians can't edit");
assert.equal((await call(O, "/api/sops/publish-all", "POST", {})).status, 403, "publishing everything at once is admin only");
console.log("✓ 16 starter SOPs load as unpublished working copies; technicians see none; editing is admin/office");

// edit + preview + publish all
r = await call(O, "/api/sops/sop_ppe", "PUT", { ref: "SOP 10", title: "PPE and hygiene", body: "# Purpose\nStay safe." });
assert.equal(r.status, 200);
assert.match((await call(O, "/api/sops/preview", "POST", { body: "# Hi" })).j.html, /<h3>Hi<\/h3>/);
r = await call(A, "/api/sops/publish-all", "POST", { changeNote: "First issue" }); assert.equal(r.j.published, 16);
assert.equal((await call(A, "/api/sops/publish-all", "POST", {})).j.published, 0, "nothing left to publish");
r = await call(T, "/api/me"); assert.equal(r.j.sopsToSign, 16);
r = await call(T, "/api/sops"); assert.equal(r.j.toSign, 16); assert.ok(r.j.sops.every((s) => s.status === "tosign" && !s.draft));
r = await call(A, "/api/home"); assert.equal(r.j.sopsOutstanding, 64, "4 people × 16");
console.log("✓ publish all: everyone (4 people) has 16 to sign; Home shows 64 signatures to come");

// read + sign
r = await call(T, "/api/sops/sop_roofspace");
assert.equal(r.j.current.version, 1); assert.match(r.j.current.html, /Before going up/); assert.equal(r.j.draft, undefined);
const v1 = r.j.current.versionId;
assert.equal((await call(T, "/api/sops/sop_roofspace/sign", "POST", { versionId: v1, agree: false, typedName: "Sam Nguyen", signature: png })).status, 400);
assert.equal((await call(T, "/api/sops/sop_roofspace/sign", "POST", { versionId: v1, agree: true, typedName: "S", signature: png })).status, 400);
assert.equal((await call(T, "/api/sops/sop_roofspace/sign", "POST", { versionId: v1, agree: true, typedName: "Sam Nguyen", signature: "data:image/png;base64,AAAA" })).status, 400);
assert.equal((await call(T, "/api/sops/sop_roofspace/sign", "POST", { versionId: "old", agree: true, typedName: "Sam Nguyen", signature: png })).status, 409);
r = await call(T, "/api/sops/sop_roofspace/sign", "POST", { versionId: v1, agree: true, typedName: "Sam Nguyen", signature: png });
assert.equal(r.status, 200); assert.equal(r.j.toSign, 15);
const sid = r.j.id;
assert.equal((await call(T, "/api/sops/sop_roofspace/sign", "POST", { versionId: v1, agree: true, typedName: "Sam Nguyen", signature: png })).j.already, true);
const row = db.prepare("SELECT * FROM sop_signoffs WHERE id = ?").get(sid);
assert.deepEqual([row.user_id, row.typed_name, row.ip, row.user_agent, row.signed_by], ["u_tech", "Sam Nguyen", "203.0.113.9", "TestPhone/1.0", null]);
assert.match(row.statement, /will comply/); assert.match(row.hash, /^[0-9a-f]{64}$/);
r = await call(T, "/api/sop-signoffs/" + sid);
assert.equal(r.status, 200); assert.match(r.j, /Entering roof spaces/); assert.match(r.j, /Matches – unchanged since signing/); assert.match(r.j, /data:image\/png;base64,/); assert.match(r.j, /Sam Nguyen \(t@b.com\)/);
assert.equal((await call(O, "/api/sop-signoffs/" + sid)).status, 200, "office can open anyone's");
const T2 = await login("k@b.com");
assert.equal((await call(T2, "/api/sop-signoffs/" + sid)).status, 200, "office role");
console.log("✓ signing needs the tick, a typed name, a drawn signature and the current version; it's stored once with time, device and a fingerprint");

// tamper check
db.prepare("UPDATE sop_signoffs SET typed_name = 'Someone Else' WHERE id = ?").run(sid);
assert.match((await call(A, "/api/sop-signoffs/" + sid)).j, /DOES NOT MATCH/);
db.prepare("UPDATE sop_signoffs SET typed_name = 'Sam Nguyen' WHERE id = ?").run(sid);
console.log("✓ a changed record shows DOES NOT MATCH on the signed copy");

// small fix: still signed; real change: sign again
await call(O, "/api/sops/sop_roofspace", "PUT", { ref: "SOP 04", title: "Entering roof spaces", body: db.prepare("SELECT draft_body FROM sops WHERE id='sop_roofspace'").get().draft_body + "\nTypo fixed." });
r = await call(O, "/api/sops/sop_roofspace/publish", "POST", { needsResign: false, changeNote: "Spelling" }); assert.deepEqual([r.j.version, r.j.needsResign], [2, false]);
assert.equal((await call(O, "/api/sops/sop_roofspace/publish", "POST", {})).status, 400, "nothing changed");
r = await call(T, "/api/sops/sop_roofspace"); assert.equal(r.j.sop.status, "signed"); assert.equal(r.j.current.version, 2);
assert.equal((await call(T, "/api/me")).j.sopsToSign, 15);
await call(O, "/api/sops/sop_roofspace", "PUT", { ref: "SOP 04", title: "Entering roof spaces", body: "# New rule\nAlways test." });
r = await call(O, "/api/sops/sop_roofspace/publish", "POST", { needsResign: true, changeNote: "New test step" }); assert.equal(r.j.version, 3);
r = await call(T, "/api/sops/sop_roofspace"); assert.equal(r.j.sop.status, "resign"); assert.equal(r.j.sop.signedVersion, 1); assert.equal(r.j.current.changeNote, "New test step");
assert.equal((await call(T, "/api/me")).j.sopsToSign, 16);
r = await call(O, "/api/sops/sop_roofspace"); assert.deepEqual(r.j.versions.map((v) => [v.version, v.needsResign, v.signatures]), [[3, true, 0], [2, false, 0], [1, true, 1]]);
console.log("✓ a small fix keeps signatures; a real change asks everyone to sign again and shows what changed");

// status matrix + not required
r = await call(O, "/api/sops/status");
assert.equal(r.j.sops.length, 16); assert.equal(r.j.people.length, 4);
const sam = r.j.people.find((p) => p.userId === "u_tech"); assert.equal(sam.outstanding, 16); assert.equal(sam.cells.find((c) => c.sopId === "sop_roofspace").status, "resign");
assert.equal((await call(O, "/api/sops/required/u_book", "PUT", { required: false })).status, 403, "admin only");
assert.equal((await call(A, "/api/sops/required/u_book", "PUT", { required: false })).status, 200);
r = await call(O, "/api/sops/status"); assert.equal(r.j.people.length, 3); assert.deepEqual(r.j.notRequired.map((p) => p.name), ["Bea Books"]);
assert.equal((await call(T2, "/api/me")).j.sopsToSign, 0); assert.equal((await call(T2, "/api/sops")).j.required, false);
console.log("✓ who has signed: a row per person; admin can mark someone as not needing to sign");

// View as can't sign
r = await call(A, "/api/sops/sop_ppe/sign", "POST", { versionId: (await call(A, "/api/sops/sop_ppe")).j.current.versionId, agree: true, typedName: "Sam Nguyen", signature: png }, { "X-View-As": "u_tech" });
assert.equal(r.status, 403); assert.match(r.j.error, /View as/);
console.log("✓ View as can't sign for someone");

// archive
assert.equal((await call(O, "/api/sops/sop_conduct", "DELETE")).status, 403);
assert.equal((await call(A, "/api/sops/sop_conduct", "DELETE")).status, 200);
assert.equal((await call(T, "/api/sops")).j.sops.length, 15); assert.equal((await call(T, "/api/me")).j.sopsToSign, 15);
assert.equal((await call(T, "/api/sops/sop_conduct")).status, 404);
console.log("✓ an SOP taken out of use disappears for the team; its record stays");
console.log("UPDATE 78 TESTS PASSED");
