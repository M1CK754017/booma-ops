/*
 * Update 80: the one place Booma talks to AI (like src/lib/messaging.js for SMS/email).
 * Runs on Cloudflare's own AI (the `AI` binding in wrangler.toml): Cloudflare-hosted models by default, and – through
 * Cloudflare AI Gateway unified billing – OpenAI/Anthropic models by changing the model name in
 * Settings › Business › Social media. Michael chose Cloudflare so there's no separate AI account or key.
 *
 * Every call counts towards a monthly limit (Settings), so a fault can't run up a bill.
 */
import { HttpError } from "./http.js";

export const AI_DEFAULTS = {
  visionModel: "@cf/moondream/moondream3.1-9B-A2B", // finds things to blur (detect) and describes frames (query)
  textModel: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", // writes captions and picks clips (update 90: kimi-k2.6 was retired on 20 Nov 2026)
  monthlyLimit: 400,                                  // AI runs per month
  aiGateway: "default"                                // update 98: the Cloudflare AI Gateway that bills OpenAI/Anthropic models
};

// Update 98: suggestions for the "Writing" model box. Cloudflare's own model is free within the Workers allowance;
// the others are paid from AI Gateway credits (Cloudflare dashboard › AI › AI Gateway › Credits).
export const TEXT_MODEL_CHOICES = [
  { model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", label: "Cloudflare Llama 3.3 (free, standard)" },
  { model: "openai/gpt-4.1-mini", label: "OpenAI GPT-4.1 mini (ChatGPT family, cheap)" },
  { model: "openai/gpt-4.1", label: "OpenAI GPT-4.1 (ChatGPT family, best writing)" },
  { model: "anthropic/claude-sonnet-5", label: "Anthropic Claude Sonnet 5" }
];
/** True for a model from another provider (OpenAI, Anthropic, Google …) that has to go through AI Gateway. */
export const isThirdParty = (model) => !/^@(cf|hf)\//.test(String(model || ""));

// Update 90: Cloudflare retires models from time to time. When the chosen one has been retired, Booma tries these in
// order, remembers the retirement (Settings › Social media shows it) and keeps working.
export const TEXT_BACKUPS = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/mistralai/mistral-small-3.1-24b-instruct", "@cf/meta/llama-4-scout-17b-16e-instruct"];
export const VISION_QUERY_BACKUPS = ["@cf/meta/llama-4-scout-17b-16e-instruct"]; // asks about a photo (chat-style); can't draw boxes
const RETIRED_RE = /deprecat|retired|\b5028\b|no such model|model .*not (found|available)|\b5007\b/i;
export const isRetiredError = (err) => RETIRED_RE.test(String(err?.message || err || ""));

export async function retiredModels(env) {
  try { const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'ai_retired'").first(); return r ? JSON.parse(r.value) : {}; } catch { return {}; }
}
async function noteRetired(env, model, err, usedInstead) {
  const all = await retiredModels(env);
  all[model] = { at: new Date().toISOString(), message: String(err?.message || err).replace(/^The AI didn't answer: /, "").slice(0, 300), usedInstead: usedInstead || (all[model] && all[model].usedInstead) || "" };
  await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('ai_retired', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(all)).run().catch(() => {});
}
async function noteUsedInstead(env, model, instead) {
  const all = await retiredModels(env);
  if (all[model] && all[model].usedInstead !== instead) { all[model].usedInstead = instead; await env.DB.prepare("UPDATE app_settings SET value = ? WHERE key = 'ai_retired'").bind(JSON.stringify(all)).run().catch(() => {}); }
}
/**
 * Run `attempt(model)` with the chosen model, then the backups, skipping models known to be retired.
 * Only a "retired / no such model" answer moves on to the next one – any other fault is reported as it is
 * (update 98: except an AI Gateway model, which falls back to Cloudflare's on any fault).
 */
async function withBackups(env, chosen, backups, kind, attempt) {
  const retired = await retiredModels(env);
  const order = [chosen, ...backups.filter((m) => m !== chosen)];
  let lastErr = null;
  for (const model of order) {
    if (retired[model] && model !== order[order.length - 1]) { lastErr = lastErr || new Error(retired[model].message); continue; }
    try {
      const out = await attempt(model);
      if (model !== chosen) await noteUsedInstead(env, chosen, model);
      else if (isThirdParty(model)) await clearGatewayProblem(env, model);
      return out;
    } catch (err) {
      // Update 98: if OpenAI/Anthropic (through AI Gateway) fails for any reason – no credits, wrong gateway name, an
      // outage – Booma notes why and carries on with Cloudflare's own models so captions and write-ups keep working.
      // The monthly limit (429) and AI being off (501) still stop it.
      if (isThirdParty(model) && model === chosen && !isRetiredError(err) && ![429, 501].includes(err?.status)) {
        await noteGatewayProblem(env, model, err);
        lastErr = err;
        continue;
      }
      if (!isRetiredError(err)) throw err;
      await noteRetired(env, model, err);
      lastErr = err;
    }
  }
  throw new HttpError(502, `Cloudflare has retired the AI model for ${kind} (${chosen}) and the backups didn't work either. Choose another model in Settings › Business › Social media › AI models (advanced).`);
}

/** Update 98: the last time an AI Gateway model failed and Booma used Cloudflare's instead (shown in Settings). */
async function noteGatewayProblem(env, model, err) {
  const v = { model, at: new Date().toISOString(), message: String(err?.message || err).replace(/^The AI didn't answer: /, "").slice(0, 300) };
  await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('ai_gateway_problem', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(v)).run().catch(() => {});
}
export async function gatewayProblem(env) {
  try { const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'ai_gateway_problem'").first(); return r ? JSON.parse(r.value) : null; } catch { return null; }
}
async function clearGatewayProblem(env, model) {
  const p = await gatewayProblem(env);
  if (p && p.model === model) await env.DB.prepare("DELETE FROM app_settings WHERE key = 'ai_gateway_problem'").run().catch(() => {});
}

const month = () => new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 7);

export async function aiSettings(env) {
  try {
    const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'social'").first();
    const s = row ? JSON.parse(row.value) : {};
    return { ...AI_DEFAULTS, ...Object.fromEntries(Object.entries(s).filter(([k, v]) => k in AI_DEFAULTS && v !== "" && v != null)) };
  } catch { return { ...AI_DEFAULTS }; }
}

export async function aiUsedThisMonth(env) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE month = ?").bind(month()).first().catch(() => null);
  return r ? r.n : 0;
}

async function run(env, purpose, model, input) {
  if (!env.AI || typeof env.AI.run !== "function") throw new HttpError(501, "Cloudflare AI isn't switched on for Booma yet (the AI binding in wrangler.toml).");
  const s = await aiSettings(env);
  if ((await aiUsedThisMonth(env)) >= s.monthlyLimit) throw new HttpError(429, `This month's AI limit (${s.monthlyLimit} runs) has been reached. Raise it in Settings › Business › Social media.`);
  let ok = 1;
  try { return isThirdParty(model) ? await env.AI.run(model, input, { gateway: { id: s.aiGateway || "default" } }) : await env.AI.run(model, input); }
  catch (err) { ok = 0; throw new HttpError(502, "The AI didn't answer: " + String(err?.message || err).slice(0, 200)); }
  finally { await env.DB.prepare("INSERT INTO ai_usage (month, purpose, model, ok) VALUES (?, ?, ?, ?)").bind(month(), purpose, model, ok).run().catch(() => {}); }
}

const dataUri = (bytes, mime = "image/jpeg") => {
  let b = ""; const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < u.length; i += 0x8000) b += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(b)}`;
};

/** Normalise a box from the vision model to [x1, y1, x2, y2] as fractions 0–1 (it may answer in fractions or pixels). */
export function normBox(o, w = 1, h = 1) {
  if (!o || typeof o !== "object") return null;
  let b = Array.isArray(o) ? o : Array.isArray(o.box) ? o.box : Array.isArray(o.bbox) ? o.bbox
    : [o.x_min ?? o.xmin ?? o.x1 ?? o.left, o.y_min ?? o.ymin ?? o.y1 ?? o.top, o.x_max ?? o.xmax ?? o.x2 ?? o.right, o.y_max ?? o.ymax ?? o.y2 ?? o.bottom];
  if (!Array.isArray(o) && o.x != null && o.width != null) b = [o.x, o.y, o.x + o.width, o.y + o.height];
  b = b.map(Number);
  if (b.length !== 4 || b.some((n) => !Number.isFinite(n))) return null;
  if (b.some((n) => n > 1.0001)) b = [b[0] / w, b[1] / h, b[2] / w, b[3] / h];
  const c = (n) => Math.min(1, Math.max(0, n));
  const [x1, y1, x2, y2] = [c(Math.min(b[0], b[2])), c(Math.min(b[1], b[3])), c(Math.max(b[0], b[2])), c(Math.max(b[1], b[3]))];
  return x2 - x1 < 0.003 || y2 - y1 < 0.003 ? null : [x1, y1, x2, y2].map((n) => Math.round(n * 1000) / 1000);
}

/** Find every `target` in an image. Returns boxes as fractions. */
export async function detect(env, bytes, target, { width = 1, height = 1, mime = "image/jpeg" } = {}) {
  const s = await aiSettings(env);
  let out;
  // Update 98: only Cloudflare's moondream can draw boxes round faces and number plates – OpenAI models can't.
  const boxModel = /moondream/i.test(s.visionModel) ? s.visionModel : AI_DEFAULTS.visionModel;
  try { out = await run(env, "privacy", boxModel, { task: "detect", image: dataUri(bytes, mime), target, reasoning: false, max_objects: 40 }); }
  catch (err) {
    if (!isRetiredError(err)) throw err;
    await noteRetired(env, boxModel, err);
    throw new HttpError(502, `Cloudflare has retired the AI model for looking at photos (${boxModel}). Choose another in Settings › Business › Social media › AI models (advanced) – until then, check each photo by eye.`);
  }
  const list = (out && (out.objects || out.result?.objects || out.boxes)) || [];
  return list.map((o) => normBox(o, width, height)).filter(Boolean);
}

/** Ask the vision model a question about an image; returns its text answer. */
export async function askImage(env, bytes, question, { mime = "image/jpeg", purpose = "privacy" } = {}) {
  const s = await aiSettings(env);
  const img = dataUri(bytes, mime);
  const out = await withBackups(env, s.visionModel, VISION_QUERY_BACKUPS, "looking at photos", (model) => /moondream/i.test(model)
    ? run(env, purpose, model, { task: "query", image: img, question, reasoning: false, max_tokens: 300 })
    : run(env, purpose, model, { messages: [{ role: "user", content: [{ type: "text", text: question }, { type: "image_url", image_url: { url: img } }] }], max_tokens: 300 }));
  return textOf(out);
}

/** Ask the text model for JSON. Returns the parsed object, or null if it didn't give valid JSON. */
export async function askJson(env, system, user, { purpose = "captions", maxTokens = 1800, cloudflareOnly = false } = {}) {
  const s = await aiSettings(env);
  // Update 122: private text (e.g. customers' emails) stays on Cloudflare's own models, whatever "AI for writing" is set to.
  if (cloudflareOnly && isThirdParty(s.textModel)) s.textModel = AI_DEFAULTS.textModel;
  const messages = [{ role: "system", content: system }, { role: "user", content: user }];
  // Cloudflare's own Llama/Mistral models take max_tokens; the newer OpenAI-style ones take max_completion_tokens.
  // Update 98: models through AI Gateway take max_tokens too. Some newer OpenAI models refuse a temperature – then ask without one.
  const tokensKey = (model) => (/^@cf\/(meta|mistral|mistralai)\//.test(model) || isThirdParty(model) ? "max_tokens" : "max_completion_tokens");
  const out = await withBackups(env, s.textModel, TEXT_BACKUPS, "writing captions", async (model) => {
    let input = { messages, [tokensKey(model)]: maxTokens, temperature: 0.6 };
    for (let tries = 0; ; tries++) {
      try { return await run(env, purpose, model, input); }
      catch (err) {
        const m = String(err.message);
        if (tries >= 2) throw err;
        if (/temperature/i.test(m) && "temperature" in input) { const { temperature, ...rest } = input; input = rest; continue; }
        if (/max_(completion_)?tokens|additional propert|unknown (field|parameter)/i.test(m)) {
          const key = "max_tokens" in input ? "max_tokens" : "max_completion_tokens", other = key === "max_tokens" ? "max_completion_tokens" : "max_tokens";
          const { [key]: _, ...rest } = input; input = { ...rest, [other]: maxTokens }; continue;
        }
        throw err;
      }
    }
  });
  return parseJsonLoose(textOf(out));
}

/** The text of an answer, whichever shape the model replies in. */
export function textOf(out) {
  if (typeof out === "string") return out.trim();
  if (!out) return "";
  if (out.response != null && typeof out.response === "object") return JSON.stringify(out.response);
  const msg = out.choices?.[0]?.message?.content;
  const fromOutput = Array.isArray(out.output) ? out.output.flatMap((o) => (Array.isArray(o.content) ? o.content : [])).map((c) => c.text || "").join("") : "";
  return String(msg ?? out.answer ?? out.response ?? out.result?.response ?? out.result?.answer ?? out.text ?? fromOutput ?? "").trim();
}

export function parseJsonLoose(text) {
  if (text && typeof text === "object") return text;
  const t = String(text || "").replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try { return JSON.parse(t); } catch { /* fall through */ }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { /* no */ } }
  return null;
}
