/*
 * Update 100: hazardous chemicals register. Each product (Settings › Products) can hold its safety data sheet (SDS) and label;
 * anyone signed in can open them from the phone (More › Chemicals & SDS); the office uploads them and fills in the hazard details.
 * WHS Regulation 2011 (Qld) s 346 – the register (list + current SDS) must be kept up to date and readily available to workers.
 * Manufacturers must review an SDS at least every 5 years, so one issued more than 5 years ago is flagged as probably out of date.
 */
import { HttpError, json, readJson, newId, nowIso, escapeHtml } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { currentBrand } from "../lib/brand.js";

const TYPES = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX = 15 * 1024 * 1024;
export const SDS_MAX_AGE_YEARS = 5;
const clip = (v, n) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
const isManager = (u) => u && (u.role === "admin" || u.role === "office");
const today = () => new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 10);
const yearsAgo = (n) => { const d = new Date(today() + "T00:00:00Z"); d.setUTCFullYear(d.getUTCFullYear() - n); return d.toISOString().slice(0, 10); };

/** The register: active products with their current SDS and label, and what's missing. */
export async function hazchemRegister(env, { all = false } = {}) {
  const { results: products } = await env.DB.prepare(
    `SELECT id, name, active_constituent, apvma_number, hazard_class, dg_class, un_number, storage_location, qty_held, not_hazardous, active
       FROM products ${all ? "" : "WHERE active = 1"} ORDER BY name`).all();
  const { results: docs } = await env.DB.prepare("SELECT id, product_id, kind, issued_on, uploaded_at, mime, bytes FROM product_docs WHERE replaced_at IS NULL").all();
  const byProduct = new Map();
  for (const d of docs) { const m = byProduct.get(d.product_id) || {}; m[d.kind] = d; byProduct.set(d.product_id, m); }
  const oldBefore = yearsAgo(SDS_MAX_AGE_YEARS);
  return products.map((p) => {
    const d = byProduct.get(p.id) || {}, sds = d.sds || null, label = d.label || null;
    const problems = [];
    if (!sds) problems.push("No safety data sheet");
    else if (!sds.issued_on) problems.push("SDS issue date not entered");
    else if (sds.issued_on < oldBefore) problems.push(`SDS is over ${SDS_MAX_AGE_YEARS} years old – get the current one`);
    if (!label) problems.push("No label");
    return { ...p, not_hazardous: !!p.not_hazardous, sds, label, problems };
  });
}

export async function hazchemProblemCount(env) {
  return (await hazchemRegister(env)).filter((p) => p.problems.length).length;
}

async function registerHtml(env) {
  const brand = currentBrand() || {};
  const list = await hazchemRegister(env);
  const e = escapeHtml, fmt = (d) => (d ? new Date(d + "T00:00:00Z").toLocaleDateString("en-AU", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }) : "");
  const rows = list.map((p) => `<tr><td><strong>${e(p.name)}</strong><br><span class="s">${e(p.active_constituent || "")}${p.apvma_number ? " · APVMA " + e(p.apvma_number) : ""}</span></td>
    <td>${p.not_hazardous ? "Not a hazardous chemical (per SDS)" : e(p.hazard_class || "")}</td><td>${e([p.dg_class ? "Class " + p.dg_class : "", p.un_number || ""].filter(Boolean).join(" · "))}</td>
    <td>${e(p.storage_location || "")}</td><td>${e(p.qty_held || "")}</td><td>${p.sds ? "Yes – issued " + e(fmt(p.sds.issued_on) || "date not entered") : "<b>Missing</b>"}</td><td>${p.label ? "Yes" : "<b>Missing</b>"}</td></tr>`).join("");
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Hazardous chemicals register – ${e(brand.name || "")}</title>
<style>body{font:12px/1.4 -apple-system,Segoe UI,Arial,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0 0 4px}p{margin:0 0 12px}table{border-collapse:collapse;width:100%}
th,td{border:1px solid #bbb;padding:6px;text-align:left;vertical-align:top}th{background:#eef5f0}.s{color:#555;font-size:11px}@media print{body{margin:10mm}button{display:none}}</style></head>
<body><button onclick="print()" style="float:right">Print</button><h1>Hazardous chemicals register</h1>
<p>${e(brand.name || "")} · printed ${e(fmt(today()))} · ${list.length} product${list.length === 1 ? "" : "s"}. The current safety data sheet for each product is kept in Booma Operations (More › Chemicals &amp; SDS) and can be opened on any work phone.</p>
<table><thead><tr><th>Product</th><th>Hazard classification</th><th>Dangerous goods</th><th>Stored</th><th>Largest amount held</th><th>SDS</th><th>Label</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
}

export function registerHazchemRoutes(router) {
  router.get("/api/hazchem", async ({ env, user, url }) => {
    const all = url.searchParams.get("all") === "1" && isManager(user);
    return json({ success: true, products: await hazchemRegister(env, { all }), maxAgeYears: SDS_MAX_AGE_YEARS, canEdit: isManager(user) });
  });

  router.get("/api/hazchem/register.html", async ({ env }) =>
    new Response(await registerHtml(env), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } }));

  router.put("/api/hazchem/:productId", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const p = await env.DB.prepare("SELECT id FROM products WHERE id = ?").bind(params.productId).first();
    if (!p) throw new HttpError(404, "Product not found.");
    const b = await readJson(request);
    await env.DB.prepare("UPDATE products SET hazard_class = ?, dg_class = ?, un_number = ?, storage_location = ?, qty_held = ?, not_hazardous = ? WHERE id = ?").bind(
      clip(b.hazard_class, 300) || null, clip(b.dg_class, 20) || null, clip(b.un_number, 20).toUpperCase() || null,
      clip(b.storage_location, 120) || null, clip(b.qty_held, 60) || null, b.not_hazardous ? 1 : 0, params.productId).run();
    return json({ success: true });
  });

  // Upload an SDS or label (raw body). ?kind=sds|label&issued=YYYY-MM-DD (SDS issue date). The previous one is kept, marked replaced.
  router.post("/api/hazchem/:productId/docs", async ({ env, request, params, user, url }) => {
    requireRole(user, "admin", "office");
    const p = await env.DB.prepare("SELECT id, name FROM products WHERE id = ?").bind(params.productId).first();
    if (!p) throw new HttpError(404, "Product not found.");
    const kind = url.searchParams.get("kind");
    if (!["sds", "label"].includes(kind)) throw new HttpError(400, "Choose SDS or label.");
    const issued = url.searchParams.get("issued") || "";
    if (issued && (!/^\d{4}-\d{2}-\d{2}$/.test(issued) || issued > today())) throw new HttpError(400, "The issue date should be the date printed on the SDS (not in the future).");
    const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (!TYPES[type]) throw new HttpError(415, "Upload a PDF or a photo (JPEG/PNG).");
    const buf = new Uint8Array(await request.arrayBuffer());
    if (!buf.length) throw new HttpError(400, "The file was empty.");
    if (buf.length > MAX) throw new HttpError(413, "That file is over 15 MB.");
    const id = newId("pdoc_"), key = `hazchem/${params.productId}/${kind}-${id}.${TYPES[type]}`;
    await env.FILES.put(key, buf, { httpMetadata: { contentType: type } });
    const at = nowIso();
    await env.DB.prepare("UPDATE product_docs SET replaced_at = ? WHERE product_id = ? AND kind = ? AND replaced_at IS NULL").bind(at, params.productId, kind).run();
    await env.DB.prepare("INSERT INTO product_docs (id, product_id, kind, file_key, mime, bytes, issued_on, title, uploaded_by, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, params.productId, kind, key, type, buf.length, kind === "sds" ? issued || null : null, `${p.name} – ${kind === "sds" ? "Safety data sheet" : "Label"}`, user.id, at).run();
    return json({ success: true, id }, 201);
  });

  // Change the SDS issue date afterwards (if it was missed on upload).
  router.put("/api/hazchem/docs/:id", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request), issued = String(b.issued_on || "");
    if (issued && (!/^\d{4}-\d{2}-\d{2}$/.test(issued) || issued > today())) throw new HttpError(400, "The issue date should be the date printed on the SDS.");
    const r = await env.DB.prepare("UPDATE product_docs SET issued_on = ? WHERE id = ? AND kind = 'sds'").bind(issued || null, params.id).run();
    if (!r.meta?.changes) throw new HttpError(404, "That SDS wasn't found.");
    return json({ success: true });
  });

  // Open a document – anyone signed in (technicians need these on site).
  router.get("/api/hazchem/docs/:id/file", async ({ env, params }) => {
    const d = await env.DB.prepare("SELECT * FROM product_docs WHERE id = ?").bind(params.id).first();
    if (!d) throw new HttpError(404, "That document wasn't found.");
    const o = await env.FILES.get(d.file_key);
    if (!o) throw new HttpError(404, "The file is missing.");
    const name = (String(d.title || "document").replace(/[^A-Za-z0-9 .–-]/g, "").replace(/–/g, "-") || "document") + "." + (TYPES[d.mime] || "bin");
    return new Response(o.body, { headers: { "Content-Type": d.mime, "Content-Disposition": `inline; filename="${name}"`, "Cache-Control": "private, max-age=300" } });
  });
}
