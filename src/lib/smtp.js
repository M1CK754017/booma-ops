/*
 * Sending email through the business's own mailbox (update 123) – SMTP with implicit TLS (port 465), AUTH PLAIN/LOGIN.
 * Used only when the owner presses Send on a reply in Booma's Inbox. The message is built by buildMessage (below);
 * a copy is then put in the mailbox's Sent folder over IMAP (imap.js append), so it shows in Outlook.
 */
import { connect } from "cloudflare:sockets";

export class SmtpError extends Error { constructor(m) { super(m); this.name = "SmtpError"; } }
const enc = new TextEncoder(), dec = new TextDecoder();

class Conn {
  constructor(sock, timeoutMs) { this.sock = sock; this.r = sock.readable.getReader(); this.w = sock.writable.getWriter(); this.buf = ""; this.t = timeoutMs; }
  async line() {
    for (;;) {
      const i = this.buf.indexOf("\r\n");
      if (i >= 0) { const l = this.buf.slice(0, i); this.buf = this.buf.slice(i + 2); return l; }
      let tm;
      const timeout = new Promise((_, rej) => { tm = setTimeout(() => rej(new SmtpError("The mail server stopped answering.")), this.t); });
      try { const { value, done } = await Promise.race([this.r.read(), timeout]); if (done) throw new SmtpError("The mail server closed the connection."); this.buf += dec.decode(value, { stream: true }); }
      finally { clearTimeout(tm); }
    }
  }
  /** A whole reply (multi-line "250-…" ending "250 …"): { code, text }. */
  async reply() {
    const lines = [];
    for (;;) { const l = await this.line(); lines.push(l); if (/^\d{3} /.test(l) || !/^\d{3}-/.test(l)) break; }
    return { code: Number(lines.at(-1).slice(0, 3)), text: lines.map((l) => l.slice(4)).join(" ") };
  }
  async send(cmd) { await this.w.write(enc.encode(cmd + "\r\n")); return this.reply(); }
  async expect(cmd, codes, what) {
    const r = cmd == null ? await this.reply() : await this.send(cmd);
    if (!codes.includes(r.code)) throw new SmtpError(what + " (" + r.code + " " + r.text.slice(0, 140) + ")");
    return r;
  }
  async close() { try { this.r.releaseLock(); } catch { /* */ } try { this.w.releaseLock(); } catch { /* */ } try { await this.sock.close(); } catch { /* */ } }
}

const b64 = (s) => { const u = enc.encode(s); let b = ""; for (const x of u) b += String.fromCharCode(x); return btoa(b); };

async function openSmtp({ host, port = 465, user, pass, timeoutMs = 20000 }) {
  let sock;
  try { sock = connect({ hostname: host, port }, { secureTransport: "on", allowHalfOpen: false }); }
  catch (e) { throw new SmtpError("Couldn't reach the outgoing mail server (" + host + "): " + String(e?.message || e).slice(0, 150)); }
  const c = new Conn(sock, timeoutMs);
  try {
    await c.expect(null, [220], "The outgoing mail server didn't say hello");
    const ehlo = await c.expect("EHLO booma.local", [250], "The outgoing mail server refused EHLO");
    const plain = /AUTH[ =][^\n]*PLAIN/i.test(ehlo.text) || !/AUTH[ =]/i.test(ehlo.text);
    let r = plain ? await c.send("AUTH PLAIN " + b64("\u0000" + user + "\u0000" + pass)) : { code: 0 };
    if (r.code !== 235) { // fall back to AUTH LOGIN
      r = await c.send("AUTH LOGIN");
      if (r.code === 334) { r = await c.send(b64(user)); if (r.code === 334) r = await c.send(b64(pass)); }
    }
    if (r.code !== 235) throw new SmtpError("The outgoing mail server didn't accept the address and password for " + user + " (" + r.code + " " + String(r.text || "").slice(0, 100) + ").");
  } catch (e) { await c.close(); if (e instanceof SmtpError) throw e; throw new SmtpError("Couldn't reach the outgoing mail server (" + host + "): " + String(e?.message || e).slice(0, 150)); }
  return c;
}

/** Log in and log out (the settings Test button). */
export async function testSmtp(opts) { const c = await openSmtp(opts); try { await c.send("QUIT"); } catch { /* */ } await c.close(); return true; }

/** Send one message. raw = the whole message with CRLF line ends. */
export async function sendSmtp(opts, { from, to, raw }) {
  const c = await openSmtp(opts);
  try {
    await c.expect("MAIL FROM:<" + from + ">", [250], "The mail server refused the sender " + from);
    for (const t of to) await c.expect("RCPT TO:<" + t + ">", [250, 251], "The mail server refused the address " + t);
    await c.expect("DATA", [354], "The mail server refused the message");
    const body = raw.replace(/\r?\n/g, "\r\n").split("\r\n").map((l) => (l.startsWith(".") ? "." + l : l)).join("\r\n");
    await c.w.write(enc.encode(body + "\r\n.\r\n"));
    const r = await c.expect(null, [250], "The mail server didn't accept the message");
    try { await c.send("QUIT"); } catch { /* sent already */ }
    return { ok: true, serverSaid: r.text.slice(0, 120) };
  } finally { await c.close(); }
}

// ---------- building the message ----------
const wordEnc = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : "=?UTF-8?B?" + b64(s) + "?=");
const addr = (name, email) => (name ? '"' + wordEnc(String(name).replace(/["\\\r\n]/g, "")) + '" <' + email + ">" : "<" + email + ">");
const wrap76 = (s) => s.replace(/.{1,76}/g, "$&\r\n").trimEnd();

export function buildMessage({ fromName, from, to, cc = [], subject, inReplyTo, references = [], text, html, now = new Date() }) {
  const dom = from.split("@")[1] || "booma.local";
  const rnd = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const messageId = "<booma." + rnd + "@" + dom + ">";
  const boundary = "booma-" + rnd;
  const refs = [...references, inReplyTo].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).slice(-10);
  const head = [
    "From: " + addr(fromName, from),
    "To: " + to.map((t) => addr(t.name, t.email)).join(", "),
    ...(cc.length ? ["Cc: " + cc.map((t) => addr(t.name, t.email)).join(", ")] : []),
    "Subject: " + wordEnc(String(subject || "").replace(/[\r\n]+/g, " ")),
    "Date: " + now.toUTCString().replace("GMT", "+0000"),
    "Message-ID: " + messageId,
    ...(inReplyTo ? ["In-Reply-To: " + inReplyTo] : []),
    ...(refs.length ? ["References: " + refs.join(" ")] : []),
    "MIME-Version: 1.0",
    "X-Mailer: Booma Operations",
    'Content-Type: multipart/alternative; boundary="' + boundary + '"'
  ];
  const part = (type, body) => "--" + boundary + "\r\nContent-Type: " + type + "; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + wrap76(b64(body)) + "\r\n";
  const raw = head.join("\r\n") + "\r\n\r\n" + part("text/plain", text) + part("text/html", html) + "--" + boundary + "--\r\n";
  return { raw, messageId };
}
