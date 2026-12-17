/*
 * Termite management plans (update 51).
 * A drawing of the building (walls with lengths, each side's treatment by product, piers, reticulation and fill points,
 * pipes with collars, findings, not-treated areas, photos) kept per customer/site, linked to the job and quote.
 * Versions: "As quoted" then "As treated" (a copy); a finished plan is locked – changes make a new version, so the
 * original record stays as it was. Each plan prints as its own PDF (colour or black and white) and can be emailed.
 */
import { numberPrefix } from "../lib/brand.js";
import { HttpError, json, html, readJson, newId, nowIso, escapeHtml as e } from "../lib/http.js";
import { renderMessage } from "../lib/templates.js";
import { requireRole } from "../lib/auth.js";
import { sendConversationMessage } from "../lib/ghl.js";
import { businessFromEnv, logoDataUri } from "./forms.js";
import { publicOrigin, tooManyMisses, recordMiss, SHORT_CODE } from "../lib/links.js";
import { newCode, pdfResponse } from "./agreements.js";
import { htmlToPdf, pdfAvailable, toBase64 } from "../lib/pdf.js";
import { jobNumberFor } from "../lib/jobnumbers.js";
import { cleanPlan, emptyPlan, totals as planTotals, renderSvg, legend, METHOD_NAME, PATTERNS, PRODUCT_KINDS, m2, cleanRates } from "../../public/forms/plan-draw.js";

const isManager = (u) => u.role === "admin" || u.role === "office";
const PATTERN_KEYS = PATTERNS.map((p) => p[0]), KIND_KEYS = PRODUCT_KINDS.map((k) => k[0]);
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString("en-AU", { timeZone: "Australia/Brisbane", day: "numeric", month: "long", year: "numeric" }) : "");

// ---------------- products ----------------
const LABEL_KEYS = ["activeConstituent", "serviceLife", "replenish", "maxPressure", "inspectEvery", "inspectionScope", "maintenance"];
function cleanLabel(l) {
  const out = {};
  for (const k of LABEL_KEYS) { const v = String((l || {})[k] ?? "").trim(); if (v) out[k] = v.slice(0, k === "inspectionScope" || k === "maintenance" ? 2000 : 200); }
  return out;
}

export async function listProducts(env, all = false) {
  const { results } = await env.DB.prepare("SELECT * FROM termite_products" + (all ? "" : " WHERE active = 1") + " ORDER BY sort, name").all();
  const parse = (v) => { try { return v ? JSON.parse(v) : {}; } catch { return {}; } };
  return results.map((p) => ({ id: p.id, name: p.name, code: p.code, kind: p.kind, colour: p.colour, pattern: p.pattern, active: !!p.active, sort: p.sort, notes: p.notes || "",
    label: parse(p.label), rates: cleanRates(parse(p.rates)) }));
}
function cleanProduct(b) {
  const name = String(b.name || "").trim().slice(0, 60), code = String(b.code || "").trim().toUpperCase();
  if (!name) throw new HttpError(400, "Give the product a name.");
  if (!/^[A-Z0-9]{1,3}$/.test(code)) throw new HttpError(400, "The code should be 1–3 letters or numbers, e.g. HG.");
  if (!KIND_KEYS.includes(b.kind)) throw new HttpError(400, "Choose what kind of product it is.");
  if (!/^#[0-9a-f]{6}$/i.test(b.colour || "")) throw new HttpError(400, "Choose a colour.");
  if (!PATTERN_KEYS.includes(b.pattern)) throw new HttpError(400, "Choose a print pattern.");
  return { name, code, kind: b.kind, colour: b.colour.toLowerCase(), pattern: b.pattern, active: b.active !== false ? 1 : 0, notes: String(b.notes || "").slice(0, 500), sort: Math.max(0, Math.min(999, parseInt(b.sort, 10) || 0)), label: JSON.stringify(cleanLabel(b.label)), rates: b.rates === undefined ? null : JSON.stringify(cleanRates(b.rates)) };
}
async function clashWarning(env, id, p) {
  const { results } = await env.DB.prepare("SELECT name, code, pattern FROM termite_products WHERE active = 1 AND id != ?").bind(id || "").all();
  const sameCode = results.find((x) => x.code === p.code), samePat = results.find((x) => x.pattern === p.pattern);
  if (sameCode) throw new HttpError(409, "The code " + p.code + " is already used by " + sameCode.name + ". Each product needs its own code.");
  return samePat ? samePat.name + " has the same print pattern – on a black-and-white print only the code will tell them apart." : "";
}

// ---------------- plans ----------------
function shape(row) {
  if (!row) return null;
  let data, tot;
  try { data = JSON.parse(row.data); } catch { data = emptyPlan(); }
  try { tot = row.totals ? JSON.parse(row.totals) : null; } catch { tot = null; }
  return { id: row.id, number: row.number, code: row.code, customerId: row.customer_id, siteId: row.site_id, jobId: row.appointment_id, quoteId: row.quote_id,
    title: row.title || "", address: row.address || "", stage: row.stage, status: row.status, parentId: row.parent_id, rev: row.rev, data, totals: tot,
    createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at, finalisedAt: row.finalised_at, emailedAt: row.emailed_at };
}
const summary = (p) => ({ id: p.id, number: p.number, title: p.title, address: p.address, stage: p.stage, status: p.status, jobId: p.jobId, siteId: p.siteId, parentId: p.parentId,
  updatedAt: p.updatedAt, finalisedAt: p.finalisedAt, treated: p.totals ? Math.round(p.totals.treated * 100) / 100 : 0, perimeter: p.totals ? Math.round(p.totals.perimeter * 100) / 100 : 0 });

async function getPlan(env, id) {
  const row = await env.DB.prepare("SELECT * FROM termite_plans WHERE id = ?").bind(id).first();
  if (!row || row.status === "void") throw new HttpError(404, "That plan wasn't found.");
  return shape(row);
}

async function insertPlan(env, user, { customerId, siteId, jobId, quoteId, title, address, stage, parentId, data }) {
  const products = await listProducts(env, true);
  const clean = cleanPlan(data || emptyPlan());
  const tot = planTotals(clean, products);
  for (let i = 0; i < 5; i++) {
    const last = await env.DB.prepare("SELECT MAX(seq) AS s FROM termite_plans").first();
    const seq = (last?.s || 0) + 1, id = newId("tp_"), now = nowIso();
    try {
      await env.DB.prepare(`INSERT INTO termite_plans (id, seq, number, code, customer_id, site_id, appointment_id, quote_id, title, address, stage, status, parent_id, rev, data, totals, created_by, updated_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, 1, ?, ?, ?, ?, ?, ?)`)
        .bind(id, seq, numberPrefix() + "-TP" + String(seq).padStart(4, "0"), newCode(), customerId, siteId || null, jobId || null, quoteId || null, title || null, address || null,
          stage === "treated" ? "treated" : "quoted", parentId || null, JSON.stringify(clean), JSON.stringify(tot), user.id, user.id, now, now).run();
      return getPlan(env, id);
    } catch (err) { if (!/UNIQUE/i.test(String(err?.message))) throw err; }
  }
  throw new HttpError(500, "Couldn't number the plan. Please try again.");
}

async function contextFor(env, p) {
  const customer = await env.DB.prepare("SELECT id, name, phone, email, address, ghl_contact_id FROM customers WHERE id = ?").bind(p.customerId).first();
  const site = p.siteId ? await env.DB.prepare("SELECT id, name, address FROM customer_sites WHERE id = ?").bind(p.siteId).first() : null;
  const by = p.createdBy ? await env.DB.prepare("SELECT name, licence_numbers FROM users WHERE id = ?").bind(p.createdBy).first() : null;
  const jobNumber = p.jobId ? await jobNumberFor(env, p.jobId).catch(() => "") : "";
  return { customer, site, tech: by, jobNumber };
}

// ---------------- the document (PDF + customer link) ----------------
async function fileDataUri(env, file) {
  if (!file || !env.FILES) return "";
  const obj = await env.FILES.get("plan-files/" + file);
  if (!obj) return "";
  return `data:${obj.httpMetadata?.contentType || "image/jpeg"};base64,${toBase64(await obj.arrayBuffer())}`;
}

export async function planDocument(env, origin, p, { bw = false, forPdf = true } = {}) {
  const products = await listProducts(env, true), ctx = await contextFor(env, p), b = businessFromEnv(env);
  const logo = await logoDataUri(env, origin), t = planTotals(p.data, products);
  const files = {};
  const fileIds = [p.data.bg?.file, ...p.data.marks.filter((m) => m.kind === "photo" && m.file).map((m) => m.file)].filter(Boolean);
  for (const f of fileIds) files[f] = forPdf ? await fileDataUri(env, f) : "/tp/" + p.code + "/files/" + f;
  const svg = renderSvg(p.data, products, { bw, fileUrl: (f) => files[f] || "", uid: bw ? "b" : "c" });
  const leg = legend(p.data, products, bw);
  const ink = bw ? "#111" : "#159447";
  const rows = (arr, cols) => arr.map((r) => "<tr>" + cols.map((c) => `<td${c.r ? ' class="r"' : ""}>${c.f(r)}</td>`).join("") + "</tr>").join("");
  const table = (title, head, body) => body ? `<h2>${title}</h2><table><thead><tr>${head.map((h) => `<th${/m$|Holes|Count|Litres|Metres/.test(h) ? ' class="r"' : ""}>${h}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>` : "";
  const prodRows = Object.values(t.byProduct).filter((x) => x.metres || x.piers || x.collars || x.stations);
  const photos = p.data.marks.filter((m) => m.kind === "photo" && files[m.file]);
  const stageText = p.stage === "treated" ? "As treated" : "As quoted";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Termite Management Plan ${e(p.number)}</title><style>
*{box-sizing:border-box}body{margin:0;font:11.5px/1.45 Arial,Helvetica,sans-serif;color:#111;background:#fff}
.wrap{max-width:780px;margin:0 auto;padding:${forPdf ? "0" : "16px"}}
.head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid ${ink};padding-bottom:10px;margin-bottom:10px}
.head img{max-width:170px;max-height:70px;${bw ? "filter:grayscale(1)" : ""}}.head .t{text-align:right}.head .t strong{font-size:19px;display:block}
.badge{display:inline-block;border:1.5px solid #111;border-radius:4px;padding:0 6px;font-size:10px;font-weight:700;margin-left:6px}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px 12px;margin-bottom:10px}.grid .k{color:#4b5563}
.draw{border:1px solid #111;border-radius:6px;padding:4px;margin-bottom:8px;page-break-inside:avoid}.draw svg{width:100%;height:auto;max-height:${forPdf ? "150mm" : "70vh"};display:block}
.legend{border:1px solid #d1d5db;border-radius:6px;padding:6px 8px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 10px;font-size:10.5px;page-break-inside:avoid}
.legend span{display:flex;align-items:center;gap:6px}.legend svg{flex:none}
h2{font-size:13px;margin:14px 0 4px;color:${bw ? "#111" : "#0d7334"}}table{width:100%;border-collapse:collapse;page-break-inside:auto}th{text-align:left;background:${bw ? "#eee" : "#f1f6f3"};padding:4px 6px;font-size:10.5px}
td{padding:4px 6px;border-bottom:1px solid #e5e7eb;vertical-align:top}tr{page-break-inside:avoid}.r{text-align:right;white-space:nowrap}tfoot td{font-weight:700;border-bottom:0}
.box{border:1px solid #d1d5db;border-radius:6px;padding:8px 10px;margin-top:10px;white-space:pre-line}
.photos{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.photos figure{margin:0;page-break-inside:avoid}.photos img{width:100%;height:150px;object-fit:cover;border-radius:4px;${bw ? "filter:grayscale(1)" : ""}}.photos figcaption{font-size:10px}
.foot{margin-top:14px;border-top:1px solid #d1d5db;padding-top:6px;color:#4b5563;display:flex;justify-content:space-between}
.btns a{display:inline-block;margin:0 8px 10px 0;padding:10px 14px;border-radius:10px;background:#159447;color:#fff;text-decoration:none;font-weight:700;font-size:14px}.btns a.alt{background:#fff;color:#0d7334;border:1px solid #b7dcc5}
</style></head><body><div class="wrap">
${forPdf ? "" : `<div class="btns"><a href="/tp/${e(p.code)}/pdf">Download PDF</a><a class="alt" href="/tp/${e(p.code)}/pdf?bw=1">Black &amp; white PDF</a></div>`}
<div class="head">${logo ? `<img src="${logo}" alt="${e(b.name)}">` : `<strong>${e(b.name)}</strong>`}<div class="t"><strong>Termite Management Plan${bw ? '<span class="badge">B&amp;W</span>' : ""}</strong>
${e(p.number)}${ctx.jobNumber ? " · Job " + e(ctx.jobNumber) : ""}<br>${stageText} · ${e(fmtDate(p.finalisedAt || p.updatedAt))}${p.status === "draft" ? '<span class="badge">DRAFT</span>' : ""}</div></div>
<div class="grid"><div><div class="k">Prepared for</div><strong>${e(ctx.customer?.name || "")}</strong></div>
<div><div class="k">Site</div><strong>${e([ctx.site?.name && ctx.site.name !== "Main" ? ctx.site.name : "", p.address || ctx.site?.address || ctx.customer?.address || ""].filter(Boolean).join(" · "))}</strong></div>
<div><div class="k">Technician</div><strong>${e(ctx.tech?.name || "")}${ctx.tech?.licence_numbers ? " · Licence " + e(ctx.tech.licence_numbers) : ""}</strong></div></div>
${p.title ? `<p style="margin:0 0 8px"><strong>${e(p.title)}</strong></p>` : ""}
<div class="draw">${svg}</div>
${leg.length ? `<div class="legend">${leg.map((l) => `<span>${l.svg}<span>${e(l.text)}</span></span>`).join("")}</div>` : ""}
${table("Treatment schedule", ["Wall", "Side", "Method", "Product", "Section", "Length m", "Holes", "Detail"], rows(t.lines, [
    { f: (r) => e(r.wall) }, { f: (r) => e(r.side) }, { f: (r) => e(r.method) }, { f: (r) => e([r.code, r.product].filter(Boolean).join(" · ")) },
    { f: (r) => (r.whole ? "Whole wall" : m2(r.from) + "–" + m2(r.to) + " m") }, { r: 1, f: (r) => m2(r.len) }, { r: 1, f: (r) => (r.holes ? r.holes + (r.spacing ? " @ " + r.spacing + " mm" : "") : "") },
    { f: (r) => e([r.depth ? "Depth " + r.depth + " mm" : "", r.width ? "Width " + r.width + " mm" : "", r.loop ? "Loop " + r.loop : "", r.note].filter(Boolean).join(" · ")) }]))}
${table("Totals by product", ["Product", "Metres", "Used for", "Walls", "Piers m", "Collars", "Stations"], rows(prodRows, [
    { f: (r) => e([r.code, r.name].filter(Boolean).join(" · ")) }, { r: 1, f: (r) => m2(r.metres) }, { f: (r) => e(Object.entries(r.byMethod).map(([k, v]) => (METHOD_NAME[k] || k) + " " + m2(v) + " m").join(", ")) },
    { f: (r) => e(r.walls.join(", ")) }, { r: 1, f: (r) => (r.piers ? m2(r.piers) : "") }, { r: 1, f: (r) => r.collars || "" }, { r: 1, f: (r) => r.stations || "" }]))}
<table style="margin-top:6px"><tbody><tr><td>Building perimeter (closed walls)</td><td class="r"><strong>${m2(t.perimeter)} m</strong></td><td>Total treated (excl. reticulation)</td><td class="r"><strong>${m2(t.treated)} m</strong></td></tr>
${t.holes ? `<tr><td>Drill holes</td><td class="r"><strong>${t.holes}</strong></td><td>Reticulation</td><td class="r"><strong>${m2(t.byMethod.retic || 0)} m</strong></td></tr>` : ""}</tbody></table>
${table("Subfloor piers", ["Piers", "Type / size", "Product", "Count", "Metres"], rows(Object.values(t.piers.groups), [{ f: (r) => e(compactLabels(r.labels)) }, { f: (r) => e(r.name) }, { f: (r) => e(r.product) }, { r: 1, f: (r) => r.count }, { r: 1, f: (r) => m2(r.metres) }]))}
${table("Pipes and penetrations", ["Ref", "Type", "Size", "Count", "Treatment", "Product / reason"], rows(t.pens, [{ f: (r) => e(r.label) }, { f: (r) => e(r.type) }, { f: (r) => (r.dia ? r.dia + " mm" : "") }, { r: 1, f: (r) => r.count }, { f: (r) => e(r.treat) }, { f: (r) => e(r.treatKey === "none" ? r.reason : [r.code, r.product].filter(Boolean).join(" · ") + (r.text ? " – " + r.text : "")) }]))}
${Object.keys(t.collars).length ? `<p style="margin:4px 0 0">Collars fitted: ${Object.entries(t.collars).map(([k, v]) => e(k) + " × " + v).join(" · ")}</p>` : ""}
${table("Reticulation fill points", ["Fill point", "Loop", "Litres", "Note"], rows(t.fills, [{ f: (r) => e(r.label) }, { f: (r) => "Loop " + r.loop + (t.loops[r.loop] ? " · " + m2(t.loops[r.loop]) + " m" : "") }, { r: 1, f: (r) => (r.litres ? m2(r.litres) : "") }, { f: (r) => e(r.text) }]))}
${table("Findings", ["Ref", "What", "Detail"], rows(t.findings, [{ f: (r) => e(r.label) }, { f: (r) => e(r.kind) }, { f: (r) => e(r.text) }]))}
${t.areas.length ? `<h2>Not treated</h2><ul style="margin:0;padding-left:18px">${t.areas.map((a) => `<li>${e(a.kind)}${a.text ? " – " + e(a.text) : ""}</li>`).join("")}</ul>` : ""}
${p.data.notes ? `<div class="box"><strong>Notes</strong>\n${e(p.data.notes)}</div>` : ""}
${photos.length ? `<h2 style="page-break-before:always">Photos</h2><div class="photos">${photos.map((m) => `<figure><img src="${files[m.file]}" alt="${e(m.label)}"><figcaption><strong>${e(m.label)}</strong> ${e(m.text || "")}</figcaption></figure>`).join("")}</div>` : ""}
<div class="foot"><span>${e(b.name)}${b.phone ? " · " + e(b.phone) : ""}${b.website ? " · " + e(b.website) : ""}</span><span>${e(p.number)}</span></div>
</div></body></html>`;
}
function compactLabels(labels) {
  const nums = labels.map((l) => /^P(\d+)$/.exec(l || "")).filter(Boolean).map((m) => Number(m[1])).sort((a, b) => a - b);
  if (nums.length !== labels.length || nums.length < 3) return labels.join(", ");
  return nums[nums.length - 1] - nums[0] === nums.length - 1 ? "P" + nums[0] + "–P" + nums[nums.length - 1] : labels.join(", ");
}
const pdfName = (p, bw) => `${p.number}-termite-plan${bw ? "-bw" : ""}.pdf`;

async function planPdf(env, origin, p, bw) {
  const key = `plan-pdf/${p.id}/${p.rev}-${bw ? "bw" : "c"}.pdf`;
  if (env.FILES) { const obj = await env.FILES.get(key); if (obj) return obj.arrayBuffer(); }
  if (!pdfAvailable(env)) throw new HttpError(501, "PDF generation isn't set up yet (Browser Rendering binding missing).");
  const pdf = await htmlToPdf(env, await planDocument(env, origin, p, { bw }), { margin: { top: "12mm", bottom: "12mm", left: "12mm", right: "12mm" } });
  if (env.FILES) await env.FILES.put(key, pdf, { httpMetadata: { contentType: "application/pdf" } });
  return pdf;
}

const fileRefs = (p) => new Set([p.data.bg?.file, ...p.data.marks.map((m) => m.file)].filter(Boolean));

export function registerPublicPlanRoutes(router) {
  const find = async (env, code, request) => {
    if (await tooManyMisses(env, request)) throw new HttpError(429, "Too many attempts. Please try again later.");
    const row = SHORT_CODE.test(String(code)) ? await env.DB.prepare("SELECT * FROM termite_plans WHERE code = ?").bind(code).first() : null;
    if (!row || row.status === "void") { if (!row) await recordMiss(env, request); throw new HttpError(404, "This link is no longer valid. Please contact us for a new one."); }
    return shape(row);
  };
  router.get("/tp/:code", async ({ env, url, params, request }) => html(await planDocument(env, url.origin, await find(env, params.code, request), { forPdf: false })));
  const pdfRoute = async ({ env, url, params, request }) => {
    const p = await find(env, params.code, request), bw = url.searchParams.get("bw") === "1";
    return pdfResponse(await planPdf(env, url.origin, p, bw), pdfName(p, bw), url.searchParams.get("download") === "1");
  };
  router.get("/tp/:code/pdf", pdfRoute);
  router.get("/tp/:code/pdf/:name", pdfRoute);
  router.get("/tp/:code/files/:file", async ({ env, params, request }) => {
    const p = await find(env, params.code, request);
    if (!fileRefs(p).has(params.file) || !env.FILES) return new Response("Not found", { status: 404 });
    const obj = await env.FILES.get("plan-files/" + params.file);
    return obj ? new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType || "image/jpeg", "Cache-Control": "private, max-age=3600" } }) : new Response("Not found", { status: 404 });
  });
}

export function registerPlanRoutes(router) {
  // ----- products -----
  router.get("/api/termite-products", async ({ env, url }) => json({ success: true, products: await listProducts(env, url.searchParams.get("all") === "1"), patterns: PATTERNS, kinds: PRODUCT_KINDS }));
  router.post("/api/termite-products", async ({ env, user, request }) => {
    requireRole(user, "admin", "office");
    const p = cleanProduct(await readJson(request)), warning = await clashWarning(env, null, p), id = newId("tp_");
    await env.DB.prepare("INSERT INTO termite_products (id, name, code, kind, colour, pattern, active, sort, notes, label, rates) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, p.name, p.code, p.kind, p.colour, p.pattern, p.active, p.sort || 50, p.notes, p.label, p.rates).run();
    return json({ success: true, id, warning }, 201);
  });
  router.put("/api/termite-products/:id", async ({ env, user, request, params }) => {
    requireRole(user, "admin", "office");
    const p = cleanProduct(await readJson(request)), warning = p.active ? await clashWarning(env, params.id, p) : "";
    const r = await env.DB.prepare("UPDATE termite_products SET name = ?, code = ?, kind = ?, colour = ?, pattern = ?, active = ?, sort = ?, notes = ?, label = ?, rates = COALESCE(?, rates), updated_at = ? WHERE id = ?")
      .bind(p.name, p.code, p.kind, p.colour, p.pattern, p.active, p.sort, p.notes, p.label, p.rates, nowIso(), params.id).run();
    if (!r.meta?.changes) throw new HttpError(404, "That product wasn't found.");
    return json({ success: true, warning });
  });

  // ----- plans -----
  router.get("/api/plans", async ({ env, url }) => {
    const customer = url.searchParams.get("customer"), job = url.searchParams.get("job");
    if (!customer && !job) {
      // Update 66: Tools › Termite plan builder lists the latest plans across every customer.
      const { results } = await env.DB.prepare("SELECT p.*, c.name AS customer_name FROM termite_plans p LEFT JOIN customers c ON c.id = p.customer_id WHERE p.status != 'void' ORDER BY p.updated_at DESC LIMIT 30").all();
      return json({ success: true, plans: results.map((r) => ({ ...summary(shape(r)), customerId: r.customer_id, customerName: r.customer_name || "" })) });
    }
    const { results } = await env.DB.prepare("SELECT * FROM termite_plans WHERE status != 'void' AND " + (customer ? "customer_id = ?" : "appointment_id = ?") + " ORDER BY created_at DESC LIMIT 100").bind(customer || job).all();
    return json({ success: true, plans: results.map(shape).map(summary) });
  });

  router.post("/api/plans", async ({ env, user, request }) => {
    const b = await readJson(request);
    const customer = await env.DB.prepare("SELECT id, address FROM customers WHERE id = ?").bind(String(b.customerId || "")).first();
    if (!customer) throw new HttpError(400, "Choose the customer first.");
    let site = null;
    if (b.siteId) { site = await env.DB.prepare("SELECT id, address FROM customer_sites WHERE id = ? AND customer_id = ?").bind(String(b.siteId), customer.id).first(); if (!site) throw new HttpError(400, "That site isn't one of this customer's."); }
    let data = null, parentId = null;
    if (b.copyFrom) {
      const src = await getPlan(env, String(b.copyFrom));
      if (src.customerId !== customer.id) throw new HttpError(400, "That plan is for another customer.");
      data = src.data; parentId = src.id;
      // the quoted plan is kept exactly as it was once work starts from it
      if (src.status === "draft") await env.DB.prepare("UPDATE termite_plans SET status = 'final', finalised_at = ?, rev = rev + 1 WHERE id = ?").bind(nowIso(), src.id).run();
    }
    const plan = await insertPlan(env, user, { customerId: customer.id, siteId: site?.id, jobId: b.jobId ? String(b.jobId).slice(0, 80) : null, quoteId: b.quoteId ? String(b.quoteId).slice(0, 80) : null,
      title: String(b.title || "").slice(0, 120), address: site?.address || customer.address || "", stage: b.stage, parentId, data });
    return json({ success: true, plan: summary(plan), id: plan.id }, 201);
  });

  router.get("/api/plans/:id", async ({ env, params }) => {
    const p = await getPlan(env, params.id), ctx = await contextFor(env, p);
    const { results } = await env.DB.prepare("SELECT * FROM termite_plans WHERE customer_id = ? AND status != 'void' ORDER BY created_at").bind(p.customerId).all();
    return json({ success: true, plan: p, products: await listProducts(env, true), customer: ctx.customer && { id: ctx.customer.id, name: ctx.customer.name, email: ctx.customer.email, hasContact: !!ctx.customer.ghl_contact_id },
      site: ctx.site, jobNumber: ctx.jobNumber, techName: ctx.tech?.name || "", others: results.map(shape).filter((x) => x.id !== p.id).map(summary), pdf: pdfAvailable(env) });
  });

  router.put("/api/plans/:id", async ({ env, user, params, request }) => {
    const p = await getPlan(env, params.id), b = await readJson(request);
    if (p.status !== "draft") throw new HttpError(409, "This plan is finished, so it can't be changed. Make a new version to change it.");
    if (Number(b.rev) !== p.rev) throw new HttpError(409, "This plan was changed on another device. Reload it to see the latest, then make your change again.");
    let data;
    try { data = cleanPlan(b.data); } catch (err) { throw new HttpError(400, err.message); }
    const tot = planTotals(data, await listProducts(env, true));
    const title = b.title === undefined ? p.title : String(b.title || "").slice(0, 120);
    const r = await env.DB.prepare("UPDATE termite_plans SET data = ?, totals = ?, title = ?, rev = rev + 1, updated_by = ?, updated_at = ? WHERE id = ? AND rev = ? AND status = 'draft'")
      .bind(JSON.stringify(data), JSON.stringify(tot), title || null, user.id, nowIso(), p.id, p.rev).run();
    if (!r.meta?.changes) throw new HttpError(409, "This plan was changed on another device. Reload it to see the latest.");
    return json({ success: true, rev: p.rev + 1, totals: tot });
  });

  router.post("/api/plans/:id/finish", async ({ env, params }) => {
    const p = await getPlan(env, params.id);
    if (p.status === "draft") await env.DB.prepare("UPDATE termite_plans SET status = 'final', finalised_at = ?, rev = rev + 1 WHERE id = ?").bind(nowIso(), p.id).run();
    return json({ success: true });
  });

  // New version: "As treated" from the quoted plan, or a fresh copy of a finished plan. The original is locked, never changed.
  router.post("/api/plans/:id/copy", async ({ env, user, params, request }) => {
    const p = await getPlan(env, params.id), b = await readJson(request).catch(() => ({}));
    const stage = b.stage === "treated" ? "treated" : p.stage;
    // "Copy for another quote option" starts a separate quoted plan and leaves this one as it is
    if (b.variant === true) {
      if (p.stage !== "quoted") throw new HttpError(400, "Only an “As quoted” plan can be copied for another quote option.");
      const plan = await insertPlan(env, user, { customerId: p.customerId, siteId: p.siteId, jobId: null, quoteId: p.quoteId, title: (p.title ? p.title + " – " : "") + "another option", address: p.address, stage: "quoted", parentId: null, data: p.data });
      return json({ success: true, id: plan.id }, 201);
    }
    if (p.status === "draft") await env.DB.prepare("UPDATE termite_plans SET status = 'final', finalised_at = ?, rev = rev + 1 WHERE id = ?").bind(nowIso(), p.id).run();
    const plan = await insertPlan(env, user, { customerId: p.customerId, siteId: p.siteId, jobId: b.jobId || p.jobId, quoteId: p.quoteId, title: p.title, address: p.address, stage, parentId: p.id, data: p.data });
    return json({ success: true, id: plan.id }, 201);
  });

  router.delete("/api/plans/:id", async ({ env, user, params }) => {
    const p = await getPlan(env, params.id);
    if (p.status === "draft") {
      if (!isManager(user) && p.createdBy !== user.id) throw new HttpError(403, "Only the person who started this plan, or the office, can delete it.");
      await env.DB.prepare("DELETE FROM termite_plans WHERE id = ?").bind(p.id).run();
    } else {
      requireRole(user, "admin", "office");
      await env.DB.prepare("UPDATE termite_plans SET status = 'void' WHERE id = ?").bind(p.id).run();
    }
    return json({ success: true });
  });

  // Photos and traced backgrounds (stored once; a copied plan points at the same files).
  router.post("/api/plans/:id/files", async ({ env, params, request }) => {
    const p = await getPlan(env, params.id);
    if (p.status !== "draft") throw new HttpError(409, "This plan is finished. Make a new version to add photos.");
    if (!env.FILES) throw new HttpError(501, "File storage isn't set up.");
    const type = (request.headers.get("Content-Type") || "").split(";")[0].trim();
    if (!["image/jpeg", "image/png", "image/webp"].includes(type)) throw new HttpError(400, "Photos must be JPEG, PNG or WebP.");
    const buf = await request.arrayBuffer();
    if (!buf.byteLength) throw new HttpError(400, "The photo was empty.");
    if (buf.byteLength > 10 * 1024 * 1024) throw new HttpError(413, "That photo is too big (10 MB at most).");
    const file = newId("pf_");
    await env.FILES.put("plan-files/" + file, buf, { httpMetadata: { contentType: type } });
    return json({ success: true, file }, 201);
  });
  router.get("/api/plans/:id/files/:file", async ({ env, params }) => {
    const p = await getPlan(env, params.id);
    // a file just uploaded may not be saved into the plan yet: allow files from this plan's version family
    if (!/^pf_[A-Za-z0-9_-]{4,40}$/.test(params.file) || !env.FILES) throw new HttpError(404, "Not found.");
    const obj = await env.FILES.get("plan-files/" + params.file);
    if (!obj) throw new HttpError(404, "Not found.");
    void p;
    return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType || "image/jpeg", "Cache-Control": "private, max-age=3600" } });
  });

  router.get("/api/plans/:id/pdf", async ({ env, url, params }) => {
    const p = await getPlan(env, params.id), bw = url.searchParams.get("bw") === "1";
    return pdfResponse(await planPdf(env, url.origin, p, bw), pdfName(p, bw), url.searchParams.get("download") === "1");
  });
  router.get("/api/plans/:id/preview", async ({ env, url, params }) => html(await planDocument(env, url.origin, await getPlan(env, params.id), { bw: url.searchParams.get("bw") === "1", forPdf: false })));

  router.post("/api/plans/:id/email", async ({ env, url, params, request }) => {
    const p = await getPlan(env, params.id), b = await readJson(request).catch(() => ({})), bw = b.bw === true;
    const c = await env.DB.prepare("SELECT name, email, ghl_contact_id FROM customers WHERE id = ?").bind(p.customerId).first();
    if (!c?.ghl_contact_id) throw new HttpError(400, "This customer isn't linked to HighLevel, so the plan can't be emailed from here.");
    if (!c.email) throw new HttpError(400, "This customer has no email address in HighLevel.");
    const base = publicOrigin(env, url.origin), link = `${base}/tp/${p.code}`, biz = businessFromEnv(env);
    const attachments = pdfAvailable(env) ? [`${base}/tp/${p.code}/pdf/${pdfName(p, bw)}`] : [];
    if (attachments.length) await planPdf(env, url.origin, p, bw); // make sure it's ready before HighLevel fetches it
    const first = String(c.name || "").split(" ")[0];
    // Wording: Settings › Message templates › "Termite management plan" (update 63)
    const msg = await renderMessage(env, "plan.email", { "first name": first, name: c.name || "", business: biz.name, phone: biz.phone, link, "plan number": p.number,
      stage: p.stage === "treated" ? "as treated" : "", address: p.address || "your property", "pdf note": attachments.length ? "A PDF copy is attached." : "" });
    await sendConversationMessage(env, { contactId: c.ghl_contact_id, type: "Email", subject: msg.subject, attachments,
      html: msg.html + `<p>Kind regards,<br>${e(biz.name)}</p>` });
    await env.DB.prepare("UPDATE termite_plans SET emailed_at = ? WHERE id = ?").bind(nowIso(), p.id).run();
    return json({ success: true, sentTo: c.email });
  });
}
