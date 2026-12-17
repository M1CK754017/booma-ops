// Update 85: "What's this post about?" – rewrite draft posts from the owner's outline, per clip and per platform, with undo.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, ghlState, makeAI, makeMedia, aiState, mediaState } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), MEDIA: makeMedia(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", PUBLIC_BASE_URL: "https://app.example.com", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_WEBSITE: "www.boomapests.com.au" };
const db = env.DB.raw;
const pw = await hashPassword("password-123");
db.prepare("INSERT INTO users (id,email,name,role,password_hash,ghl_user_id) VALUES ('u_admin','a@b.com','Michael Johnson','admin',?,'u_mj'), ('u_off','o@b.com','Olive','office',?,NULL), ('u_tech','t@b.com','Sam Nguyen','technician',?,'u_sam')").run(pw, pw, pw);
db.prepare("INSERT INTO customers (id, name, phone, address, ghl_contact_id) VALUES ('cu_j','Jasmin Spletter','0447 895 616','259 Brighton Road, Sandgate QLD 4017','c_jasmin')").run();
db.prepare("INSERT INTO form_submissions (id, template_key, template_version, report_number, customer_id, technician_id, status, data, submitted_at, appointment_id) VALUES ('s1','pest-service-report',1,'BPC-GPR-1','cu_j','u_tech','submitted',?, ?, 'e1')").run(JSON.stringify({ targetPests: ["German cockroaches"], serviceType: ["Internal"] }), new Date().toISOString());
const ctx = { tasks: [], waitUntil(p) { this.tasks.push(p); } };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const A = await login("a@b.com"), O = await login("o@b.com"), T = await login("t@b.com");
const call = async (cookie, path, method = "GET", body, headers = {}) => {
  const raw = body instanceof Uint8Array || Buffer.isBuffer(body);
  const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: cookie, ...(body && !raw ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? (raw ? body : JSON.stringify(body)) : undefined }), env, ctx);
  const ct = r.headers.get("Content-Type") || ""; let j;
  if (ct.includes("json")) j = await r.json(); else j = new Uint8Array(await r.arrayBuffer());
  return { status: r.status, j, headers: r.headers };
};
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 1)]);
const OUT = "Found West Indian drywood termites, took the frass to confirm and have recommended treatment options";

// technician uploads with a "what did you find" note → the note becomes the outline
let r = await call(T, "/api/social/job/e1/media?kind=photo&w=1200&h=900&note=" + encodeURIComponent("Drywood termites in the window frame"), "POST", jpeg, { "Content-Type": "image/jpeg" });
const photoId = r.j.id;
await call(A, `/api/social/media/${photoId}/analyse`, "POST", {});
assert.match(aiState.lastCaptionPrompt, /Technician's note: Drywood termites in the window frame/, "first captions use the technician's note");
assert.ok(db.prepare("SELECT scene FROM social_media WHERE id = ?").get(photoId).scene, "what the AI saw is kept");
r = await call(A, `/api/social/media/${photoId}`);
assert.equal(r.j.media.outline, "Drywood termites in the window frame");
assert.ok(Array.isArray(r.j.ideas));
const before = Object.fromEntries(r.j.media.posts.map((p) => [p.platform, p.caption]));
assert.equal(r.j.media.posts.every((p) => p.canUndo === false && p.writtenBy === "ai"), true);
console.log("✓ the technician's note starts the outline; the scene is kept for rewrites");

// guards
assert.equal((await call(O, `/api/social/media/${photoId}/rewrite`, "POST", { outline: OUT })).status, 403);
assert.equal((await call(T, `/api/social/media/${photoId}/rewrite`, "POST", { outline: OUT })).status, 403);
assert.equal((await call(A, `/api/social/media/${photoId}/rewrite`, "POST", { outline: "hi" })).status, 400);

// rewrite all
const qBefore = aiState.calls.filter((c) => c.task === "query").length;
r = await call(A, `/api/social/media/${photoId}/rewrite`, "POST", { outline: OUT, tone: "expert" });
assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(r.j.updated, 3); assert.deepEqual(r.j.skipped, []);
assert.equal(aiState.calls.filter((c) => c.task === "query").length, qBefore, "the stored scene is reused – no second look at the photo");
assert.match(aiState.lastRewritePrompt, /West Indian drywood termites, took the frass/);
assert.match(aiState.lastRewritePrompt, /Tone: expert/);
assert.match(aiState.lastRewriteSystem, /Never add product or chemical names, prices, guarantees/);
assert.match(aiState.lastRewriteSystem, /recommended, don't say it was done/);
let m = r.j.media;
assert.equal(m.outline, OUT);
assert.match(m.posts.find((p) => p.platform === "facebook").caption, /West Indian drywood termites/);
assert.equal(m.posts.every((p) => p.canUndo && p.writtenBy === "ai-outline" && p.outline === OUT), true);
console.log("✓ Rewrite with AI: every draft rewritten from the outline, facts-only rules and tone in the prompt");

// undo one, redo
const fb = m.posts.find((p) => p.platform === "facebook");
r = await call(A, `/api/social/posts/${fb.id}/undo`, "POST", {});
assert.equal(r.status, 200);
m = (await call(A, `/api/social/media/${photoId}`)).j.media;
assert.equal(m.posts.find((p) => p.id === fb.id).caption, before.facebook, "undo brings back the earlier wording");
await call(A, `/api/social/posts/${fb.id}/undo`, "POST", {});
assert.match((await call(A, `/api/social/media/${photoId}`)).j.media.posts.find((p) => p.id === fb.id).caption, /drywood/, "undo again swaps back");
console.log("✓ Undo swaps the last rewrite back (and forward)");

// one platform only; privacy check
aiState.rewriteCaptions = { instagram: { caption: "Termites at Jasmin's place, 259 Brighton Road" }, facebook: { caption: "Should not be used" } };
r = await call(A, `/api/social/media/${photoId}/rewrite`, "POST", { outline: OUT + ". Short version please", platform: "instagram" });
assert.equal(r.j.updated, 0); assert.equal(r.j.skipped.length, 1); assert.equal(r.j.skipped[0].platform, "instagram"); assert.match(r.j.skipped[0].why, /not used/);
m = r.j.media;
assert.match(m.posts.find((p) => p.platform === "instagram").caption, /frass/, "a caption that names the customer or street isn't used");
assert.match(m.posts.find((p) => p.platform === "facebook").caption, /drywood/, "other platforms aren't touched");
assert.equal(m.outline, OUT, "a one-platform rewrite doesn't change the main outline");
aiState.rewriteCaptions = null;
console.log("✓ one platform at a time; the privacy check still blocks names and addresses");

// manual edit marks owner; scheduled posts are left alone
const tk = m.posts.find((p) => p.platform === "facebook");
await call(A, `/api/social/posts/${tk.id}`, "PUT", { caption: "My own words about the termites" });
assert.equal((await call(A, `/api/social/media/${photoId}`)).j.media.posts.find((p) => p.id === tk.id).writtenBy, "owner");
db.prepare("UPDATE social_posts SET status = 'scheduled' WHERE media_id = ? AND platform != 'gbp'").run(photoId);
r = await call(A, `/api/social/media/${photoId}/rewrite`, "POST", { outline: OUT });
assert.equal(r.j.updated, 1, "only the draft one is rewritten");
assert.equal((await call(A, `/api/social/posts/${tk.id}/undo`, "POST", {})).status, 409);
db.prepare("UPDATE social_posts SET status = 'scheduled' WHERE media_id = ?").run(photoId);
r = await call(A, `/api/social/media/${photoId}/rewrite`, "POST", { outline: OUT });
assert.equal(r.status, 409); assert.match(r.j.error, /cancel/);
console.log("✓ your own edits are marked; scheduled posts are never rewritten");

// video: a separate story per clip
r = await call(T, "/api/social/job/e1/media?kind=video&w=1080&h=1920&dur=30", "POST", Buffer.alloc(5000, 2), { "Content-Type": "video/quicktime" });
const videoId = r.j.id; aiState.frameFinds = {};
await call(A, `/api/social/media/${videoId}/analyse`, "POST", {});
m = (await call(A, `/api/social/media/${videoId}`)).j.media;
const starts = [...new Set(m.posts.map((p) => p.clipStart))];
assert.equal(starts.length, 2, "two clips");
r = await call(A, `/api/social/media/${videoId}/rewrite`, "POST", { outline: "Clip two: the frass pellets up close", clipStart: starts[1] });
assert.equal(r.j.updated, 5);
m = r.j.media;
assert.equal(m.posts.filter((p) => p.clipStart === starts[1]).every((p) => p.outline === "Clip two: the frass pellets up close"), true);
assert.equal(m.posts.filter((p) => p.clipStart === starts[0]).every((p) => !p.canUndo), true, "the other clip isn't touched");
assert.notEqual(m.outline, "Clip two: the frass pellets up close", "a clip's story doesn't replace the whole video's outline");
console.log("✓ video: each clip can have its own story");
console.log("ALL u85 OK");
