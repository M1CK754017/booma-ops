/*
 * Business and branding settings (update 65): the first step of making Booma Operations a shell other pest
 * businesses can use. One copy of the app = one business. Everything that names or styles the business comes
 * from here: name, ABN, address, contacts, number prefix (BPC-J…, BPC-INV…), app name, colours, logo and app icon.
 *
 * Stored in app_settings ('business', 'branding'). Anything not saved falls back to the Cloudflare variables
 * (BUSINESS_NAME etc. in wrangler.toml) and then to Booma's own values, so Booma's copy looks exactly as before.
 * The settings are read once per request (cached for 30 seconds) and kept here for the rest of the request:
 * each copy of the app serves only one business, so a module-level copy is safe.
 */
import { HttpError, json } from "./http.js";
import { requireRole } from "./auth.js";

export const DEFAULT_COLOUR = "#159447", DEFAULT_ACCENT = "#f2b300";
const BOOMA = { appName: "Booma Operations", shortName: "Booma", name: "Booma Pest Control", prefix: "BPC" };
const HEX = /^#[0-9a-f]{6}$/i;
const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_IMAGE = 2 * 1024 * 1024;
const CACHE_MS = 30 * 1000;

let cache = null, cacheAt = 0;
let CURRENT = null;

function fromEnv(env) {
  return {
    name: env.BUSINESS_NAME || BOOMA.name, abn: env.BUSINESS_ABN || "", address: env.BUSINESS_ADDRESS || "",
    email: env.BUSINESS_EMAIL || "", website: env.BUSINESS_WEBSITE || "", phone: env.BUSINESS_PHONE || "",
    prefix: BOOMA.prefix, appName: BOOMA.appName, shortName: BOOMA.shortName,
    colour: DEFAULT_COLOUR, accent: DEFAULT_ACCENT, logoKey: null, logoType: null, iconKey: null, version: "0",
    // Update 69: "booma" = Booma's own wording (any copy that wasn't made by scripts/new-copy.mjs); "generic" = a new
    // business's copy (terms start blank, Booma's name taken out of the starter wording). setup: "pending" until the
    // first-run checklist is finished.
    pack: "booma", setup: "done"
  };
}

const parse = (v) => { try { const o = JSON.parse(v || "{}"); return o && typeof o === "object" ? o : {}; } catch { return {}; } };

/** Reads the saved settings over the defaults, and keeps them for this request. */
export async function loadBrand(env) {
  if (cache && Date.now() - cacheAt < CACHE_MS) return (CURRENT = cache);
  const out = fromEnv(env);
  try {
    const { results } = await env.DB.prepare("SELECT key, value FROM app_settings WHERE key IN ('business', 'branding', 'setup')").all();
    for (const r of results || []) {
      const o = parse(r.value);
      if (r.key === "setup") { if (o.pack === "generic") out.pack = "generic"; if (o.status === "pending") out.setup = "pending"; continue; }
      for (const [k, v] of Object.entries(o)) if (k in out && v !== undefined && v !== null && v !== "") out[k] = v;
    }
  } catch { /* table missing before migrations: defaults */ }
  cache = out; cacheAt = Date.now();
  return (CURRENT = out);
}

/** This request's brand (Booma's values until loadBrand has run). */
export const currentBrand = () => CURRENT || fromEnv({});
export const numberPrefix = () => currentBrand().prefix || BOOMA.prefix;
export const forgetBrand = () => { cache = null; cacheAt = 0; };
const forget = forgetBrand;

/** Update 69: Booma's name, phone and website in starter wording swapped for this business's (generic pack only). */
export function genericise(text, b = currentBrand()) {
  if (b.pack !== "generic" || typeof text !== "string") return text;
  return text.replaceAll("Booma Pest Control", b.name).replaceAll("1300 004 017", b.phone || "us")
    .replaceAll("www.boomapests.com.au", b.website || "our website").replaceAll("boomapests.com.au", b.website || "our website");
}

// ---------- colours ----------
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (a) => "#" + a.map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0")).join("");
export const darker = (h, f = 0.62) => hex(rgb(h).map((n) => n * f));
export const softer = (h, f = 0.9) => hex(rgb(h).map((n) => n + (255 - n) * f));
/** Contrast against white (WCAG): buttons use white text on the brand colour, so it needs at least 3. */
export function contrastWithWhite(h) {
  const L = rgb(h).map((n) => { n /= 255; return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; });
  const lum = 0.2126 * L[0] + 0.7152 * L[1] + 0.0722 * L[2];
  return 1.05 / (lum + 0.05);
}

// ---------- the app's own files with the brand applied ----------
const fileCache = new Map();

/** Swaps Booma's name and colours in the app page, script, stylesheet and manifest. Booma's own copy is unchanged. */
export function brandText(path, text, b = currentBrand()) {
  const plain = b.appName === BOOMA.appName && b.shortName === BOOMA.shortName && b.name === BOOMA.name && b.colour.toLowerCase() === DEFAULT_COLOUR;
  if (plain) return text;
  // Only the app's own files (paths starting with "/") are cached; pages built per request never are.
  const key = path.startsWith("/") ? path + "|" + b.version + "|" + text.length : null;
  if (key && fileCache.has(key)) return fileCache.get(key);
  let out = text;
  if (path.endsWith(".css")) {
    const [r, g, bl] = rgb(b.colour);
    out = out.replace("--green: #159447; --green-dark: #0d7334; --green-soft: #e8f5ed;",
      `--green: ${b.colour}; --green-dark: ${darker(b.colour)}; --green-soft: ${softer(b.colour)};`)
      .replaceAll("rgba(21,148,71,", `rgba(${r},${g},${bl},`).replaceAll("#159447", b.colour).replaceAll("#0d7334", darker(b.colour));
  } else {
    // Names are checked on save (no quotes, backslashes or angle brackets), so they're safe inside script strings and HTML.
    // Update 124: placeholders first, so a new name that itself contains "Booma" isn't changed twice.
    out = out.replaceAll("Booma Pest Control", "\u0001N\u0001").replaceAll("Booma Operations", "\u0001A\u0001").replace(/\bBooma\b/g, b.shortName)
      .replaceAll("\u0001N\u0001", b.name).replaceAll("\u0001A\u0001", b.appName)
      .replaceAll("#159447", b.colour).replaceAll("#0d7334", darker(b.colour));
  }
  if (key) { if (fileCache.size > 20) fileCache.clear(); fileCache.set(key, out); }
  return out;
}

/** Booma's greens in a page or PDF swapped for this business's colour (customer pages, PDFs). */
export function brandColours(text, b = currentBrand()) {
  if (!b.colour || b.colour.toLowerCase() === DEFAULT_COLOUR || typeof text !== "string") return text;
  return text.replaceAll("#159447", b.colour).replaceAll("#0d7334", darker(b.colour));
}

/** The same for a response, when it's an HTML page. */
export async function brandResponse(res) {
  const b = currentBrand();
  if (!res || !b.colour || b.colour.toLowerCase() === DEFAULT_COLOUR) return res;
  if (!(res.headers.get("Content-Type") || "").startsWith("text/html")) return res;
  const headers = new Headers(res.headers); headers.delete("Content-Length");
  return new Response(brandColours(await res.text(), b), { status: res.status, headers });
}

export function manifestJson(b = currentBrand()) {
  return JSON.stringify({
    name: b.appName, short_name: b.shortName, start_url: "/forms/", scope: "/", display: "standalone",
    background_color: darker(b.colour, 0.3), theme_color: b.colour,
    icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }]
  }, null, 2);
}

// ---------- logo and app icon ----------
/** The logo for reports, emails and the app: the uploaded one, else public/brand/logo.png. */
export async function brandLogo(env, origin, { svgOk = true } = {}) {
  const b = currentBrand();
  if (b.logoKey && env.FILES) {
    const obj = await env.FILES.get(b.logoKey).catch(() => null);
    if (obj) return { body: await obj.arrayBuffer(), type: b.logoType || "image/png" };
  }
  // Update 69: a new business without a logo yet gets its name as a simple text logo, never Booma's.
  if (b.pack === "generic") return svgOk ? { body: new TextEncoder().encode(wordmarkSvg(b)).buffer, type: "image/svg+xml" } : null;
  if (!env.ASSETS) return null;
  const res = await env.ASSETS.fetch(new Request(origin + "/brand/logo.png")).catch(() => null);
  if (!res || !res.ok || !(res.headers.get("Content-Type") || "").startsWith("image/")) return null;
  return { body: await res.arrayBuffer(), type: res.headers.get("Content-Type") };
}

/** A plain text logo: the business name in its brand colour. */
export function wordmarkSvg(b = currentBrand()) {
  const name = String(b.name || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const w = Math.max(200, Math.min(900, Math.round(String(b.name || "").length * 21 + 24)));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="64" viewBox="0 0 ${w} 64"><text x="8" y="43" font-family="Helvetica, Arial, sans-serif" font-size="36" font-weight="700" fill="${b.colour}">${name}</text></svg>`;
}

/** Width and height of a PNG (from its header), or null. */
export function pngSize(bytes) {
  const u = new Uint8Array(bytes);
  if (u.length < 24 || u[0] !== 0x89 || u[1] !== 0x50 || u[2] !== 0x4e || u[3] !== 0x47) return null;
  const v = new DataView(bytes instanceof ArrayBuffer ? bytes : u.buffer);
  return { w: v.getUint32(16), h: v.getUint32(20) };
}

/** The uploaded app icon (served for every icon address), or null to use the built-in files. */
export async function brandIcon(env) {
  const b = currentBrand();
  if (!b.iconKey || !env.FILES) return null;
  const obj = await env.FILES.get(b.iconKey).catch(() => null);
  return obj ? obj.body : null;
}

// ---------- settings ----------
const BAD_CHARS = /[<>"'`\\\r\n]/;
function cleanName(v, label, max, required) {
  const s = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
  if (!s) { if (required) throw new HttpError(400, `${label} is needed.`); return ""; }
  if (s.length > max) throw new HttpError(400, `${label} is too long (${max} characters at most).`);
  if (BAD_CHARS.test(s)) throw new HttpError(400, `${label} can't contain quote marks, backslashes or < >.`);
  return s;
}

function view(b) {
  return {
    business: { name: b.name, abn: b.abn, address: b.address, email: b.email, website: b.website, phone: b.phone, prefix: b.prefix },
    branding: { appName: b.appName, shortName: b.shortName, colour: b.colour, accent: b.accent,
      logoUrl: "/brand/logo.png?v=" + encodeURIComponent(b.version), hasOwnLogo: !!b.logoKey,
      iconUrl: "/icon-192.png?v=" + encodeURIComponent(b.version), hasOwnIcon: !!b.iconKey,
      contrast: Math.round(contrastWithWhite(b.colour) * 10) / 10 },
    defaults: { colour: DEFAULT_COLOUR, accent: DEFAULT_ACCENT }
  };
}

async function saveKey(env, key, patch) {
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = ?").bind(key).first();
  const next = { ...parse(row?.value), ...patch, version: String(Date.now()) };
  await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, JSON.stringify(next)).run();
  // Both keys carry the version so cached app files are rebuilt after any change.
  const other = key === "business" ? "branding" : "business";
  const orow = await env.DB.prepare("SELECT value FROM app_settings WHERE key = ?").bind(other).first();
  if (orow) await env.DB.prepare("UPDATE app_settings SET value = ? WHERE key = ?").bind(JSON.stringify({ ...parse(orow.value), version: next.version }), other).run();
  forget();
  return loadBrand(env);
}

async function upload(env, request, kind) {
  const type = (request.headers.get("Content-Type") || "").split(";")[0].trim();
  const bytes = await request.arrayBuffer();
  if (!bytes.byteLength) throw new HttpError(400, "Empty upload.");
  if (bytes.byteLength > MAX_IMAGE) throw new HttpError(413, "The image is too large (2 MB at most).");
  if (kind === "icon") {
    const size = type === "image/png" ? pngSize(bytes) : null;
    if (!size) throw new HttpError(415, "The app icon must be a PNG image.");
    if (size.w !== size.h) throw new HttpError(400, `The app icon must be square (this one is ${size.w} × ${size.h}).`);
    if (size.w < 512) throw new HttpError(400, `The app icon needs to be at least 512 × 512 pixels (this one is ${size.w} × ${size.h}).`);
  } else if (!LOGO_TYPES.includes(type)) throw new HttpError(415, "The logo must be a PNG, JPEG or WebP image.");
  const key = `branding/${kind}-${Date.now()}.${type.split("/")[1].replace("jpeg", "jpg")}`;
  await env.FILES.put(key, bytes, { httpMetadata: { contentType: type } });
  return kind === "icon" ? saveKey(env, "branding", { iconKey: key }) : saveKey(env, "branding", { logoKey: key, logoType: type });
}

export function registerBrandRoutes(router) {
  router.get("/api/settings/brand", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    return json({ success: true, ...view(await loadBrand(env)) });
  });

  router.put("/api/settings/brand", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const body = await request.json().catch(() => ({}));
    const b = body.business || {}, br = body.branding || {};
    const email = cleanName(b.email, "The email", 120, false);
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, "The email doesn't look right.");
    const abn = cleanName(b.abn, "The ABN", 20, false);
    if (abn && abn.replace(/\s/g, "").length !== 11) throw new HttpError(400, "An ABN has 11 digits.");
    const prefix = cleanName(b.prefix, "The number prefix", 6, true).toUpperCase();
    if (!/^[A-Z0-9]{1,6}$/.test(prefix)) throw new HttpError(400, "The number prefix can use letters and numbers only (1 to 6, e.g. BPC).");
    const colour = String(br.colour || "").trim(), accent = String(br.accent || "").trim();
    if (!HEX.test(colour)) throw new HttpError(400, "The brand colour should look like #159447.");
    if (!HEX.test(accent)) throw new HttpError(400, "The accent colour should look like #f2b300.");
    if (contrastWithWhite(colour) < 3) throw new HttpError(400, "That brand colour is too light: white writing on buttons would be hard to read. Pick a darker shade.");
    await saveKey(env, "business", {
      seeded: undefined, // update 69: saved by a person now (the first-run checklist counts this step as done)
      name: cleanName(b.name, "The business name", 80, true), abn, address: cleanName(b.address, "The address", 160, false),
      email, website: cleanName(b.website, "The website", 120, false), phone: cleanName(b.phone, "The phone number", 30, false), prefix
    });
    const brand = await saveKey(env, "branding", {
      appName: cleanName(br.appName, "The app name", 40, true), shortName: cleanName(br.shortName, "The short name", 14, true),
      colour: colour.toLowerCase(), accent: accent.toLowerCase()
    });
    return json({ success: true, ...view(brand) });
  });

  router.post("/api/settings/brand/logo", async ({ env, request, user }) => {
    requireRole(user, "admin");
    return json({ success: true, ...view(await upload(env, request, "logo")) });
  });
  router.post("/api/settings/brand/icon", async ({ env, request, user }) => {
    requireRole(user, "admin");
    return json({ success: true, ...view(await upload(env, request, "icon")) });
  });
  router.delete("/api/settings/brand/:what", async ({ env, params, user }) => {
    requireRole(user, "admin");
    if (!["logo", "icon"].includes(params.what)) throw new HttpError(404, "Not found.");
    const b = params.what === "logo" ? await saveKey(env, "branding", { logoKey: null, logoType: null }) : await saveKey(env, "branding", { iconKey: null });
    return json({ success: true, ...view(b) });
  });
}
