// Update 98: OpenAI / Anthropic models through Cloudflare AI Gateway – gateway named on each request, falls back to
// Cloudflare's own model on any fault, temperature retry, gateway name + choices in settings, boxes stay on moondream.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, makeAI, aiState } from "./shims.mjs";
stubFetch();
const ROOT = process.env.BOOMA_ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const ai = await import(ROOT + "/src/lib/ai.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, AI: makeAI(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l",
  PUBLIC_BASE_URL: "https://app.example.com", BUSINESS_NAME: "Booma Pest Control" };
const pw = await hashPassword("password-123");
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run("u_admin", "admin@b.com", "Michael Johnson", "admin", pw);
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run("u_tech", "tech@b.com", "Sam Nguyen", "technician", pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const ask = () => ai.askJson(env, "Reply with JSON only.", "Say hi", { purpose: "test" });
const last = () => aiState.calls[aiState.calls.length - 1];

// ---- settings: choices, gateway name ----
let r = await J(admin, "/api/social/settings");
assert.equal(r.settings.aiGateway, "default");
assert.ok(r.ai.choices.some((c) => c.model === "openai/gpt-4.1-mini") && r.ai.choices[0].model.startsWith("@cf/"));
assert.equal(r.ai.gatewayProblem, null);
assert.equal((await J(tech, "/api/social/settings", "PUT", { aiGateway: "x" })).__status, 403);
r = await J(admin, "/api/social/settings", "PUT", { textModel: "openai/gpt-4.1-mini", aiGateway: " Booma Gateway!! " });
assert.equal(r.__status, 200, JSON.stringify(r));
r = await J(admin, "/api/social/settings");
assert.equal(r.settings.textModel, "openai/gpt-4.1-mini"); assert.equal(r.settings.aiGateway, "boomagateway");
await J(admin, "/api/social/settings", "PUT", { aiGateway: "" });
assert.equal((await J(admin, "/api/social/settings")).settings.aiGateway, "default", "blank goes back to default");
console.log("✓ Settings list the writing choices; gateway name saved (cleaned, blank = default); admin only");

// ---- Cloudflare models don't name a gateway; OpenAI ones do ----
await J(admin, "/api/social/settings", "PUT", { textModel: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" });
await ask(); assert.equal(last().model, "@cf/meta/llama-3.3-70b-instruct-fp8-fast"); assert.equal(last().gateway, undefined);
await J(admin, "/api/social/settings", "PUT", { textModel: "openai/gpt-4.1-mini", aiGateway: "booma" });
await ask(); assert.equal(last().model, "openai/gpt-4.1-mini"); assert.equal(last().gateway, "booma");
assert.ok(last().keys.includes("max_tokens") && last().keys.includes("temperature"));
console.log("✓ Cloudflare models run as before; OpenAI models go through the named AI Gateway with max_tokens");

// ---- a model that refuses temperature is asked again without it ----
aiState.rejectTemperature = true; aiState.calls.length = 0;
await ask();
assert.equal(aiState.calls.length, 2); assert.ok(!aiState.calls[1].keys.includes("temperature")); assert.equal(aiState.calls[1].model, "openai/gpt-4.1-mini");
aiState.rejectTemperature = false;
console.log("✓ A model that refuses a temperature is asked again without one");

// ---- gateway fault: falls back to Cloudflare, notes it, clears once working ----
aiState.gatewayFail = "2001: Insufficient credits"; aiState.calls.length = 0;
await ask();
assert.equal(aiState.calls[0].model, "openai/gpt-4.1-mini"); assert.equal(aiState.calls[1].model, "@cf/meta/llama-3.3-70b-instruct-fp8-fast"); assert.equal(aiState.calls[1].gateway, undefined);
r = await J(admin, "/api/social/settings");
assert.equal(r.ai.gatewayProblem.model, "openai/gpt-4.1-mini"); assert.match(r.ai.gatewayProblem.message, /Insufficient credits/);
assert.ok(!r.ai.retired["openai/gpt-4.1-mini"], "not marked retired");
aiState.gatewayFail = null;
await ask(); assert.equal(last().model, "openai/gpt-4.1-mini");
assert.equal((await J(admin, "/api/social/settings")).ai.gatewayProblem, null, "cleared once it works again");
console.log("✓ If OpenAI fails (e.g. no credits) Booma uses Cloudflare's model, shows why in Settings, and clears it once OpenAI works");

// ---- monthly limit still stops it ----
const n = await ai.aiUsedThisMonth(env);
await J(admin, "/api/social/settings", "PUT", { monthlyLimit: n });
aiState.calls.length = 0;
await assert.rejects(ask(), (e) => e.status === 429); assert.equal(aiState.calls.length, 0);
await J(admin, "/api/social/settings", "PUT", { monthlyLimit: 400 });
console.log("✓ The monthly AI limit still stops it (no fallback round the limit)");

// ---- photo boxes stay on moondream; questions can use another model ----
await J(admin, "/api/social/settings", "PUT", { visionModel: "openai/gpt-4.1-mini" });
aiState.calls.length = 0;
const boxes = await ai.detect(env, new Uint8Array([1, 2, 3]), "face", { width: 1000, height: 1000 });
assert.equal(aiState.calls[0].model, ai.AI_DEFAULTS.visionModel); assert.equal(boxes.length, 1);
await ai.askImage(env, new Uint8Array([1, 2, 3]), "What is this?");
assert.equal(last().model, "openai/gpt-4.1-mini"); assert.equal(last().gateway, "booma");
console.log("✓ Blurring faces/number plates always uses Cloudflare's moondream; photo questions can use the chosen model");

// ---- the report write-up uses it too ----
await J(admin, "/api/social/settings", "PUT", { visionModel: "" });
r = await J(tech, "/api/submissions", "POST", { templateKey: "third-party-report" });
assert.equal(r.__status, 201, JSON.stringify(r).slice(0, 200));
aiState.calls.length = 0;
r = await J(tech, `/api/submissions/${r.submission.id}/ai-draft`, "POST", { notes: "Tenant reported bites in main bedroom. Bird mites on sill, myna nest in roof void. Removed nest and treated." });
assert.equal(r.__status, 200, JSON.stringify(r)); assert.equal(aiState.calls[0].model, "openai/gpt-4.1-mini"); assert.equal(aiState.calls[0].gateway, "booma");
console.log("✓ Third Party Report 'Write it up from my notes' uses the chosen OpenAI model");
console.log("u98: all passed");
