/* Report sections the report writes itself from the answers (termite inspections). */

import { escapeHtml as e } from "../lib/http.js";
import { renderSvg as renderPlanSvg, legend as planLegend } from "../../public/forms/plan-draw.js";

const FALLBACK_RECS = {
  "Fungal decay (wood rot)": "Fungal decay is often found with timber pest damage and is attractive to termites. The full extent of any decay and damage should be assessed by a licensed builder, structural engineer or appropriately qualified expert.",
  "Water tank overflow needs rectifying": "Install suitable drainage so tank overflow does not retain water or build up moisture near the building.",
  "Poor site drainage": "Improve drainage so water flows away from the building; an engineer, plumber or licensed builder may be required.",
  "Poor subfloor drainage": "Improve subfloor drainage and keep the area dry.",
  "Poor subfloor ventilation": "Improve airflow by clearing vents and obstructions; a builder may need to add ventilation.",
  "Slab edge concealed": "Maintain a clear, visible inspection zone of at least 75 mm along the slab edge (AS 3660).",
  "Ant capping damaged or missing": "Repair damaged ant caps and seal any open joints.",
  "Weep holes covered or obstructed": "Keep weep holes clear and maintain a 75 mm inspection zone below them.",
  "Water tank on the property": "Ensure tank overflow drains away from the building to prevent moisture build-up.",
  "Termite management system bridged or not maintained": "Have the termite management system serviced and remove anything bridging the barrier or inspection zone."
};

function codeMap(lists, key) {
  const m = {};
  (lists[key] || []).forEach((i) => { if (i.code) m[i.value] = i.code; });
  return m;
}
function detailMap(lists, key) {
  const m = {};
  (lists[key] || []).forEach((i) => { if (i.detail) m[i.value] = i.detail; });
  return m;
}
const areaName = (a, i) => (a && a.area) || `Area ${i + 1}`;
// Soft-tint boxes (update 39): red = needs attention, amber = monitor, green tick = nothing of concern.
const SVG = (d, cls) => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON_ALERT = '<path d="M12 3l9.5 17H2.5z"/><path d="M12 10v4M12 17h.01"/>', ICON_TICK = '<path d="M5 12l5 5 9-10"/>';
export function box(kind, text) {
  const icon = kind === "red" ? SVG(ICON_ALERT, "bi") : kind === "green" ? SVG(ICON_TICK, "bi") : "";
  return `<span class="badge ${kind}">${icon}${e(text)}</span>`;
}
const yesList = (names) => (names.length ? `${box("red", "Yes")} ${e(names.join(", "))}` : box("green", "No"));
const yesNo = (v, bad = "red") => (v === "Yes" ? box(bad, "Yes") : v === "No" ? box("green", "No") : e(v || ""));

// One icon per observation category, for the summary list.
const CAT_ICONS = {
  "Moisture and drainage": '<path d="M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z"/>',
  "Soil levels and slab edges": '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  "Timber and cellulose contact": '<ellipse cx="7" cy="12" rx="3" ry="5"/><path d="M7 7h11a3 5 0 0 1 0 10H7"/>',
  "Vegetation and landscaping": '<path d="M12 3l6 8h-3l4 6H5l4-6H6z"/><path d="M12 17v4"/>',
  "Subfloor conditions": '<path d="M3 11l9-7 9 7"/><path d="M5 10v6h14v-6"/><path d="M3 20h18"/>',
  "Construction and structural interfaces": '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M3 10h18M3 15h18M9 5v5M15 10v5M9 15v4"/>',
  "Weep holes and inspection zones": '<rect x="3" y="6" width="18" height="12" rx="1"/><path d="M7 12h.01M12 12h.01M17 12h.01"/>',
  "Roof and upper building": '<path d="M3 12l9-7 9 7"/><path d="M6 10v9h12v-9"/>',
  "Termite management systems": '<path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z"/>',
  "External structures": '<path d="M4 20V8l2-3 2 3v12M12 20V8l2-3 2 3v12M3 11h18M3 16h18"/>',
  "Inspection limitations": '<path d="M3 3l18 18"/><path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a17 17 0 0 1-3.2 3.7M6.2 7.6C4.2 9.2 3 12 3 12s4 6 9 6c1.6 0 3-.4 4.3-1"/>',
  "Timber deterioration": '<path d="M4 4h16v16H4z"/><path d="M12 4l-2 5 4 3-3 4 1 4"/>',
  // Update 96 headings (AS 4349.3)
  "Subfloor ventilation": '<path d="M3 11l9-7 9 7"/><path d="M5 10v6h14v-6"/><path d="M8 13h8M8 16h8"/>',
  "Bridging and breaching": '<path d="M3 17h18"/><path d="M5 17c0-5 3-8 7-8s7 3 7 8"/><path d="M12 9V5"/>',
  "Timber in contact with soil or damp": '<ellipse cx="7" cy="12" rx="3" ry="5"/><path d="M7 7h11a3 5 0 0 1 0 10H7"/><path d="M2 20h20"/>',
  "Other conditions": '<path d="M12 3l6 8h-3l4 6H5l4-6H6z"/><path d="M12 17v4"/>',
  "Termite management system": '<path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z"/>',
  "Timber damage (not termites)": '<path d="M4 4h16v16H4z"/><path d="M12 4l-2 5 4 3-3 4 1 4"/>'
};
/** Update 96: barrier bridging/breaching items, listed together in the summary. */
const isBridging = (it) => it && it.category === "Bridging and breaching";
const HEADING_ORDER = ["Moisture and drainage", "Subfloor ventilation", "Bridging and breaching", "Timber in contact with soil or damp", "Other conditions", "Termite management system", "Timber damage (not termites)"];
const catIcon = (cat) => SVG(CAT_ICONS[cat] || '<path d="M9 4h6v3H9z"/><path d="M7 5H5v16h14V5h-2"/><path d="M9 12h6M9 16h4"/>', "ci");

function areasWithCodes(data, lists, codes) {
  const map = codeMap(lists, "termite_findings");
  return (data.areas || []).map((a, i) => ({ a, i }))
    .filter(({ a }) => (a.findings || []).some((f) => codes.includes(map[f])))
    .map(({ a, i }) => areaName(a, i));
}

function accessGroups(data) {
  const groups = { hindered: [], restricted: [], high: [] };
  (data.areas || []).forEach((a, i) => {
    const acc = a.access || "";
    if (/^Hindered/i.test(acc)) groups.hindered.push(areaName(a, i));
    else if (/^Restricted/i.test(acc)) groups.restricted.push(areaName(a, i));
    else if (/^Not accessible/i.test(acc)) groups.high.push(areaName(a, i));
  });
  return groups;
}

/** Conditions picked from the condition library (update 33), with the area they were recorded in. */
function libraryItems(data) {
  const out = [];
  (data.areas || []).forEach((a, i) => (a.conditionItems || []).forEach((it) => it && out.push({ ...it, where: areaName(a, i) })));
  return out;
}
const priorityBadge = (p) => box(p === "Action required" ? "red" : "amber", p);

/** The summary's conducive conditions: one line each with its category icon, where it was found and its priority. */
function conditionsSummary(lib, conds) {
  const order = (it) => (it.priority === "Action required" ? 0 : 1);
  const items = lib.slice().sort((a, b) => order(a) - order(b)).map((it) =>
    `<div class="cc-item"><span class="cc-ic">${catIcon(it.category)}</span><span class="cc-txt"><strong>${e(it.condition)}</strong><span class="cc-meta">${e([it.where, it.category].filter(Boolean).join(" · "))}</span></span>${priorityBadge(it.priority)}</div>`)
    .concat(conds.map((c) =>
    `<div class="cc-item"><span class="cc-ic">${catIcon("")}</span><span class="cc-txt"><strong>${e(c.name)}</strong><span class="cc-meta">${e([c.areas.join(", "), "Site assessment"].filter(Boolean).join(" · "))}</span></span></div>`));
  const urgent = lib.filter((it) => it.priority === "Action required").length;
  return `<div class="row cc-row"><div class="cc-head"><span class="label">Conducive conditions found</span>${box("grey", String(items.length))}${urgent ? box("red", `${urgent} action required`) : ""}</div>` +
    (items.length ? `<div class="cc-list">${items.join("")}</div><p class="muted small" style="margin:6px 0 0">Action required items are listed first. The full findings and recommendations are under Conducive conditions to termite attack.</p>`
      : `<div>${box("green", "None recorded")}</div>`) + "</div>";
}
function itemHtml(it, ctx, showWhere = true) {
  const photos = (it.photos || []).filter((p) => p && p.id);
  return `<div class="condition${it.priority === "Action required" ? " urgent" : ""}">
      <div class="condition-name"><span>${e(it.condition)}</span> ${priorityBadge(it.priority)}</div>
      ${showWhere ? `<div class="small"><span class="label-inline">Found at:</span> ${e(it.where)}</div>` : ""}
      <div class="small"><span class="label-inline">Finding:</span> ${e(it.finding)}</div>
      <div class="small"><span class="label-inline">Recommendation:</span> ${e(it.recommendation)}</div>
      ${photos.length && ctx.imageSrc ? `<div class="cond-photos">${photos.map((p) => `<img src="${e(ctx.imageSrc(p.id))}" alt="">`).join("")}</div>` : ""}
    </div>`;
}

/** All conducive conditions: from areas plus the whole-of-site answers. */
function collectConditions(data, lists) {
  const recs = detailMap(lists, "termite_conditions");
  const found = new Map();
  const add = (name, where, moisture) => {
    if (!found.has(name)) found.set(name, { name, areas: [], moisture: [], rec: recs[name] || FALLBACK_RECS[name] || "" });
    const c = found.get(name);
    if (where && !c.areas.includes(where)) c.areas.push(where);
    if (moisture !== undefined && moisture !== null && moisture !== "") c.moisture.push(`${where}: ${moisture}%`);
  };
  (data.areas || []).forEach((a, i) => (a.conditions || []).forEach((c) => add(c, areaName(a, i), /moisture/i.test(c) ? a.moisture : undefined)));
  const codes = codeMap(lists, "termite_findings");
  (data.areas || []).forEach((a, i) => {
    if ((a.findings || []).some((f) => codes[f] === "fungal")) add("Fungal decay (wood rot)", areaName(a, i));
  });
  if (data.waterTankWork === "Yes") add("Water tank overflow needs rectifying", "Site");
  if (data.otherConditions && String(data.otherConditions).trim()) {
    found.set("__other", { name: "Other conducive conditions", areas: [], moisture: [], rec: String(data.otherConditions).trim() });
  }
  if (data.siteDrainage === "Inadequate") add("Poor site drainage", "Site");
  if (data.subfloorDrainage === "Inadequate") add("Poor subfloor drainage", "Subfloor");
  if (data.ventilation === "Inadequate") add("Poor subfloor ventilation", "Subfloor");
  if (["Partly concealed", "Concealed"].includes(data.slabEdge)) add("Slab edge concealed", `Slab edge (${data.slabEdge.toLowerCase()})`);
  if (data.antCapping === "Damaged or missing") add("Ant capping damaged or missing", "Ant caps");
  if (["Partly obstructed", "Obstructed"].includes(data.weepHoles)) add("Weep holes covered or obstructed", `Weep holes (${data.weepHoles.toLowerCase()})`);
  if (data.waterTank === "Yes") add("Water tank on the property", "Site");
  if (["Not maintained / overdue", "Bridged or compromised"].includes(data.tmsCondition)) add("Termite management system bridged or not maintained", data.tmsCondition);
  return [...found.values()];
}

function row(label, value) {
  return `<div class="row"><div class="label">${e(label)}</div><div class="value">${value}</div></div>`;
}

export function termiteSummary(data, ctx) {
  const lists = ctx.lists || {};
  const acc = accessGroups(data);
  const conds = collectConditions(data, lists);
  const rows = [
    row("Areas with hindered access (temporary obstruction)", yesList(acc.hindered)),
    row("Areas with restricted access (permanent / locked)", yesList(acc.restricted)),
    row("High-risk areas that could not be inspected", yesList(acc.high)),
    row("Were live termites found?", yesList(areasWithCodes(data, lists, ["live"]))),
    row("Was a termite nest located?", yesList(areasWithCodes(data, lists, ["nest"]))),
    row("Was visible evidence of termite workings or damage found?", yesList(areasWithCodes(data, lists, ["workings", "damage"]))),
    row("Was visible evidence of borer damage found?", yesList(areasWithCodes(data, lists, ["borer"]))),
    row("Was visible evidence of fungal decay found?", yesList(areasWithCodes(data, lists, ["fungal"]))),
    row("Was bridging or breaching of a termite barrier or inspection zone found?", (() => {
      const b = libraryItems(data).filter(isBridging);
      return b.length ? `${box("red", "Yes")} ${e(b.map((it) => `${it.condition} – ${it.where}`).join("; "))}` : box("green", "No");
    })()),
    row("Was evidence of a previous termite treatment found?",
      data.previousTreatment === "Yes" || areasWithCodes(data, lists, ["previous_treatment"]).length ? box("grey", "Yes") : box("green", "No")),
    conditionsSummary(libraryItems(data).filter((it) => it.kind !== "limitation"), conds),
    row("Is a termite treatment recommended?", yesNo(data.treatmentRecommended)),
    row("Is an invasive inspection recommended?", yesNo(data.invasiveRecommended, "amber")),
    row("Susceptibility of the property to termites", (() => {
      const v = String(data.susceptibility || "");
      return v ? box(/high/i.test(v) ? "red" : /mod|med/i.test(v) ? "amber" : "green", v.charAt(0).toUpperCase() + v.slice(1).toLowerCase()) : "";
    })()),
    row("Next full inspection recommended every", `<strong>${e(data.nextInspection || "")}</strong>`)
  ];
  const key = `<p class="box-key"><span>${box("red", "Action required")} act on the recommendation soon</span><span>${box("amber", "Monitor")} keep an eye on it; fix when practical</span><span>${box("green", "No")} nothing of concern</span></p>`;
  return key + rows.join("") + '<p class="muted small">Read the report in full.</p>';
}

export function termiteAccess(data, ctx = {}) {
  const limited = (data.areas || []).map((a, i) => ({ a, i })).filter(({ a }) => a.access && a.access !== "Accessible");
  const lims = libraryItems(data).filter((it) => it.kind === "limitation");
  if (!limited.length && !lims.length) {
    return "<p>All areas recorded in this report were accessible at the time of inspection, subject to the general limitations in this report (for example furniture, stored items and wall or floor coverings).</p>";
  }
  // Areas with the same access and reasons share one row (e.g. every furnished room), so the table stays short.
  const groups = [];
  for (const { a, i } of limited) {
    const reasons = (a.accessReasons || []).join(", ");
    let g = groups.find((x) => x.access === a.access && x.reasons === reasons);
    if (!g) groups.push(g = { access: a.access, reasons, areas: [] });
    g.areas.push(areaName(a, i));
  }
  const table = groups.length ? `<table class="grid"><thead><tr><th>Area${limited.length > 1 ? "s" : ""}</th><th>Access</th><th>What limited access</th></tr></thead><tbody>${
    groups.map((g) => `<tr><td>${e(g.areas.join(", "))}</td><td>${e(g.access)}</td><td>${e(g.reasons)}</td></tr>`).join("")
  }</tbody></table>` : "";
  const furn = String(data.furnished || ""), occ = String(data.occupied || "");
  const lead = /furnished/i.test(furn) && furn !== "Unfurnished"
    ? `<p>The property was ${occ === "Occupied" ? "occupied and " : ""}${furn.toLowerCase()} at the time of inspection. Furniture, stored items and wall and floor coverings hindered the inspection of the internal areas listed below, and may conceal termite activity or damage.</p>`
    : occ === "Occupied" ? `<p>The property was occupied at the time of inspection.</p>` : "";
  return lead + table + (lims.length ? `<h3 class="cond-cat">Inspection limitations recorded</h3>${lims.map((it) => itemHtml(it, ctx)).join("")}` : "");
}

export function termiteConditions(data, ctx) {
  const conds = collectConditions(data, ctx.lists || {});
  const lib = libraryItems(data).filter((it) => it.kind !== "limitation");
  if (!conds.length && !lib.length) return "<p>No conducive conditions were recorded at the time of inspection.</p>";
  // Library conditions grouped by category, most urgent first within each.
  const cats = [];
  for (const it of lib) if (!cats.includes(it.category)) cats.push(it.category);
  // Update 96: the AS 4349.3 headings print in their own order; older categories keep the order they were found in.
  const rank = (c) => { const i = HEADING_ORDER.indexOf(c); return i === -1 ? 99 : i; };
  cats.sort((a, b) => rank(a) - rank(b));
  const libHtml = cats.map((cat) => {
    const items = lib.filter((it) => it.category === cat).sort((x, y) => (x.priority === "Action required" ? 0 : 1) - (y.priority === "Action required" ? 0 : 1));
    return `<h3 class="cond-cat">${e(cat)}</h3>${items.map((it) => itemHtml(it, ctx)).join("")}`;
  }).join("");
  if (!conds.length) return libHtml;
  return libHtml + (lib.length ? `<h3 class="cond-cat">Site assessment</h3>` : "") + conds.map((c) => `
    <div class="condition">
      <div class="condition-name">${e(c.name)}</div>
      ${c.areas.length ? `<div class="small"><span class="label-inline">Found at:</span> ${e(c.areas.join(", "))}</div>` : ""}
      ${c.moisture.length ? `<div class="small"><span class="label-inline">Moisture readings:</span> ${e(c.moisture.join(", "))}</div>` : ""}
      ${c.rec ? `<div class="small"><span class="label-inline">${c.name === "Other conducive conditions" ? "Details:" : "Recommendation:"}</span> ${e(c.rec)}</div>` : ""}
    </div>`).join("");
}

/** Certificate site plan (update 52): the termite plan drawing frozen into the certificate, with its legend. */
export function termitePlan(data, ctx) {
  const pl = ctx.plan;
  if (data.sitePlanMode !== "Use the termite plan drawing") return '<p class="muted">See the site plan photo above.</p>';
  if (!pl) return '<p class="muted">No termite plan was linked to this certificate.</p>';
  const svg = renderPlanSvg(pl.data, pl.products, { uid: "cert" });
  const leg = planLegend(pl.data, pl.products, false);
  return `<p class="small muted">Termite Management Plan ${e(pl.number)} (${pl.stage === "treated" ? "as treated" : "as quoted"}).</p>` +
    `<div style="border:1px solid #d6dfd9;border-radius:6px;padding:4px;break-inside:avoid">${svg.replace("<svg ", '<svg style="width:100%;height:auto;max-height:150mm;display:block" ')}</div>` +
    (leg.length ? `<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 10px;font-size:8.5pt;margin-top:6px;break-inside:avoid">${leg.map((l) => `<span style="display:flex;align-items:center;gap:6px">${l.svg}<span>${e(l.text)}</span></span>`).join("")}</div>` : "");
}

/** Active termite report (update 54): the linked plan, only when "Print the plan drawing" is Yes. null = leave the section out. */
export function termiteServicePlan(data, ctx) {
  const pl = ctx.plan;
  if (data.showPlan !== "Yes" || !pl) return null;
  const svg = renderPlanSvg(pl.data, pl.products, { uid: "svc" });
  const leg = planLegend(pl.data, pl.products, false);
  return `<p class="small muted">Termite Management Plan ${e(pl.number)}.</p>` +
    `<div style="border:1px solid #d6dfd9;border-radius:6px;padding:4px;break-inside:avoid">${svg.replace("<svg ", '<svg style="width:100%;height:auto;max-height:150mm;display:block" ')}</div>` +
    (leg.length ? `<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 10px;font-size:8.5pt;margin-top:6px;break-inside:avoid">${leg.map((l) => `<span style="display:flex;align-items:center;gap:6px">${l.svg}<span>${e(l.text)}</span></span>`).join("")}</div>` : "");
}

/** Active termite report (update 54): one-off or program visit, with the program's visit history. */
export function termiteProgram(data, ctx) {
  const fmt = (d) => (d ? new Date(d + "T00:00:00Z").toLocaleDateString("en-AU", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }) : "");
  const row = (k, v) => (v ? `<tr><th style="width:38%;text-align:left">${e(k)}</th><td>${e(v)}</td></tr>` : "");
  if (data.jobKind !== "Management program (multiple visits)") {
    return `<table class="grid">${row("Type of job", "One-off treatment")}${row("Follow-up", data.followUp)}${row("Follow-up around", fmt(data.followUpDate))}</table>`;
  }
  const pr = ctx.program || {};
  const outcome = data.programOutcome === "Other" ? data.programOutcomeOther : data.programOutcome;
  const top = `<table class="grid">${row("Program", pr.number || data.programNumber || "")}${row("This visit", "Visit " + (data.visitNumber || "") + (data.plannedVisits ? " of about " + data.plannedVisits : ""))}` +
    `${row("Visits every", data.visitFrequency)}${row("Program started", fmt(pr.startedOn))}${row("After this visit", outcome)}${row("Next visit due", fmt(data.nextVisitDate))}</table>`;
  const visits = [...(pr.history || []), { reportNumber: "This report", visit: Number(data.visitNumber) || null, date: data.serviceDate, live: data.liveTermites,
    methods: data.treatmentMethods || [], stations: (data.termiteStations || []).length, activeStations: (data.termiteStations || []).filter((s) => s.activity === "Live termites").length, outcome, current: true }];
  const hist = `<h3 class="cond-cat">Visits</h3><table class="grid"><thead><tr><th>Visit</th><th>Date</th><th>Report</th><th>Live termites</th><th>Stations active</th><th>Treatment</th><th>Outcome</th></tr></thead><tbody>${
    visits.map((v) => `<tr${v.current ? ' style="font-weight:700"' : ""}><td>${e(v.visit || "")}</td><td>${e(fmt(v.date))}</td><td>${e(v.reportNumber)}</td><td>${e(v.live)}</td>` +
      `<td>${v.stations ? e(v.activeStations + " of " + v.stations) : ""}</td><td>${e((v.methods || []).join(", "))}</td><td>${e(v.outcome || "")}</td></tr>`).join("")}</tbody></table>`;
  return top + hist;
}

export const AUTO_SECTIONS = { termiteSummary, termiteAccess, termiteConditions, termitePlan, termiteServicePlan, termiteProgram };
