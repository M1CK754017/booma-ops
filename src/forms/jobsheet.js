/* The printable job sheet: a run sheet per technician per day, one page per job, and bait station pages for commercial jobs.
 * Same look as the service report. Site notes (gate and alarm codes) are never printed: the sheet only says they exist. */
import { brandText } from "../lib/brand.js";
import { qrSvg } from "../lib/qr.js";

const e = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const money = (n) => "$" + Number(n).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const box = (label) => `<span class="opt"><span class="tick">☐</span> ${e(label)}</span>`;
const lines = (n) => Array.from({ length: n }, () => '<div class="line"></div>').join("");
export const t12 = (hhmm) => { if (!hhmm) return ""; const [h, m] = hhmm.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")}${h < 12 ? "am" : "pm"}`; };
export const longDate = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const PESTS = ["Cockroaches", "Silverfish", "Spiders", "Fleas", "Ants", "Rodents", "Bed bugs", "Wasps / bees", "Ticks", "Other ________"];
const PPE = ["Overalls", "Gloves", "Respirator", "Enclosed footwear", "Glasses", "Hat"];

const CSS = `
@page { size: A4; margin: 12mm 12mm 14mm; }
* { box-sizing: border-box; }
body { margin: 0; font-family: "Roboto","Helvetica Neue",Arial,sans-serif; color: #1d2433; font-size: 9.5pt; line-height: 1.38; background: #eef2ef; }
.sheet { page-break-after: always; position: relative; min-height: 270mm; background: #fff; }
.sheet:last-child { page-break-after: auto; }
.brandbar { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #159447; padding-bottom: 6px; }
.brandbar img { height: 40px; } .brandbar .logo-text { font-weight: 800; font-size: 18pt; color: #159447; }
.biz { text-align: right; font-size: 8pt; color: #4a5263; line-height: 1.4; } .biz strong { color: #1d2433; font-size: 9pt; }
h1 { font-size: 16pt; margin: 8px 0 0; color: #3b4150; border-top: 2px solid #1e6b3c; border-bottom: 2px solid #1e6b3c; padding: 5px 0; display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
h1 small { font-size: 9.5pt; color: #4a5263; font-weight: 600; text-align: right; }
h2 { font-size: 10.5pt; color: #159447; margin: 8px 0 4px; padding-bottom: 2px; border-bottom: 1px solid #dfe6e1; }
.muted { color: #6b7385; } .small { font-size: 8pt; } .nowrap { white-space: nowrap; }
.badge { display: inline-block; font-size: 7.5pt; font-weight: 700; padding: 1px 7px; border-radius: 999px; vertical-align: middle; }
.badge.ok { background: #e8f5ed; color: #11733a; } .badge.amber { background: #fff1cc; color: #7a4b00; } .badge.grey { background: #eef1ef; color: #4a5263; }
.top { display: grid; grid-template-columns: 1fr 112px; gap: 14px; margin-top: 8px; }
.kv { display: grid; grid-template-columns: 22% 78%; padding: 2px 0; border-bottom: 1px solid #f0f3f1; } .kv .k { font-weight: 600; color: #3b4150; }
.qr { text-align: center; font-size: 7.5pt; color: #4a5263; } .qr svg { width: 108px; height: 108px; display: block; margin: 0 auto 2px; }
.alert { background: #fff6dd; border: 1px solid #ecd48a; border-radius: 6px; padding: 5px 8px; margin: 6px 0 0; font-size: 9pt; }
.alert.grey { background: #f2f6f3; border-color: #d6dfd9; }
.collect { background: #e8f5ed; border: 1px solid #b7dcc5; border-radius: 6px; padding: 5px 8px; margin-top: 6px; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.collect.none { background: #f2f6f3; border-color: #d6dfd9; } .collect strong { font-size: 12pt; }
table.grid { width: 100%; border-collapse: collapse; font-size: 8.8pt; table-layout: fixed; }
table.grid th { text-align: left; background: #f2f6f3; padding: 4px 5px; border-bottom: 1px solid #d6dfd9; font-weight: 600; }
table.grid td { padding: 4px 5px; border-bottom: 1px solid #edf1ee; vertical-align: top; overflow-wrap: anywhere; }
table.write td { height: 19px; border: 1px solid #cfd8d2; } table.write th { border: 1px solid #cfd8d2; } table.st td { height: 27px; }
.num { text-align: right; white-space: nowrap; }
.fill { display: grid; gap: 4px 14px; margin: 3px 0; } .fill.c4 { grid-template-columns: repeat(4, 1fr); } .fill.c3 { grid-template-columns: repeat(3, 1fr); }
.blank { border-bottom: 1px solid #9aa59f; display: inline-block; min-width: 46px; height: 13px; vertical-align: bottom; }
.tick { font-size: 11pt; line-height: 1; } .opt { white-space: nowrap; } .ticks { display: flex; flex-wrap: wrap; gap: 2px 12px; margin: 1px 0 3px; }
.lbl { font-weight: 600; color: #3b4150; margin-top: 4px; }
.line { border-bottom: 1px solid #cfd8d2; height: 18px; }
.write-area { border: 1.5px dashed #b7dcc5; border-radius: 8px; padding: 0 10px 6px; margin-top: 8px; }
.foot { position: absolute; bottom: 0; left: 0; right: 0; display: flex; justify-content: space-between; gap: 10px; font-size: 7.5pt; color: #6b7385; border-top: 1px solid #dfe6e1; padding-top: 3px; }
.run td { padding: 7px 5px; } .run .t { white-space: nowrap; font-weight: 700; }
.summary { display: flex; flex-wrap: wrap; gap: 12px; margin: 8px 0; font-size: 9.5pt; } .summary div { background: #f2f6f3; border-radius: 6px; padding: 6px 10px; } .summary strong { font-size: 13pt; display: block; }
.empty { margin: 30px 0; text-align: center; color: #6b7385; font-size: 12pt; }
.toolbar { position: sticky; top: 0; z-index: 5; background: #159447; color: #fff; padding: 10px 14px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-family: -apple-system, Segoe UI, Roboto, Arial, sans-serif; }
.toolbar a, .toolbar button { background: #fff; color: #0d7334; border: 0; border-radius: 10px; padding: 10px 14px; font-family: inherit; font-weight: 700; font-size: 15px; text-decoration: none; cursor: pointer; }
.toolbar span { flex: 1 1 100%; font-weight: 600; font-size: 15px; order: -1; }
@media (min-width: 700px) { .toolbar span { flex: 1; order: 0; } }
@media screen { #sheets { width: 210mm; margin: 0 auto; } }
@media screen { .sheet { margin: 12px 0; padding: 12mm 12mm 16mm; min-height: 297mm; box-shadow: 0 2px 10px rgba(0,0,0,.08); } .foot { left: 12mm; right: 12mm; bottom: 8mm; } }
@media print { body { background: #fff; } .toolbar { display: none; } }
`;

/**
 * sections: [{ techName, date, jobs: [...] }] in order. Each job:
 *  { id, date, start, end, title, service, confirmed, name, phone, address, notes, hasSiteNotes, scope:[{description, quantity, unitPrice}],
 *    collect (number|null), collectNote, lastService, lastRec, stations:[{number, location, stationType}]|null }
 */
export function jobSheetHtml({ business, logo, sections, jobLink, toolbar }) {
  const brand = `<div class="brandbar">${logo ? `<img src="${e(logo)}" alt="${e(business.name)}">` : `<div class="logo-text">${e(business.name)}</div>`}<div class="biz"><strong>${e(business.name)}</strong><br>${business.abn ? "ABN " + e(business.abn) + " · " : ""}${e(business.phone)}<br>${e(business.address || "")}</div></div>`;
  const pages = [];
  const foot = (techName, date) => `<div class="foot"><span>Confidential: contains customer details. Don't leave this sheet at a customer's premises.</span><span>${e(techName)} · ${e(longDate(date))} · Page {{P}} of {{T}}</span></div>`;
  for (const sec of sections) {
    const { techName, date, jobs } = sec;
    const toCollect = jobs.reduce((s, j) => s + (j.collect > 0 ? j.collect : 0), 0);
    const unconfirmed = jobs.filter((j) => !j.confirmed).length;
    pages.push(`<div class="sheet">${brand}
<h1>Job Sheet <small>${e(longDate(date))} · ${e(techName)}</small></h1>
${jobs.length ? `<div class="summary"><div><strong>${jobs.length}</strong>job${jobs.length === 1 ? "" : "s"}</div><div><strong>${e(t12(jobs[0].start))}</strong>first job</div><div><strong>${money(toCollect)}</strong>to collect</div>${unconfirmed ? `<div><strong>${unconfirmed}</strong>not confirmed</div>` : ""}</div>
<h2>Run sheet</h2>
<table class="grid run"><thead><tr><th style="width:4%">#</th><th style="width:10%">Time</th><th style="width:33%">Customer · suburb</th><th style="width:23%">Service</th><th style="width:13%">Phone</th><th class="num" style="width:11%">To collect</th><th style="width:6%">Done</th></tr></thead><tbody>
${jobs.map((j, i) => `<tr><td>${i + 1}</td><td class="t">${e(t12(j.start))}</td><td><strong>${e(j.name)}</strong>${j.siteName ? ` · ${e(j.siteName)}` : ""}<br><span class="muted">${e(suburb(j.address))}</span>${j.confirmed ? "" : ' <span class="badge amber">Not confirmed</span>'}</td><td>${e(j.title)}</td><td class="nowrap">${e(j.siteContactPhone || j.phone || "")}</td><td class="num">${j.collect > 0 ? money(j.collect) : '<span class="muted">–</span>'}</td><td class="tick">☐</td></tr>`).join("")}
</tbody></table>
<p class="muted small" style="margin-top:10px">Each job has its own page with the details and space to write what you did. Scan the QR code on a job page to open it in Booma Operations (directions, On my way, start the report). Site notes such as gate and alarm codes are only in Booma Operations.</p>`
  : `<div class="empty">No jobs booked for ${e(techName)} on this day.</div>`}
${foot(techName, date)}</div>`);
    jobs.forEach((j, i) => {
      pages.push(jobPage(j, i, jobs.length, brand, jobLink) + foot(techName, date) + "</div>");
      if (j.stations && j.stations.length) for (const sp of stationPages(j, i, brand)) pages.push(sp + foot(techName, date) + "</div>");
    });
  }
  const total = pages.length;
  const body = pages.map((p, n) => p.replace("{{P}}", String(n + 1)).replace("{{T}}", String(total))).join("");
  return brandText("jobsheet.html", `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Job sheet – ${e(sections.map((s) => s.techName).filter((v, i, a) => a.indexOf(v) === i).join(", "))}</title><style>${CSS}</style></head><body>${toolbar || ""}<div id="sheets">${body}</div>
<script>(function () { function fit() { var el = document.getElementById("sheets"), w = Math.min(window.innerWidth, (window.screen && screen.width) || window.innerWidth), full = 840; el.style.zoom = w < full ? String(w / full) : ""; } fit(); window.addEventListener("resize", fit); window.addEventListener("beforeprint", function () { document.getElementById("sheets").style.zoom = ""; }); window.addEventListener("afterprint", fit); })();</script></body></html>`);
}

const suburb = (address) => { const parts = String(address || "").split(",").map((x) => x.trim()).filter(Boolean); return parts.length > 1 ? parts.slice(1).join(", ") : parts[0] || ""; };

function jobPage(j, i, count, brand, jobLink) {
  return `<div class="sheet">${brand}
<h1>Job ${i + 1} of ${count} <small>${e(t12(j.start))}${j.end ? " – " + e(t12(j.end)) : ""} · ${e(j.title)} ${j.confirmed ? '<span class="badge ok">Confirmed</span>' : '<span class="badge amber">Not confirmed – call first</span>'}</small></h1>
<div class="top"><div>
  ${j.jobNumber ? `<div class="kv"><span class="k">Job number</span><span><strong>${e(j.jobNumber)}</strong></span></div>` : ""}
  <div class="kv"><span class="k">Customer</span><span><strong>${e(j.name)}</strong></span></div>
  <div class="kv"><span class="k">Phone</span><span>${e(j.phone || "–")}</span></div>
  <div class="kv"><span class="k">Address</span><span>${j.siteName ? `<strong>${e(j.siteName)}</strong><br>` : ""}${e(j.address || "–")}</span></div>
  ${j.advice ? `<div class="kv"><span class="k">Pre-service</span><span>${e(j.advice)}</span></div>` : ""}
  ${j.siteContact || j.siteContactPhone ? `<div class="kv"><span class="k">Site contact</span><span><strong>${e(j.siteContact || "")}</strong>${j.siteContactPhone ? " · " + e(j.siteContactPhone) : ""}</span></div>` : ""}
  ${j.service ? `<div class="kv"><span class="k">Service</span><span>${e(j.service)}</span></div>` : ""}
  ${j.notes ? `<div class="kv"><span class="k">Job notes</span><span>${e(j.notes).replace(/\n/g, "<br>")}</span></div>` : ""}
  <div class="kv"><span class="k">Last service</span><span>${j.lastService ? e(j.lastService) + (j.lastRec ? `<br><span class="muted">Recommended: ${e(j.lastRec)}</span>` : "") : '<span class="muted">No previous report in Booma</span>'}</span></div>
  ${j.hasSiteNotes ? `<div class="alert">⚠️ <strong>Site notes on file</strong> (access, gate or alarm details). Check Booma Operations before you arrive.</div>` : ""}
</div><div class="qr">${qrSvg(jobLink(j), { size: 108 })}Scan to open this job in Booma Operations</div></div>
<h2>Work quoted / booked</h2>
${j.scope && j.scope.length ? `<table class="grid"><thead><tr><th style="width:72%">Item</th><th class="num" style="width:10%">Qty</th><th class="num">Price</th></tr></thead><tbody>${j.scope.map((s) => `<tr><td>${e(s.description)}</td><td class="num">${e(s.quantity)}</td><td class="num">${money(Number(s.quantity) * Number(s.unitPrice))}</td></tr>`).join("")}</tbody></table>` : `<p class="muted" style="margin:2px 0">${e(j.title)} (no quote or price-list item linked)</p>`}
<div class="collect${j.collect > 0 ? "" : " none"}"><span>${j.collect > 0 ? "<strong>To collect: " + money(j.collect) + "</strong>" : "<strong>Nothing to collect on site</strong>"}</span><span class="muted">${e(j.collectNote || "")}</span></div>
<div class="write-area">
<h2>On the day (write here, enter into Booma later)</h2>
<div class="fill c4"><span>Arrived <span class="blank"></span></span><span>Finished <span class="blank"></span></span><span>Temp <span class="blank"></span> °C</span><span>Rain <span class="blank"></span> mm</span></div>
<div class="fill c4"><span>Wind dir <span class="blank"></span></span><span>Wind <span class="blank"></span> km/h</span><span style="grid-column: span 2">${box("Safe to commence")} &nbsp; ${box("Spill kit")} &nbsp; ${box("SDS")} &nbsp; ${box("First aid")}</span></div>
<div class="lbl">PPE used</div><div class="ticks">${PPE.map(box).join("")}</div>
<div class="lbl">Target pests</div><div class="ticks">${PESTS.map(box).join("")}</div>
${j.stations && j.stations.length ? `<div class="alert grey">📋 Bait stations: record each station on the <strong>bait station page</strong> that follows (${j.stations.length} station${j.stations.length === 1 ? "" : "s"} from the last report).</div>` : ""}
<h2>Products used</h2>
<table class="grid write"><thead><tr><th style="width:30%">Product</th><th style="width:26%">Area</th><th style="width:16%">Rate</th><th style="width:16%">Total mix</th><th>Unit</th></tr></thead><tbody>${"<tr><td></td><td></td><td></td><td></td><td></td></tr>".repeat(4)}</tbody></table>
<div class="lbl">Findings / activity</div>${lines(3)}
<div class="lbl">Recommendations for the customer</div>${lines(2)}
<div class="fill c3" style="margin-top:6px"><span>${box("Follow-up needed")} by <span class="blank" style="min-width:70px"></span></span><span style="grid-column: span 2">Paid: ${box("Square")} ${box("Card link")} ${box("Cash")} ${box("Not paid")} &nbsp; $<span class="blank"></span></span></div>
</div>`;
}

function stationPages(j, i, brand) {
  const rows = [...j.stations.map((s) => [s.number, s.location, s.stationType]), ["", "New station: ", ""], ["", "New station: ", ""], ["", "New station: ", ""]];
  const chunks = []; for (let k = 0; k < rows.length; k += 26) chunks.push(rows.slice(k, k + 26));
  return chunks.map((chunk, n) => `<div class="sheet">${brand}
<h1>Job ${i + 1} · bait stations${chunks.length > 1 ? " (" + (n + 1) + " of " + chunks.length + ")" : ""} <small>${e(j.name)} · ${e(j.address || "")}</small></h1>
<p class="muted small" style="margin:6px 0">Stations and locations from the last report${j.stationsFrom ? " (" + e(j.stationsFrom) + ")" : ""}. Activity: N = none, L = light, M = moderate, H = heavy.</p>
<table class="grid write st"><thead><tr><th style="width:6%">No.</th><th style="width:36%">Location / type</th><th style="width:6%">N</th><th style="width:6%">L</th><th style="width:6%">M</th><th style="width:6%">H</th><th>Action (bait replaced, cleaned, moved…)</th></tr></thead><tbody>
${chunk.map((r) => `<tr><td>${e(r[0])}</td><td>${e(r[1])}${r[2] ? ' <span class="muted small">· ' + e(r[2]) + "</span>" : ""}</td><td></td><td></td><td></td><td></td><td></td></tr>`).join("")}</tbody></table>`);
}
