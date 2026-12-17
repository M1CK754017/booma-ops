/*
 * First-run setup (update 69). A copy made by scripts/new-copy.mjs starts with app_settings 'setup' =
 * {"pack":"generic","status":"pending"}: Home shows "Setup steps left" and #/setup walks the new business through
 * the things only they can do (details, connections, their own terms, checking the starter wording, their team).
 * Booma's own copy has no 'setup' row, so none of this shows there.
 */
import { HttpError, json, readJson } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { currentBrand, forgetBrand } from "../lib/brand.js";

const TERMS = [
  ["agreement_terms", "Pre-inspection agreement", "#/settings/agreement"],
  ["terms:inspection", "Termite inspection report terms", "#/settings/inspterms"],
  ["terms:pestservice", "Pest report terms", "#/settings/pestterms"],
  ["terms:certificate", "Certificate wording (existing structures)", "#/settings/certwording"],
  ["terms:newconstruction", "New construction wording", "#/settings/ncwording"]
];

async function readSetup(env) {
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'setup'").first().catch(() => null);
  try { const o = JSON.parse(row?.value || "null"); return o && typeof o === "object" ? o : null; } catch { return null; }
}
async function writeSetup(env, o) {
  await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('setup', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(o)).run();
  forgetBrand();
}

/** The checklist with what's done. */
export async function setupProgress(env) {
  const st = (await readSetup(env)) || {}, ticks = st.ticks || {};
  const rows = (await env.DB.prepare("SELECT key, value FROM app_settings WHERE key IN ('business', 'agreement_terms', 'terms:inspection', 'terms:pestservice', 'terms:certificate', 'terms:newconstruction')").all()).results;
  const keys = rows.map((r) => r.key);
  const has = (k) => keys.includes(k);
  // The new-copy script saves the business name with "seeded"; it's done once someone has saved Business & branding.
  const bizSaved = rows.some((r) => r.key === "business" && !/"seeded":true/.test(r.value || ""));
  const users = (await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE active = 1").first().catch(() => ({ n: 1 })))?.n || 1;
  const xero = await env.DB.prepare("SELECT 1 AS x FROM xero_connection WHERE id = 1").first().catch(() => null);
  const termsLeft = TERMS.filter((t) => !has(t[0]));
  const steps = [
    { key: "business", title: "Your business details and branding", hint: "Name, ABN, contacts, number prefix, colours, logo and app icon.", href: "#/settings/brand", done: bizSaved },
    { key: "highlevel", title: "Connect HighLevel", hint: "Your sub-account's private integration token and location ID, then Check connection.", href: "#/settings/integrations", done: Boolean(env.GHL_API_TOKEN && env.GHL_LOCATION_ID) },
    { key: "xero", title: "Connect Xero", hint: "Enter the Xero app's client ID and secret in Integrations, then connect your organisation in Invoicing & Xero.", href: "#/settings/integrations", done: Boolean(xero), optional: true },
    { key: "payments", title: "Card payments (Stripe and/or Square)", hint: "Only if you take card payments. Keys in Integrations, then Settings › Money › Payments.", href: "#/settings/integrations", done: Boolean(env.STRIPE_SECRET_KEY || env.SQUARE_APPLICATION_ID) || Boolean(ticks.payments), optional: true, tick: true },
    { key: "terms", title: "Your terms and conditions", hint: termsLeft.length ? "Paste your own (from your solicitor or insurer). Still to do: " + termsLeft.map((t) => t[1]).join(", ") + "." : "All entered.",
      href: (termsLeft[0] || TERMS[0])[2], done: termsLeft.length === 0, items: TERMS.map((t) => ({ title: t[1], href: t[2], done: has(t[0]) })) },
    { key: "wording", title: "Read the starter wording", hint: "Pre-service advice, message templates, active termite wording and reminders start with sample wording under your business name. Read them and change anything that doesn't suit.", href: "#/settings/advice", done: Boolean(ticks.wording), tick: true },
    { key: "lists", title: "Check products, prices and lists", hint: "Products you use, your price list, termite products and their label rates, and the report lists.", href: "#/settings/products", done: Boolean(ticks.lists), tick: true },
    { key: "team", title: "Add your team", hint: "Each person who uses the app gets their own sign-in, linked to their HighLevel user.", href: "#/settings/users", done: users > 1 || Boolean(ticks.team), tick: true }
  ];
  const required = steps.filter((s) => !s.optional);
  return { status: st.status || "done", pack: st.pack || "booma", steps, left: required.filter((s) => !s.done).length, total: required.length };
}

export function registerSetupRoutes(router) {
  router.get("/api/setup", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    return json({ success: true, ...(await setupProgress(env)) });
  });

  // Mark a step that can't be checked automatically (or "Just me" for the team).
  router.post("/api/setup/tick", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request);
    if (!["wording", "lists", "team", "payments"].includes(b.step)) throw new HttpError(400, "That step is checked automatically.");
    const st = (await readSetup(env)) || { pack: currentBrand().pack, status: "pending" };
    st.ticks = { ...(st.ticks || {}), [b.step]: b.done !== false };
    await writeSetup(env, st);
    return json({ success: true, ...(await setupProgress(env)) });
  });

  router.post("/api/setup/finish", async ({ env, user }) => {
    requireRole(user, "admin");
    const st = await readSetup(env);
    if (!st) return json({ success: true, status: "done" });
    st.status = "done"; st.finishedAt = new Date().toISOString(); st.finishedBy = user.id;
    await writeSetup(env, st);
    return json({ success: true, status: "done" });
  });
}
