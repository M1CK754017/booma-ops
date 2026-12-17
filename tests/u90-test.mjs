// Update 90: when Cloudflare retires an AI model, Booma moves on to a backup, remembers it and says so in Settings.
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
const KIMI = "@cf/moonshotai/kimi-k2.6", LLAMA = "@cf/meta/llama-3.3-70b-instruct-fp8-fast", MISTRAL = "@cf/mistralai/mistral-small-3.1-24b-instruct", SCOUT = "@cf/meta/llama-4-scout-17b-16e-instruct";
const { AI_DEFAULTS } = await import(ROOT + "/src/lib/ai.js");
assert.equal(AI_DEFAULTS.textModel, LLAMA, "new default writing model");
const setSocial = (patch) => { const row = db.prepare("SELECT value FROM app_settings WHERE key = 'social'").get(); const v = row ? JSON.parse(row.value) : {}; db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('social', ?)").run(JSON.stringify({ ...v, ...patch })); };
const calls = () => aiState.calls.filter((c) => c.task === "chat").map((c) => c.model);

let r = await call(T, "/api/social/job/e1/media?kind=photo&w=1200&h=900&note=" + encodeURIComponent("Drywood termites in the window frame"), "POST", jpeg, { "Content-Type": "image/jpeg" });
const id = r.j.id;
await call(A, `/api/social/media/${id}/analyse`, "POST", {});

// Michael's saved setting still says kimi-k2.6, which Cloudflare has retired
setSocial({ textModel: KIMI });
aiState.retired = [KIMI];
aiState.calls.length = 0;
r = await call(A, `/api/social/media/${id}/rewrite`, "POST", { outline: "Found West Indian drywood termites and recommended treatment options" });
assert.equal(r.status, 200, JSON.stringify(r.j));
assert.ok(r.j.updated > 0);
assert.deepEqual(calls(), [KIMI, LLAMA], "tried kimi, then the backup");
const llamaCall = aiState.calls.find((c) => c.model === LLAMA);
assert.ok(llamaCall.keys.includes("max_tokens") && !llamaCall.keys.includes("max_completion_tokens"), "Llama gets max_tokens");
const ret = JSON.parse(db.prepare("SELECT value FROM app_settings WHERE key = 'ai_retired'").get().value);
assert.match(ret[KIMI].message, /deprecated on 2026-11-20/); assert.equal(ret[KIMI].usedInstead, LLAMA);
aiState.calls.length = 0;
await call(A, `/api/social/media/${id}/rewrite`, "POST", { outline: "Found West Indian drywood termites and recommended treatment options" });
assert.deepEqual(calls(), [LLAMA], "next time the retired one is skipped – no wasted run");
console.log("✓ a retired writing model is skipped for a backup, remembered, and not tried again");

// Settings shows it
r = await call(A, "/api/social/settings");
assert.equal(r.j.ai.retired[KIMI].usedInstead, LLAMA);
console.log("✓ Settings › Social media is told which model was retired and what's used instead");

// an OpenAI-style model that refuses one token setting gets the other
setSocial({ textModel: "@cf/openai/gpt-oss-120b" });
aiState.rejectKey = "max_completion_tokens"; aiState.calls.length = 0;
r = await call(A, `/api/social/media/${id}/rewrite`, "POST", { outline: "Found West Indian drywood termites and recommended treatment options" });
assert.equal(r.status, 200, JSON.stringify(r.j));
assert.deepEqual(calls(), ["@cf/openai/gpt-oss-120b", "@cf/openai/gpt-oss-120b"]);
assert.ok(aiState.calls.at(-1).keys.includes("max_tokens"));
aiState.rejectKey = null;
console.log("✓ a model that wants max_tokens instead of max_completion_tokens is asked again the right way");

// all retired → a plain message pointing to Settings
aiState.retired = [KIMI, LLAMA, MISTRAL, SCOUT, "@cf/openai/gpt-oss-120b"];
r = await call(A, `/api/social/media/${id}/rewrite`, "POST", { outline: "Found West Indian drywood termites and recommended treatment options" });
assert.equal(r.status, 502); assert.match(r.j.error, /retired the AI model for writing captions .* Settings › Business › Social media › AI models/);
// other faults aren't treated as retirement
aiState.retired = []; aiState.fail = true; aiState.calls.length = 0;
r = await call(A, `/api/social/media/${id}/rewrite`, "POST", { outline: "Found West Indian drywood termites and recommended treatment options" });
assert.equal(r.status, 502); assert.match(r.j.error, /AI is down/); assert.equal(aiState.calls.length, 1, "no backups for an ordinary fault");
aiState.fail = false;
console.log("✓ all retired → clear message; an ordinary fault isn't mistaken for a retirement");

// photos: the vision model retired
setSocial({ textModel: LLAMA, visionModel: "@cf/moondream/moondream3.1-9B-A2B" });
db.prepare("DELETE FROM app_settings WHERE key = 'ai_retired'").run();
aiState.retired = ["@cf/moondream/moondream3.1-9B-A2B"];
r = await call(T, "/api/social/job/e1/media?kind=photo&w=1200&h=900", "POST", jpeg, { "Content-Type": "image/jpeg" });
const id2 = r.j.id;
r = await call(A, `/api/social/media/${id2}/analyse`, "POST", {});
assert.equal(r.status, 200, JSON.stringify(r.j));
const m2 = db.prepare("SELECT privacy_status FROM social_media WHERE id = ?").get(id2);
assert.notEqual(m2.privacy_status, "clear", "privacy can't be checked by AI → left for a person to check: " + m2.privacy_status);
assert.ok(JSON.parse(db.prepare("SELECT value FROM app_settings WHERE key = 'ai_retired'").get().value)["@cf/moondream/moondream3.1-9B-A2B"]);
r = await call(A, "/api/social/settings");
assert.ok(r.j.ai.retired["@cf/moondream/moondream3.1-9B-A2B"]);
console.log("✓ a retired photo model is noted; photos fall back to 'check by eye'");
aiState.retired = [];
console.log("ALL u90 OK");
