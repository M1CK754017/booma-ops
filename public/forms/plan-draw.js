/*
 * Termite management plan – drawing engine (update 51).
 * Shared by the editor (browser, loaded with import()) and the PDF (Worker imports this file directly).
 * Everything is measured in metres. Drawn at K px per metre; the caller chooses what part to show (viewBox).
 * Print-safe: every product has a colour, a pattern and a short code, so a black-and-white print still reads.
 */

export const K = 40; // px per metre in the drawing

export const METHODS = [
  ["trench", "Trench & treat"], ["drill", "Drill & inject"], ["underslab", "Under-slab injection"], ["rod", "Rodding"],
  ["physical", "Physical barrier"], ["retic", "Reticulation"]
];
export const METHOD_NAME = Object.fromEntries(METHODS);
export const PATTERNS = [
  ["hatch", "Diagonal lines"], ["hatch-rev", "Diagonal lines (other way)"], ["cross", "Cross-hatch"], ["vertical", "Vertical lines"],
  ["horizontal", "Horizontal lines"], ["dots", "Dots"], ["stipple", "Specks"], ["solid", "Solid"], ["dashdot", "Dash-dot line"]
];
export const PRODUCT_KINDS = [["chemical", "Chemical"], ["physical", "Physical barrier"], ["reticulation", "Reticulation system"], ["bait", "Bait / monitoring"]];
export const PIER_PRESETS = [
  { key: "t100", label: "Timber stump 100×100", type: "square", w: 100, h: 100 },
  { key: "b230", label: "Brick 230×230", type: "square", w: 230, h: 230 },
  { key: "b350", label: "Brick 350×350", type: "square", w: 350, h: 350 },
  { key: "c300", label: "Concrete 300×300", type: "square", w: 300, h: 300 },
  { key: "r350", label: "Round timber post 350", type: "round", d: 350 }
];
export const PEN_TYPES = [["water", "Water pipe"], ["drain", "Drainage / sewer"], ["gas", "Gas"], ["electrical", "Electrical conduit"], ["ac", "A/C drain"], ["other", "Other"]];
export const PEN_TREATS = [["collar", "Collar"], ["seal", "Sealant / sleeve"], ["chemical", "Chemical"], ["none", "Not treated"]];
export const AREA_KINDS = [["nt", "Not treated"], ["noaccess", "No access"], ["slab", "Slab / paving"], ["subfloor", "Subfloor"], ["garden", "Garden bed"], ["other", "Other"]];
export const MARKS = {
  fill: { prefix: "FP", name: "Fill point" }, station: { prefix: "S", name: "Station" }, pen: { prefix: "X", name: "Pipe / penetration" },
  live: { prefix: "A", name: "Live termites" }, damage: { prefix: "D", name: "Old damage" }, cond: { prefix: "C", name: "Conducive condition" },
  joint: { prefix: "J", name: "Slab joint / crack" }, photo: { prefix: "Ph", name: "Photo" }, label: { prefix: "", name: "Label" }
};

const r2 = (n) => Math.round(n * 100) / 100;
const fx = (n) => (Math.round(n * 10) / 10).toString();
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const m2 = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);

export function emptyPlan() {
  return { v: 1, chains: [], treats: [], piers: [], marks: [], areas: [], north: 0, bg: null, notes: "", showLengths: true };
}

/** Perimeter of a pier in metres (square: 2 × (w + h); round: π × d), unless typed in. */
export function pierPerim(p) {
  if (p.perim != null && p.perim !== "" && Number(p.perim) > 0) return Number(p.perim);
  if (p.type === "round") return Math.PI * (Number(p.d) || 0) / 1000;
  return 2 * ((Number(p.w) || 0) + (Number(p.h) || Number(p.w) || 0)) / 1000;
}
export function pierName(p) {
  return p.type === "round" ? "Round " + (p.d || 0) + " Ø" : (p.w || 0) + "×" + (p.h || p.w || 0);
}

/** Every wall segment with its label (W1, W2 …), length, direction and the "external" side's normal. */
export function segments(plan) {
  const out = [];
  let n = 0;
  for (const c of plan.chains || []) {
    const pts = c.pts || [];
    if (pts.length < 2) continue;
    let area = 0;
    if (c.closed) for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; area += a.x * b.y - b.x * a.y; }
    // Screen coordinates (y down): clockwise on screen has positive area; outward normal is (dy, -dx) for clockwise.
    const sign = c.closed ? (area >= 0 ? 1 : -1) : (c.flip ? -1 : 1);
    const count = c.closed ? pts.length : pts.length - 1;
    for (let i = 0; i < count; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      n++;
      out.push({ id: c.id + ":" + i, chain: c.id, seg: i, label: (c.labels && c.labels[i]) || "W" + n, a, b, len, ux: dx / len, uy: dy / len, nx: sign * dy / len, ny: -sign * dx / len, closed: !!c.closed });
    }
  }
  return out;
}

export function bounds(plan) {
  const xs = [], ys = [];
  for (const c of plan.chains || []) for (const p of c.pts || []) { xs.push(p.x); ys.push(p.y); }
  for (const p of plan.piers || []) { xs.push(p.x); ys.push(p.y); }
  for (const m of plan.marks || []) { xs.push(m.x); ys.push(m.y); }
  for (const a of plan.areas || []) { xs.push(a.x, a.x + a.w); ys.push(a.y, a.y + a.h); }
  if (plan.bg && plan.bg.w) { xs.push(plan.bg.x, plan.bg.x + plan.bg.w); ys.push(plan.bg.y, plan.bg.y + (plan.bg.h || plan.bg.w * 0.7)); }
  if (!xs.length) return { x: 0, y: 0, w: 20, h: 14 };
  const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
  return { x: x0, y: y0, w: Math.max(4, x1 - x0), h: Math.max(4, y1 - y0) };
}

function treatRange(t, s) {
  const from = Math.max(0, Math.min(s.len, Number(t.from) || 0));
  const to = t.to == null || t.to === "" ? s.len : Math.max(from, Math.min(s.len, Number(t.to)));
  return [from, to];
}

/** All the numbers for the plan: lengths by method and product, holes, piers, collars, loops, fill points, findings. */
export function totals(plan, products) {
  const prod = Object.fromEntries((products || []).map((p) => [p.id, p]));
  const segs = segments(plan), segById = Object.fromEntries(segs.map((s) => [s.id, s]));
  const t = { perimeter: 0, walls: segs.length, byMethod: {}, byProduct: {}, holes: 0, lines: [], piers: { count: 0, metres: 0, groups: {} }, pens: [], collars: {}, loops: {}, fills: [], stations: {}, findings: [], areas: [] };
  const P = (id) => (t.byProduct[id || "none"] = t.byProduct[id || "none"] || { id: id || null, name: prod[id]?.name || "No product chosen", code: prod[id]?.code || "", metres: 0, byMethod: {}, walls: [], piers: 0, collars: 0, stations: 0, litres: 0 });
  for (const s of segs) if (s.closed) t.perimeter += s.len;
  for (const tr of plan.treats || []) {
    const s = segById[tr.chain + ":" + tr.seg];
    if (!s) continue;
    const [from, to] = treatRange(tr, s), len = to - from;
    if (len <= 0) continue;
    const holes = tr.method === "drill" || tr.method === "underslab" ? Math.ceil(len * 1000 / Math.max(50, Number(tr.spacing) || 200)) : 0;
    t.byMethod[tr.method] = (t.byMethod[tr.method] || 0) + len;
    t.holes += holes;
    const p = P(tr.product);
    p.metres += len; p.byMethod[tr.method] = (p.byMethod[tr.method] || 0) + len;
    if (!p.walls.includes(s.label)) p.walls.push(s.label);
    if (tr.method === "retic") { const k = tr.loop || 1; t.loops[k] = (t.loops[k] || 0) + len; }
    t.lines.push({ wall: s.label, side: tr.side === "int" ? "Internal" : "External", method: METHOD_NAME[tr.method] || tr.method, methodKey: tr.method, product: prod[tr.product]?.name || "", code: prod[tr.product]?.code || "",
      from: r2(from), to: r2(to), len: r2(len), whole: from === 0 && Math.abs(to - s.len) < 1e-6, holes, spacing: Number(tr.spacing) || null, depth: Number(tr.depth) || null, width: Number(tr.width) || null, loop: tr.loop || null, note: tr.note || "" });
  }
  for (const p of plan.piers || []) {
    const per = pierPerim(p), key = pierName(p) + "|" + (p.product || "");
    t.piers.count++; t.piers.metres += per;
    const g = (t.piers.groups[key] = t.piers.groups[key] || { name: pierName(p), product: prod[p.product]?.name || "", count: 0, metres: 0, labels: [] });
    g.count++; g.metres += per; g.labels.push(p.label);
    if (p.product) P(p.product).piers += per;
  }
  for (const m of plan.marks || []) {
    if (m.kind === "pen") {
      t.pens.push({ label: m.label, type: (PEN_TYPES.find((x) => x[0] === m.pipe) || [0, "Pipe"])[1], dia: Number(m.dia) || null, count: Number(m.count) || 1, treat: (PEN_TREATS.find((x) => x[0] === m.treat) || [0, "—"])[1], treatKey: m.treat, product: prod[m.product]?.name || "", code: prod[m.product]?.code || "", reason: m.reason || "", text: m.text || "" });
      if (m.treat === "collar") {
        const k = (prod[m.product]?.name || "Collar") + (m.dia ? " · " + m.dia + " mm" : "");
        t.collars[k] = (t.collars[k] || 0) + (Number(m.count) || 1);
        if (m.product) P(m.product).collars += Number(m.count) || 1;
      }
    } else if (m.kind === "fill") {
      t.fills.push({ label: m.label, loop: m.loop || 1, litres: Number(m.litres) || null, text: m.text || "" });
    } else if (m.kind === "station") {
      const k = prod[m.product]?.name || "Station";
      t.stations[k] = (t.stations[k] || 0) + 1;
      if (m.product) P(m.product).stations += 1;
    } else if (["live", "damage", "cond", "joint"].includes(m.kind)) {
      t.findings.push({ label: m.label, kind: MARKS[m.kind].name, text: m.text || "" });
    }
  }
  for (const a of plan.areas || []) if (a.kind === "nt" || a.kind === "noaccess") t.areas.push({ kind: (AREA_KINDS.find((k) => k[0] === a.kind) || [0, ""])[1], text: a.text || "" });
  t.treated = (Object.values(t.byMethod).reduce((x, y) => x + y, 0) - (t.byMethod.retic || 0)) + t.piers.metres;
  return t;
}

// ---------------- drawing ----------------

function patternDef(id, pattern, colour, bg) {
  const c = colour, s = 7;
  const line = (rot) => `<pattern id="${id}" width="${s}" height="${s}" patternUnits="userSpaceOnUse" patternTransform="rotate(${rot})"><rect width="${s}" height="${s}" fill="${bg}"/><line x1="0" y1="0" x2="0" y2="${s}" stroke="${c}" stroke-width="2.2"/></pattern>`;
  switch (pattern) {
    case "hatch-rev": return line(-45);
    case "vertical": return line(0);
    case "horizontal": return line(90);
    case "cross": return `<pattern id="${id}" width="${s}" height="${s}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="${s}" height="${s}" fill="${bg}"/><line x1="0" y1="0" x2="0" y2="${s}" stroke="${c}" stroke-width="1.6"/><line x1="0" y1="0" x2="${s}" y2="0" stroke="${c}" stroke-width="1.6"/></pattern>`;
    case "dots": return `<pattern id="${id}" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="${bg}"/><circle cx="3" cy="3" r="1.4" fill="${c}"/></pattern>`;
    case "stipple": return `<pattern id="${id}" width="9" height="9" patternUnits="userSpaceOnUse"><rect width="9" height="9" fill="${bg}"/><circle cx="1.5" cy="2" r=".9" fill="${c}"/><circle cx="6" cy="1" r=".8" fill="${c}"/><circle cx="4" cy="5.5" r="1" fill="${c}"/><circle cx="8" cy="7" r=".8" fill="${c}"/><circle cx="1" cy="8" r=".8" fill="${c}"/></pattern>`;
    case "solid": return `<pattern id="${id}" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="4" fill="${c}" fill-opacity=".55"/></pattern>`;
    default: return line(45);
  }
}

function ink(p, bw) { return bw ? "#111" : (p && /^#[0-9a-f]{6}$/i.test(p.colour || "") ? p.colour : "#475569"); }

/** A small legend swatch (34×16) for a product used in a given way. */
export function swatch(kind, p, bw, uid) {
  const c = ink(p, bw), id = "sw" + uid;
  const box = (fill) => `<svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><defs>${patternDef(id, p?.pattern || "hatch", c, "#fff")}</defs><rect x="1" y="3" width="32" height="10" fill="${fill}" stroke="${c}"/></svg>`;
  if (kind === "drill") return `<svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true">${[0, 1, 2, 3, 4].map((i) => `<circle cx="${4 + i * 6.5}" cy="8" r="2.2" fill="${c}"/>`).join("")}</svg>`;
  if (kind === "retic") return `<svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><line x1="1" y1="8" x2="33" y2="8" stroke="${c}" stroke-width="2.2" stroke-dasharray="9 3 2 3"/></svg>`;
  if (kind === "rod") return `<svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><line x1="1" y1="8" x2="33" y2="8" stroke="${c}" stroke-width="3" stroke-dasharray="5 4"/></svg>`;
  return box(`url(#${id})`);
}

const MARK_SVG = {
  fill: (m, c, k) => `<rect x="${-13}" y="${-11}" width="26" height="22" rx="3" fill="${c}"/><text y="4" text-anchor="middle" font-size="10" font-weight="700" fill="#fff">${esc(m.label)}</text>`,
  station: (m, c) => `<circle r="10" fill="#fff" stroke="${c}" stroke-width="2.4"/><text y="4" text-anchor="middle" font-size="9.5" font-weight="700" fill="${c}">${esc(m.label)}</text>`,
  pen: (m, c, k, collar) => (collar ? `<circle r="13" fill="none" stroke="${c}" stroke-width="2.6"/>` : "") + `<circle r="8" fill="#fff" stroke="${c}" stroke-width="2.2"/><path d="M-5.5 -5.5L5.5 5.5M5.5 -5.5L-5.5 5.5" stroke="${c}" stroke-width="2"/>`,
  live: (m, c) => `<path d="M-10 8 L0 -10 L10 8 Z" fill="${c}"/>`,
  damage: (m, c) => `<path d="M-10 8 L0 -10 L10 8 Z" fill="#fff" stroke="${c}" stroke-width="2.2"/>`,
  cond: (m, c) => `<path d="M0 -10 L10 0 L0 10 L-10 0 Z" fill="#fff" stroke="${c}" stroke-width="2.2"/>`,
  joint: (m, c) => `<path d="M-4 -14 l7 4 -7 4 7 4 -7 4 7 4 -7 4" fill="none" stroke="${c}" stroke-width="1.8"/>`,
  photo: (m, c) => `<circle r="10" fill="#e8b400"/><rect x="-5.5" y="-3.5" width="11" height="8" rx="1" fill="none" stroke="#fff" stroke-width="1.6"/><circle r="1.8" cy=".5" fill="#fff"/>`,
  label: () => ""
};
const MARK_COLOUR = { fill: "#6d28d9", station: "#0f766e", pen: "#0e7490", live: "#b91c1c", damage: "#b91c1c", cond: "#a16207", joint: "#111", photo: "#111", label: "#111" };

/**
 * The plan as an SVG string.
 * opts: { bw, view: {x,y,w,h} in metres (default: fit + margin), width/height attributes, selected (id), handles (bool, editor),
 *         fileUrl(fileId) → image URL, preview: {a:{x,y}, b:{x,y}} (wall being drawn) }
 */
export function renderSvg(plan, products, opts = {}) {
  const bw = !!opts.bw, prod = Object.fromEntries((products || []).map((p) => [p.id, p]));
  const segs = segments(plan), segById = Object.fromEntries(segs.map((s) => [s.id, s]));
  const b = bounds(plan), mg = opts.margin ?? 2.2;
  const v = opts.view || { x: b.x - mg, y: b.y - mg, w: b.w + mg * 2, h: b.h + mg * 2 };
  const X = (n) => r2(n * K), sel = opts.selected || "";
  const defs = [], o = [];
  const used = {};
  const patId = (p) => { const key = (p?.id || "none"); if (!used[key]) { used[key] = "pp" + Object.keys(used).length + (opts.uid || ""); defs.push(patternDef(used[key], p?.pattern || "hatch", ink(p, bw), "#fff")); } return used[key]; };
  defs.push(`<pattern id="nt${opts.uid || ""}" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="#e5e7eb"/><line x1="0" y1="8" x2="8" y2="0" stroke="#9ca3af" stroke-width="1"/></pattern>`);

  // background image (traced plan / aerial)
  if (plan.bg && plan.bg.file && opts.fileUrl) {
    const u = opts.fileUrl(plan.bg.file);
    if (u) o.push(`<image href="${esc(u)}" x="${X(plan.bg.x)}" y="${X(plan.bg.y)}" width="${X(plan.bg.w)}" ${plan.bg.h ? `height="${X(plan.bg.h)}"` : ""} preserveAspectRatio="xMinYMin meet" opacity="${Math.max(0.1, Math.min(1, Number(plan.bg.opacity) || 0.5))}"/>`);
  }
  // areas
  for (const a of plan.areas || []) {
    const nt = a.kind === "nt" || a.kind === "noaccess";
    o.push(`<g data-kind="area" data-id="${a.id}"><rect x="${X(a.x)}" y="${X(a.y)}" width="${X(a.w)}" height="${X(a.h)}" fill="${nt ? `url(#nt${opts.uid || ""})` : "#fff"}" fill-opacity="${nt ? 1 : 0.6}" stroke="${a.id === sel ? "#2563eb" : "#4b5563"}" stroke-width="${a.id === sel ? 2.5 : 1.3}" stroke-dasharray="6 4"/>` +
      `<text x="${X(a.x + a.w / 2)}" y="${X(a.y + a.h / 2) + 4}" text-anchor="middle" font-size="11" ${nt ? 'font-weight="700"' : ""} fill="#111">${esc(nt ? (a.kind === "nt" ? "NOT TREATED" : "NO ACCESS") : (AREA_KINDS.find((k) => k[0] === a.kind) || [0, ""])[1])}</text>` +
      (a.text ? `<text x="${X(a.x + a.w / 2)}" y="${X(a.y + a.h / 2) + 17}" text-anchor="middle" font-size="10.5" fill="#111">${esc(a.text)}</text>` : "") + `</g>`);
  }
  // treatments (bands on the chosen side; reticulation further out)
  const tags = [];
  for (const tr of plan.treats || []) {
    const s = segById[tr.chain + ":" + tr.seg]; if (!s) continue;
    const [from, to] = treatRange(tr, s); if (to - from <= 0) continue;
    const p = prod[tr.product], c = ink(p, bw), side = tr.side === "int" ? -1 : 1;
    const nx = s.nx * side, ny = s.ny * side;
    const A = { x: s.a.x + s.ux * from, y: s.a.y + s.uy * from }, B = { x: s.a.x + s.ux * to, y: s.a.y + s.uy * to };
    const isSel = tr.id === sel;
    if (tr.method === "retic") {
      const off = 0.55;
      o.push(`<line data-kind="treat" data-id="${tr.id}" x1="${X(A.x + nx * off)}" y1="${X(A.y + ny * off)}" x2="${X(B.x + nx * off)}" y2="${X(B.y + ny * off)}" stroke="${c}" stroke-width="${isSel ? 4 : 2.6}" stroke-dasharray="12 4 2 4"/>`);
    } else if (tr.method === "drill" || tr.method === "underslab") {
      const len = to - from, sp = Math.max(0.05, (Number(tr.spacing) || 200) / 1000), n = Math.max(1, Math.ceil(len / sp)), step = len / n, off = 0.2;
      // drawn dots are capped for readability: one dot per ~0.25 m on the plan; the count is in the totals
      const drawStep = Math.max(step, 0.25), dn = Math.max(1, Math.round(len / drawStep));
      let d = "";
      for (let i = 0; i <= dn; i++) { const q = from + (len * i) / dn; d += `<circle cx="${X(s.a.x + s.ux * q + nx * off)}" cy="${X(s.a.y + s.uy * q + ny * off)}" r="${isSel ? 3.4 : 2.7}" fill="${c}"/>`; }
      o.push(`<g data-kind="treat" data-id="${tr.id}">${d}<line x1="${X(A.x + nx * off)}" y1="${X(A.y + ny * off)}" x2="${X(B.x + nx * off)}" y2="${X(B.y + ny * off)}" stroke="transparent" stroke-width="12"/></g>`);
    } else if (tr.method === "rod") {
      const off = 0.2;
      o.push(`<line data-kind="treat" data-id="${tr.id}" x1="${X(A.x + nx * off)}" y1="${X(A.y + ny * off)}" x2="${X(B.x + nx * off)}" y2="${X(B.y + ny * off)}" stroke="${c}" stroke-width="${isSel ? 5 : 3.5}" stroke-dasharray="6 5"/>`);
    } else {
      const w = 0.36, pts = [A, B, { x: B.x + nx * w, y: B.y + ny * w }, { x: A.x + nx * w, y: A.y + ny * w }];
      o.push(`<polygon data-kind="treat" data-id="${tr.id}" points="${pts.map((q) => X(q.x) + "," + X(q.y)).join(" ")}" fill="url(#${patId(p)})" stroke="${isSel ? "#2563eb" : c}" stroke-width="${isSel ? 2.5 : 1}"/>`);
    }
    if (plan.showLengths !== false) {
      tags.push({ s, sign: side, along: (from + to) / 2, text: (p?.code ? p.code + " " : "") + m2(to - from) + " m", c, h: 14, fs: 9.5 });
    }
  }
  // walls
  for (const c of plan.chains || []) {
    const pts = c.pts || [];
    if (!pts.length) continue;
    const d = "M" + pts.map((p) => X(p.x) + " " + X(p.y)).join(" L") + (c.closed ? " Z" : "");
    o.push(`<path d="${d}" fill="none" stroke="#000" stroke-width="4.5" stroke-linejoin="round" stroke-linecap="round"/>`);
  }
  for (const s of segs) {
    const isSel = s.id === sel;
    o.push(`<line data-kind="wall" data-id="${s.id}" x1="${X(s.a.x)}" y1="${X(s.a.y)}" x2="${X(s.b.x)}" y2="${X(s.b.y)}" stroke="${isSel ? "#2563eb" : "transparent"}" stroke-width="${isSel ? 6 : 16}" stroke-linecap="round"/>`);
  }
  // piers
  for (const p of plan.piers || []) {
    const c = ink(prod[p.product], bw), isSel = p.id === sel, sz = p.type === "round" ? (Number(p.d) || 300) / 1000 : (Number(p.w) || 230) / 1000;
    const px = Math.max(10, X(sz)), half = px / 2;
    o.push(`<g data-kind="pier" data-id="${p.id}" transform="translate(${X(p.x)},${X(p.y)})">` +
      (p.type === "round" ? `<circle r="${half}" fill="#fff" stroke="${isSel ? "#2563eb" : "#111"}" stroke-width="2.2"/>` : `<rect x="${-half}" y="${-half}" width="${px}" height="${px}" fill="#fff" stroke="${isSel ? "#2563eb" : "#111"}" stroke-width="2.2"/>`) +
      (p.product ? `<circle r="${half + 4}" fill="none" stroke="${c}" stroke-width="1.6" stroke-dasharray="3 2"/>` : "") +
      `<text y="${half + 11}" text-anchor="middle" font-size="9" fill="#111">${esc(p.label)}</text></g>`);
  }
  // wall names + section tags, stacked outwards from each side of the wall so they never sit on top of each other
  if (plan.showLengths !== false) {
    const items = segs.map((s) => ({ s, sign: -1, along: s.len / 2, text: s.label + " · " + m2(s.len) + " m", c: "#111", h: 16, fs: 10.5, wall: true })).concat(tags);
    const cursor = {};
    for (const it of items) {
      const w = it.text.length * (it.fs * 0.58) + 10, nx = it.s.nx * it.sign, ny = it.s.ny * it.sign;
      const extent = w * Math.abs(nx) + it.h * Math.abs(ny); // how much room the tag takes away from the wall
      const key = it.s.id + (it.sign > 0 ? "+" : "-");
      const start = cursor[key] ?? (it.sign > 0 ? 0.62 * K + 4 : 6);
      const d = start + extent / 2;
      cursor[key] = start + extent + 3;
      const cx = X(it.s.a.x + it.s.ux * it.along) + nx * d, cy = X(it.s.a.y + it.s.uy * it.along) + ny * d;
      o.push(`<g pointer-events="none"><rect x="${r2(cx - w / 2)}" y="${r2(cy - it.h / 2)}" width="${r2(w)}" height="${it.h}" rx="${it.wall ? 4 : 3}" fill="#fff" stroke="${it.c}" stroke-width="${it.wall ? 0.8 : 1}"/><text x="${r2(cx)}" y="${r2(cy + it.fs * 0.36)}" text-anchor="middle" font-size="${it.fs}" font-weight="700" fill="${it.c}">${esc(it.text)}</text></g>`);
    }
  }
  // marks
  for (const m of plan.marks || []) {
    const isSel = m.id === sel, p = prod[m.product];
    const c = bw ? "#111" : (m.kind === "station" || m.kind === "pen" || m.kind === "fill") && p ? ink(p, false) : MARK_COLOUR[m.kind] || "#111";
    const sym = (MARK_SVG[m.kind] || MARK_SVG.label)(m, c, K, m.treat === "collar");
    let label = "";
    if (m.kind === "label") label = `<text text-anchor="middle" y="4" font-size="12" font-weight="600" fill="#111">${esc(m.text || "Label")}</text>`;
    else if (m.kind !== "fill" && m.kind !== "station") {
      const extra = m.kind === "pen" && m.treat === "collar" ? " · " + (p?.code || "collar") + (m.dia ? " " + m.dia : "") : "";
      label = `<text x="15" y="-6" font-size="10.5" font-weight="700" fill="${c}">${esc(m.label + extra)}</text>`;
    }
    o.push(`<g data-kind="mark" data-id="${m.id}" transform="translate(${X(m.x)},${X(m.y)})">${isSel ? '<circle r="17" fill="#2563eb" fill-opacity=".15" stroke="#2563eb"/>' : ""}${sym}${label}</g>`);
  }
  // editor handles
  if (opts.handles) for (const c of plan.chains || []) (c.pts || []).forEach((p, i) => {
    o.push(`<circle data-kind="vertex" data-id="${c.id}:${i}" cx="${X(p.x)}" cy="${X(p.y)}" r="6" fill="#fff" stroke="#2563eb" stroke-width="2"/>`);
  });
  if (opts.preview) {
    const { a, b: bb } = opts.preview, len = Math.hypot(bb.x - a.x, bb.y - a.y);
    o.push(`<line x1="${X(a.x)}" y1="${X(a.y)}" x2="${X(bb.x)}" y2="${X(bb.y)}" stroke="#2563eb" stroke-width="3" stroke-dasharray="7 5"/><g transform="translate(${X(bb.x) + 12},${X(bb.y) - 12})"><rect x="-4" y="-13" width="64" height="18" rx="4" fill="#2563eb"/><text x="28" y="0" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${m2(len)} m</text></g>`);
  }
  // north arrow + scale bar (in the view's top-right / bottom-right)
  const nx0 = X(v.x + v.w) - 34, ny0 = X(v.y) + 34;
  o.push(`<g pointer-events="none" transform="translate(${nx0},${ny0}) rotate(${Number(plan.north) || 0})"><circle r="20" fill="#fff" stroke="#111"/><path d="M0 -15 L7 8 L0 3 L-7 8 Z" fill="#111"/><text y="-22" text-anchor="middle" font-size="11" font-weight="700" transform="rotate(${-(Number(plan.north) || 0)} 0 -26)">N</text></g>`);
  const bar = v.w > 30 ? 10 : v.w > 12 ? 5 : 2;
  o.push(`<g pointer-events="none" transform="translate(${X(v.x) + 20},${X(v.y + v.h) - 18})"><rect width="${X(bar)}" height="6" fill="#111"/><rect width="${X(bar / 2)}" height="6" fill="#fff" stroke="#111"/><text y="-4" font-size="10">0</text><text x="${X(bar)}" y="-4" text-anchor="end" font-size="10">${bar} m</text></g>`);

  const vb = [X(v.x), X(v.y), X(v.w), X(v.h)].join(" ");
  const size = (opts.width ? ` width="${opts.width}"` : "") + (opts.height ? ` height="${opts.height}"` : "");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}"${size} preserveAspectRatio="xMidYMid meet" font-family="Arial, Helvetica, sans-serif" role="img" aria-label="Termite management plan"${opts.id ? ` id="${opts.id}"` : ""}><defs>${defs.join("")}</defs>${o.join("")}</svg>`;
}

/** Legend entries for what's actually on the plan (product × method, plus the symbols used). */
export function legend(plan, products, bw) {
  const prod = Object.fromEntries((products || []).map((p) => [p.id, p]));
  const out = [], seen = new Set();
  let uid = 0;
  for (const tr of plan.treats || []) {
    const key = (tr.product || "") + "|" + (tr.method === "drill" || tr.method === "underslab" ? "drill" : tr.method === "retic" ? "retic" : tr.method === "rod" ? "rod" : "band");
    if (seen.has(key)) continue; seen.add(key);
    const p = prod[tr.product];
    out.push({ svg: swatch(key.split("|")[1], p, bw, "l" + uid++), text: (p ? (p.code ? p.code + " · " : "") + p.name : "No product") + " – " + (METHOD_NAME[tr.method] || tr.method).toLowerCase() });
  }
  const has = (k) => (plan.marks || []).some((m) => m.kind === k);
  const sym = (inner) => `<svg width="34" height="16" viewBox="-17 -12 34 24" aria-hidden="true">${inner}</svg>`;
  const c = (k) => (bw ? "#111" : MARK_COLOUR[k]);
  if ((plan.piers || []).length) out.push({ svg: sym('<rect x="-6" y="-6" width="12" height="12" fill="#fff" stroke="#111" stroke-width="2"/>'), text: "Pier (P)" });
  if (has("fill")) out.push({ svg: sym(`<rect x="-12" y="-9" width="24" height="18" rx="3" fill="${c("fill")}"/><text y="4" text-anchor="middle" font-size="9" font-weight="700" fill="#fff">FP</text>`), text: "Reticulation fill point" });
  if (has("station")) out.push({ svg: sym(`<circle r="8" fill="#fff" stroke="${c("station")}" stroke-width="2"/>`), text: "Bait / monitoring station (S)" });
  if (has("pen")) out.push({ svg: sym(MARK_SVG.pen({}, c("pen"), K, false).replace(/r="8"/, 'r="7"')), text: "Pipe / penetration (X)" });
  if ((plan.marks || []).some((m) => m.kind === "pen" && m.treat === "collar")) out.push({ svg: sym(`<g transform="scale(.75)">${MARK_SVG.pen({}, c("pen"), K, true)}</g>`), text: "Pipe with collar fitted" });
  if (has("live")) out.push({ svg: sym(`<g transform="scale(.8)">${MARK_SVG.live({}, c("live"))}</g>`), text: "Live termites (A)" });
  if (has("damage")) out.push({ svg: sym(`<g transform="scale(.8)">${MARK_SVG.damage({}, c("damage"))}</g>`), text: "Old damage (D)" });
  if (has("cond")) out.push({ svg: sym(`<g transform="scale(.8)">${MARK_SVG.cond({}, c("cond"))}</g>`), text: "Conducive condition (C)" });
  if (has("joint")) out.push({ svg: sym(`<g transform="scale(.7)">${MARK_SVG.joint({}, "#111")}</g>`), text: "Slab joint / crack (J)" });
  if (has("photo")) out.push({ svg: sym(`<g transform="scale(.8)">${MARK_SVG.photo({}, "#111")}</g>`), text: "Photo (Ph)" });
  if ((plan.areas || []).some((a) => a.kind === "nt" || a.kind === "noaccess")) out.push({ svg: `<svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><defs><pattern id="lgnt" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#e5e7eb"/><line x1="0" y1="5" x2="5" y2="0" stroke="#9ca3af"/></pattern></defs><rect x="1" y="2" width="32" height="12" fill="url(#lgnt)" stroke="#111" stroke-dasharray="3 2"/></svg>`, text: "Not treated / no access" });
  return out;
}

/** Next number for a kind of mark ("FP3", "X2" …) or pier ("P13"). */
export function nextLabel(plan, kind) {
  const prefix = kind === "pier" ? "P" : MARKS[kind]?.prefix || "";
  if (!prefix) return "";
  const list = kind === "pier" ? plan.piers || [] : (plan.marks || []).filter((m) => m.kind === kind);
  let n = 0;
  for (const x of list) { const m = new RegExp("^" + prefix + "(\\d+)$").exec(x.label || ""); if (m) n = Math.max(n, Number(m[1])); }
  return prefix + (n + 1);
}

/** Checks and tidies a plan sent from the editor. Throws a plain-English message if it can't be saved. */
export function cleanPlan(raw) {
  const p = raw && typeof raw === "object" ? raw : {};
  const num = (v, lo, hi, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
  const str = (v, max) => String(v ?? "").slice(0, max);
  const id = (v) => (/^[A-Za-z0-9_-]{1,40}$/.test(String(v || "")) ? String(v) : null);
  const pt = (q) => ({ x: num(q?.x, -1000, 1000), y: num(q?.y, -1000, 1000) });
  const out = emptyPlan();
  const lim = (arr, n, what) => { if (!Array.isArray(arr)) return []; if (arr.length > n) throw new Error("Too many " + what + " on one plan (" + n + " at most)."); return arr; };
  out.chains = lim(p.chains, 60, "wall lines").map((c) => ({ id: id(c.id), closed: !!c.closed, flip: !!c.flip, pts: lim(c.pts, 200, "corners").map(pt), labels: Array.isArray(c.labels) ? c.labels.slice(0, 200).map((l) => (l ? str(l, 12) : null)) : undefined })).filter((c) => c.id);
  const chainIds = new Set(out.chains.map((c) => c.id));
  out.treats = lim(p.treats, 600, "treatments").map((t) => ({ id: id(t.id), chain: id(t.chain), seg: Math.floor(num(t.seg, 0, 500)), side: t.side === "int" ? "int" : "ext",
    from: t.from === "" || t.from == null ? 0 : num(t.from, 0, 2000), to: t.to === "" || t.to == null ? null : num(t.to, 0, 2000),
    method: METHOD_NAME[t.method] ? t.method : "trench", product: id(t.product), spacing: t.spacing ? num(t.spacing, 50, 2000) : null, depth: t.depth ? num(t.depth, 0, 3000) : null,
    width: t.width ? num(t.width, 0, 3000) : null, loop: t.loop ? Math.floor(num(t.loop, 1, 50)) : null, note: str(t.note, 200) })).filter((t) => t.id && chainIds.has(t.chain));
  out.piers = lim(p.piers, 600, "piers").map((q) => ({ id: id(q.id), ...pt(q), type: q.type === "round" ? "round" : "square", w: q.w ? num(q.w, 20, 2000) : null, h: q.h ? num(q.h, 20, 2000) : null, d: q.d ? num(q.d, 20, 2000) : null,
    perim: q.perim === "" || q.perim == null ? null : num(q.perim, 0, 50), label: str(q.label, 12), product: id(q.product), method: q.method && METHOD_NAME[q.method] ? q.method : null })).filter((q) => q.id);
  out.marks = lim(p.marks, 600, "symbols").map((m) => {
    if (!MARKS[m.kind]) return null;
    const base = { id: id(m.id), kind: m.kind, ...pt(m), label: str(m.label, 12), text: str(m.text, 300) };
    if (m.kind === "pen") Object.assign(base, { pipe: PEN_TYPES.some((x) => x[0] === m.pipe) ? m.pipe : "other", dia: m.dia ? num(m.dia, 5, 1000) : null, count: Math.floor(num(m.count, 1, 50, 1)), treat: PEN_TREATS.some((x) => x[0] === m.treat) ? m.treat : "collar", product: id(m.product), reason: str(m.reason, 200) });
    if (m.kind === "fill") Object.assign(base, { loop: Math.floor(num(m.loop, 1, 50, 1)), litres: m.litres ? num(m.litres, 0, 5000) : null });
    if (m.kind === "station") Object.assign(base, { product: id(m.product), stationType: m.stationType === "above" ? "above" : "in-ground" });
    if (m.kind === "photo") Object.assign(base, { file: id(m.file) });
    return base;
  }).filter((m) => m && m.id);
  out.areas = lim(p.areas, 100, "areas").map((a) => ({ id: id(a.id), kind: AREA_KINDS.some((k) => k[0] === a.kind) ? a.kind : "other", x: num(a.x, -1000, 1000), y: num(a.y, -1000, 1000), w: num(a.w, 0.2, 500, 1), h: num(a.h, 0.2, 500, 1), text: str(a.text, 200) })).filter((a) => a.id);
  out.north = num(p.north, -360, 360);
  out.bg = p.bg && id(p.bg.file) ? { file: id(p.bg.file), x: num(p.bg.x, -1000, 1000), y: num(p.bg.y, -1000, 1000), w: num(p.bg.w, 1, 2000, 20), h: p.bg.h ? num(p.bg.h, 1, 2000) : null, opacity: num(p.bg.opacity, 0.1, 1, 0.5) } : null;
  out.notes = str(p.notes, 3000);
  out.showLengths = p.showLengths !== false;
  return out;
}

// ---------------- product calculator (update 53) ----------------
// Quantities come only from the label rates typed into Settings › Termite products. Nothing is guessed: when a rate is
// missing the calculator says which one, and leaves that part out of the totals.

export const RATE_METHODS = [["trench", "Trench & treat"], ["drill", "Drill & inject"], ["underslab", "Under-slab injection"], ["rod", "Rodding"], ["pier", "Subfloor piers"]];
export const USE_PER = [["m", "L per lineal metre"], ["m100", "L per lineal metre, per 100 mm depth"], ["hole", "L per drill hole"]];
export const SELL_KEYS = {
  chemical: [["trench", "Trench & treat", "m"], ["drill", "Drill & inject", "m"], ["underslab", "Under-slab injection", "m"], ["rod", "Rodding", "m"], ["pier", "Subfloor piers", "m"]],
  physical: [["physical", "Barrier", "m"], ["pier", "Subfloor piers", "m"], ["collar", "Collar", "each"]],
  reticulation: [["retic", "Reticulation system", "m"], ["fill", "Fill point", "each"]],
  bait: [["station", "Station", "each"]]
};

const pos = (v, hi = 1e6) => { const n = Number(v); return Number.isFinite(n) && n > 0 && n <= hi ? Math.round(n * 10000) / 10000 : null; };

/** Tidies label rates from the settings form (server and browser use the same rules). */
export function cleanRates(raw) {
  const r = raw && typeof raw === "object" ? raw : {}, out = { use: {}, sell: {} };
  const mix = pos(r.mixMl, 100000); if (mix) out.mixMl = mix;
  for (const [k] of RATE_METHODS) {
    const u = (r.use || {})[k] || {}, v = pos(u.v, 10000), per = USE_PER.some((x) => x[0] === u.per) ? u.per : "m";
    if (v && !(k === "pier" && per === "hole")) out.use[k] = { v, per };
  }
  const size = pos(r.packSize, 100000); if (size) { out.packSize = size; if (["mL", "L", "m", "each"].includes(r.packUnit)) out.packUnit = r.packUnit; }
  for (const k of ["packCost", "collarCost", "fillCost", "stationCost"]) { const v = pos(r[k], 1e6); if (v) out[k] = Math.round(v * 100) / 100; }
  const w = Number(r.waste); if (Number.isFinite(w) && w > 0 && w <= 100) out.waste = Math.round(w * 10) / 10;
  const allSell = Object.values(SELL_KEYS).flat().map((x) => x[0]);
  for (const k of allSell) { const v = pos((r.sell || {})[k], 1e6); if (v) out.sell[k] = Math.round(v * 100) / 100; }
  const src = String(r.source || "").trim().slice(0, 200); if (src) out.source = src;
  return out;
}

const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * What's needed for a plan: per product, mixed litres / concentrate / containers for chemicals, metres + rolls for
 * barriers and reticulation, collars, fill points, stations, and the cost of it all. `missing` lists any rate that
 * stops part of a product being worked out.
 */
export function calculate(plan, products) {
  const prod = Object.fromEntries((products || []).map((p) => [p.id, p]));
  const t = totals(plan, products), out = { products: [], cost: 0, costComplete: true, missing: [] };
  const lines = {}; // product id -> treatment lines
  for (const tr of plan.treats || []) { if (tr.product) (lines[tr.product] = lines[tr.product] || []).push(tr); }
  const segs = Object.fromEntries(segments(plan).map((s) => [s.id, s]));
  const pierM = {}; for (const p of plan.piers || []) if (p.product) pierM[p.product] = (pierM[p.product] || 0) + pierPerim(p);
  const fills = (plan.marks || []).filter((m) => m.kind === "fill");
  const reticIds = Object.keys(t.byProduct).filter((id) => prod[id]?.kind === "reticulation" && t.byProduct[id].metres > 0);
  for (const x of Object.values(t.byProduct)) {
    const p = prod[x.id];
    if (!p || !(x.metres || x.piers || x.collars || x.stations)) continue;
    const rates = cleanRates(p.rates), miss = [], rows = [];
    const r = { id: p.id, name: p.name, code: p.code, kind: p.kind, rows, missing: miss, cost: 0, costComplete: true, metres: round(x.metres, 2), pierMetres: round(x.piers, 2) };
    const addCost = (amount, what) => { if (amount == null) { r.costComplete = false; miss.push("No cost for " + what + " – add it in Settings › Termite products."); } else r.cost += amount; };
    if (p.kind === "chemical") {
      let mixed = 0;
      for (const tr of lines[p.id] || []) {
        const s = segs[tr.chain + ":" + tr.seg]; if (!s) continue;
        if (!["trench", "drill", "underslab", "rod"].includes(tr.method)) continue;
        const [from, to] = treatRange(tr, s), len = to - from; if (len <= 0) continue;
        const u = rates.use[tr.method], name = METHOD_NAME[tr.method];
        if (!u) { if (!miss.some((m) => m.includes(name))) miss.push("No label rate for " + name + "."); continue; }
        let L;
        if (u.per === "hole") {
          if (!["drill", "underslab"].includes(tr.method)) { miss.push("The " + name + " rate is per drill hole, but " + name + " has no holes."); continue; }
          L = Math.ceil(len * 1000 / Math.max(50, Number(tr.spacing) || 200)) * u.v;
        } else if (u.per === "m100") {
          const depth = Number(tr.depth);
          if (!(depth > 0)) { miss.push(s.label + " (" + name + "): add the depth – the label rate is per 100 mm of depth."); continue; }
          L = len * u.v * depth / 100;
        } else L = len * u.v;
        mixed += L;
        rows.push({ what: s.label + " " + (tr.side === "int" ? "internal" : "external") + " · " + name, qty: round(len, 2), unit: "m", litres: round(L, 1) });
      }
      if (pierM[p.id]) {
        const u = rates.use.pier;
        if (!u) miss.push("No label rate for subfloor piers.");
        else if (u.per === "m100") miss.push("Pier rates per 100 mm depth can't be worked out – give the pier rate per lineal metre.");
        else { const L = pierM[p.id] * u.v; mixed += L; rows.push({ what: "Subfloor piers", qty: round(pierM[p.id], 2), unit: "m", litres: round(L, 1) }); }
      }
      r.mixedL = round(mixed, 1);
      if (mixed > 0) {
        if (!rates.mixMl) miss.push("No mixing rate (mL of concentrate per 100 L).");
        else {
          const ml = mixed * rates.mixMl / 100;
          r.concentrateMl = round(ml, 0); r.waterL = round(mixed - ml / 1000, 1); r.per100 = rates.mixMl; r.per10 = round(rates.mixMl / 10, 1);
          if (!rates.packSize || !["mL", "L"].includes(rates.packUnit)) { miss.push("No container size, so the number of containers can't be worked out."); r.costComplete = false; }
          else {
            const packMl = rates.packUnit === "L" ? rates.packSize * 1000 : rates.packSize;
            r.packs = Math.ceil(ml / packMl - 1e-9); r.packText = r.packs + " × " + rates.packSize + " " + rates.packUnit;
            addCost(rates.packCost ? round(ml / packMl * rates.packCost, 2) : null, p.name + " (cost per container)");
            if (rates.packCost) r.packsCost = round(r.packs * rates.packCost, 2);
          }
        }
      }
    } else if (p.kind === "physical" || p.kind === "reticulation") {
      const m = x.metres + (p.kind === "physical" ? x.piers : 0);
      if (m > 0) {
        const withWaste = m * (1 + (rates.waste || 0) / 100);
        r.orderMetres = round(withWaste, 1);
        rows.push({ what: p.kind === "physical" ? "Barrier" + (x.piers ? " (incl. piers " + round(x.piers, 2) + " m)" : "") : "Reticulation pipe", qty: round(m, 2), unit: "m" });
        if (rates.packSize && (!rates.packUnit || rates.packUnit === "m")) {
          r.packs = Math.ceil(withWaste / rates.packSize - 1e-9); r.packText = r.packs + " × " + rates.packSize + " m";
          addCost(rates.packCost ? round(r.packs * rates.packCost, 2) : null, p.name + " (cost per roll / length)");
        } else { miss.push("No roll / length size in metres, so rolls and cost can't be worked out."); r.costComplete = false; }
      }
      if (p.kind === "physical" && x.collars) { rows.push({ what: "Collars", qty: x.collars, unit: "each" }); addCost(rates.collarCost ? round(x.collars * rates.collarCost, 2) : null, p.name + " collars"); }
      if (p.kind === "reticulation" && reticIds[0] === p.id && fills.length) {
        rows.push({ what: "Fill points", qty: fills.length, unit: "each" });
        addCost(rates.fillCost ? round(fills.length * rates.fillCost, 2) : null, "fill points");
        const L = fills.reduce((a, f) => a + (Number(f.litres) || 0), 0); if (L) r.chargeL = round(L, 1);
        r.fills = fills.length;
      }
    } else if (p.kind === "bait") {
      if (x.stations) { rows.push({ what: "Stations", qty: x.stations, unit: "each" }); addCost(rates.stationCost ? round(x.stations * rates.stationCost, 2) : null, p.name + " stations"); }
    }
    r.cost = round(r.cost, 2);
    if (!r.costComplete) out.costComplete = false;
    out.cost += r.cost;
    for (const m of miss) out.missing.push(p.name + ": " + m);
    out.products.push(r);
  }
  out.cost = round(out.cost, 2);
  return out;
}

/** Quote line items for a plan: one per product and method, priced from the product's sell rates (blank when not set). */
export function quoteItems(plan, products) {
  const prod = Object.fromEntries((products || []).map((p) => [p.id, p]));
  const t = totals(plan, products), items = [];
  const price = (p, k) => { const v = cleanRates(p.rates).sell[k]; return v != null ? v : ""; };
  const reticIds = Object.keys(t.byProduct).filter((id) => prod[id]?.kind === "reticulation" && t.byProduct[id].metres > 0);
  const wallsFor = (pid, method) => [...new Set(t.lines.filter((l) => l.methodKey === method && prod[pid] && l.product === prod[pid].name).map((l) => l.wall))];
  for (const x of Object.values(t.byProduct)) {
    const p = prod[x.id];
    if (!p) continue;
    for (const [method, metres] of Object.entries(x.byMethod)) {
      if (!(metres > 0)) continue;
      const key = p.kind === "physical" ? "physical" : p.kind === "reticulation" ? "retic" : method;
      const walls = wallsFor(p.id, method);
      items.push({ description: p.name + " – " + (p.kind === "physical" ? "physical barrier" : p.kind === "reticulation" ? "reticulation system" : (METHOD_NAME[method] || method).toLowerCase()) + (walls.length ? " (" + walls.join(", ") + ")" : "") + ", per lineal metre",
        quantity: round(metres, 1), unitPrice: price(p, key) });
    }
    if (x.piers > 0) items.push({ description: p.name + " – subfloor piers (" + (plan.piers || []).filter((q) => q.product === p.id).length + "), per lineal metre", quantity: round(x.piers, 1), unitPrice: price(p, "pier") });
    if (x.collars > 0) items.push({ description: p.name + " collars to pipe penetrations", quantity: x.collars, unitPrice: price(p, "collar") });
    if (p.kind === "reticulation" && reticIds[0] === p.id) { const n = (plan.marks || []).filter((m) => m.kind === "fill").length; if (n) items.push({ description: "Reticulation fill points", quantity: n, unitPrice: price(p, "fill") }); }
    if (x.stations > 0) items.push({ description: p.name + " stations", quantity: x.stations, unitPrice: price(p, "station") });
  }
  return items;
}
