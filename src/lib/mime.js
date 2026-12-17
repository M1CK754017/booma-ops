/*
 * Just enough email (MIME) reading for the Inbox agent (update 122): headers, addresses, encoded words,
 * multipart bodies, base64 / quoted-printable, character sets, HTML → text, and cutting off quoted history.
 * Attachments are never decoded – only their names are noted.
 */
import { latin1 } from "./imap.js";

const enc = new TextEncoder();
const fromLatin1 = (s) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };

export function decodeCharset(bytes, charset) {
  const cs = String(charset || "utf-8").toLowerCase().replace(/^"|"$/g, "");
  for (const c of [cs, "utf-8"]) {
    try { return new TextDecoder(c === "us-ascii" ? "utf-8" : c).decode(bytes); } catch { /* try the next */ }
  }
  return latin1(bytes);
}

/** RFC 2047 encoded words (=?utf-8?B?…?= / =?iso-8859-1?Q?…?=). */
export function decodeWords(s) {
  return String(s || "").replace(/(=\?[^?]+\?[bqBQ]\?[^?]*\?=)(\s+(?==\?[^?]+\?[bqBQ]\?[^?]*\?=))?/g, "$1")
    .replace(/=\?([^?*]+)(?:\*[^?]*)?\?([bqBQ])\?([^?]*)\?=/g, (_, cs, kind, data) => {
      try {
        const bytes = kind.toUpperCase() === "B" ? fromLatin1(atob(data.replace(/[^A-Za-z0-9+/=]/g, "")))
          : fromLatin1(data.replace(/_/g, " ").replace(/=([0-9A-Fa-f]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16))));
        return decodeCharset(bytes, cs);
      } catch { return data; }
    });
}

/** "Name: value" lines → { name: [values] } (lower-case names, folded lines joined). Values stay raw. */
export function parseHeaders(text) {
  const out = {};
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  let cur = null;
  for (const l of lines) {
    if (/^[ \t]/.test(l) && cur) { cur[1] += " " + l.trim(); continue; }
    const m = l.match(/^([!-9;-~]+):\s?(.*)$/);
    if (m) { cur = [m[1].toLowerCase(), m[2]]; (out[cur[0]] ||= []).push(cur); } else cur = null;
  }
  const res = {};
  for (const [k, arr] of Object.entries(out)) res[k] = arr.map((x) => x[1].trim());
  return res;
}
export const header = (h, name) => (h[name] && h[name][0]) || "";

/** "Jane <jane@x.com>, bob@y.com" → [{ name, email }]. */
export function parseAddresses(v) {
  const s = decodeWords(v), out = [];
  let buf = "", q = false, a = 0;
  const push = () => {
    const t = buf.trim(); buf = "";
    if (!t) return;
    const m = t.match(/^(.*)<([^>]+)>\s*$/);
    const email = (m ? m[2] : t).trim().toLowerCase().replace(/^mailto:/, "");
    const name = m ? m[1].trim().replace(/^"|"$/g, "").replace(/\\"/g, '"').trim() : "";
    if (/^[^\s@]+@[^\s@]+$/.test(email)) out.push({ name, email });
  };
  for (const ch of s) {
    if (ch === '"') q = !q;
    if (!q && ch === "<") a++;
    if (!q && ch === ">") a = Math.max(0, a - 1);
    if (ch === "," && !q && !a) { push(); continue; }
    buf += ch;
  }
  push();
  return out;
}

/** "text/plain; charset=utf-8; name*=…" → { value, params }. */
export function headerParams(v) {
  const parts = String(v || "").split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  const params = {};
  for (const p of parts.slice(1)) {
    const m = p.match(/^\s*([^=\s]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let k = m[1].toLowerCase(), val = m[2].trim().replace(/^"|"$/g, "");
    if (k.endsWith("*") || /\*\d+\*?$/.test(k)) { // RFC 2231: name*=utf-8''file%20name.pdf
      const base = k.replace(/\*.*$/, "");
      const mm = val.match(/^([^']*)'[^']*'(.*)$/);
      try { val = mm ? decodeURIComponent(mm[2]) : decodeURIComponent(val); } catch { /* keep */ }
      params[base] = (params[base] || "") + val; continue;
    }
    params[k] = decodeWords(val);
  }
  return { value: parts[0].trim().toLowerCase(), params };
}

export function decodeTransfer(bytes, cte) {
  const e = String(cte || "").toLowerCase().trim();
  if (e === "base64") {
    let s = latin1(bytes).replace(/[^A-Za-z0-9+/]/g, "");
    if (s.length % 4 === 1) s = s.slice(0, -1); // a cut-off last character can't be decoded
    s += "=".repeat((4 - (s.length % 4)) % 4);
    try { return fromLatin1(atob(s)); } catch { return new Uint8Array(0); }
  }
  if (e === "quoted-printable") {
    const s = latin1(bytes).replace(/=\r?\n/g, "").replace(/=([0-9A-Fa-f]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
    return fromLatin1(s);
  }
  return bytes;
}

const ENT = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", copy: "©", reg: "®" };
export function htmlToText(html) {
  return String(html || "")
    .replace(/<(head|style|script|title)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|li|h[1-6]|table|blockquote)>/gi, "\n").replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
      if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(n); } catch { return " "; } }
      return ENT[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Walk a MIME body. Returns { text, html, attachments[] } (text parts decoded, attachments only named). */
export function readBody(contentType, cte, bytes, depth = 0, out = { text: "", html: "", attachments: [], disposition: "" }) {
  const ct = headerParams(contentType || "text/plain");
  if (ct.value.startsWith("multipart/") && ct.params.boundary && depth < 6) {
    const raw = latin1(bytes), b = "--" + ct.params.boundary;
    const pieces = raw.split(b).slice(1);
    for (let p of pieces) {
      if (p.startsWith("--")) break;
      p = p.replace(/^\r?\n/, "");
      const cut = p.search(/\r?\n\r?\n/);
      const headText = cut < 0 ? p : p.slice(0, cut), body = cut < 0 ? "" : p.slice(cut).replace(/^\r?\n\r?\n/, "");
      const h = parseHeaders(headText);
      const disp = headerParams(header(h, "content-disposition"));
      const pct = headerParams(header(h, "content-type") || "text/plain");
      const name = disp.params.filename || pct.params.name;
      if (disp.value === "attachment" || (name && !pct.value.startsWith("text/")) || /^(image|audio|video|application)\//.test(pct.value) && !pct.value.startsWith("multipart/")) {
        if (name || disp.value === "attachment") out.attachments.push(name || pct.value);
        continue;
      }
      readBody(header(h, "content-type") || "text/plain", header(h, "content-transfer-encoding"), fromLatin1(body.replace(/\r?\n$/, "")), depth + 1, out);
    }
    return out;
  }
  if (ct.value === "text/plain" || ct.value === "text/html" || ct.value === "" || ct.value === "message/rfc822") {
    const s = decodeCharset(decodeTransfer(bytes, cte), ct.params.charset);
    if (ct.value === "text/html") { if (!out.html) out.html = s; } else if (!out.text) out.text = s;
  }
  return out;
}

/** Update 126: the files attached to a whole message (raw bytes), decoded. [{ name, contentType, bytes }] */
export function attachmentsOf(raw, { maxFiles = 20 } = {}) {
  const out = [];
  const walk = (contentType, cte, bytes, disposition, depth) => {
    if (out.length >= maxFiles || depth > 6) return;
    const ct = headerParams(contentType || "text/plain");
    if (ct.value.startsWith("multipart/") && ct.params.boundary) {
      const text = latin1(bytes), b = "--" + ct.params.boundary;
      for (let p of text.split(b).slice(1)) {
        if (p.startsWith("--")) break;
        p = p.replace(/^\r?\n/, "");
        const cut = p.search(/\r?\n\r?\n/);
        const headText = cut < 0 ? p : p.slice(0, cut), body = cut < 0 ? "" : p.slice(cut).replace(/^\r?\n\r?\n/, "");
        const h = parseHeaders(headText);
        walk(header(h, "content-type") || "text/plain", header(h, "content-transfer-encoding"), fromLatin1(body.replace(/\r?\n$/, "")), header(h, "content-disposition"), depth + 1);
      }
      return;
    }
    const disp = headerParams(disposition || "");
    const name = decodeWords(disp.params.filename || ct.params.name || "");
    if (disp.value === "attachment" || (name && !ct.value.startsWith("text/")) || /^application\//.test(ct.value)) out.push({ name: name || "attachment", contentType: ct.value, bytes: decodeTransfer(bytes, cte) });
  };
  const text = latin1(raw);
  const cut = text.search(/\r?\n\r?\n/);
  if (cut < 0) return out;
  const h = parseHeaders(text.slice(0, cut));
  walk(header(h, "content-type") || "text/plain", header(h, "content-transfer-encoding"), raw.subarray(text.slice(0, cut).length + (text.slice(cut, cut + 4) === "\r\n\r\n" ? 4 : 2)), header(h, "content-disposition"), 0);
  return out;
}

/** Cut off the earlier conversation a reply carries underneath. */
export function stripQuoted(text) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  const keep = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*On .{4,200}wrote:\s*$/i.test(l) || /^\s*On .{4,120}$/i.test(l) && /wrote:\s*$/i.test(lines[i + 1] || "")) break;
    if (/^\s*-{2,}\s*(Original Message|Forwarded message)/i.test(l) && !/Forwarded/i.test(l)) break;
    if (/^\s*From:\s.+/i.test(l) && /^\s*(Sent|Date|To):/i.test(lines[i + 1] || "") && keep.some((k) => k.trim())) break;
    if (/^\s*_{10,}\s*$/.test(l) && /^\s*From:/i.test(lines[i + 1] || "")) break;
    if (/^\s*>/.test(l)) continue;
    keep.push(l);
  }
  return keep.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Headers + start of the body (as fetched) → the parts Booma keeps. */
export function readEmail(headerBytes, textBytes) {
  const h = parseHeaders(latin1(headerBytes || new Uint8Array(0)));
  const body = readBody(header(h, "content-type") || "text/plain", header(h, "content-transfer-encoding"), textBytes || new Uint8Array(0));
  let text = body.text && body.text.trim() ? body.text : htmlToText(body.html);
  if (body.text && /<(html|body|div|p|table)[\s>]/i.test(body.text) && !body.html) text = htmlToText(body.text);
  text = stripQuoted(text);
  const from = parseAddresses(header(h, "from"))[0] || { name: "", email: "" };
  const replyTo = parseAddresses(header(h, "reply-to"))[0] || null;
  const date = Date.parse(header(h, "date"));
  const ids = (v) => (String(v || "").match(/<[^<>\s]+>/g) || []).map((x) => x.toLowerCase());
  return {
    headers: h,
    messageId: ids(header(h, "message-id"))[0] || "",
    inReplyTo: ids(header(h, "in-reply-to")),
    references: ids(header(h, "references")),
    from, replyTo,
    to: [...parseAddresses(header(h, "to")), ...parseAddresses(header(h, "cc"))],
    subject: decodeWords(header(h, "subject")).replace(/\s+/g, " ").trim(),
    date: Number.isNaN(date) ? null : new Date(date).toISOString(),
    listMail: Boolean(header(h, "list-unsubscribe") || header(h, "list-id") || /^(bulk|list|junk)$/i.test(header(h, "precedence"))),
    auto: /^auto-/i.test(header(h, "auto-submitted")) || Boolean(header(h, "x-autoreply") || header(h, "x-autorespond")),
    text, attachments: body.attachments
  };
}

export const _test = { fromLatin1, enc };
