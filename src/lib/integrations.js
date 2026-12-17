/*
 * Integrations (update 68): each copy of the app connects its own HighLevel sub-account, Xero app, Stripe account
 * and Square app from Settings › Business › Integrations, instead of `npx wrangler secret put` on the command line.
 *
 * Saved in app_settings 'integrations'. Keys and secrets are encrypted (AES-GCM, key derived from SESSION_SECRET with
 * HKDF), never sent back to the browser (only "ends in …1a2b"), and readable only by the Worker. On every request the
 * saved values are laid over the Cloudflare ones (`withIntegrations`), so the rest of the code keeps reading env.X:
 * a value saved in the app wins; anything not saved still comes from Cloudflare (Booma's current set-up is untouched).
 * If SESSION_SECRET is ever changed, saved secrets can't be read any more: the screen says so and they're entered again.
 */
import { HttpError, json, readJson } from "./http.js";
import { requireRole } from "./auth.js";
import { ghlFetch } from "./ghl.js";

export const INTEGRATIONS = {
  highlevel: {
    name: "HighLevel", hint: "Customers, calendars, texts and emails. Use this business's own sub-account.",
    fields: [
      { key: "GHL_API_TOKEN", label: "Private integration token", secret: true, re: /^pit-[A-Za-z0-9-]{20,}$|^[A-Za-z0-9._-]{30,}$/, eg: "pit-…", help: "HighLevel › the sub-account › Settings › Private Integrations › Create (or edit) › copy the token. Tick the scopes the app needs: contacts, calendars and appointments, conversations and messages, opportunities, users, tags." },
      { key: "GHL_LOCATION_ID", label: "Location (sub-account) ID", re: /^[A-Za-z0-9]{10,40}$/, eg: "e.g. AbC123…", help: "HighLevel › the sub-account › Settings › Business Profile › Location ID." },
      { key: "GHL_CALENDAR_ID", label: "Main jobs calendar ID", optional: true, re: /^[A-Za-z0-9]{10,40}$/, help: "Optional. Used when a job is booked without choosing a calendar. Calendars › the calendar › its ID in the share link." }
    ]
  },
  xero: {
    name: "Xero", hint: "Sales invoices and payments. After saving (or changing) these, connect the Xero organisation again in Settings › Money › Invoicing & Xero.",
    fields: [
      { key: "XERO_CLIENT_ID", label: "Client ID", re: /^[A-F0-9]{32}$/i, eg: "32 letters and numbers", help: "developer.xero.com › My Apps › the app (Web app) › Configuration › Client id." },
      { key: "XERO_CLIENT_SECRET", label: "Client secret", secret: true, re: /^[A-Za-z0-9_-]{20,}$/, help: "Same page › Generate a secret. Xero shows it once." }
    ],
    urls: (o) => [["Redirect URI (add it to the Xero app)", o + "/xero/callback"]]
  },
  stripe: {
    name: "Stripe", hint: "Card payments from the pay link and QR code. Choose the Stripe clearing account in Settings › Money › Payments.",
    fields: [
      { key: "STRIPE_SECRET_KEY", label: "Restricted key", secret: true, re: /^(rk|sk)_(live|test)_[A-Za-z0-9]{10,}$/, eg: "rk_live_…", help: "Stripe › Developers › API keys › Create restricted key, with Checkout Sessions: Write (nothing else needed)." },
      { key: "STRIPE_WEBHOOK_SECRET", label: "Webhook signing secret", secret: true, re: /^whsec_[A-Za-z0-9]{10,}$/, eg: "whsec_…", help: "Stripe › Developers › Webhooks › Add endpoint (the address below), event checkout.session.completed › Signing secret." }
    ],
    urls: (o) => [["Webhook endpoint", o + "/stripe/webhook"]]
  },
  square: {
    name: "Square", hint: "Tap to pay on the Square reader. After saving, connect the Square account in Settings › Money › Payments.",
    fields: [
      { key: "SQUARE_APPLICATION_ID", label: "Application ID", re: /^sq0idp-[A-Za-z0-9_-]{10,}$/, eg: "sq0idp-…", help: "developer.squareup.com › the app › Credentials › Production › Application ID." },
      { key: "SQUARE_APPLICATION_SECRET", label: "Application secret", secret: true, re: /^sq0csp-[A-Za-z0-9_-]{10,}$/, eg: "sq0csp-…", help: "Same page › Application secret." }
    ],
    urls: (o) => [["OAuth redirect URL", o + "/square/callback"], ["Point of Sale web callback URL", o + "/sq/return"]]
  },
  routing: { // update 88
    name: "Routing (OpenRouteService)", hint: "Road distances and drive times for the schedule map and \u201cWho\u2019s nearby\u201d. Without it Booma uses straight-line distances. Only map coordinates are sent \u2013 never names or addresses.",
    fields: [
      { key: "ORS_API_KEY", label: "API key", secret: true, re: /^[A-Za-z0-9=_-]{20,300}$/, eg: "from openrouteservice.org", help: "openrouteservice.org › Sign up (free) › Dashboard › Tokens › Request a token (Standard). Copy the key." }
    ]
  }
};
const ALL = Object.values(INTEGRATIONS).flatMap((i) => i.fields);
const BY_KEY = Object.fromEntries(ALL.map((f) => [f.key, f]));
const CACHE_MS = 30 * 1000;
let cache = null, cacheAt = 0;

// ---------- encryption ----------
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function aesKey(env) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 16) throw new HttpError(500, "SESSION_SECRET isn't set, so keys can't be stored safely.");
  const base = await crypto.subtle.importKey("raw", enc.encode(env.SESSION_SECRET), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode("booma-integrations-v1"), info: enc.encode("integration secrets") },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function seal(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(env), enc.encode(text)));
  return "v1." + b64(iv) + "." + b64(ct);
}
async function open(env, box) {
  const [v, iv, ct] = String(box || "").split(".");
  if (v !== "v1" || !iv || !ct) throw new Error("bad");
  return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await aesKey(env), unb64(ct)));
}

/** Update 84: encrypt/decrypt other private values (payroll details) with the same key. */
export const sealSecret = (env, text) => seal(env, text);
export const openSecret = (env, box) => open(env, box);

// ---------- reading ----------
async function readSaved(env) {
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'integrations'").first().catch(() => null);
  try { const o = JSON.parse(row?.value || "{}"); return o && typeof o === "object" ? o : {}; } catch { return {}; }
}

/** The saved values, decrypted: { values: {KEY: value}, unreadable: [KEY…], updated: {KEY: iso} }. */
async function loadValues(env) {
  if (cache && Date.now() - cacheAt < CACHE_MS) return cache;
  const saved = await readSaved(env), values = {}, unreadable = [], updated = {};
  for (const [k, v] of Object.entries(saved)) {
    if (!BY_KEY[k] || !v || typeof v !== "object") continue;
    updated[k] = v.at || "";
    if (v.box) { try { values[k] = await open(env, v.box); } catch { unreadable.push(k); } }
    else if (typeof v.value === "string") values[k] = v.value;
  }
  cache = { values, unreadable, updated }; cacheAt = Date.now();
  return cache;
}
const forget = () => { cache = null; cacheAt = 0; };

/** env with the app's saved integration values laid over the Cloudflare ones. */
export async function withIntegrations(env) {
  let v;
  try { v = await loadValues(env); } catch { return env; }
  const props = {};
  for (const [k, val] of Object.entries(v.values)) props[k] = { value: val, enumerable: true };
  return Object.keys(props).length ? Object.create(env, props) : env;
}

// ---------- the screen ----------
const tail = (s) => (s && s.length > 8 ? "…" + s.slice(-4) : "set");

function view(base, v, origin) {
  return Object.entries(INTEGRATIONS).map(([id, def]) => {
    const fields = def.fields.map((f) => {
      const inApp = f.key in v.values, cf = !inApp && Boolean(base[f.key]), val = inApp ? v.values[f.key] : base[f.key] || "";
      return { key: f.key, label: f.label, secret: !!f.secret, optional: !!f.optional, help: f.help, eg: f.eg || "",
        source: v.unreadable.includes(f.key) ? "unreadable" : inApp ? "app" : cf ? "cloudflare" : "none",
        shown: f.secret ? (val ? tail(val) : "") : val, updated: v.updated[f.key] || "" };
    });
    const missing = fields.filter((f) => !f.optional && (f.source === "none" || f.source === "unreadable"));
    return { id, name: def.name, hint: def.hint, fields, urls: def.urls ? def.urls(origin) : [],
      status: missing.length === 0 ? "ready" : missing.length === fields.filter((f) => !f.optional).length ? "off" : "part",
      savedInApp: fields.some((f) => f.source === "app" || f.source === "unreadable") };
  });
}

export function registerIntegrationRoutes(router) {
  // `base` is the Cloudflare-only env (before the app's values are laid over it), kept by index.js.
  const baseOf = (env) => env.__baseEnv || env;
  const originOf = (env, url) => (env.PUBLIC_BASE_URL || url.origin).replace(/\/$/, "");

  router.get("/api/settings/integrations", async ({ env, url, user }) => {
    requireRole(user, "admin");
    return json({ success: true, integrations: view(baseOf(env), await loadValues(env), originOf(env, url)) });
  });

  router.put("/api/settings/integrations/:id", async ({ env, url, params, request, user }) => {
    requireRole(user, "admin");
    const def = INTEGRATIONS[params.id];
    if (!def) throw new HttpError(404, "Not found.");
    const b = await readJson(request), saved = await readSaved(env), at = new Date().toISOString();
    let changed = 0;
    for (const f of def.fields) {
      if (!(f.key in b)) continue;
      const raw = typeof b[f.key] === "string" ? b[f.key].trim() : "";
      if (!raw) { if (!f.secret && f.optional && f.key in saved) { delete saved[f.key]; changed++; } continue; } // blank secret = keep
      if (raw.length > 400) throw new HttpError(400, `${def.name}: the ${f.label.toLowerCase()} is too long.`);
      if (/\s/.test(raw)) throw new HttpError(400, `${def.name}: the ${f.label.toLowerCase()} shouldn't contain spaces – check it was copied whole.`);
      if (f.re && !f.re.test(raw)) throw new HttpError(400, `${def.name}: that doesn't look like a ${f.label.toLowerCase()}${f.eg ? ` (${f.eg})` : ""}.`);
      saved[f.key] = f.secret ? { box: await seal(env, raw), at } : { value: raw, at };
      changed++;
    }
    if (!changed) throw new HttpError(400, "Nothing to save – type the new values first.");
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('integrations', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(saved)).run();
    forget();
    return json({ success: true, integrations: view(baseOf(env), await loadValues(env), originOf(env, url)) });
  });

  // Takes the app's saved values away: the Cloudflare ones (if any) apply again.
  router.delete("/api/settings/integrations/:id", async ({ env, url, params, user }) => {
    requireRole(user, "admin");
    const def = INTEGRATIONS[params.id];
    if (!def) throw new HttpError(404, "Not found.");
    const saved = await readSaved(env);
    for (const f of def.fields) delete saved[f.key];
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('integrations', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(saved)).run();
    forget();
    return json({ success: true, integrations: view(baseOf(env), await loadValues(env), originOf(env, url)) });
  });

  // HighLevel: a real call with the current values. (Xero and Square are checked by connecting; Stripe by a test payment link.)
  router.post("/api/settings/integrations/highlevel/check", async ({ env, user }) => {
    requireRole(user, "admin");
    if (!env.GHL_API_TOKEN || !env.GHL_LOCATION_ID) throw new HttpError(400, "Save the token and the location ID first.");
    try {
      const data = await ghlFetch(env, "/calendars/?locationId=" + encodeURIComponent(env.GHL_LOCATION_ID), { version: "2021-04-15" });
      const n = (data.calendars || []).length;
      return json({ success: true, message: `Connected. HighLevel returned ${n} calendar${n === 1 ? "" : "s"} for this sub-account.` });
    } catch (e) {
      throw new HttpError(502, "HighLevel didn't accept these details: " + (e.message || "no answer") + ". Check the token, its scopes and the location ID.");
    }
  });
}

/** For tests. */
export const _internals = { seal, open, forget };
