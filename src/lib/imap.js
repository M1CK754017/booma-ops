/*
 * A small IMAP client (update 122) for reading the business mailboxes from the Worker, over Cloudflare's TCP sockets.
 * It only does what the Inbox agent needs: log in, STATUS (the cheap "has anything changed?" question), LIST,
 * EXAMINE (read-only – the mailbox isn't changed and nothing is marked as read), UID SEARCH and UID FETCH with
 * BODY.PEEK. It never stores, moves, flags or deletes anything. Implicit TLS only (port 993).
 * Update 123: one write – APPEND, used only to put a copy of a reply the owner sent from Booma into the Sent folder.
 */
import { connect } from "cloudflare:sockets";

export class ImapError extends Error {}

const enc = new TextEncoder();
export const latin1 = (u8) => {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return s;
};
const join = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };

/** Quote a string for a command (ASCII only – anything else goes as a literal). */
const isPlain = (s) => /^[\x20-\x7e]*$/.test(s);
const quote = (s) => '"' + String(s).replace(/[\\"]/g, "\\$&") + '"';

export async function openImap({ host, port = 993, user, pass, timeoutMs = 20000 }) {
  let sock;
  try { sock = connect({ hostname: host, port }, { secureTransport: "on", allowHalfOpen: false }); }
  catch (e) { throw new ImapError("Couldn't reach the mail server (" + host + "): " + String(e?.message || e).slice(0, 150)); }
  const c = new ImapClient(sock, timeoutMs);
  try {
    const g = await c.response();
    if (!/^\* (OK|PREAUTH)/i.test(g.text)) throw new ImapError("The mail server didn't say hello: " + g.text.slice(0, 120));
    await c.login(user, pass);
  } catch (e) {
    await c.close();
    if (e instanceof ImapError) throw e;
    throw new ImapError("Couldn't reach the mail server (" + host + "): " + String(e?.message || e).slice(0, 150));
  }
  return c;
}

export class ImapClient {
  constructor(sock, timeoutMs) {
    this.sock = sock; this.reader = sock.readable.getReader(); this.writer = sock.writable.getWriter();
    this.buf = new Uint8Array(0); this.tag = 0; this.timeoutMs = timeoutMs;
  }

  async write(data) { await this.writer.write(typeof data === "string" ? enc.encode(data) : data); }

  async fill() {
    let t;
    const timeout = new Promise((_, rej) => { t = setTimeout(() => rej(new ImapError("The mail server stopped answering.")), this.timeoutMs); });
    try {
      const { value, done } = await Promise.race([this.reader.read(), timeout]);
      if (done) throw new ImapError("The mail server closed the connection.");
      if (value && value.length) this.buf = join(this.buf, value);
    } finally { clearTimeout(t); }
  }

  async line() {
    for (;;) {
      for (let i = 0; i + 1 < this.buf.length; i++) {
        if (this.buf[i] === 13 && this.buf[i + 1] === 10) {
          const l = this.buf.subarray(0, i); this.buf = this.buf.subarray(i + 2);
          return latin1(l);
        }
      }
      if (this.buf.length > 2e6) throw new ImapError("The mail server sent a line that was too long.");
      await this.fill();
    }
  }

  async bytes(n) {
    while (this.buf.length < n) await this.fill();
    const out = this.buf.slice(0, n); this.buf = this.buf.subarray(n);
    return out;
  }

  /** One whole response; literals {n} are read as bytes and left as \0<index>\0 markers in the text. */
  async response() {
    let text = ""; const lits = [];
    for (;;) {
      const l = await this.line();
      const m = l.match(/\{(\d+)\+?\}$/);
      if (m && !/^\+/.test(l)) {
        text += l.slice(0, -m[0].length) + "\u0000" + lits.length + "\u0000";
        lits.push(await this.bytes(Number(m[1])));
        continue;
      }
      text += l;
      return { text, lits };
    }
  }

  /** Run a command; parts are strings or { literal: string }. Returns the untagged responses. */
  async cmd(...parts) {
    const tag = "A" + (++this.tag);
    let pending = tag + " ";
    for (const p of parts) {
      if (typeof p === "string") { pending += p; continue; }
      const bytes = enc.encode(p.literal);
      await this.write(pending + "{" + bytes.length + "}\r\n");
      pending = "";
      for (;;) { // wait for the go-ahead
        const r = await this.response();
        if (r.text.startsWith("+")) break;
        if (r.text.startsWith(tag + " ")) throw new ImapError(cleanStatus(r.text.slice(tag.length + 1)));
      }
      await this.write(bytes);
    }
    await this.write(pending + "\r\n");
    const untagged = [];
    for (;;) {
      const r = await this.response();
      if (r.text.startsWith(tag + " ")) {
        const st = r.text.slice(tag.length + 1);
        if (!/^OK\b/i.test(st)) throw new ImapError(cleanStatus(st));
        return untagged;
      }
      if (r.text.startsWith("+")) continue;
      untagged.push(r);
    }
  }

  async login(user, pass) {
    const arg = (s) => (isPlain(s) ? quote(s) : { literal: s });
    try { await this.cmd("LOGIN ", arg(user), " ", arg(pass)); }
    catch (e) { throw new ImapError("The mail server didn't accept the address and password for " + user + " (" + e.message + ")."); }
  }

  /** { messages, uidnext, uidvalidity } without opening the folder. */
  async status(folder) {
    const rs = await this.cmd("STATUS " + quote(folder) + " (MESSAGES UIDNEXT UIDVALIDITY)");
    const r = rs.find((x) => /^\* STATUS /i.test(x.text));
    const get = (k) => { const m = r?.text.match(new RegExp(k + " (\\d+)", "i")); return m ? Number(m[1]) : 0; };
    return { messages: get("MESSAGES"), uidnext: get("UIDNEXT"), uidvalidity: get("UIDVALIDITY") };
  }

  /** Every folder: [{ name, flags[] }]. */
  async list() {
    const rs = await this.cmd('LIST "" "*"');
    return rs.filter((r) => /^\* LIST /i.test(r.text)).map((r) => {
      const t = tokenize(r.text.replace(/^\* LIST /i, ""), r.lits);
      const name = t[2] instanceof Uint8Array ? latin1(t[2]) : String(t[2] ?? "");
      return { name, flags: Array.isArray(t[0]) ? t[0].map(String) : [] };
    });
  }

  async examine(folder) { await this.cmd("EXAMINE " + quote(folder)); }

  async uidSearch(criteria) {
    const rs = await this.cmd("UID SEARCH " + criteria);
    const r = rs.find((x) => /^\* SEARCH/i.test(x.text));
    return r ? r.text.replace(/^\* SEARCH/i, "").trim().split(/\s+/).filter(Boolean).map(Number) : [];
  }

  /** UID FETCH → [{ uid, size, internaldate, flags, header (bytes), text (bytes) }]. */
  async fetch(uidSet, items) {
    const rs = await this.cmd("UID FETCH " + uidSet + " (" + items + ")");
    const out = [];
    for (const r of rs) {
      const m = r.text.match(/^\* \d+ FETCH /i);
      if (!m) continue;
      const t = tokenize(r.text.slice(m[0].length), r.lits);
      const list = Array.isArray(t[0]) ? t[0] : [];
      const o = {};
      for (let i = 0; i + 1 < list.length; i += 2) {
        const k = String(list[i]).toUpperCase(), v = list[i + 1];
        if (k === "UID") o.uid = Number(v);
        else if (k === "RFC822.SIZE") o.size = Number(v);
        else if (k === "INTERNALDATE") o.internaldate = v instanceof Uint8Array ? latin1(v) : String(v ?? "");
        else if (k === "FLAGS") o.flags = Array.isArray(v) ? v.map(String) : [];
        else if (k.startsWith("BODY[HEADER")) o.header = toBytes(v);
        else if (k.startsWith("BODY[TEXT]")) o.text = toBytes(v);
        else if (k === "BODY[]") o.body = toBytes(v); // update 126: the whole message (attachments)
      }
      if (o.uid) out.push(o);
    }
    return out;
  }

  /** Put a message (already built, CRLF line ends) into a folder, e.g. Sent, marked as read. */
  async append(folder, raw) {
    await this.cmd("APPEND " + quote(folder) + " (\\Seen) ", { literal: raw });
  }

  async logout() { try { await this.cmd("LOGOUT"); } catch { /* closing anyway */ } await this.close(); }
  async close() { try { this.reader.releaseLock(); } catch { /* */ } try { this.writer.releaseLock(); } catch { /* */ } try { await this.sock.close(); } catch { /* */ } }
}

const toBytes = (v) => (v instanceof Uint8Array ? v : v == null ? new Uint8Array(0) : enc.encode(String(v)));
const cleanStatus = (s) => String(s).replace(/^(NO|BAD)\s+/i, "").replace(/^\[[^\]]*\]\s*/, "").slice(0, 160) || "refused";

/** Parse an IMAP data line into nested arrays. Literal markers become Uint8Array; NIL becomes null. */
export function tokenize(text, lits = []) {
  let i = 0;
  const stack = [[]];
  while (i < text.length) {
    const ch = text[i];
    if (ch === " ") { i++; continue; }
    if (ch === "(") { const a = []; stack[stack.length - 1].push(a); stack.push(a); i++; continue; }
    if (ch === ")") { if (stack.length > 1) stack.pop(); i++; continue; }
    if (ch === "\u0000") { const j = text.indexOf("\u0000", i + 1); stack[stack.length - 1].push(lits[Number(text.slice(i + 1, j))]); i = j + 1; continue; }
    if (ch === '"') {
      let s = ""; i++;
      while (i < text.length && text[i] !== '"') { if (text[i] === "\\") i++; s += text[i++]; }
      i++; stack[stack.length - 1].push(s); continue;
    }
    let s = "";
    while (i < text.length && !" ()\u0000".includes(text[i])) {
      if (text[i] === "[") { const j = text.indexOf("]", i); const end = j < 0 ? text.length : j + 1; s += text.slice(i, end); i = end; continue; }
      s += text[i++];
    }
    stack[stack.length - 1].push(s.toUpperCase() === "NIL" ? null : s);
  }
  return stack[0];
}
