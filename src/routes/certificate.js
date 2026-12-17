/*
 * Certificate of Installation helpers (update 52).
 * - Editable certificate wording (Settings › Certificate wording): plain text with "# Heading" lines, "- bullet"
 *   lines and blank lines between paragraphs. Each certificate keeps the wording it was issued with (snapshot).
 * - The termite plan drawing printed as the certificate's site plan (frozen into the snapshot at submit).
 * - "Email the certificate to": extra recipients get the PDF when it's submitted.
 */
import { reportFileSlug } from "../lib/filenames.js";
import { currentBrand, genericise } from "../lib/brand.js";
import { HttpError, json, readJson, nowIso, escapeHtml } from "../lib/http.js";
import { renderMessage } from "../lib/templates.js";
import { requireRole } from "../lib/auth.js";
import { ghlFetch, sendConversationMessage } from "../lib/ghl.js";
import { listProducts } from "./plans.js";

const KEY = (setting) => "terms:" + setting;

export function blocksToText(blocks) {
  return (blocks || []).map((b) => (b.type === "h" ? "# " + b.text : b.type === "ul" || b.type === "ol" ? b.items.map((i) => "- " + i).join("\n") : b.text)).join("\n\n");
}
export function textToBlocks(text) {
  const out = [];
  for (const chunk of String(text || "").replace(/\r/g, "").split(/\n{2,}/)) {
    const lines = chunk.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    if (lines.every((l) => /^[-•]\s+/.test(l))) { out.push({ type: "ul", items: lines.map((l) => l.replace(/^[-•]\s+/, "").slice(0, 2000)) }); continue; }
    for (const l of lines) {
      if (/^#\s+/.test(l)) out.push({ type: "h", text: l.replace(/^#\s+/, "").slice(0, 200) });
      else if (/^[-•]\s+/.test(l)) { const last = out[out.length - 1]; const item = l.replace(/^[-•]\s+/, "").slice(0, 2000); if (last && last.type === "ul") last.items.push(item); else out.push({ type: "ul", items: [item] }); }
      else { const last = out[out.length - 1]; if (last && last.type === "p" && !last.closed) last.text += " " + l; else out.push({ type: "p", text: l.slice(0, 4000) }); }
    }
    const last = out[out.length - 1]; if (last && last.type === "p") last.closed = true;
  }
  return out.map((b) => { delete b.closed; return b; });
}

/** The wording a template's report uses now: the edited version from Settings, or the template's own. */
export async function termsFor(env, template) {
  if (!template.termsSetting) return { terms: template.terms, termsVersion: template.termsVersion };
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = ?").bind(KEY(template.termsSetting)).first().catch(() => null);
  if (row) { try { const v = JSON.parse(row.value); if (Array.isArray(v.blocks) && v.blocks.length) return { terms: v.blocks, termsVersion: v.version || template.termsVersion }; } catch { /* use the template's */ } }
  return defaultTerms(template);
}

/** Update 69: terms and conditions a new business must enter itself (they started from Booma's Formitize forms). */
export const OWN_TERMS = { certificate: "Certificate wording", newconstruction: "New construction wording", inspection: "Inspection report terms", pestservice: "Pest report terms" };
export const termsNotSetText = (label) => `Terms and conditions not set up yet. Enter your own in Settings › ${label} before using this form with customers.`;

/** The starting wording: Booma's (Booma's copy), or for a new business either Booma's own operational wording with the
 *  business's details swapped in (active termite) or a "not set up yet" note (terms and conditions). */
export function defaultTerms(template) {
  const b = currentBrand();
  if (b.pack !== "generic") return { terms: template.terms, termsVersion: template.termsVersion };
  if (OWN_TERMS[template.termsSetting]) return { terms: [{ type: "p", text: termsNotSetText(OWN_TERMS[template.termsSetting]) }], termsVersion: "not-set", notSet: true };
  return { terms: template.terms.map((blk) => (blk && typeof blk.text === "string" ? { ...blk, text: genericise(blk.text, b) } : blk)), termsVersion: template.termsVersion };
}

/** The termite plan for the site-plan page, frozen into the certificate when it's submitted. */
export async function planSnapshot(env, data) {
  if (!data || !data.planId || (data.sitePlanMode !== "Use the termite plan drawing" && data.showPlan !== "Yes")) return null;
  const row = await env.DB.prepare("SELECT number, stage, data, status FROM termite_plans WHERE id = ?").bind(String(data.planId)).first().catch(() => null);
  if (!row || row.status === "void") return null;
  let plan; try { plan = JSON.parse(row.data); } catch { return null; }
  const products = (await listProducts(env, true)).map((p) => ({ id: p.id, name: p.name, code: p.code, kind: p.kind, colour: p.colour, pattern: p.pattern }));
  return { number: row.number, stage: row.stage, data: plan, products };
}

export function copyAddresses(value) {
  return String(value || "").split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)).slice(0, 5);
}

/** Sends the certificate PDF to each extra address (HighLevel contact tagged booma-report-copy). */
export async function sendCopies(env, { template, sub, link, pdfFile, business }) {
  const sent = [];
  for (const email of copyAddresses(sub.data.emailReportTo)) {
    try {
      const r = await ghlFetch(env, "/contacts/upsert", { method: "POST", body: { locationId: env.GHL_LOCATION_ID, email, tags: ["booma-report-copy"], source: "Booma Operations (report copy)" } });
      const contactId = r.contact?.id || r.id;
      if (!contactId) continue;
      // Wording: Settings › Message templates › "Certificate copy" (update 63)
      const msg = await renderMessage(env, "report.copy", { client: sub.data.clientName || "", address: sub.data.siteAddress || "the property", "report title": template.reportTitle,
        "report number": sub.report_number, "form 43 note": template.form43 && sub.data.form43 === "Yes" ? " and the Form 43 (aspect certificate)" : "", link, business: business.name, phone: business.phone });
      await sendConversationMessage(env, { contactId, type: "Email", subject: msg.subject,
        attachments: [...(pdfFile ? [`${link}/pdf/${pdfFile}`] : []),
          ...(template.form43 && sub.data.form43 === "Yes" ? [`${link}/form43/${reportFileSlug(sub, "Form 43")}`] : [])],
        html: msg.html + `<p>Kind regards,<br>${escapeHtml(business.name)}</p>` });
      sent.push(email);
    } catch (err) { console.error("Certificate copy failed", email, err); }
  }
  return sent;
}

export function registerCertificateRoutes(router, { templateFor }) {
  router.get("/api/settings/wording/:setting", async ({ env, user, params }) => {
    requireRole(user, "admin", "office");
    const t = templateFor(params.setting);
    if (!t) throw new HttpError(404, "Unknown wording.");
    const cur = await termsFor(env, t), def = defaultTerms(t);
    const row = await env.DB.prepare("SELECT 1 AS x FROM app_settings WHERE key = ?").bind(KEY(params.setting)).first().catch(() => null);
    return json({ success: true, text: def.notSet && !row ? "" : blocksToText(cur.terms), version: cur.termsVersion, isDefault: !row, notSet: !!def.notSet && !row, defaultText: def.notSet ? "" : blocksToText(def.terms) });
  });
  router.put("/api/settings/wording/:setting", async ({ env, user, params, request }) => {
    requireRole(user, "admin", "office");
    const t = templateFor(params.setting);
    if (!t) throw new HttpError(404, "Unknown wording.");
    const b = await readJson(request);
    if (b.reset) { await env.DB.prepare("DELETE FROM app_settings WHERE key = ?").bind(KEY(params.setting)).run(); return json({ success: true, version: t.termsVersion }); }
    const text = String(b.text || "");
    if (text.length > 60000) throw new HttpError(400, "That's too long (60,000 characters at most).");
    const blocks = textToBlocks(text);
    if (!blocks.length) throw new HttpError(400, "The wording can't be empty.");
    const version = new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(KEY(params.setting), JSON.stringify({ blocks, version, savedAt: nowIso(), by: user.id })).run();
    return json({ success: true, version });
  });
}
