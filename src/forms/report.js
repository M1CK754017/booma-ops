/* Renders a submission as a printable HTML report (used for the web view and the PDF). */

import { escapeHtml as e } from "../lib/http.js";
import { box } from "./auto-sections.js";
import { isVisible } from "./engine.js";
import { AUTO_SECTIONS } from "./auto-sections.js";

function formatDate(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-AU", {
    day: "2-digit", month: "short", year: "numeric", timeZone: "UTC"
  });
}

function formatTime(hhmm) {
  if (!/^\d{2}:\d{2}$/.test(hhmm || "")) return hhmm || "";
  let [h, m] = hhmm.split(":").map(Number);
  const ampm = h >= 12 ? "pm" : "am";
  h = h % 12 || 12;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")} ${ampm}`;
}

function displayValue(field, value) {
  if (value === undefined || value === null || value === "") return "";
  switch (field.type) {
    case "date": return e(formatDate(value));
    case "time": return e(formatTime(value));
    case "multiselect": {
      const list = Array.isArray(value) ? value : [value];
      return list.length <= 2 ? e(list.join(", ")) : list.map((v) => `<div>${e(v)}</div>`).join("");
    }
    case "textarea": return e(value).replace(/\n/g, "<br>");
    default: return e(value);
  }
}

function productLabel(products, id) {
  const p = products[id];
  if (!p) return e(id || "");
  return `${e(p.name)} <span class="muted">(${e(p.active_constituent)})</span>` +
    (p.apvma_number ? `<div class="muted small">APVMA ${e(p.apvma_number)}</div>` : "");
}

// Update 92: products with application details read better as one block per product than as a very wide table.
function renderProductBlocks(field, rows, ctx) {
  const subs = field.fields, byKey = Object.fromEntries(subs.map((s) => [s.key, s]));
  const val = (row, k) => { const v = row[k]; return Array.isArray(v) ? v.join(", ") : v == null ? "" : String(v); };
  return (rows || []).map((row) => {
    const bits = [];
    const add = (k, label) => { const v = val(row, k); if (v) bits.push(`<tr><th>${e(label || (byKey[k] && byKey[k].label) || k)}</th><td>${k === "rate" || k === "whereTreated" ? e(v).replace(/\n/g, "<br>") : e(v)}</td></tr>`); };
    add("area"); add("situation"); add("treatment"); add("pests", "Target pest(s)"); add("rate"); 
    if (row.totalApplied !== undefined && row.totalApplied !== "") bits.push(`<tr><th>${e(byKey.totalApplied && byKey.totalApplied.label === "Quantity used" ? "Quantity used" : "Total mix applied")}</th><td>${e(row.totalApplied)} ${e(row.unit || "")}</td></tr>`);
    add("whereTreated"); add("batch");
    for (const s of subs) if (!["productId", "area", "situation", "treatment", "pests", "rate", "whereTreated", "totalApplied", "unit", "batch"].includes(s.key)) add(s.key);
    return `<div class="product-block"><div class="product-name">${productLabel(ctx.products, row.productId)}</div><table class="prod-kv">${bits.join("")}</table></div>`;
  }).join("");
}

/** Update 97: a third party report's proposals – option, what it includes, when, price incl GST. */
const money97 = (n) => Number.isFinite(Number(n)) && n !== "" && n !== null ? "$" + Number(n).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "";
function renderProposals(rows) {
  return `<table class="grid proposals"><thead><tr><th>Proposal</th><th>What it includes</th><th>When</th><th class="num">Price (incl GST)</th></tr></thead><tbody>${rows.map((r, i) =>
    `<tr><td><strong>${e(rows.length > 1 ? "Option " + String.fromCharCode(65 + i) + " – " : "")}${e(r.option || "")}</strong></td><td>${e(r.description || "").replace(/\n/g, "<br>")}</td><td>${e(r.frequency || "")}</td><td class="num">${e(money97(r.priceIncGst))}</td></tr>`).join("")}</tbody></table>`;
}

function renderRepeater(field, rows, ctx) {
  const subs = field.fields;
  if (subs.some((s) => s.rateHint)) return renderProductBlocks(field, rows, ctx);
  const head = subs.filter((s) => s.key !== "unit")
    .map((s) => `<th>${e(s.key === "totalApplied" && !s.reportLabelAsIs ? (s.label === "Quantity used" ? s.label : "Total mix applied") : s.label)}</th>`).join("");
  const body = (rows || []).map((row) => {
    const cells = subs.filter((s) => s.key !== "unit").map((s) => {
      const v = row[s.key];
      if (s.type === "product") return `<td>${productLabel(ctx.products, v)}</td>`;
      if (s.key === "totalApplied") return `<td>${e(v)} ${e(row.unit || "")}</td>`;
      if (s.type === "multiselect") return `<td>${e(Array.isArray(v) ? v.join(", ") : v || "")}</td>`;
      return `<td>${displayValue(s, v)}</td>`;
    }).join("");
    return `<tr>${cells}</tr>`;
  }).join("");
  return `<table class="grid"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

/** Bait stations: a summary line, then one row per station. Stations with activity are highlighted. */
const quiet = (a) => !a || a === "None" || a === "No activity";
export function stationSummary(rows) {
  rows = rows || [];
  // termite stations (update 54)
  if (rows.some((r) => "baitEaten" in r || /termites|^No activity$/.test(r.activity || ""))) {
    const live = rows.filter((r) => r.activity === "Live termites").length;
    const fed = rows.filter((r) => r.baitEaten && !/^(None|No bait)/.test(r.baitEaten)).length;
    const bait = rows.filter((r) => (r.actions || []).some((a) => /^Bait (added|replaced)/.test(a))).length;
    const bits = [`${rows.length} station${rows.length === 1 ? "" : "s"} inspected`, live ? `live termites in ${live}` : "no live termites in stations"];
    if (fed) bits.push(`bait eaten in ${fed}`);
    if (bait) bits.push(`bait added or replaced at ${bait}`);
    return bits.join(" · ");
  }
  const acts = (r) => r.actions || [];
  const active = rows.filter((r) => (r.activity && r.activity !== "None") || (r.observations || []).length);
  const heavy = rows.filter((r) => r.activity === "Heavy").length;
  const bait = rows.filter((r) => acts(r).some((a) => /Bait (Added|Replaced)/.test(a))).length;
  const missing = rows.filter((r) => acts(r).some((a) => /Missing|Inaccessible/.test(a))).length;
  const installed = rows.filter((r) => acts(r).some((a) => /^Station (Installed|Replaced)/.test(a))).length;
  const bits = [`${rows.length} station${rows.length === 1 ? "" : "s"} inspected`,
    active.length ? `${active.length} with activity${heavy ? ` (${heavy} heavy)` : ""}` : "no activity found"];
  if (bait) bits.push(`bait added or replaced at ${bait}`);
  if (installed) bits.push(`${installed} installed or replaced`);
  if (missing) bits.push(`${missing} missing or inaccessible`);
  return bits.join(" · ");
}

function renderStations(field, rows, ctx) {
  rows = rows || [];
  const photoKey = (field.fields.find((f) => f.type === "photos") || {}).key;
  const body = rows.map((r) => {
    const flagged = !quiet(r.activity) || (r.observations || []).length;
    const level = !quiet(r.activity) ? `<span class="badge ${r.activity === "Heavy" || r.activity === "Live termites" ? "red" : "amber"}">${e(r.activity)}</span>` : e(r.activity || "");
    const bait = [r.baitEaten ? "Bait eaten: " + r.baitEaten : "", r.baitAmount ? "Bait added: " + r.baitAmount : ""].filter(Boolean).join(" · ");
    const photos = (photoKey && r[photoKey]) || [];
    return `<tr class="${flagged ? "hl" : ""}">
      <td><strong>${e(r.number || "")}</strong></td>
      <td>${e(r.location || "")}<div class="muted small">${e(r.stationType || "")}</div>${r.notes ? `<div class="small">${e(r.notes)}</div>` : ""}</td>
      <td>${level}${(r.observations || []).length ? `<div class="small">${e(r.observations.join(", "))}</div>` : ""}</td>
      <td>${e((r.actions || []).join(", "))}${bait ? `<div class="small">${e(bait)}</div>` : ""}</td>
      <td>${photos.map((p) => `<img class="thumb" src="${e(ctx.imageSrc(p.id))}" alt="">`).join("")}</td></tr>`;
  }).join("");
  return `<p class="summary">${e(stationSummary(rows))}</p>
    <table class="grid stations"><thead><tr><th>No.</th><th>Location / type</th><th>Activity</th><th>Action taken</th><th></th></tr></thead><tbody>${body}</tbody></table>`;
}

/** One block per row (commercial activity and issues): details on the left, photos on the right. */
function renderRowCards(field, rows, ctx) {
  const subs = field.fields;
  const photoField = subs.find((f) => f.type === "photos");
  const titleKeys = field.cardTitle || [subs[0].key];
  const badgeKey = field.cardBadge;
  return `<div class="areas">${(rows || []).map((row, i) => {
    const photos = (photoField && row[photoField.key]) || [];
    const title = titleKeys.map((k) => row[k]).filter(Boolean).join(" – ") || `${field.label} ${i + 1}`;
    const b = badgeKey && row[badgeKey];
    const badge = b ? `<span class="badge ${/High/.test(b) ? "red" : /Medium/.test(b) ? "amber" : "grey"}">${e(b)}</span>` : "";
    const details = subs.filter((f) => f.type !== "photos" && !titleKeys.includes(f.key) && f.key !== badgeKey && isVisible(f, row)).map((f) => {
      const v = row[f.key];
      if (v === undefined || v === "" || (Array.isArray(v) && !v.length)) return "";
      return `<div class="kv"><span class="k">${e(f.label.replace(/ \(optional\)$/, ""))}</span><span class="v">${e(asText(v)).replace(/\n/g, "<br>")}</span></div>`;
    }).join("");
    const pics = photos.length
      ? `<div class="area-photos"><img class="main" src="${e(ctx.imageSrc(photos[0].id))}" alt="">${
          photos.length > 1 ? `<div class="thumbs">${photos.slice(1).map((p) => `<img src="${e(ctx.imageSrc(p.id))}" alt="">`).join("")}</div>` : ""}</div>`
      : "";
    return `<div class="area${photos.length ? "" : " no-photo"}">${pics}<div class="area-body"><div class="area-title">${e(title)} ${badge}</div>${details}</div></div>`;
  }).join("")}</div>`;
}

function renderTerms(terms) {
  return (terms || []).map((block) => {
    if (block.type === "h") return `<h3>${e(block.text)}</h3>`;
    if (block.type === "ol") return `<ol>${block.items.map((i) => `<li>${e(i)}</li>`).join("")}</ol>`;
    if (block.type === "ul") return `<ul>${block.items.map((i) => `<li>${e(i)}</li>`).join("")}</ul>`;
    return `<p>${e(block.text)}</p>`;
  }).join("");
}

function asText(v) {
  return Array.isArray(v) ? v.join(", ") : v == null ? "" : String(v);
}

/** Area-by-area: photos on the left, what was found on the right. */
function renderAreas(field, rows, ctx) {
  const subs = field.fields;
  const photoField = subs.find((f) => f.type === "photos");
  const skip = new Set(["area", "zone", "concern", "observations", "conditionItems", photoField && photoField.key]);
  return `<div class="areas">${(rows || []).map((row, i) => {
    const photos = (photoField && row[photoField.key]) || [];
    const concern = row.concern && row.concern !== "None" ? box(row.concern === "Action required" ? "red" : "amber", row.concern) : "";
    const details = subs.filter((f) => !skip.has(f.key) && isVisible(f, row)).map((f) => {
      const v = row[f.key];
      if (v === undefined || v === "" || (Array.isArray(v) && !v.length)) return "";
      // Termite findings: a green tick when nothing was seen, otherwise each finding as a red box.
      const val = f.key === "moisture" ? `${e(v)}%`
        : f.key === "findings" && Array.isArray(v) ? v.map((x) => box(/^no (visible )?evidence/i.test(x) ? "green" : "red", x)).join(" ")
        : e(asText(v));
      return `<div class="kv"><span class="k">${e(f.label)}</span><span class="v">${val}</span></div>`;
    }).join("");
    const items = (row.conditionItems || []).filter(Boolean);
    const conds = items.length
      ? `<div class="kv"><span class="k">Observations</span><span class="v">${items.map((it) =>
          `<div class="obs-line"><span>${e(it.condition)}</span> ${box(it.priority === "Action required" ? "red" : "amber", it.priority)}</div>`).join("")}</span></div>`
      : "";
    const obs = (row.observations ? `<div class="obs">${e(row.observations).replace(/\n/g, "<br>")}</div>` : "");
    // Main photo beside the details (44%); any more photos in rows of four underneath, across the full width.
    const main = photos.length ? `<div class="area-photos"><img class="main" src="${e(ctx.imageSrc(photos[0].id))}" alt=""></div>` : "";
    const extra = photos.slice(1);
    const rowsOf4 = [];
    for (let k = 0; k < extra.length; k += 4) rowsOf4.push(extra.slice(k, k + 4));
    const more = rowsOf4.map((r) => `<div class="area-more">${r.map((p) => `<img src="${e(ctx.imageSrc(p.id))}" alt="">`).join("")}</div>`).join("");
    return `<div class="area tir"><div class="area-top${photos.length ? "" : " no-photo"}">${main}<div class="area-body">
      <div class="area-title">${e(row.area || `Area ${i + 1}`)} ${concern}</div>${details}${conds}${obs}</div></div>${more}</div>`;
  }).join("")}</div>`;
}

function renderSection(section, data, ctx, terms) {
  if (section.terms) {
    return `<section class="terms"><h2>${e(section.title)}</h2>${renderTerms(terms)}</section>`;
  }
  const intro = renderTerms(section.reportIntro);
  const outro = renderTerms(section.reportOutro);
  if (section.auto) {
    const gen = AUTO_SECTIONS[section.auto];
    const body = gen ? gen(data, ctx) : "";
    if (body === null) return ""; // nothing to show (e.g. no plan printed on this report)
    return `<section class="auto"><h2>${e(section.title)}</h2>${intro}${body}${outro}</section>`;
  }
  if (section.content) {
    return `<section class="info"><h2>${e(section.title)}</h2>${renderTerms(section.content)}</section>`;
  }
  const rows = [];
  for (const f of section.fields || []) {
    if (!isVisible(f, data) || f.noReport || f.hidden) continue;
    const v = data[f.key];
    if (f.type === "repeater" && f.layout === "areas") {
      rows.push(renderAreas(f, v, ctx));
    } else if (f.type === "repeater" && f.layout === "stations") {
      rows.push(renderStations(f, v, ctx));
    } else if (f.type === "repeater" && f.reportLayout === "cards") {
      rows.push(renderRowCards(f, v, ctx));
    } else if (f.type === "repeater" && f.reportLayout === "proposals") {
      if (Array.isArray(v) && v.length) rows.push(renderProposals(v)); // update 97
    } else if (f.type === "repeater") {
      rows.push(`<div class="block">${renderRepeater(f, v, ctx)}</div>`);
    } else if (f.type === "photos") {
      if (f.cover) continue; // shown on the cover only
      if (Array.isArray(v) && v.length) {
        if (f.reportStyle === "document") {
          // A notice or document: half the page width, never cropped, so the writing stays readable.
          rows.push(`<div class="doc-photos"><div class="doc-label">${e(f.label)}</div>${v.map((p) => `<img src="${e(ctx.imageSrc(p.id))}" alt="${e(f.label)}">`).join("")}</div>`);
        } else if (f.comments) {
          rows.push(`<div class="photo-rows">${v.map((p) => `
            <div class="photo-row"><div class="photo-cell"><img src="${e(ctx.imageSrc(p.id))}" alt=""></div>
            <div class="photo-comment">${p.caption ? e(p.caption).replace(/\n/g, "<br>") : '<span class="muted">No comment</span>'}</div></div>`).join("")}</div>`);
        } else {
          rows.push(`<div class="photos">${v.map((p) => `
          <figure><img src="${e(ctx.imageSrc(p.id))}" alt="">${p.caption ? `<figcaption>${e(p.caption)}</figcaption>` : ""}</figure>`).join("")}</div>`);
        }
      }
    } else if (f.reportProse && typeof v === "string" && v.trim()) {
      // Update 97: written sections print as paragraphs (or a list, one line each), with an optional small heading.
      const lines = v.split(/\n+/).map((x) => x.trim()).filter(Boolean);
      const body = f.reportProse === "list" && lines.length > 1 ? `<ul>${lines.map((x) => `<li>${e(x)}</li>`).join("")}</ul>` : lines.map((x) => `<p>${e(x)}</p>`).join("");
      rows.push(`<div class="prose${f.reportProse === "small" ? " small" : ""}">${f.reportLabel ? `<h3>${e(f.reportLabel)}</h3>` : ""}${body}</div>`);
    } else if (f.type === "signature") {
      if (v?.id) rows.push(`<div class="row"><div class="label">${e(f.label.replace(" (optional)", ""))}</div><div class="value"><img class="signature" src="${e(ctx.imageSrc(v.id))}" alt="Signature"></div></div>`);
    } else if (v !== undefined && v !== "" && !(Array.isArray(v) && !v.length)) {
      rows.push(`<div class="row"><div class="label">${e(f.reportLabel || f.label)}</div><div class="value">${displayValue(f, v)}</div></div>` +
        (f.reportNote ? `<p class="note">${e(f.reportNote)}</p>` : ""));
    }
  }
  if (!rows.length && !intro) return "";
  return `<section><h2>${e(section.title)}</h2>${intro}${rows.join("")}${outro}</section>`;
}

/** Blend two #rrggbb colours (t = how much of b). */
function mix(a, b, t) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const x = p(a), y = p(b);
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

/**
 * @param {object} opts
 *  template, submission (row), data (answers), snapshot ({technician, business, products, terms}),
 *  imageSrc(attachmentId) -> URL or data URI, logoSrc (optional), coverSrc (optional)
 */
export function renderReport({ template, submission, data, snapshot, imageSrc, logoSrc, coverSrc }) {
  const business = snapshot.business;
  const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || "") ? v : d);
  const brand = hex(business.brand, "#159447"), accent = hex(business.accent, "#f2b300");
  const brandDark = mix(brand, "#000000", 0.28), brandTint = mix(brand, "#ffffff", 0.9);
  const tech = snapshot.technician || {};
  const ctx = { products: snapshot.products || {}, lists: snapshot.lists || {}, imageSrc, plan: snapshot.plan || null, program: snapshot.program || null };
  const terms = snapshot.terms || template.terms;
  const reportNo = submission.report_number || "DRAFT";
  const sections = template.sections.map((s) => renderSection(s, data, ctx, terms)).join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(template.reportTitle)} – ${e(data.clientName || "")} – ${e(formatDate(data.serviceDate))}</title>
<style>
  :root { --brand: ${brand}; --brand-dark: ${brandDark}; --brand-tint: ${brandTint}; --accent: ${accent}; }
  @page { size: A4; margin: 16mm 14mm 18mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Roboto", "Helvetica Neue", Arial, sans-serif; color: #1d2433; font-size: 10.5pt; line-height: 1.45; background: #eef2ef; }
  .page { max-width: 820px; margin: 0 auto; background: #fff; padding: 32px 36px 40px; }
  .muted { color: #6b7385; } .small { font-size: 8.5pt; }
  .brand { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 16px 24px; padding: 14px 36px 0; }
  .brand-logo { flex: 1 1 auto; min-width: 0; } .logo { height: 104px; width: auto; max-width: 100%; object-fit: contain; object-position: left center; display: block; } .logo-text { font-weight: 800; font-size: 20pt; color: var(--brand); letter-spacing: .5px; }
  .business { text-align: right; font-size: 9pt; color: #4a5263; line-height: 1.5; margin-left: auto; } .nowrap { white-space: nowrap; }
  .business strong { color: #1d2433; font-size: 10pt; }
  h1 { font-size: 26pt; margin: 18px 0 2px; color: #3b4150; border-top: 2px solid var(--brand-dark); border-bottom: 2px solid var(--brand-dark); padding: 8px 0; }
  /* Cover page (wave classic): photo with a curved white sweep, logo, title between rules, the key details and a contact strip. */
  .cover-page { position: relative; margin: -32px -36px 28px; display: flex; flex-direction: column; }
  .cv-photo { position: relative; height: 118mm; background: var(--brand) center/cover no-repeat; }
  @media print { .cv-photo { height: 142mm; } .cv-photo.none { height: 60mm; } }
  .cv-photo.none { height: 48mm; }
  .cv-wave { position: absolute; left: -2px; bottom: -3px; width: calc(100% + 4px); height: calc(34% + 3px); display: block; }
  .cv-photo { overflow: hidden; }
  .cv-head { display: flex; justify-content: space-between; align-items: center; gap: 20px; padding: 4px 36px 16px; }
  .cv-head .logo { height: 92px; width: auto; max-width: 62%; object-fit: contain; object-position: left center; display: block; }
  .cv-head .logo-text { font-weight: 800; font-size: 22pt; color: var(--brand-dark); }
  .cv-ref { text-align: right; font-size: 9.5pt; color: #4a5263; line-height: 1.5; } .cv-ref strong { color: #1d2433; }
  .cv-title { margin: 0 36px; border-top: 3px solid var(--brand); border-bottom: 3px solid var(--brand); padding: 12px 0 10px; }
  .cv-title h1 { border: 0; margin: 0; padding: 0; font-size: 30pt; line-height: 1.08; color: #1d2433; }
  .cv-title .subtitle { margin-top: 6px; }
  .cv-address { margin: 10px 36px 0; font-size: 12.5pt; color: #1d2433; }
  .cv-details { margin: 20px 36px 0; display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; }
  .cv-details.five { grid-template-columns: 1.1fr 1.3fr .9fr 1fr .9fr; }
  .cv-role { font-weight: 400; color: #4a5263; }
  .cv-details .k { display: block; font-size: 7.5pt; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: #4a5263; }
  .cv-details .v { display: block; font-size: 10.5pt; font-weight: 600; margin-top: 2px; }
  .cv-contact { margin-top: 26px; padding: 12px 36px; background: var(--brand-tint); border-top: 3px solid var(--accent); display: flex; justify-content: space-between; align-items: center; gap: 8px 18px; flex-wrap: wrap; font-size: 8.5pt; color: #3b4150; }
  .cv-contact strong { font-size: 9.5pt; color: #1d2433; } .cv-contact span { white-space: nowrap; }
  @media (max-width: 640px) { .cv-details, .cv-details.five { grid-template-columns: 1fr 1fr; } .cv-photo { height: 220px; } .cv-head .logo { height: 64px; } }
  .subtitle { font-weight: 700; margin-top: 10px; } .address { color: #4a5263; }
  .meta { display: flex; justify-content: space-between; margin-top: 14px; font-size: 9pt; color: #4a5263; }
  section { margin-top: 22px; page-break-inside: auto; }
  h2 { font-size: 12pt; color: var(--brand); margin: 0 0 8px; padding-bottom: 4px; border-bottom: 1px solid #dfe6e1; break-after: avoid; }
  h3 { font-size: 10.5pt; margin: 14px 0 4px; }
  .row { display: grid; grid-template-columns: 38% 62%; padding: 5px 0; border-bottom: 1px solid #f0f3f1; break-inside: avoid; }
  .label { font-weight: 600; color: #3b4150; } .value { white-space: normal; }
  table.grid { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
  table.grid th { text-align: left; background: #f2f6f3; padding: 6px; border-bottom: 1px solid #d6dfd9; font-weight: 600; }
  table.grid td { padding: 6px; border-bottom: 1px solid #edf1ee; vertical-align: top; }
  table.grid .num { text-align: right; white-space: nowrap; }
  .prose { margin: 8px 0 10px; } .prose p { margin: 0 0 6px; line-height: 1.5; } .prose h3 { font-size: 10.5pt; margin: 10px 0 4px; }
  .prose ul { margin: 0 0 6px 18px; padding: 0; } .prose li { margin: 0 0 4px; line-height: 1.45; } .prose.small p { font-size: 9pt; color: #4b5563; }
  table.proposals td:first-child { width: 24%; } table.proposals td:nth-child(3) { width: 18%; }
  table.grid tr { break-inside: avoid; }
  .terms p, .terms li { font-size: 9pt; color: #3b4150; } .terms ol { padding-left: 20px; }
  .photos { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 8px 0; }
  .photos figure { margin: 0; break-inside: avoid; } .photos img { width: 100%; height: 220px; object-fit: cover; border-radius: 6px; }
  .photo-rows { display: flex; flex-direction: column; gap: 12px; margin: 8px 0; }
  .photo-row { display: grid; grid-template-columns: 46% 1fr; gap: 16px; align-items: start; padding-bottom: 12px; border-bottom: 1px solid #edf1ee; break-inside: avoid; }
  .photo-cell img { display: block; width: 100%; height: auto; max-height: 300px; object-fit: contain; object-position: left top; border-radius: 6px; }
  .photo-comment { font-size: 10.5pt; white-space: normal; }
  .note { font-size: 8.5pt; color: #5a6273; margin: 2px 0 8px; }
  .info p, .info li { font-size: 9.5pt; } .info ul, .terms ul { padding-left: 20px; }
  .flag { color: #9b1c1c; }
  .areas { display: flex; flex-direction: column; gap: 14px; margin-top: 6px; }
  .area { display: grid; grid-template-columns: 44% 1fr; gap: 16px; padding-bottom: 14px; border-bottom: 1px solid #e3e9e5; break-inside: avoid; }
  .area.no-photo { grid-template-columns: 1fr; }
  .area-photos img.main { width: 100%; max-height: 260px; object-fit: cover; border-radius: 6px; display: block; }
  .area-photos .thumbs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; margin-top: 4px; }
  .area-photos .thumbs img { width: 100%; height: 62px; object-fit: cover; border-radius: 4px; }
  .area-title { font-weight: 700; font-size: 11.5pt; margin-bottom: 6px; color: #1d2433; }
  .area.tir { display: block; break-inside: auto; }
  .area.tir .area-top { display: grid; grid-template-columns: 44% 1fr; gap: 16px; break-inside: avoid; }
  .area.tir .area-top.no-photo { grid-template-columns: 1fr; }
  .area.tir .area-photos img.main { max-height: none; aspect-ratio: 4 / 3; object-fit: cover; }
  .area-more { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-top: 8px; break-inside: avoid; }
  .area-more img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 5px; display: block; }
  .doc-photos { display: flex; flex-wrap: wrap; gap: 10px; margin: 6px 0 10px; break-inside: avoid; }
  .doc-photos .doc-label { width: 100%; font-size: 9.5pt; color: #5a6273; }
  .doc-photos img { width: calc(50% - 5px); height: auto; max-height: 120mm; object-fit: contain; border: 1px solid #e3e9e5; border-radius: 5px; background: #fafbfa; }
  .kv { display: grid; grid-template-columns: 40% 1fr; gap: 8px; font-size: 9.5pt; padding: 2px 0; }
  .product-block { border: 1px solid #dfe5e1; border-radius: 6px; padding: 6px 8px; margin: 6px 0; break-inside: avoid; }
  .product-block .product-name { font-weight: 700; margin-bottom: 3px; }
  .prod-kv { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
  .prod-kv th { text-align: left; font-weight: 600; color: #5a6273; width: 32%; padding: 2px 6px 2px 0; vertical-align: top; }
  .prod-kv td { padding: 2px 0; vertical-align: top; }
  .kv .k { color: #5a6273; } .obs { margin-top: 6px; font-size: 10pt; }
  /* Soft-tint boxes: red = needs attention, amber = monitor, green tick = nothing of concern. */
  .badge { display: inline-flex; align-items: center; gap: 4px; font-size: 8.5pt; font-weight: 700; line-height: 1.3; padding: 2px 8px; border-radius: 4px; vertical-align: middle; white-space: nowrap; }
  .badge .bi { width: 10px; height: 10px; flex: none; }
  .badge.red { background: #fdecea; color: #9b1c1c; } .badge.amber { background: #fff6dc; color: #7a4f00; }
  .badge.green { background: #eaf5ee; color: #19613a; } .badge.grey { background: #eef1f4; color: #1d2433; }
  .box-key { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 16px; font-size: 8.5pt; color: #4a5263; margin: 0 0 10px; }
  .box-key > span { white-space: nowrap; }
  .cc-row { display: block !important; }
  .cc-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
  .cc-head .label { font-weight: 700; color: #1d2433; }
  .cc-list { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .cc-item { display: flex; align-items: flex-start; gap: 8px; padding: 7px 8px; border: 1px solid #e3e8ee; border-radius: 7px; break-inside: avoid; }
  .cc-ic { width: 24px; height: 24px; border-radius: 50%; background: #f1f4f2; display: grid; place-items: center; flex: none; color: #4a5263; }
  .cc-ic .ci { width: 13px; height: 13px; }
  .cc-txt { flex: 1; min-width: 0; display: flex; flex-direction: column; font-size: 9pt; line-height: 1.3; }
  .cc-meta { font-size: 7.5pt; color: #5a6273; margin-top: 1px; }
  .cc-item .badge { flex: none; }
  @media (max-width: 640px) { .cc-list { grid-template-columns: 1fr; } }
  .condition.urgent { box-shadow: inset 3px 0 0 #e8a39d; padding-left: 10px; }
  .condition-name { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  .obs-line { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 2px 0; }
  .area-title { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  .summary { font-weight: 600; margin: 0 0 8px; }
  table.stations tr.hl td { background: #fff8e6; } table.stations td:first-child { white-space: nowrap; }
  table.stations img.thumb { width: 64px; height: 48px; object-fit: cover; border-radius: 4px; margin: 0 4px 4px 0; }
  .condition { padding: 8px 0; border-bottom: 1px solid #edf1ee; break-inside: avoid; }
  .condition-name { font-weight: 700; margin-bottom: 2px; }
  h3.cond-cat { font-size: 10.5pt; color: var(--brand); margin: 12px 0 2px; padding-bottom: 2px; border-bottom: 1px solid #dfe6e1; break-after: avoid; }
  .cond-photos { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-top: 6px; break-inside: avoid; } .cond-photos img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 5px; display: block; } .label-inline { font-weight: 600; color: #3b4150; }
  figcaption { font-size: 8.5pt; color: #4a5263; margin-top: 3px; }
  img.signature { max-height: 70px; max-width: 260px; }
  .signoff { margin-top: 24px; break-inside: avoid; }
  .draft { position: fixed; top: 40%; left: 0; right: 0; text-align: center; font-size: 80pt; color: rgba(216,69,69,.12); transform: rotate(-20deg); pointer-events: none; }
  @media print { body { background: #fff; } .page { padding: 0; max-width: none; }
    .cover-page { margin: 0; height: 255mm; break-after: page; } .cv-head, .cv-contact { padding-left: 0; padding-right: 0; } .cv-title, .cv-address, .cv-details { margin-left: 0; margin-right: 0; }
    .cv-contact { margin-top: auto; padding: 10px 12px; } }
</style>
</head>
<body>
<div class="page">
  ${submission.status === "draft" ? `<div class="draft">${submission.report_number ? "AMENDING" : "DRAFT"}</div>` : ""}
  <div class="cover-page">
    <div class="cv-photo${coverSrc ? "" : " none"}"${coverSrc ? ` style="background-image:url('${e(coverSrc)}')"` : ""}>
      <svg class="cv-wave" viewBox="0 0 794 170" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 70 C 150 10, 260 10, 400 70 S 650 140, 794 40 L794 170 L0 170 Z" fill="#ffffff"/>
        <path d="M0 52 C 160 -6, 280 0, 410 56 S 660 124, 794 22" fill="none" stroke="${e(brand)}" stroke-width="3"/>
        <path d="M0 96 C 140 140, 330 150, 470 92 S 690 20, 794 66" fill="none" stroke="${e(accent)}" stroke-width="2.5"/>
      </svg>
    </div>
    <div class="cv-head">
      <div>${logoSrc ? `<img class="logo" src="${e(logoSrc)}" alt="${e(business.name)}">` : `<div class="logo-text">${e(business.name)}</div>`}</div>
      <div class="cv-ref">Report <strong>${e(reportNo)}</strong><br>${e(formatDate(data.serviceDate))}${submission.revision ? `<br><strong>Amended</strong>` : ""}</div>
    </div>
    <div class="cv-title"><h1>${e(template.reportTitle)}</h1><div class="subtitle">${e((template.reportSubtitleField && data[template.reportSubtitleField]) || template.reportSubtitle)}</div></div>
    <div class="cv-address">${e(data.siteAddress || "")}</div>
    <div class="cv-details${data.siteContact ? " five" : ""}">
      ${template.thirdParty
        ? `<div><span class="k">Prepared for</span><span class="v">${e(data.recipientCompany || "")}${data.recipientContact ? `<span class="cv-role"> · Attn ${e(data.recipientContact)}${data.recipientRole ? ", " + e(data.recipientRole) : ""}</span>` : ""}${data.recipientRef ? `<span class="cv-role"> · Your ref ${e(data.recipientRef)}</span>` : ""}</span></div>`
        : `<div><span class="k">Prepared for</span><span class="v">${e(data.clientName || "")}</span></div>`}
      ${data.siteContact ? `<div><span class="k">Site contact</span><span class="v">${e(data.siteContact)}${data.siteContactRole ? `<span class="cv-role"> · ${e(data.siteContactRole)}</span>` : ""}</span></div>` : ""}
      <div><span class="k">${e(template.coverDateLabel || (template.signoffTitle ? "Inspection date" : "Service date"))}</span><span class="v">${e(formatDate(data.serviceDate))}</span></div>
      <div><span class="k">${e(template.coverPersonLabel || (template.signoffTitle ? "Inspector" : "Technician"))}</span><span class="v">${e(tech.name || "")}</span></div>
      <div><span class="k">Licence number</span><span class="v">${e(tech.licence_numbers || "")}</span></div>
    </div>
    <div class="cv-contact"><strong>${e(business.name)}</strong>${[business.abn ? "ABN " + business.abn : "", business.address, business.phone, business.email, business.website].filter(Boolean).map((x) => `<span>${e(x)}</span>`).join("")}</div>
  </div>

  ${sections}

  <section class="signoff">
    <h2>${e(template.signoffTitle || "Technician")}</h2>
    ${template.signoffIntro ? `<p>${e(template.signoffIntro)}</p>` : ""}
    <div class="row"><div class="label">${template.coverPersonLabel ? e(template.coverPersonLabel) + "'s name" : template.signoffTitle ? "Inspector's name" : "Technician's name"}</div><div class="value">${e(tech.name || "")}</div></div>
    <div class="row"><div class="label">Licence number(s)</div><div class="value">${e(tech.licence_numbers || "")}</div></div>
    ${template.signoffTitle && !template.coverPersonLabel && tech.phone ? `<div class="row"><div class="label">Inspector's phone</div><div class="value">${e(tech.phone)}</div></div>` : ""}
    ${template.signoffTitle ? `<div class="row"><div class="label">Signed on behalf of</div><div class="value">${e(business.name)}</div></div>` : ""}
    ${submission.submitted_at ? `<div class="row"><div class="label">Submitted</div><div class="value">${e(new Date(submission.submitted_at).toLocaleString("en-AU", { timeZone: "Australia/Brisbane", dateStyle: "medium", timeStyle: "short" }))}</div></div>` : ""}
    ${submission.revision && submission.amended_at ? `<div class="row"><div class="label">Amended</div><div class="value">${e(new Date(submission.amended_at).toLocaleString("en-AU", { timeZone: "Australia/Brisbane", dateStyle: "medium", timeStyle: "short" }))} (revision ${e(submission.revision)})</div></div>` : ""}
    <p class="muted small">Terms version ${e(snapshot.termsVersion || template.termsVersion)} · Form version ${e(submission.template_version)}</p>
  </section>
</div>
</body>
</html>`;
}

/** Footer printed on every PDF page by the browser. */
export function pdfFooterTemplate(template, submission) {
  return `<div style="width:100%;font-size:8px;color:#6b7385;padding:0 14mm;display:flex;justify-content:space-between;font-family:Arial,sans-serif;">
    <span>${submission.snapshot?.business?.name ? e(submission.snapshot.business.name) + " · " : ""}${e(template.title)} · Report ${e(submission.report_number || "DRAFT")}</span>
    <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
  </div>`;
}
