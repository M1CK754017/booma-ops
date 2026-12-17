/* Forms API: templates, libraries, submissions, attachments, reports, PDFs and sending. */

import { sopsToSignCount } from "./sops.js";
import { hrToDoCount } from "./hr.js";
import { HttpError, json, html, readJson, newId, nowIso, escapeHtml } from "../lib/http.js";
import { renderMessage } from "../lib/templates.js";
import { currentBrand, brandLogo } from "../lib/brand.js";
import { BOOMA_BRAND, BOOMA_ACCENT, companyBusiness, loadCompany, companyContact } from "./companies.js";
import { REPORT_FILTERS, sinceDays } from "./home.js";
import { siteById, customerSites } from "./sites.js";
import { getTemplate, listTemplates, buildPrefill, validateSubmission, referencedAttachmentIds, markedPhotoMap, normalizeData, presetData, listKeys, resolveTemplate, fieldByDottedKey } from "../forms/engine.js";
import { renderReport, pdfFooterTemplate } from "../forms/report.js";
import { htmlToPdf, pdfAvailable, toBase64, PDF_PHOTO_QUALITY } from "../lib/pdf.js";
import { reportFileName, reportFileSlug, contentDisposition } from "../lib/filenames.js";
import { getContact, addContactNote, sendConversationMessage } from "../lib/ghl.js";
import { requireRole } from "../lib/auth.js";
import { SHORT_CODE, shortCode, resolveShort, tooManyMisses, longLinkRevoked, revokeLinks, linkStats, publicOrigin } from "../lib/links.js";
import { termsFor, planSnapshot, sendCopies } from "./certificate.js";
import { applyProgram, PROGRAM_TEMPLATE } from "./programs.js";
import { termiteJobFor } from "./termitejobs.js";
import { sendToThirdParty, rememberThirdParty } from "./thirdparty.js";
import { jobNumber } from "../lib/jobnumbers.js";

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const PUBLIC_LINK_DAYS = 180;
const clip = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// ---------- helpers ----------

/** The business's details (update 65: from Settings › Business & branding, falling back to the Cloudflare variables). */
export function businessFromEnv(env) {
  const b = currentBrand();
  return {
    name: b.name, abn: b.abn, address: b.address, email: b.email, website: b.website, phone: b.phone,
    brand: b.colour || BOOMA_BRAND, accent: b.accent || BOOMA_ACCENT, appName: b.appName, shortName: b.shortName
  };
}

/** Whose details go on a report: Booma's, or the company it's being issued for (subcontract work). */
export async function businessFor(env, companyId) {
  if (companyId) {
    const c = await loadCompany(env, companyId);
    if (c) return companyBusiness(c);
  }
  return businessFromEnv(env);
}

export async function loadSubmission(env, id) {
  const row = await env.DB.prepare("SELECT * FROM form_submissions WHERE id = ?").bind(id).first();
  if (!row) throw new HttpError(404, "Report not found.");
  row.data = JSON.parse(row.data || "{}");
  row.snapshot = row.snapshot ? JSON.parse(row.snapshot) : null;
  return row;
}

function assertCanEdit(user, sub) {
  if (sub.status !== "draft") throw new HttpError(409, "This report has already been submitted and can't be changed.");
  if (sub.technician_id !== user.id && !["admin", "office"].includes(user.role)) {
    throw new HttpError(403, "Only the technician who started this report can edit it.");
  }
}

function assertCanAmend(user, sub) {
  if (sub.technician_id !== user.id && !["admin", "office"].includes(user.role)) {
    throw new HttpError(403, "Only the technician who did this report (or the office) can amend it.");
  }
}

/** The version customers should see: the live report, or the last submitted version while it's being amended. */
async function publicVersion(env, sub) {
  if (sub.status === "submitted") return sub;
  if (sub.status !== "draft" || !sub.report_number) return null;
  const prev = await env.DB.prepare(
    "SELECT * FROM form_revisions WHERE submission_id = ? ORDER BY revision DESC LIMIT 1"
  ).bind(sub.id).first();
  if (!prev) return null;
  return {
    ...sub, status: "submitted", data: JSON.parse(prev.data), snapshot: prev.snapshot ? JSON.parse(prev.snapshot) : null,
    pdf_key: prev.pdf_key, submitted_at: prev.submitted_at, amended_at: prev.amended_at, revision: prev.revision, _readOnly: true
  };
}

async function productsMap(env, onlyActive = false) {
  const { results } = await env.DB.prepare(
    `SELECT id, name, active_constituent, apvma_number, label_rate, label_rates, default_unit, default_area
       FROM products ${onlyActive ? "WHERE active = 1" : ""} ORDER BY sort_order, name`
  ).all();
  return results;
}

// ---------- Observation groups (update 96) ----------
const jsonList = (v) => { try { const a = JSON.parse(v || "[]"); return Array.isArray(a) ? a.filter((x) => typeof x === "string") : []; } catch { return []; } };
const defaultForJson = (v) => { const a = Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim().slice(0, 60)).filter(Boolean))].slice(0, 30) : []; return a.length ? JSON.stringify(a) : null; };
async function obsGroupNames(env) {
  const { results } = await env.DB.prepare("SELECT value FROM option_lists WHERE list_key = 'termite_obs_groups' AND active = 1 ORDER BY sort_order, value").all();
  return results.map((r) => r.value);
}
/** A renamed group keeps its areas, its access defaults and its observations. */
async function renameObsGroup(env, from, to) {
  const swap = (list) => list.map((g) => (g === from ? to : g));
  await env.DB.prepare("UPDATE option_lists SET obs_group = ? WHERE list_key = 'termite_areas' AND obs_group = ?").bind(to, from).run();
  const { results: reasons } = await env.DB.prepare("SELECT id, default_for FROM option_lists WHERE default_for LIKE ?").bind(`%${JSON.stringify(from)}%`).all();
  for (const r of reasons) await env.DB.prepare("UPDATE option_lists SET default_for = ? WHERE id = ?").bind(JSON.stringify(swap(jsonList(r.default_for))), r.id).run();
  const { results: obs } = await env.DB.prepare("SELECT id, area_groups FROM condition_library WHERE area_groups LIKE ?").bind(`%${JSON.stringify(from)}%`).all();
  for (const r of obs) await env.DB.prepare("UPDATE condition_library SET area_groups = ? WHERE id = ?").bind(JSON.stringify(swap(jsonList(r.area_groups))), r.id).run();
}

/** Editable option lists (Settings > Lists) for the given keys: { key: [{ value, detail, group_name, code, active }] }. */
async function loadLists(env, keys) {
  const out = {};
  keys.forEach((k) => (out[k] = []));
  // Lists that come from other settings (update 52): termite products by kind, and staff names.
  for (const k of keys.filter((x) => /^termite_(chemical|physical|reticulation|bait)$/.test(x))) {
    const { results } = await env.DB.prepare("SELECT name AS value FROM termite_products WHERE kind = ? AND active = 1 ORDER BY sort, name").bind(k.slice(8)).all().catch(() => ({ results: [] }));
    out[k] = results.map((r) => ({ value: r.value, active: 1 }));
  }
  if (keys.includes("subcontractors")) { // Settings › Subcontractors (update 58)
    const { results } = await env.DB.prepare("SELECT name AS value FROM subcontractors WHERE active = 1 ORDER BY name").all().catch(() => ({ results: [] }));
    out.subcontractors = results.map((r) => ({ value: r.value, active: 1 }));
  }
  if (keys.includes("staff")) {
    const { results } = await env.DB.prepare("SELECT name AS value FROM users WHERE active = 1 ORDER BY name").all().catch(() => ({ results: [] }));
    out.staff = results.map((r) => ({ value: r.value, active: 1 }));
  }
  keys = keys.filter((k) => !/^termite_(chemical|physical|reticulation|bait)$|^staff$|^subcontractors$/.test(k));
  if (!keys.length) return out;
  try {
    const { results } = await env.DB.prepare(
      `SELECT list_key, value, detail, group_name, code, active, ticked_default, obs_group, default_for FROM option_lists
        WHERE list_key IN (${keys.map(() => "?").join(",")}) ORDER BY list_key, sort_order, value`
    ).bind(...keys).all();
    results.forEach((r) => out[r.list_key].push(r));
  } catch (err) {
    if (/no such table/i.test(String(err?.message))) {
      throw new HttpError(500, "The database needs updating. On your computer run: npm run db:migrate");
    }
    throw err;
  }
  return out;
}

/** Snapshot used for rendering: frozen at submit time; built live for drafts. */
async function snapshotFor(env, sub, template) {
  if (sub.snapshot) return sub.snapshot;
  const technician = await env.DB.prepare("SELECT name, licence_numbers, phone FROM users WHERE id = ?")
    .bind(sub.technician_id).first();
  const products = Object.fromEntries((await productsMap(env)).map((p) => [p.id, p]));
  const lists = await loadLists(env, listKeys(template));
  const wording = await termsFor(env, template);
  return { technician, business: await businessFor(env, sub.company_id), products, lists, terms: wording.terms, termsVersion: wording.termsVersion, plan: await planSnapshot(env, sub.data) };
}

async function hmacHex(secret, value) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function requireSecret(env) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
    throw new HttpError(500, "SESSION_SECRET is not set (needs 32+ characters). Run: npx wrangler secret put SESSION_SECRET");
  }
  return env.SESSION_SECRET;
}

export async function createPublicToken(env, submissionId) {
  const exp = Date.now() + PUBLIC_LINK_DAYS * 86400000;
  const payload = `${submissionId}.${exp}`;
  return `${payload}.${await hmacHex(requireSecret(env), "report:" + payload)}`;
}

/** A report's customer link: short (app…/r/K7QX2MPA) for everything sent from now on. */
export async function reportLink(origin, env, submissionId) {
  return `${publicOrigin(env, origin)}/r/${await shortCode(env, "report", submissionId)}`;
}

/** Report id for a customer link: a short code, or an older long signed link. */
async function verifyPublicToken(env, token, request, opts) {
  if (SHORT_CODE.test(String(token))) return resolveShort(env, "report", token, request, opts);
  const [id, exp, sig] = String(token).split(".");
  if (!id || !exp || !sig || Number(exp) < Date.now()) return null;
  const expected = await hmacHex(requireSecret(env), `report:${id}.${exp}`);
  if (expected.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  return (await longLinkRevoked(env, "report", id, exp)) ? null : id;
}

/** Saves (or refreshes) Booma's copy of a HighLevel contact and returns the customer id. */
export async function saveCustomer(env, customer) {
  const existing = await env.DB.prepare("SELECT id FROM customers WHERE ghl_contact_id = ?").bind(customer.id).first();
  const customerId = existing?.id || newId("cus");
  await env.DB.prepare(
    `INSERT INTO customers (id, ghl_contact_id, name, phone, email, address) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(ghl_contact_id) DO UPDATE SET name = CASE WHEN customers.kind = 'business' THEN customers.name ELSE excluded.name END, phone = excluded.phone,
       email = excluded.email, address = excluded.address, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`
  ).bind(customerId, customer.id, customer.name, customer.phone, customer.email, customer.address).run();
  return customerId;
}

export async function logEvent(env, { submissionId, jobId = null, userId = null, type, detail }) {
  await env.DB.prepare("INSERT INTO job_events (job_id, submission_id, user_id, type, detail) VALUES (?, ?, ?, ?, ?)")
    .bind(jobId, submissionId, userId, type, detail ? JSON.stringify(detail) : null).run();
}

async function attachmentAsDataUri(env, att) {
  const obj = await env.FILES.get(att.r2_key);
  if (!obj) return "";
  return `data:${att.content_type};base64,${toBase64(await obj.arrayBuffer())}`;
}

export async function logoDataUri(env, origin) {
  try {
    const logo = await brandLogo(env, origin); // update 65: the uploaded logo, else public/brand/logo.png
    return logo ? `data:${logo.type};base64,${toBase64(logo.body)}` : null;
  } catch {
    return null;
  }
}

// ---------- photos in PDFs (update 54) ----------
// Embedding every photo as base64 text ran a Worker out of memory (Cloudflare error 1102) on
// reports with lots of photos. Small reports still embed (as before); bigger ones give the PDF
// browser short-lived signed links (/r/img.<id>.<exp>.<sig>/a/<photo>) and it fetches each photo
// itself, one small request at a time. The links sit under /r/ (Access bypass), only open photos
// of that one report, expire after 30 minutes and don't depend on the customer link being on.
const PDF_EMBED_LIMIT_BYTES = 6 * 1024 * 1024;
const PDF_IMAGE_LINK_MINUTES = 30;

async function pdfImageToken(env, submissionId) {
  const payload = `${submissionId}.${Date.now() + PDF_IMAGE_LINK_MINUTES * 60000}`;
  return `img.${payload}.${await hmacHex(requireSecret(env), "pdfimg:" + payload)}`;
}

/** Report id for a PDF photo link, or null (wrong, expired or not a PDF photo link). */
async function verifyPdfImageToken(env, token) {
  const [tag, id, exp, sig, extra] = String(token).split(".");
  if (tag !== "img" || !id || !exp || !sig || extra !== undefined || !(Number(exp) > Date.now())) return null;
  const expected = await hmacHex(requireSecret(env), `pdfimg:${id}.${exp}`);
  if (expected.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0 ? id : null;
}

/**
 * Builds report HTML. mode "web" uses image URLs; mode "pdf" embeds small reports' photos and
 * gives bigger reports signed photo links (see above), so the headless browser never needs to log in.
 */
async function buildReportHtml(env, sub, { mode, origin, publicToken }) {
  const template = getTemplate(sub.template_key);
  const snapshot = await snapshotFor(env, sub, template);
  const { results: atts } = await env.DB.prepare("SELECT * FROM attachments WHERE submission_id = ?").bind(sub.id).all();
  const byId = Object.fromEntries(atts.map((a) => [a.id, a]));
  // Marked-up photos: the marked-up copy is shown wherever the original would appear (the original is kept).
  const marked = markedPhotoMap(template, sub.data || {});

  let imageSrc, linkedPhotos = false;
  // Logo is embedded (small file) so it works in PDFs and on the public customer link.
  // A company's report uses that company's logo (kept per upload, so issued reports keep theirs).
  let logoSrc = null;
  if (snapshot.business?.logoKey) {
    const obj = await env.FILES.get(snapshot.business.logoKey);
    if (obj) logoSrc = `data:${snapshot.business.logoType || "image/png"};base64,${toBase64(await obj.arrayBuffer())}`;
  } else if (!snapshot.business?.companyId) {
    logoSrc = await logoDataUri(env, origin);
  }
  if (mode === "pdf") {
    // Only photos the PDF actually shows: an original that has a marked-up copy isn't printed.
    const shown = [...new Set(referencedAttachmentIds(template, sub.data))].filter((id) => byId[id] && !byId[marked[id]]);
    const totalBytes = shown.reduce((n, id) => n + (Number(byId[id].size) || 0), 0);
    if (totalBytes <= PDF_EMBED_LIMIT_BYTES) {
      const uris = {};
      for (const id of shown) uris[id] = await attachmentAsDataUri(env, byId[id]);
      imageSrc = (id) => uris[id] || "";
    } else {
      const token = await pdfImageToken(env, sub.id);
      imageSrc = (id) => (byId[id] ? `${origin}/r/${token}/a/${encodeURIComponent(id)}` : "");
      linkedPhotos = true;
    }
  } else if (publicToken) {
    imageSrc = (id) => `/r/${publicToken}/a/${encodeURIComponent(id)}`;
  } else {
    imageSrc = (id) => `/api/attachments/${encodeURIComponent(id)}`;
  }

  if (Object.keys(marked).length) { const base = imageSrc; imageSrc = (id) => base(marked[id] || id); }

  // Cover = the template's cover photo field (falls back to the first photo on older reports).
  const coverField = template.sections.flatMap((s) => s.fields || []).find((f) => f.type === "photos" && f.cover);
  const coverList = coverField ? sub.data[coverField.key] : null;
  const firstPhoto = (Array.isArray(coverList) && coverList[0]?.id) ||
    (!coverField && Array.isArray(sub.data.photos) && sub.data.photos[0]?.id) || null;
  const page = renderReport({
    template, submission: sub, data: sub.data, snapshot, imageSrc,
    logoSrc, coverSrc: firstPhoto ? imageSrc(firstPhoto) : null
  });
  // Update 95: linked photos are loaded "crossorigin" so the PDF browser may redraw them smaller (see shrinkPhotosInPage).
  return linkedPhotos ? page.replace(/<img\b/g, '<img crossorigin="anonymous"') : page;
}

// ---------- PDF photo quality + cached copies (update 95) ----------
// Settings › Reports & forms › PDF files. A cached PDF's file key ends in "-ps" (standard) or "-ph" (high), so PDFs
// made before update 95, or at the other quality, are made again (once) the next time someone opens or sends them.
export async function pdfPhotoQuality(env) {
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'pdf'").first().catch(() => null);
  let v = {}; try { v = row ? JSON.parse(row.value) : {}; } catch { v = {}; }
  return v.photoQuality === "high" ? "high" : "standard";
}
const pdfKeyTag = (quality) => (quality === "high" ? "-ph" : "-ps");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cachedPdf(env, subId, tag) {
  const row = await env.DB.prepare("SELECT pdf_key FROM form_submissions WHERE id = ?").bind(subId).first();
  if (!row?.pdf_key || (tag && !row.pdf_key.endsWith(tag + ".pdf"))) return null;
  const obj = await env.FILES.get(row.pdf_key);
  return obj ? obj.arrayBuffer() : null;
}

export async function getOrCreatePdf(env, sub, origin) {
  const quality = await pdfPhotoQuality(env), tag = pdfKeyTag(quality);
  const existing = sub._readOnly
    ? (sub.pdf_key ? await env.FILES.get(sub.pdf_key).then((o) => (o ? o.arrayBuffer() : null)) : null)
    : await cachedPdf(env, sub.id, tag);
  if (existing) return existing;
  if (!pdfAvailable(env)) {
    throw new HttpError(501, "PDF generation isn't set up yet (Browser Rendering binding missing). Use the web report link instead.");
  }

  // Right after submitting, the PDF is already being built in the background. Starting a second
  // browser at the same moment can be refused, so: try, and on failure wait for the background
  // copy (or retry once).
  const template = getTemplate(sub.template_key);
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const reportHtml = await buildReportHtml(env, sub, { mode: "pdf", origin });
      const pdf = await htmlToPdf(env, reportHtml, { footerTemplate: pdfFooterTemplate(template, sub), photos: PDF_PHOTO_QUALITY[quality] });
      if (sub.status === "submitted" && !sub._readOnly) {
        const key = `reports/${sub.id}/${sub.report_number}${sub.revision ? "-rev" + sub.revision : ""}${tag}.pdf`;
        await env.FILES.put(key, pdf, { httpMetadata: { contentType: "application/pdf" } });
        await env.DB.prepare("UPDATE form_submissions SET pdf_key = ? WHERE id = ?").bind(key, sub.id).run();
        sub.pdf_key = key;
      }
      return pdf;
    } catch (err) {
      lastError = err;
      console.error("PDF attempt " + (attempt + 1) + " failed:", String(err?.message || err));
      for (let i = 0; i < 4; i++) {
        await sleep(2500);
        const ready = await cachedPdf(env, sub.id, tag);
        if (ready) return ready;
      }
    }
  }
  console.error("PDF generation failed", lastError);
  if (/couldn't be loaded into the PDF/.test(String(lastError?.message))) {
    throw new HttpError(502, `The PDF couldn't be made: ${lastError.message} Nothing was sent. Try again in a minute; if it keeps happening, open the report and check its photos.`);
  }
  throw new HttpError(503, "The PDF is still being prepared. Please wait a few seconds and tap Download PDF again.");
}

/** Update 95: "{Customer} - {Address} - {Report type} {Report number}.pdf" (src/lib/filenames.js). */
export const pdfFilename = (sub) => reportFileName(sub, getTemplate(sub.template_key)?.shortTitle);
export const pdfFileSlug = (sub) => reportFileSlug(sub, getTemplate(sub.template_key)?.shortTitle);

function pdfResponse(pdf, sub) {
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": contentDisposition(pdfFilename(sub)),
      "Cache-Control": "private, no-store"
    }
  });
}

// ---------- public routes (no login; signed link) ----------

export function registerPublicFormRoutes(router) {
  const gone = () => html("<p>This link has expired or been turned off. Please contact " + escapeHtml(currentBrand().name) + " for a new copy.</p>", 404);
  const tooMany = () => html("<p>Too many attempts. Please try again later.</p>", 429);
  router.get("/r/:token", async ({ env, url, params, request }) => {
    if (await tooManyMisses(env, request)) return tooMany();
    const id = await verifyPublicToken(env, params.token, request);
    if (!id) return gone();
    const sub = await publicVersion(env, await loadSubmission(env, id));
    if (!sub) return html("<p>Report not available.</p>", 404);
    const page = await buildReportHtml(env, sub, { mode: "web", origin: url.origin, publicToken: params.token });
    const pdfLink = pdfAvailable(env)
      ? `<a href="/r/${escapeHtml(params.token)}/pdf" style="position:fixed;right:16px;bottom:16px;background:#159447;color:#fff;padding:12px 18px;border-radius:12px;font:600 14px Arial;text-decoration:none;box-shadow:0 6px 18px rgba(0,0,0,.18)">Download PDF</a>`
      : "";
    return html(page.replace("</body>", pdfLink + "</body>"), 200, { "X-Robots-Tag": "noindex" });
  });

  const pdfRoute = async ({ env, url, params, request }) => {
    if (await tooManyMisses(env, request)) return tooMany();
    const id = await verifyPublicToken(env, params.token, request, { count: false });
    if (!id) return gone();
    const sub = await publicVersion(env, await loadSubmission(env, id));
    if (!sub) return html("<p>Report not available.</p>", 404);
    return pdfResponse(await getOrCreatePdf(env, sub, url.origin), sub);
  };
  router.get("/r/:token/pdf", pdfRoute);
  // Same PDF with a proper file name at the end of the address, used for email attachments.
  router.get("/r/:token/pdf/:name", pdfRoute);

  router.get("/r/:token/a/:attId", async ({ env, params, request }) => {
    if (await tooManyMisses(env, request)) return new Response("Not found", { status: 404 });
    const id = String(params.token).startsWith("img.")
      ? await verifyPdfImageToken(env, params.token) // the PDF browser fetching a photo (update 54)
      : await verifyPublicToken(env, params.token, request, { count: false });
    if (!id) return new Response("Not found", { status: 404 });
    const att = await env.DB.prepare("SELECT * FROM attachments WHERE id = ? AND submission_id = ?").bind(params.attId, id).first();
    if (!att) return new Response("Not found", { status: 404 });
    const obj = await env.FILES.get(att.r2_key);
    if (!obj) return new Response("Not found", { status: 404 });
    // The PDF browser redraws photos smaller (update 95), which needs this header on its own short-lived photo links.
    const cors = String(params.token).startsWith("img.") ? { "Access-Control-Allow-Origin": "*" } : {};
    return new Response(obj.body, { headers: { "Content-Type": att.content_type, "Cache-Control": "private, max-age=3600", ...cors } });
  });
}

// ---------- logged-in routes ----------

/** A subcontract report goes to the company's nominated email as a PDF (never to the homeowner from Booma). */

/** Copy a site's address and site contact into a report's answers (only the fields the form has). */
export function applySite(template, data, site) {
  const has = (k) => Boolean(fieldByDottedKey(template, k));
  const out = { ...data };
  if (has("siteAddress") && site.address) out.siteAddress = site.address;
  if (has("siteContact")) out.siteContact = site.contact_name || "";
  if (has("siteContactRole")) out.siteContactRole = site.contact_role || "";
  if (has("siteContactPhone")) out.siteContactPhone = site.contact_phone || "";
  for (const k of ["siteContact", "siteContactRole", "siteContactPhone"]) if (out[k] === "") delete out[k];
  return out;
}

async function sendToCompany(env, sub, url, user) {
  const c = await loadCompany(env, sub.company_id);
  if (!c) throw new HttpError(400, "The company for this report has been removed. Choose another in the report, then submit again.");
  if (!pdfAvailable(env)) throw new HttpError(501, "PDF generation isn't set up, so the report can't be emailed to the company.");
  const template = getTemplate(sub.template_key);
  const link = await reportLink(url.origin, env, sub.id);
  await getOrCreatePdf(env, sub, url.origin);
  const file = pdfFileSlug(sub);
  const booma = businessFromEnv(env);
  const tech = await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(sub.technician_id).first();
  const contactId = await companyContact(env, c);
  // Wording: Settings › Message templates › "Report to a subcontract company" (update 63)
  const msg = await renderMessage(env, "report.company", { company: c.name, client: sub.data.clientName || "", address: sub.data.siteAddress || "the property",
    "report title": template.reportTitle, "report number": sub.report_number, business: booma.name, phone: booma.phone });
  await sendConversationMessage(env, {
    contactId, type: "Email",
    subject: msg.subject,
    attachments: [`${link}/pdf/${file}`],
    html: msg.html +
      `<p>Kind regards,<br>${escapeHtml(tech?.name || "")}<br>${escapeHtml(booma.name)}${booma.phone ? " · " + escapeHtml(booma.phone) : ""}</p>`
  });
  await logEvent(env, { submissionId: sub.id, userId: user.id, type: "report.sent", detail: { method: "company", companyId: c.id, to: c.report_email } });
  return json({ success: true, sentTo: c.report_email, company: c.name });
}

export function registerFormRoutes(router) {
  // Update 78: sopsToSign = published SOPs this person still has to read and sign.
  // Update 107: light or dark, saved for the person who signed in (an admin viewing as someone keeps their own).
  const themeOwner = (user) => (user.realUser && user.realUser.id) || user.id;
  router.put("/api/me/theme", async ({ env, user, request }) => {
    const b = await readJson(request);
    const theme = ["light", "dark", "auto"].includes(b.theme) ? b.theme : null;
    if (!theme) throw new HttpError(400, "Choose light, dark or match my device.");
    await env.DB.prepare("UPDATE users SET theme = ? WHERE id = ?").bind(theme, themeOwner(user)).run();
    return json({ success: true, theme });
  });
  router.get("/api/me", async ({ env, user }) => json({ success: true, user, theme: (await env.DB.prepare("SELECT theme FROM users WHERE id = ?").bind(themeOwner(user)).first().catch(() => null))?.theme || "light", setup: currentBrand().setup, sopsToSign: user.realUser ? 0 : await sopsToSignCount(env, user).catch(() => 0), hrToDo: await hrToDoCount(env, user).catch(() => 0), demo: String(env.DEMO_MODE || "") === "1" }));
  // Update 70: who an admin can view the app as (everyone else who is active).
  router.get("/api/view-as/users", async ({ env, user }) => {
    const real = user.realUser || user;
    if (real.role !== "admin") throw new HttpError(403, "Only an admin can view the app as someone else.");
    const { results } = await env.DB.prepare("SELECT id, name, role FROM users WHERE active = 1 AND id != ? ORDER BY CASE role WHEN 'technician' THEN 0 WHEN 'office' THEN 1 ELSE 2 END, name").bind(real.id).all();
    return json({ success: true, users: results });
  }); // update 69: setup "pending" on a new business's copy

  router.get("/api/forms/templates", () => json({ success: true, templates: listTemplates() }));

  router.get("/api/forms/templates/:key", async ({ env, params }) => {
    const t = getTemplate(params.key);
    if (!t) throw new HttpError(404, "Unknown form.");
    // the form shows the wording from Settings when it's been edited (certificate, active termite report)
    const w = await termsFor(env, t);
    return json({ success: true, template: { ...resolveTemplate(t, await loadLists(env, listKeys(t))), terms: w.terms, termsVersion: w.termsVersion } });
  });

  router.get("/api/products", async ({ env }) => json({ success: true, products: await productsMap(env, true) }));

  router.get("/api/comments", async ({ env, url }) => {
    const { results } = await env.DB.prepare(
      "SELECT id, title, body FROM comment_library WHERE template_key = ? AND field_key = ? ORDER BY sort_order, title"
    ).bind(url.searchParams.get("template") || "", url.searchParams.get("field") || "").all();
    return json({ success: true, comments: results });
  });

  router.get("/api/submissions", async ({ env, url, user }) => {
    const status = url.searchParams.get("status") === "submitted" ? "submitted" : "draft";
    const mineOnly = status === "draft" && user.role === "technician";
    // Optional filters behind the home screen's "needs attention" counts (last 30 days).
    const archived = url.searchParams.get("filter") === "archived";
    const filter = status === "submitted" && !archived ? REPORT_FILTERS[url.searchParams.get("filter")] : null;
    const where = archived ? "s.archived_at IS NOT NULL"
      : (filter || `s.status = ? ${mineOnly ? "AND s.technician_id = ?" : ""}`) + " AND s.archived_at IS NULL";
    const args = archived ? [] : filter ? [sinceDays(url.searchParams.get("filter") === "needsquote" ? 90 : 30)] : mineOnly ? [status, user.id] : [status];
    const { results } = await env.DB.prepare(
      `SELECT s.id, s.template_key, s.status, s.report_number, s.updated_at, s.submitted_at, s.customer_id, s.archived_at, s.archive_reason,
              COALESCE(json_extract(s.data, '$.recipientCompany'), json_extract(s.data, '$.clientName')) AS client_name, -- update 97: a third party report lists its recipient
              json_extract(s.data, '$.siteAddress') AS site_address,
              json_extract(s.data, '$.serviceDate') AS service_date,
              json_extract(s.data, '$.recipientCompany') AS recipient_company, -- update 112: a recipient isn't the customer, so it isn't linked
              u.name AS technician_name
         FROM form_submissions s JOIN users u ON u.id = s.technician_id
        WHERE ${where}
        ORDER BY COALESCE(s.submitted_at, s.updated_at) DESC LIMIT 50`
    ).bind(...args).all();
    return json({ success: true, submissions: results });
  });

  router.post("/api/submissions", async ({ env, request, user }) => {
    const body = await readJson(request);
    const template = getTemplate(body.templateKey);
    if (!template) throw new HttpError(400, "Unknown form.");

    let customer = null;
    let customerId = null;
    if (body.ghlContactId) {
      customer = await getContact(env, body.ghlContactId);
      // Fill any gaps from the details shown in the app's search results.
      const shown = body.contact && typeof body.contact === "object" ? body.contact : {};
      for (const key of ["name", "phone", "email", "address", "suburb"]) {
        const v = typeof shown[key] === "string" ? shown[key].trim().slice(0, 300) : "";
        if (!customer[key] && v) customer[key] = v;
      }
      customerId = await saveCustomer(env, customer);
    }

    let presetAnswers = {};
    if (body.presetId) {
      const preset = await env.DB.prepare("SELECT data FROM form_presets WHERE id = ? AND template_key = ?")
        .bind(body.presetId, template.key).first();
      if (!preset) throw new HttpError(400, "That preset no longer exists.");
      presetAnswers = normalizeData(template, JSON.parse(preset.data));
    }

    const id = newId("sub");
    const appointmentId = typeof body.appointmentId === "string" && body.appointmentId ? body.appointmentId.slice(0, 100) : null;
    let data = { ...presetAnswers, ...buildPrefill(template, { customer, business: businessFromEnv(env), user }) };
    // The site: the one chosen, else the one the job was booked at, else the customer's main site.
    let site = null;
    if (customerId) {
      if (typeof body.siteId === "string" && body.siteId) site = await siteById(env, body.siteId);
      if (!site && appointmentId) {
        const jr = await env.DB.prepare("SELECT site_id FROM job_records WHERE appointment_id = ?").bind(appointmentId).first();
        if (jr?.site_id) site = await siteById(env, jr.site_id);
      }
      if (!site) site = (await customerSites(env, customerId))[0] || null;
      if (site && site.customer_id !== customerId) site = null;
      if (site) data = applySite(template, data, site);
    }
    // A signed pre-inspection agreement for this job answers the report's agreement questions (update 42).
    if (appointmentId && fieldByDottedKey(template, "agreementSigned")) {
      const ag = await env.DB.prepare("SELECT number, signed_at FROM agreements WHERE appointment_id = ? AND status = 'signed' ORDER BY signed_at DESC LIMIT 1").bind(appointmentId).first().catch(() => null);
      if (ag) Object.assign(data, { agreementSigned: "Yes", agreementDate: new Date(Date.parse(ag.signed_at) + 10 * 3600e3).toISOString().slice(0, 10), agreementRef: ag.number || "" });
    }
    // Building details on the job (update 57): the certifier gets the certificate, the owner's name fills in.
    if (appointmentId) {
      const bld = (await termiteJobFor(env, appointmentId)).building;
      if (bld?.certifierEmail && fieldByDottedKey(template, "emailReportTo") && !data.emailReportTo) data.emailReportTo = bld.certifierEmail;
      // owner, lot/plan, certifier, approval number… wherever the form has a field of the same name (update 58)
      for (const [k, v] of Object.entries(bld || {})) if (v && fieldByDottedKey(template, k) && !data[k]) data[k] = v;
    }
    // Update 121: a company's customer (e.g. Conquest's) – the report is for that company (billed to them, not sent to the homeowner by default).
    const owner = customerId ? await env.DB.prepare("SELECT owner_company_id FROM customers WHERE id = ?").bind(customerId).first().catch(() => null) : null;
    await env.DB.prepare(
      `INSERT INTO form_submissions (id, template_key, template_version, customer_id, technician_id, data, appointment_id, site_id, company_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, template.key, template.version, customerId, user.id, JSON.stringify(data), appointmentId, site ? site.id : null, owner?.owner_company_id || null).run();
    await logEvent(env, { submissionId: id, userId: user.id, type: "report.created", detail: { template: template.key } });

    return json({ success: true, submission: await loadSubmission(env, id) }, 201);
  });

  // Stations from this customer's most recent submitted report that had bait stations, to copy onto a new report.
  router.get("/api/submissions/:id/last-stations", async ({ env, params, url }) => {
    const sub = await loadSubmission(env, params.id);
    if (!sub.customer_id) return json({ success: true, stations: [] });
    // termite stations (update 54) come from the last Active Termite report; rodent/pest stations from the pest reports
    const termite = url.searchParams.get("field") === "termiteStations";
    const key = termite ? "termiteStations" : "baitStations";
    const templates = termite ? ["active-termite-service-report"] : ["pest-service-report", "commercial-pest-service-report"];
    const prev = await env.DB.prepare(
      `SELECT id, report_number, data, json_extract(data, '$.serviceDate') AS service_date FROM form_submissions
        WHERE customer_id = ? AND id != ? AND status = 'submitted' AND archived_at IS NULL
          AND template_key IN (${templates.map(() => "?").join(", ")})
          AND json_array_length(json_extract(data, '$.${key}')) > 0
        ORDER BY submitted_at DESC LIMIT 1`
    ).bind(sub.customer_id, sub.id, ...templates).first();
    if (!prev) return json({ success: true, stations: [] });
    const stations = (JSON.parse(prev.data)[key] || [])
      .map((r) => ({ number: clip(r.number, 40), stationType: clip(r.stationType, 80), location: clip(r.location, 200) }))
      .filter((r) => r.number || r.location);
    return json({ success: true, stations, reportNumber: prev.report_number, serviceDate: prev.service_date });
  });

  router.get("/api/submissions/:id", async ({ env, params }) => {
    const sub = await loadSubmission(env, params.id);
    const tpl = getTemplate(sub.template_key);
    if (tpl && sub.status === "draft") sub.data = normalizeData(tpl, sub.data);
    const { results: attachments } = await env.DB.prepare(
      "SELECT id, field_key, content_type, size FROM attachments WHERE submission_id = ?"
    ).bind(sub.id).all();
    const c = sub.company_id ? await loadCompany(env, sub.company_id) : null;
    sub.company = c ? { id: c.id, name: c.name, reportEmail: c.report_email } : null;
    // Update 97: the PDF's file name (update 95 naming) and, for linked reports, who it's linked to.
    if (sub.report_number) sub.pdfName = pdfFilename(sub);
    if (sub.customer_id) sub.customer = await env.DB.prepare("SELECT id, name, ghl_contact_id FROM customers WHERE id = ?").bind(sub.customer_id).first();
    if (sub.appointment_id) {
      const jr = await env.DB.prepare("SELECT appointment_id, job_seq, title, service_type, job_date FROM job_records WHERE appointment_id = ?").bind(sub.appointment_id).first().catch(() => null);
      sub.job = { appointmentId: sub.appointment_id, jobNumber: jr ? jobNumber(jr.job_seq) : "", title: jr ? jr.title || jr.service_type || "Job" : "Job", date: jr ? jr.job_date : null };
    }
    return json({ success: true, submission: sub, attachments });
  });

  router.put("/api/submissions/:id", async ({ env, request, params, user }) => {
    const sub = await loadSubmission(env, params.id);
    assertCanEdit(user, sub);
    const body = await readJson(request);
    if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) throw new HttpError(400, "Missing form data.");
    const serialized = JSON.stringify(body.data);
    if (serialized.length > 200000) throw new HttpError(413, "Form data is too large.");
    const updatedAt = nowIso();
    await env.DB.prepare("UPDATE form_submissions SET data = ?, updated_at = ? WHERE id = ?")
      .bind(serialized, updatedAt, sub.id).run();
    return json({ success: true, updatedAt });
  });

  router.delete("/api/submissions/:id", async ({ env, params, user }) => {
    const sub = await loadSubmission(env, params.id);
    assertCanEdit(user, sub);
    if (sub.report_number) throw new HttpError(409, "This report has a report number and can't be deleted. Use Cancel amendment instead.");
    const { results } = await env.DB.prepare("SELECT r2_key FROM attachments WHERE submission_id = ?").bind(sub.id).all();
    if (results.length) await env.FILES.delete(results.map((r) => r.r2_key));
    await env.DB.batch([
      env.DB.prepare("DELETE FROM attachments WHERE submission_id = ?").bind(sub.id),
      env.DB.prepare("DELETE FROM job_events WHERE submission_id = ?").bind(sub.id),
      env.DB.prepare("DELETE FROM form_submissions WHERE id = ?").bind(sub.id)
    ]);
    return json({ success: true });
  });

  router.post("/api/submissions/:id/attachments", async ({ env, request, params, url, user }) => {
    const sub = await loadSubmission(env, params.id);
    assertCanEdit(user, sub);
    const field = url.searchParams.get("field") || "";
    const template = getTemplate(sub.template_key);
    const fieldDef = fieldByDottedKey(template, field);
    if (!fieldDef || !["photos", "signature"].includes(fieldDef.type)) throw new HttpError(400, "Unknown upload field.");

    const contentType = (request.headers.get("Content-Type") || "").split(";")[0].trim();
    if (!IMAGE_TYPES.includes(contentType)) throw new HttpError(415, "Only JPEG, PNG or WebP images can be uploaded.");
    const declared = Number(request.headers.get("Content-Length") || 0);
    if (declared > MAX_UPLOAD_BYTES) throw new HttpError(413, "Image is too large (max 8 MB).");
    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength) throw new HttpError(400, "Empty upload.");
    if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new HttpError(413, "Image is too large (max 8 MB).");

    const id = newId("att");
    const ext = contentType.split("/")[1].replace("jpeg", "jpg");
    const key = `submissions/${sub.id}/${field.replace(/[^a-zA-Z0-9_-]/g, "_")}/${id}.${ext}`;
    await env.FILES.put(key, bytes, { httpMetadata: { contentType } });
    await env.DB.prepare(
      "INSERT INTO attachments (id, submission_id, field_key, r2_key, content_type, size) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(id, sub.id, field, key, contentType, bytes.byteLength).run();
    return json({ success: true, attachment: { id, field_key: field, content_type: contentType, size: bytes.byteLength } }, 201);
  });

  router.get("/api/attachments/:id", async ({ env, params }) => {
    const att = await env.DB.prepare("SELECT * FROM attachments WHERE id = ?").bind(params.id).first();
    if (!att) throw new HttpError(404, "File not found.");
    const obj = await env.FILES.get(att.r2_key);
    if (!obj) throw new HttpError(404, "File not found.");
    return new Response(obj.body, { headers: { "Content-Type": att.content_type, "Cache-Control": "private, max-age=86400" } });
  });

  router.post("/api/submissions/:id/submit", async ({ env, request, params, user, url, waitUntil }) => {
    const sub = await loadSubmission(env, params.id);
    assertCanEdit(user, sub);
    const template = getTemplate(sub.template_key);

    // Accept the latest answers in the same request so nothing typed since the last autosave is lost.
    const body = await readJson(request).catch(() => ({}));
    const data = normalizeData(template, body.data && typeof body.data === "object" ? body.data : sub.data);

    const products = await productsMap(env);
    const productById = Object.fromEntries(products.map((p) => [p.id, p]));
    const { results: atts } = await env.DB.prepare("SELECT id FROM attachments WHERE submission_id = ?").bind(sub.id).all();
    const { errors, clean } = validateSubmission(template, data, {
      productIds: new Set(products.filter((p) => p.id).map((p) => p.id)),
      attachmentIds: new Set(atts.map((a) => a.id))
    });
    if (errors.length) return json({ success: false, error: "Please fix the highlighted fields.", errors }, 422);

    const technician = await env.DB.prepare("SELECT name, licence_numbers, phone FROM users WHERE id = ?")
      .bind(sub.technician_id).first();
    const lists = await loadLists(env, listKeys(template));
    const usedProducts = {};
    for (const row of clean.products || []) usedProducts[row.productId] = productById[row.productId];
    const wording = await termsFor(env, template);
    // Active termite programs (update 54): link the visit to its program and freeze the visit history into the report.
    const program = template.key === PROGRAM_TEMPLATE ? await applyProgram(env, sub, clean, user) : null;
    const snapshot = {
      technician, business: await businessFor(env, sub.company_id), products: usedProducts, lists,
      terms: wording.terms, termsVersion: wording.termsVersion, plan: await planSnapshot(env, clean), program
    };

    const submittedAt = nowIso();
    const isAmendment = Boolean(sub.report_number);
    const revision = isAmendment ? (sub.revision || 0) + 1 : 0;
    let reportNumber = sub.report_number;
    for (let attempt = 0; attempt < 3; attempt++) {
      let seq = sub.report_seq;
      if (!isAmendment) {
        const next = await env.DB.prepare(
          "SELECT COALESCE(MAX(report_seq), 0) + 1 AS n FROM form_submissions WHERE template_key = ?"
        ).bind(template.key).first();
        seq = next.n;
        reportNumber = `${template.reportNumberPrefix}-${String(seq).padStart(6, "0")}`;
      }
      const chemRows = (clean.products || []).map((row) => {
        const p = productById[row.productId] || {};
        return env.DB.prepare(
          `INSERT INTO chemical_applications (submission_id, applied_on, site_address, technician_id, product_id, product_name,
             active_constituent, apvma_number, area, rate, total_applied, unit, wind_direction, wind_speed_kph, temperature_c,
             situation, treatment, target_pests, where_treated)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(sub.id, clean.serviceDate, clean.siteAddress || null, sub.technician_id, row.productId, p.name || row.productId,
          p.active_constituent || null, p.apvma_number || null, Array.isArray(row.area) ? row.area.join(", ") : row.area, row.rate, Number(row.totalApplied), row.unit,
          clean.windDirection ?? null, clean.windSpeed !== undefined ? Number(clean.windSpeed) : null,
          clean.temperature !== undefined ? Number(clean.temperature) : null,
          row.situation || null, row.treatment || null, Array.isArray(row.pests) && row.pests.length ? row.pests.join(", ") : null, row.whereTreated || null); // update 92
      });
      try {
        await env.DB.batch([
          env.DB.prepare(
            `UPDATE form_submissions SET status = 'submitted', data = ?, snapshot = ?, report_number = ?, report_seq = ?,
               revision = ?, amended_at = ?, pdf_key = NULL,
               submitted_at = ?, updated_at = ? WHERE id = ? AND status = 'draft'`
          ).bind(JSON.stringify(clean), JSON.stringify(snapshot), reportNumber, seq, revision,
            isAmendment ? submittedAt : null, isAmendment ? sub.submitted_at : submittedAt, submittedAt, sub.id),
          env.DB.prepare("DELETE FROM chemical_applications WHERE submission_id = ?").bind(sub.id),
          ...chemRows,
          env.DB.prepare("INSERT INTO job_events (submission_id, user_id, type, detail) VALUES (?, ?, ?, ?)")
            .bind(sub.id, user.id, isAmendment ? "report.amended" : "report.submitted", JSON.stringify({ reportNumber, revision }))
        ]);
        break;
      } catch (err) {
        if (isAmendment || !/UNIQUE/i.test(String(err?.message)) || attempt === 2) throw err;
      }
    }

    const finalSub = await loadSubmission(env, sub.id);
    const publicUrl = await reportLink(url.origin, env, sub.id);
    if (template.thirdParty) await rememberThirdParty(env, clean).catch((err) => console.error("third party not remembered", err)); // update 97

    // After responding: build the PDF and note the report on the HighLevel contact.
    waitUntil((async () => {
      if (pdfAvailable(env)) {
        try { await getOrCreatePdf(env, finalSub, url.origin); }
        catch (err) { console.error("PDF generation failed", err); await logEvent(env, { submissionId: sub.id, type: "pdf.failed", detail: { error: String(err) } }); }
      }
      // Extra recipients for certificates ("Email the certificate to"), first submission only.
      if (!isAmendment && finalSub.data.emailReportTo && env.GHL_API_TOKEN) {
        const pdfFile = pdfAvailable(env) ? pdfFileSlug(finalSub) : "";
        const sentTo = await sendCopies(env, { template, sub: finalSub, link: publicUrl, pdfFile, business: businessFromEnv(env) });
        if (sentTo.length) await logEvent(env, { submissionId: sub.id, type: "report.copies_sent", detail: { to: sentTo } });
      }
      const customer = finalSub.customer_id
        ? await env.DB.prepare("SELECT ghl_contact_id FROM customers WHERE id = ?").bind(finalSub.customer_id).first()
        : null;
      if (customer?.ghl_contact_id && env.GHL_API_TOKEN) {
        try {
          await addContactNote(env, customer.ghl_contact_id,
            `${template.shortTitle} ${reportNumber} ${isAmendment ? `amended (revision ${revision}) by ${user.name}` : `submitted by ${technician?.name || "technician"}`} (${clean.serviceDate}).\n\nReport: ${publicUrl}`);
          await logEvent(env, { submissionId: sub.id, type: "ghl.note_added" });
        } catch (err) {
          await logEvent(env, { submissionId: sub.id, type: "ghl.note_failed", detail: { error: String(err.message || err) } });
        }
      }
    })());

    return json({ success: true, submission: finalSub, reportUrl: `/reports/${sub.id}`, publicUrl });
  });

  router.post("/api/submissions/:id/amend", async ({ env, params, user }) => {
    const sub = await loadSubmission(env, params.id);
    if (sub.status !== "submitted") throw new HttpError(409, "Only submitted reports can be amended.");
    assertCanAmend(user, sub);
    const now = nowIso();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO form_revisions (submission_id, revision, data, snapshot, pdf_key, submitted_at, amended_at, reopened_by, reopened_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(sub.id, sub.revision || 0, JSON.stringify(sub.data), sub.snapshot ? JSON.stringify(sub.snapshot) : null,
        sub.pdf_key, sub.submitted_at, sub.amended_at, user.id, now),
      env.DB.prepare("UPDATE form_submissions SET status = 'draft', updated_at = ? WHERE id = ? AND status = 'submitted'").bind(now, sub.id),
      env.DB.prepare("INSERT INTO job_events (submission_id, user_id, type, detail) VALUES (?, ?, 'report.amend_started', ?)")
        .bind(sub.id, user.id, JSON.stringify({ reportNumber: sub.report_number, revision: sub.revision || 0 }))
    ]);
    return json({ success: true, submission: await loadSubmission(env, sub.id) });
  });

  router.post("/api/submissions/:id/cancel-amend", async ({ env, params, user }) => {
    const sub = await loadSubmission(env, params.id);
    if (sub.status !== "draft" || !sub.report_number) throw new HttpError(409, "This report isn't being amended.");
    assertCanAmend(user, sub);
    const prev = await env.DB.prepare(
      "SELECT * FROM form_revisions WHERE submission_id = ? ORDER BY revision DESC LIMIT 1"
    ).bind(sub.id).first();
    if (!prev) throw new HttpError(409, "No previous version found.");
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE form_submissions SET status = 'submitted', data = ?, snapshot = ?, pdf_key = ?, revision = ?,
           submitted_at = ?, amended_at = ?, updated_at = ? WHERE id = ?`
      ).bind(prev.data, prev.snapshot, prev.pdf_key, prev.revision, prev.submitted_at, prev.amended_at, nowIso(), sub.id),
      env.DB.prepare("DELETE FROM form_revisions WHERE id = ?").bind(prev.id),
      env.DB.prepare("INSERT INTO job_events (submission_id, user_id, type, detail) VALUES (?, ?, 'report.amend_cancelled', NULL)")
        .bind(sub.id, user.id)
    ]);
    return json({ success: true });
  });

  router.get("/reports/:id", async ({ env, params, url }) => {
    const sub = await loadSubmission(env, params.id);
    const page = await buildReportHtml(env, sub, { mode: "web", origin: url.origin });
    return html(url.searchParams.get("app") === "1" ? withAppBar(page, sub, url.searchParams.get("back")) : page);
  });

  // Settings › Reports & forms › PDF files (update 95)
  router.get("/api/settings/pdf", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    return json({ success: true, photoQuality: await pdfPhotoQuality(env) });
  });
  router.put("/api/settings/pdf", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    if (!["standard", "high"].includes(b.photoQuality)) throw new HttpError(400, "Choose Standard or High.");
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('pdf', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .bind(JSON.stringify({ photoQuality: b.photoQuality })).run();
    return json({ success: true, photoQuality: b.photoQuality });
  });

  router.get("/api/submissions/:id/pdf", async ({ env, params, url }) => {
    const sub = await loadSubmission(env, params.id);
    return pdfResponse(await getOrCreatePdf(env, sub, url.origin), sub);
  });

  // The customer link: how many times it's been opened, and turning it off (e.g. sent to the wrong person).
  router.get("/api/submissions/:id/link", async ({ env, params, url }) => {
    const sub = await loadSubmission(env, params.id);
    const st = await linkStats(env, "report", sub.id);
    return json({ success: true, link: st ? `${publicOrigin(env, url.origin)}/r/${st.code}` : null, opens: st ? st.opens : 0, lastOpened: st ? st.last_opened : null, expires: st ? st.expires_at : null });
  });
  router.post("/api/submissions/:id/link/revoke", async ({ env, params, user }) => {
    const sub = await loadSubmission(env, params.id);
    if (!["admin", "office"].includes(user.role) && sub.technician_id !== user.id) throw new HttpError(403, "Only the office or the report's technician can turn off its link.");
    await revokeLinks(env, "report", sub.id);
    await logEvent(env, { submissionId: sub.id, userId: user.id, type: "report.link_revoked" });
    return json({ success: true });
  });

  // Subcontract work: issue the report under another company (null = Booma, the default).
  router.post("/api/submissions/:id/company", async ({ env, request, params, user }) => {
    const sub = await loadSubmission(env, params.id);
    // Update 119: admin/office can set or change the company on a submitted report (e.g. it turned out to be Conquest's work).
    if (sub.status === "submitted") requireRole(user, "admin", "office"); else assertCanEdit(user, sub);
    const { companyId } = await readJson(request);
    let company = null;
    if (companyId) {
      company = await loadCompany(env, companyId);
      if (!company || !company.active) throw new HttpError(400, "Choose one of the companies in Settings › Companies.");
    }
    await env.DB.prepare("UPDATE form_submissions SET company_id = ?, updated_at = ? WHERE id = ?").bind(company ? company.id : null, nowIso(), sub.id).run();
    await logEvent(env, { submissionId: sub.id, userId: user.id, type: "report.company", detail: { companyId: company ? company.id : null } });
    return json({ success: true, companyId: company ? company.id : null });
  });

  // Choose which of the customer's sites the report is for: fills the address and site contact (still editable).
  router.post("/api/submissions/:id/site", async ({ env, request, params, user }) => {
    const sub = await loadSubmission(env, params.id);
    assertCanEdit(user, sub);
    const { siteId, keepData } = await readJson(request);
    const site = await siteById(env, typeof siteId === "string" ? siteId : "");
    if (!site || site.customer_id !== sub.customer_id) throw new HttpError(400, "Choose one of this customer's sites.");
    // keepData: the app fills the fields itself (so unsaved typing on the phone isn't overwritten).
    const data = keepData ? sub.data : applySite(getTemplate(sub.template_key), sub.data || {}, site);
    await env.DB.prepare("UPDATE form_submissions SET site_id = ?, data = ?, updated_at = ? WHERE id = ?").bind(site.id, JSON.stringify(data), nowIso(), sub.id).run();
    await logEvent(env, { submissionId: sub.id, userId: user.id, type: "report.site", detail: { siteId: site.id } });
    return json({ success: true, siteId: site.id, data });
  });

  router.post("/api/submissions/:id/send", async ({ env, request, params, url, user }) => {
    const sub = await loadSubmission(env, params.id);
    if (sub.status !== "submitted") throw new HttpError(409, "Submit the report before sending it.");
    const { method } = await readJson(request);
    if (sub.company_id) return sendToCompany(env, sub, url, user);
    if (getTemplate(sub.template_key)?.thirdParty) return sendToThirdParty(env, sub, url, user); // update 97: to the agent / manager
    if (!["email", "sms"].includes(method)) throw new HttpError(400, "Choose email or SMS.");
    const customer = sub.customer_id
      ? await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(sub.customer_id).first()
      : null;
    if (!customer?.ghl_contact_id) throw new HttpError(400, "This report isn't linked to a HighLevel contact, so it can't be sent from here.");

    const template = getTemplate(sub.template_key);
    const link = await reportLink(url.origin, env, sub.id);
    const firstName = (sub.data.clientName || customer.name || "").split(" ")[0] || "there";
    const business = businessFromEnv(env);
    // Wording: Settings › Message templates › "Report ready" (update 63)
    const reportVars = { "first name": firstName, name: sub.data.clientName || customer.name || "", business: business.name, phone: business.phone, link,
      address: sub.data.siteAddress || "your property", "report type": template.shortTitle.toLowerCase(), "report title": template.reportTitle.toLowerCase(), "report number": sub.report_number };

    if (method === "email") {
      // Attach the PDF (HighLevel fetches it from the report link) so the customer can open it straight from the email.
      let attachments = [];
      if (pdfAvailable(env)) {
        try {
          await getOrCreatePdf(env, sub, url.origin); // make sure it exists before HighLevel asks for it
          attachments = [`${link}/pdf/${pdfFileSlug(sub)}`]; // e.g. Jasmin-Spletter-259-Brighton-Road-Sandgate-Pest-Service-Report-PSR-000001.pdf
        } catch (err) {
          await logEvent(env, { submissionId: sub.id, type: "pdf.attach_failed", detail: { error: String(err?.message || err) } });
        }
      }
      // New Construction certificates: the Form 43 goes with it (update 58; it doesn't need the PDF browser)
      if (template.form43 && sub.data.form43 === "Yes") attachments.push(`${link}/form43/${reportFileSlug(sub, "Form 43")}`);
      const msg = await renderMessage(env, "report.ready", { ...reportVars, "pdf note": attachments.length ? "A PDF copy is attached to this email, or you can view it online:" : "" },
        { button: { href: link, label: "View your report" } });
      await sendConversationMessage(env, {
        contactId: customer.ghl_contact_id,
        type: "Email",
        subject: msg.subject,
        attachments,
        html: msg.html + `<p>Kind regards,<br>${escapeHtml(business.name)}</p>`
      });
    } else {
      await sendConversationMessage(env, {
        contactId: customer.ghl_contact_id,
        type: "SMS",
        message: (await renderMessage(env, "report.ready", reportVars)).sms
      });
    }
    await logEvent(env, { submissionId: sub.id, userId: user.id, type: "report.sent", detail: { method } });
    return json({ success: true });
  });

  // ---------- Settings: products, saved comments, presets (admin & office) ----------

  const text = (v, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");

  router.get("/api/settings/products", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const { results } = await env.DB.prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM chemical_applications c WHERE c.product_id = p.id) AS times_used
         FROM products p ORDER BY p.active DESC, p.sort_order, p.name`
    ).all();
    return json({ success: true, products: results });
  });

  // Update 92: a product's label rates – which rate for which surface/situation, treatment and pest (copied from the label by the office).
  function cleanLabelRates(v) {
    let list = v;
    if (typeof v === "string") { try { list = JSON.parse(v || "[]"); } catch { list = []; } }
    if (!Array.isArray(list)) return null;
    const t = (x, n) => String(x == null ? "" : x).replace(/\s+/g, " ").trim().slice(0, n);
    list = list.map((r) => ({ situation: t(r.situation, 120), treatment: t(r.treatment, 60), pest: t(r.pest, 60), rate: t(r.rate, 200) })).filter((r) => r.rate).slice(0, 40);
    return list.length ? JSON.stringify(list) : null;
  }
  async function saveProduct(env, id, body, isNew) {
    const name = text(body.name, 120), active = text(body.active_constituent, 200);
    if (!name || !active) throw new HttpError(400, "Product name and active ingredient are required.");
    const unit = text(body.default_unit, 30) || "L";
    const vals = [name, active, text(body.apvma_number, 40) || null, text(body.label_rate, 300) || null, unit,
      text(body.default_area, 40) || null, body.active === false || body.active === 0 ? 0 : 1,
      Number.isFinite(Number(body.sort_order)) && body.sort_order !== "" && body.sort_order != null ? Number(body.sort_order) : 100];
    const fd = parseInt(body.followup_days, 10);
    vals.push(fd >= 1 && fd <= 365 ? fd : null); // e.g. SAGR rodenticides: follow-up within 35 days
    vals.push(cleanLabelRates(body.label_rates)); // update 92
    if (isNew) {
      await env.DB.prepare(
        `INSERT INTO products (name, active_constituent, apvma_number, label_rate, default_unit, default_area, active, sort_order, followup_days, label_rates, id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(...vals, id).run();
    } else {
      const exists = await env.DB.prepare("SELECT id FROM products WHERE id = ?").bind(id).first();
      if (!exists) throw new HttpError(404, "Product not found.");
      await env.DB.prepare(
        `UPDATE products SET name = ?, active_constituent = ?, apvma_number = ?, label_rate = ?, default_unit = ?, default_area = ?,
           active = ?, sort_order = ?, followup_days = ?, label_rates = ? WHERE id = ?`).bind(...vals, id).run();
    }
    return env.DB.prepare("SELECT * FROM products WHERE id = ?").bind(id).first();
  }

  router.post("/api/settings/products", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    return json({ success: true, product: await saveProduct(env, newId("prd"), await readJson(request), true) }, 201);
  });

  router.put("/api/settings/products/:id", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    // Products are never deleted (old reports and chemical records refer to them); untick "active" to hide one.
    return json({ success: true, product: await saveProduct(env, params.id, await readJson(request), false) });
  });

  router.get("/api/settings/comments", async ({ env, url, user }) => {
    requireRole(user, "admin", "office");
    const { results } = await env.DB.prepare(
      "SELECT * FROM comment_library WHERE template_key = ? ORDER BY field_key, sort_order, title"
    ).bind(url.searchParams.get("template") || "pest-service-report").all();
    return json({ success: true, comments: results });
  });

  router.post("/api/settings/comments", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const title = text(b.title, 80), body = text(b.body, 3000);
    if (!title || !body) throw new HttpError(400, "A short title and the comment text are required.");
    const id = newId("cmt");
    await env.DB.prepare("INSERT INTO comment_library (id, template_key, field_key, title, body, sort_order) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, text(b.template_key) || "pest-service-report", text(b.field_key) || "technicianComments", title, body, Number(b.sort_order) || 100).run();
    return json({ success: true, id }, 201);
  });

  router.put("/api/settings/comments/:id", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const title = text(b.title, 80), body = text(b.body, 3000);
    if (!title || !body) throw new HttpError(400, "A short title and the comment text are required.");
    await env.DB.prepare("UPDATE comment_library SET title = ?, body = ? WHERE id = ?").bind(title, body, params.id).run();
    return json({ success: true });
  });

  router.delete("/api/settings/comments/:id", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    await env.DB.prepare("DELETE FROM comment_library WHERE id = ?").bind(params.id).run();
    return json({ success: true });
  });

  const LIST_INFO = {
    termite_areas: { label: "Termite – areas", groupLabel: "Area type: External, Internal, Roof void or Subfloor", obsGroup: true },
    termite_obs_groups: { label: "Termite – observation groups", hint: "Each area belongs to one group, and only that group's observations are offered on the report (update 96). Renaming a group updates its areas, observations and access reasons." },
    termite_findings: { label: "Termite – findings" },
    termite_conditions: { label: "Termite – conducive conditions", detailLabel: "Recommendation (printed on the report)" },
    termite_access_reasons: { label: "Termite – access limitations", defaultFor: true },
    termite_species: { label: "Termite – species" },
    termite_risk_factors: { label: "Termite – risk factors" },
    termite_treatment_options: { label: "Termite – treatment options" },
    termite_management_systems: { label: "Termite – management systems" },
    termite_previous_treatment: { label: "Termite – previous treatment evidence" },
    inspection_tools: { label: "Inspection equipment" },
    property_structure: { label: "Property – type of structure" },
    property_height: { label: "Property – height" },
    property_walls: { label: "Property – wall construction" },
    property_floors: { label: "Property – floor type" },
    property_piers: { label: "Property – pier type" },
    property_roofs: { label: "Property – roof type" },
    property_topography: { label: "Property – site topography" }
  };

  router.get("/api/settings/lists", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const lists = await loadLists(env, Object.keys(LIST_INFO));
    return json({ success: true, lists: Object.entries(LIST_INFO).map(([key, info]) => ({ key, ...info, count: lists[key].length })) });
  });

  router.get("/api/settings/lists/:key", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    if (!LIST_INFO[params.key]) throw new HttpError(404, "Unknown list.");
    const { results } = await env.DB.prepare(
      "SELECT id, value, detail, group_name, code, sort_order, active, ticked_default, obs_group, default_for FROM option_lists WHERE list_key = ? ORDER BY sort_order, value"
    ).bind(params.key).all();
    const info = { key: params.key, ...LIST_INFO[params.key] };
    if (info.obsGroup || info.defaultFor) info.obsGroups = await obsGroupNames(env); // update 96
    return json({ success: true, info, items: results.map((r) => ({ ...r, default_for: jsonList(r.default_for) })) });
  });

  router.post("/api/settings/lists/:key", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    if (!LIST_INFO[params.key]) throw new HttpError(404, "Unknown list.");
    const b = await readJson(request);
    const value = text(b.value, 120);
    if (!value) throw new HttpError(400, "Type the option text.");
    const max = await env.DB.prepare("SELECT COALESCE(MAX(sort_order), 0) AS m FROM option_lists WHERE list_key = ?").bind(params.key).first();
    await env.DB.prepare("INSERT INTO option_lists (list_key, value, detail, group_name, sort_order, ticked_default, obs_group, default_for) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(params.key, value, text(b.detail, 1000) || null, text(b.group_name, 60) || null,
        Number.isFinite(Number(b.sort_order)) && b.sort_order !== "" && b.sort_order != null ? Number(b.sort_order) : max.m + 10, b.ticked_default ? 1 : 0,
        text(b.obs_group, 60) || null, defaultForJson(b.default_for)).run();
    return json({ success: true }, 201);
  });

  router.put("/api/settings/lists/item/:id", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const value = text(b.value, 120);
    if (!value) throw new HttpError(400, "Type the option text.");
    const before = await env.DB.prepare("SELECT list_key, value, obs_group, default_for FROM option_lists WHERE id = ?").bind(Number(params.id)).first();
    if (!before) throw new HttpError(404, "Option not found.");
    await env.DB.prepare("UPDATE option_lists SET value = ?, detail = ?, group_name = ?, sort_order = ?, active = ?, ticked_default = ?, obs_group = ?, default_for = ? WHERE id = ?")
      .bind(value, text(b.detail, 1000) || null, text(b.group_name, 60) || null, Number(b.sort_order) || 0,
        b.active === false || b.active === 0 ? 0 : 1, b.ticked_default ? 1 : 0,
        b.obs_group === undefined ? before.obs_group : text(b.obs_group, 60) || null,
        b.default_for === undefined ? before.default_for : defaultForJson(b.default_for), Number(params.id)).run();
    if (before.list_key === "termite_obs_groups" && before.value !== value) await renameObsGroup(env, before.value, value);
    return json({ success: true });
  });

  router.delete("/api/settings/lists/item/:id", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    // Reports store the chosen text, so removing an option never changes past reports.
    await env.DB.prepare("DELETE FROM option_lists WHERE id = ?").bind(Number(params.id)).run();
    return json({ success: true });
  });

  router.get("/api/presets", async ({ env, url }) => {
    const { results } = await env.DB.prepare(
      "SELECT id, name, template_key, updated_at FROM form_presets WHERE template_key = ? ORDER BY sort_order, name"
    ).bind(url.searchParams.get("template") || "").all();
    return json({ success: true, presets: results });
  });

  router.post("/api/presets", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const name = text(b.name, 80);
    if (!name) throw new HttpError(400, "Give the preset a name.");
    // From a report being filled in (submissionId), or from the preset editor (templateKey + data, update 123).
    const sub = b.submissionId ? await loadSubmission(env, b.submissionId) : null;
    const template = getTemplate(sub ? sub.template_key : b.templateKey);
    if (!template) throw new HttpError(400, "Unknown form.");
    const data = presetData(template, normalizeData(template, b.data && typeof b.data === "object" ? b.data : sub ? sub.data : {}));
    if (!Object.keys(data).length) throw new HttpError(400, "Fill in some of the form first, then save it as a preset.");
    const existing = await env.DB.prepare("SELECT id FROM form_presets WHERE template_key = ? AND name = ? COLLATE NOCASE")
      .bind(template.key, name).first();
    if (existing && b.asNew) throw new HttpError(409, `There's already a preset called “${name}”. Choose another name, or use Save changes on that one.`);
    if (existing) {
      await env.DB.prepare("UPDATE form_presets SET data = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
        .bind(JSON.stringify(data), existing.id).run();
      return json({ success: true, id: existing.id, updated: true });
    }
    const id = newId("pre");
    await env.DB.prepare("INSERT INTO form_presets (id, template_key, name, data, sort_order, created_by) VALUES (?, ?, ?, ?, 100, ?)")
      .bind(id, template.key, name, JSON.stringify(data), user.id).run();
    return json({ success: true, id, updated: false }, 201);
  });

  // Update 123: the preset editor (Settings › Reports & forms › Presets › Edit).
  router.get("/api/presets/:id/data", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    const p = await env.DB.prepare("SELECT id, name, template_key, data, updated_at FROM form_presets WHERE id = ?").bind(params.id).first();
    if (!p) throw new HttpError(404, "That preset no longer exists.");
    const template = getTemplate(p.template_key);
    if (!template) throw new HttpError(400, "That preset's form is no longer in Booma.");
    return json({ success: true, preset: { id: p.id, name: p.name, templateKey: p.template_key, updatedAt: p.updated_at, data: normalizeData(template, JSON.parse(p.data || "{}")) } });
  });

  router.put("/api/presets/:id/data", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const p = await env.DB.prepare("SELECT id, template_key FROM form_presets WHERE id = ?").bind(params.id).first();
    if (!p) throw new HttpError(404, "That preset no longer exists.");
    const b = await readJson(request);
    const template = getTemplate(p.template_key);
    const data = presetData(template, normalizeData(template, b.data && typeof b.data === "object" && !Array.isArray(b.data) ? b.data : {}));
    if (!Object.keys(data).length) throw new HttpError(400, "The preset is empty – fill in at least one answer.");
    const serialized = JSON.stringify(data);
    if (serialized.length > 200000) throw new HttpError(413, "The preset is too large.");
    await env.DB.prepare("UPDATE form_presets SET data = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(serialized, p.id).run();
    return json({ success: true, id: p.id });
  });

  router.post("/api/presets/:id/copy", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const p = await env.DB.prepare("SELECT id, name, template_key, data, sort_order FROM form_presets WHERE id = ?").bind(params.id).first();
    if (!p) throw new HttpError(404, "That preset no longer exists.");
    const b = await readJson(request).catch(() => ({}));
    let name = text(b.name, 80) || (p.name + " (copy)").slice(0, 80);
    for (let i = 2; await env.DB.prepare("SELECT 1 FROM form_presets WHERE template_key = ? AND name = ? COLLATE NOCASE").bind(p.template_key, name).first(); i++) {
      if (text(b.name, 80)) throw new HttpError(409, `There's already a preset called “${name}”. Choose another name.`);
      name = (p.name + " (copy " + i + ")").slice(0, 80);
    }
    const id = newId("pre");
    await env.DB.prepare("INSERT INTO form_presets (id, template_key, name, data, sort_order, created_by) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, p.template_key, name, p.data, (p.sort_order || 100) + 1, user.id).run();
    return json({ success: true, id, name }, 201);
  });

  router.put("/api/presets/:id", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const name = text((await readJson(request)).name, 80);
    if (!name) throw new HttpError(400, "Give the preset a name.");
    await env.DB.prepare("UPDATE form_presets SET name = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(name, params.id).run();
    return json({ success: true });
  });

  router.delete("/api/presets/:id", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    await env.DB.prepare("DELETE FROM form_presets WHERE id = ?").bind(params.id).run();
    return json({ success: true });
  });

  router.get("/api/submissions/:id/events", async ({ env, params }) => {
    const { results } = await env.DB.prepare(
      "SELECT type, detail, created_at FROM job_events WHERE submission_id = ? ORDER BY id"
    ).bind(params.id).all();
    return json({ success: true, events: results });
  });
}


/**
 * Update 62: a report opened from the app gets a bar at the top: "← Back" to where you came from in Booma Operations
 * (a home-screen app has no browser back button), and "Print / Save PDF" (update 72, public/forms/print-pdf.js: the phone's
 * share sheet – print, save to Files, AirDrop, email…; a new tab on computers). Plus "Print / Save Form 43" when the certificate has one.
 */
export function withAppBar(page, sub, back) {
  const safeBack = typeof back === "string" && /^#\/[A-Za-z0-9/_?=&.%-]{0,200}$/.test(back) ? back : `#/done/${sub.id}`;
  const backHref = "/forms/" + safeBack;
  const submitted = Boolean(sub.report_number) && sub.status !== "draft";
  const pdfs = submitted ? [{ url: `/api/submissions/${sub.id}/pdf`, name: pdfFilename(sub), label: "Print / Save PDF" }] : [];
  if (submitted && sub.template_key === "termite-preconstruction-certificate" && sub.data && sub.data.form43 === "Yes") pdfs.push({ url: `/api/submissions/${sub.id}/form43`, name: reportFileName(sub, "Form 43"), label: "Print / Save Form 43" });
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const bar = `<div id="boomaBar" style="position:sticky;top:0;z-index:9999;display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:calc(8px + env(safe-area-inset-top)) 12px 8px;background:${currentBrand().colour};color:#fff;font:600 15px/1.2 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;box-shadow:0 2px 6px rgba(0,0,0,.15)">
<a href="${esc(backHref)}" id="boomaBack" style="color:#fff;text-decoration:none;padding:8px 10px;border-radius:8px;background:rgba(255,255,255,.18)">&#8592; Back</a>
<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(sub.report_number || "Preview (not submitted yet)")}</span>
${pdfs.map((p) => `<button type="button" data-print-pdf="${esc(p.url)}" data-name="${esc(p.name)}" style="font:inherit;color:${currentBrand().colour};background:#fff;border:0;border-radius:8px;padding:8px 12px">${esc(p.label)}</button>`).join("")}
</div>
<style>@media print { #boomaBar { display: none !important; } }</style>
<script src="/forms/print-pdf.js"></script>`;
  return /<body[^>]*>/i.test(page) ? page.replace(/<body[^>]*>/i, (m) => m + bar) : bar + page;
}
