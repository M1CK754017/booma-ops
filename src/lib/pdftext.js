/*
 * Update 126: a small PDF text reader (no outside service, no AI).
 *
 * Reads the text drawn on each page with its position, so a form like a job sheet can be read by where things sit.
 * Handles what business systems normally produce: plain or Flate-compressed page streams, object streams,
 * single-byte fonts (WinAnsi) and fonts with a ToUnicode map (2-byte codes too). Images and scanned pages have no
 * text – they come back empty and the caller says so.
 *
 *   const pages = await pdfPages(bytes);   // [{ items: [{ x, y, text, size }], lines: [{ y, text, items }] }]
 */

const td = new TextDecoder("latin1");

async function inflate(bytes) {
  for (const fmt of ["deflate", "deflate-raw"]) {
    try {
      const out = new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream(fmt)));
      return new Uint8Array(await out.arrayBuffer());
    } catch { /* try the next */ }
  }
  return null;
}

// ---------- objects ----------
function objectsOf(text) {
  const objs = new Map();
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(text))) {
    const start = m.index + m[0].length;
    const end = text.indexOf("endobj", start);
    if (end < 0) break;
    objs.set(Number(m[1]), { body: text.slice(start, end), at: start });
    re.lastIndex = end;
  }
  return objs;
}

function dictOf(body) { const i = body.indexOf("<<"); return i < 0 ? "" : body.slice(i, body.indexOf("stream") > 0 ? body.indexOf("stream") : undefined); }
const refOf = (dict, key) => { const m = dict.match(new RegExp("/" + key + "\\s+(\\d+)\\s+\\d+\\s+R")); return m ? Number(m[1]) : null; };

async function streamOf(bytes, text, obj) {
  const si = obj.body.indexOf("stream");
  if (si < 0) return null;
  let start = obj.at + si + 6;
  if (text[start] === "\r") start++;
  if (text[start] === "\n") start++;
  const dict = obj.body.slice(0, si);
  let len = null;
  const lm = dict.match(/\/Length\s+(\d+)(\s+\d+\s+R)?/);
  if (lm && !lm[2]) len = Number(lm[1]);
  let end = len != null && text.slice(start + len, start + len + 30).includes("endstream") ? start + len : text.indexOf("endstream", start);
  if (len == null) { while (end > start && (text[end - 1] === "\n" || text[end - 1] === "\r")) end--; }
  const raw = bytes.subarray(start, end);
  if (/\/Filter\s*\[?\s*\/FlateDecode/.test(dict)) return inflate(raw);
  if (/\/Filter/.test(dict)) return null; // images etc.
  return raw;
}

async function loadObjects(bytes) {
  const text = td.decode(bytes);
  const objs = objectsOf(text);
  // objects packed inside object streams (PDF 1.5+)
  for (const [, o] of [...objs]) {
    if (!/\/Type\s*\/ObjStm/.test(dictOf(o.body))) continue;
    const data = await streamOf(bytes, text, o);
    if (!data) continue;
    const s = td.decode(data), d = dictOf(o.body);
    const n = Number((d.match(/\/N\s+(\d+)/) || [])[1] || 0), first = Number((d.match(/\/First\s+(\d+)/) || [])[1] || 0);
    const head = s.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < n; i++) {
      const num = head[2 * i], off = first + head[2 * i + 1], next = i + 1 < n ? first + head[2 * i + 3] : s.length;
      if (!objs.has(num)) objs.set(num, { body: s.slice(off, next), at: -1, packed: true });
    }
  }
  return { text, objs };
}

// ---------- fonts ----------
function cmapOf(s) {
  const map = new Map();
  let bytesPerCode = 1;
  const cs = s.match(/begincodespacerange\s*<([0-9a-fA-F]+)>/);
  if (cs) bytesPerCode = Math.max(1, cs[1].length / 2);
  const hex = (h) => parseInt(h, 16);
  const uni = (h) => { let out = ""; for (let i = 0; i + 4 <= h.length; i += 4) out += String.fromCharCode(hex(h.slice(i, i + 4))); return out; };
  for (const block of s.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(hex(m[1]), uni(m[2]));
  for (const block of s.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<([0-9a-fA-F]+)>|\[([^\]]*)\])/g)) {
      const lo = hex(m[1]), hi = hex(m[2]);
      if (m[4] != null) { const base = hex(m[4]); for (let c = lo; c <= hi && c - lo < 5000; c++) map.set(c, String.fromCharCode(base + c - lo)); }
      else { const list = [...m[5].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => uni(x[1])); list.forEach((u, i) => map.set(lo + i, u)); }
    }
  }
  return { map, bytesPerCode };
}

async function fontsOf(bytes, text, objs, pageBody) {
  const fonts = {};
  let res = pageBody.match(/\/Resources\s*(<<[\s\S]*?>>\s*>>|\d+\s+\d+\s+R)/);
  let resBody = res ? res[1] : "";
  const rref = resBody.match(/^(\d+)\s+\d+\s+R/);
  if (rref) resBody = objs.get(Number(rref[1]))?.body || "";
  let fontDict = "";
  const fm = resBody.match(/\/Font\s*(<<[^>]*>>|\d+\s+\d+\s+R)/);
  if (fm) { fontDict = fm[1]; const r = fontDict.match(/^(\d+)\s+\d+\s+R/); if (r) fontDict = objs.get(Number(r[1]))?.body || ""; }
  for (const m of fontDict.matchAll(/\/([^\s/<>\[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
    const f = objs.get(Number(m[2]));
    if (!f) continue;
    const tu = refOf(f.body, "ToUnicode");
    let cmap = null;
    if (tu && objs.get(tu)) { const data = await streamOf(bytes, text, objs.get(tu)); if (data) cmap = cmapOf(td.decode(data)); }
    const twoByte = /\/Subtype\s*\/Type0/.test(f.body);
    fonts[m[1]] = { cmap, twoByte };
  }
  return fonts;
}

function decodeString(raw, font) {
  if (font?.cmap && font.cmap.map.size) {
    const n = font.twoByte ? 2 : font.cmap.bytesPerCode;
    let out = "";
    for (let i = 0; i + n <= raw.length; i += n) {
      let code = 0; for (let k = 0; k < n; k++) code = code * 256 + raw.charCodeAt(i + k);
      out += font.cmap.map.get(code) ?? (n === 1 ? raw[i] : "");
    }
    return out;
  }
  if (font?.twoByte) return ""; // no map: can't know the characters
  return raw; // latin1 / WinAnsi: close enough for business forms
}

// ---------- content stream ----------
function* tokens(s) {
  let i = 0;
  const ws = /[\s\0]/;
  while (i < s.length) {
    const c = s[i];
    if (ws.test(c)) { i++; continue; }
    if (c === "%") { while (i < s.length && s[i] !== "\n" && s[i] !== "\r") i++; continue; }
    if (c === "(") {
      let depth = 1, out = ""; i++;
      while (i < s.length && depth) {
        const ch = s[i];
        if (ch === "\\") {
          const n = s[i + 1];
          const esc = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "(": "(", ")": ")", "\\": "\\" };
          if (n in esc) { out += esc[n]; i += 2; continue; }
          if (/[0-7]/.test(n)) { let o = ""; let k = i + 1; while (k < s.length && o.length < 3 && /[0-7]/.test(s[k])) o += s[k++]; out += String.fromCharCode(parseInt(o, 8)); i = k; continue; }
          if (n === "\r" || n === "\n") { i += n === "\r" && s[i + 2] === "\n" ? 3 : 2; continue; }
          i++; continue;
        }
        if (ch === "(") depth++;
        else if (ch === ")") { depth--; if (!depth) { i++; break; } }
        out += ch; i++;
      }
      yield { t: "str", v: out }; continue;
    }
    if (c === "<" && s[i + 1] === "<") { yield { t: "op", v: "<<" }; i += 2; continue; }
    if (c === ">" && s[i + 1] === ">") { yield { t: "op", v: ">>" }; i += 2; continue; }
    if (c === "<") {
      const end = s.indexOf(">", i);
      let h = s.slice(i + 1, end).replace(/\s+/g, ""); if (h.length % 2) h += "0";
      let out = ""; for (let k = 0; k < h.length; k += 2) out += String.fromCharCode(parseInt(h.slice(k, k + 2), 16));
      yield { t: "str", v: out }; i = end + 1; continue;
    }
    if (c === "[" || c === "]") { yield { t: c }; i++; continue; }
    if (c === "/") { let k = i + 1; while (k < s.length && !/[\s\0/\[\]()<>{}%]/.test(s[k])) k++; yield { t: "name", v: s.slice(i + 1, k) }; i = k; continue; }
    let k = i; while (k < s.length && !/[\s\0/\[\]()<>{}%]/.test(s[k])) k++;
    const w = s.slice(i, k) || s[i]; i = k > i ? k : i + 1;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) yield { t: "num", v: Number(w) }; else yield { t: "op", v: w };
  }
}

const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];

function textItems(content, fonts) {
  const items = [];
  let stack = [], arr = null;
  let ctm = [1, 0, 0, 1, 0, 0]; const saved = [];
  let tm = [1, 0, 0, 1, 0, 0], tlm = [1, 0, 0, 1, 0, 0], lead = 0, font = null, size = 0;
  const show = (raw) => {
    const t = decodeString(raw, font);
    if (!t.trim()) return;
    const m = mul(tm, ctm);
    items.push({ x: Math.round(m[4] * 100) / 100, y: Math.round(m[5] * 100) / 100, text: t, size: Math.abs(size * (m[3] || 1)) });
  };
  const nextLine = () => { tlm = mul([1, 0, 0, 1, 0, -lead], tlm); tm = tlm.slice(); };
  for (const tok of tokens(content)) {
    if (tok.t === "[") { arr = []; continue; }
    if (tok.t === "]") { stack.push({ t: "arr", v: arr }); arr = null; continue; }
    if (arr) { arr.push(tok); continue; }
    if (tok.t !== "op") { stack.push(tok); continue; }
    const n = (i) => Number(stack[stack.length - i]?.v) || 0;
    switch (tok.v) {
      case "q": saved.push(ctm.slice()); break;
      case "Q": ctm = saved.pop() || [1, 0, 0, 1, 0, 0]; break;
      case "cm": ctm = mul([n(6), n(5), n(4), n(3), n(2), n(1)], ctm); break;
      case "BT": tm = [1, 0, 0, 1, 0, 0]; tlm = tm.slice(); break;
      case "Tf": font = fonts[stack[stack.length - 2]?.v] || null; size = n(1); break;
      case "TL": lead = n(1); break;
      case "Tm": tm = [n(6), n(5), n(4), n(3), n(2), n(1)]; tlm = tm.slice(); break;
      case "Td": tlm = mul([1, 0, 0, 1, n(2), n(1)], tlm); tm = tlm.slice(); break;
      case "TD": lead = -n(1); tlm = mul([1, 0, 0, 1, n(2), n(1)], tlm); tm = tlm.slice(); break;
      case "T*": nextLine(); break;
      case "Tj": if (stack.length && stack[stack.length - 1].t === "str") show(stack[stack.length - 1].v); break;
      case "'": nextLine(); if (stack.length) show(stack[stack.length - 1].v); break;
      case "\"": nextLine(); if (stack.length) show(stack[stack.length - 1].v); break;
      case "TJ": {
        const a = stack[stack.length - 1];
        if (a && a.t === "arr") {
          let out = "";
          for (const x of a.v) { if (x.t === "str") out += x.v; else if (x.t === "num" && x.v < -200) out += " "; }
          show(out);
        }
        break;
      }
      default: break;
    }
    stack = [];
  }
  return items;
}

/** Group text into lines, top of the page first, left to right. */
export function linesOf(items, tolerance = 3) {
  const sorted = items.slice().sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of sorted) {
    const l = lines.find((x) => Math.abs(x.y - it.y) <= tolerance);
    if (l) l.items.push(it); else lines.push({ y: it.y, items: [it] });
  }
  for (const l of lines) { l.items.sort((a, b) => a.x - b.x); l.text = l.items.map((i) => i.text.trim()).join("  "); }
  return lines.sort((a, b) => b.y - a.y);
}

/** Every page's text with positions. Throws only on something that isn't a PDF. */
export async function pdfPages(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (td.decode(bytes.subarray(0, 1024)).indexOf("%PDF") < 0) throw new Error("That isn't a PDF.");
  const { text, objs } = await loadObjects(bytes);
  // pages in reading order: Catalog → Pages → Kids
  const order = [];
  const root = (text.match(/\/Root\s+(\d+)\s+\d+\s+R/g) || []).map((x) => Number(x.match(/(\d+)/)[1])).pop();
  const walk = (num, depth = 0) => {
    const o = objs.get(num); if (!o || depth > 20) return;
    if (/\/Type\s*\/Page\b(?!s)/.test(o.body)) { order.push(num); return; }
    const kids = o.body.match(/\/Kids\s*\[([^\]]*)\]/);
    if (kids) for (const k of kids[1].matchAll(/(\d+)\s+\d+\s+R/g)) walk(Number(k[1]), depth + 1);
  };
  const pagesRef = root && objs.get(root) ? refOf(objs.get(root).body, "Pages") : null;
  if (pagesRef) walk(pagesRef);
  if (!order.length) for (const [num, o] of objs) if (/\/Type\s*\/Page\b(?!s)/.test(o.body)) order.push(num);
  const pages = [];
  for (const num of order.slice(0, 200)) {
    const pg = objs.get(num).body;
    const refs = [];
    const cm = pg.match(/\/Contents\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/);
    if (cm) for (const r of cm[1].matchAll(/(\d+)\s+\d+\s+R/g)) refs.push(Number(r[1]));
    let content = "";
    for (const r of refs) { const o = objs.get(r); if (!o || o.packed) continue; const d = await streamOf(bytes, text, o); if (d) content += td.decode(d) + "\n"; }
    const fonts = await fontsOf(bytes, text, objs, pg);
    const items = textItems(content, fonts);
    pages.push({ items, lines: linesOf(items) });
  }
  return pages;
}
