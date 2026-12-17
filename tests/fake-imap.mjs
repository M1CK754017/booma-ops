// update 122: a tiny IMAP server for tests. Read-only commands only; anything that changes a mailbox is logged as BAD.
import net from "node:net";
export const imap = { users: {}, log: [], connections: 0 };
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
export function addUser(email, pass) { imap.users[email] = { pass, folders: { INBOX: { uidvalidity: 111, next: 1, msgs: [] }, "INBOX.Sent": { uidvalidity: 222, next: 1, msgs: [], sent: true }, "INBOX.Trash": { uidvalidity: 333, next: 1, msgs: [] } } }; }
export function addMail(email, folder, raw, date = new Date()) { const f = imap.users[email].folders[folder]; const uid = f.next++; f.msgs.push({ uid, raw: raw.replace(/\r?\n/g, "\r\n"), date }); return uid; }
const split = (raw) => { const i = raw.indexOf("\r\n\r\n"); return i < 0 ? [raw, ""] : [raw.slice(0, i + 2), raw.slice(i + 4)]; };
function headerFields(head, names) {
  const lines = head.split("\r\n"), out = []; let keep = false;
  for (const l of lines) { if (/^[ \t]/.test(l)) { if (keep) out.push(l); continue; } const n = l.split(":")[0].toUpperCase(); keep = names.includes(n); if (keep) out.push(l); }
  return out.join("\r\n") + "\r\n\r\n";
}
function parseSet(set, msgs) {
  const max = msgs.length ? msgs[msgs.length - 1].uid : 0, uids = new Set();
  for (const part of set.split(",")) { const [a, b] = part.split(":"); const lo = a === "*" ? max : +a, hi = b === undefined ? lo : b === "*" ? max : +b; for (const m of msgs) if (m.uid >= Math.min(lo, hi) && m.uid <= Math.max(lo, hi)) uids.add(m.uid); }
  if (!uids.size && msgs.length && set.includes("*")) uids.add(max); // IMAP: n:* always includes the last
  return msgs.filter((m) => uids.has(m.uid));
}
export function start(port) {
  const srv = net.createServer((sock) => {
    imap.connections++;
    let user = null, sel = null, buf = "";
    const w = (s) => sock.write(s);
    w("* OK [CAPABILITY IMAP4rev1] Fake ready\r\n");
    let pendingAppend = null;
    sock.on("data", (d) => {
      buf += d.toString("latin1");
      let i;
      for (;;) {
        if (pendingAppend) { // update 123: the message being APPENDed
          if (buf.length < pendingAppend.n + 2) break;
          const raw = buf.slice(0, pendingAppend.n); buf = buf.slice(pendingAppend.n + 2);
          const f = imap.users[user].folders[pendingAppend.folder];
          if (!f) w(pendingAppend.tag + " NO [TRYCREATE] no such folder\r\n");
          else { const uid = f.next++; f.msgs.push({ uid, raw, date: new Date() }); imap.appended = (imap.appended || []).concat({ user, folder: pendingAppend.folder, raw }); w(pendingAppend.tag + " OK [APPENDUID " + f.uidvalidity + " " + uid + "] APPEND done\r\n"); }
          pendingAppend = null; continue;
        }
        if ((i = buf.indexOf("\r\n")) < 0) break;
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        const m = line.match(/^(\S+) (\S+)(?: (.*))?$/); if (!m) continue;
        const [, tag, cmd0, rest = ""] = m, cmd = cmd0.toUpperCase();
        imap.log.push((user || "-") + " " + cmd + (cmd === "LOGIN" ? "" : " " + rest));
        if (cmd === "APPEND" && user) { const am = rest.match(/^"([^"]+)" \(([^)]*)\) \{(\d+)\}$/); if (!am) { w(tag + " BAD append\r\n"); continue; } pendingAppend = { tag, folder: am[1], n: +am[3] }; w("+ Ready for literal data\r\n"); continue; }
        if (cmd === "LOGIN") {
          const a = [...rest.matchAll(/"((?:\\.|[^"])*)"/g)].map((x) => x[1].replace(/\\(.)/g, "$1"));
          if (imap.users[a[0]] && imap.users[a[0]].pass === a[1]) { user = a[0]; w(tag + " OK LOGIN done\r\n"); } else w(tag + " NO [AUTHENTICATIONFAILED] Authentication failed.\r\n");
        } else if (cmd === "LOGOUT") { w("* BYE\r\n" + tag + " OK\r\n"); sock.end(); }
        else if (!user) w(tag + " BAD log in first\r\n");
        else if (cmd === "STATUS") {
          const name = rest.match(/^"([^"]+)"/)[1], f = imap.users[user].folders[name];
          if (!f) { w(tag + " NO no such folder\r\n"); continue; }
          w(`* STATUS "${name}" (MESSAGES ${f.msgs.length} UIDNEXT ${f.next} UIDVALIDITY ${f.uidvalidity})\r\n${tag} OK\r\n`);
        } else if (cmd === "LIST") {
          w(Object.entries(imap.users[user].folders).map(([n, f]) => `* LIST (\\HasNoChildren${f.sent ? " \\Sent" : ""}) "." "${n}"\r\n`).join("") + tag + " OK\r\n");
        } else if (cmd === "EXAMINE") { sel = rest.match(/^"([^"]+)"/)[1]; w(`* ${imap.users[user].folders[sel].msgs.length} EXISTS\r\n${tag} OK [READ-ONLY] EXAMINE\r\n`); }
        else if (cmd === "UID" && /^SEARCH /i.test(rest)) {
          const f = imap.users[user].folders[sel]; let hits = f.msgs;
          const since = rest.match(/SINCE (\d+)-(\w+)-(\d+)/i), um = rest.match(/UID (\S+)/i);
          if (since) { const d = Date.UTC(+since[3], MON.indexOf(since[2]), +since[1]); hits = hits.filter((x) => x.date.getTime() >= d); }
          if (um) hits = parseSet(um[1], hits);
          w("* SEARCH" + hits.map((x) => " " + x.uid).join("") + "\r\n" + tag + " OK\r\n");
        } else if (cmd === "UID" && /^FETCH /i.test(rest)) {
          const mm = rest.match(/^FETCH (\S+) \((.*)\)$/i), f = imap.users[user].folders[sel];
          const fieldsM = mm[2].match(/HEADER\.FIELDS \(([^)]*)\)/i), names = fieldsM ? fieldsM[1].toUpperCase().split(/\s+/) : [];
          const textM = mm[2].match(/BODY\.PEEK\[TEXT\]<0\.(\d+)>/i);
          for (const msg of parseSet(mm[1], f.msgs)) {
            const [head, body] = split(msg.raw), hf = headerFields(head, names);
            // update 126: the size, or the whole message
            if (/RFC822\.SIZE/i.test(mm[2]) && !fieldsM) { w(`* ${msg.uid} FETCH (UID ${msg.uid} RFC822.SIZE ${Buffer.byteLength(msg.raw, "latin1")})\r\n`); continue; }
            if (/BODY\.PEEK\[\]/i.test(mm[2])) { imap.log.push("FULL " + msg.uid); w(`* ${msg.uid} FETCH (UID ${msg.uid} BODY[] {${Buffer.byteLength(msg.raw, "latin1")}}\r\n${msg.raw})\r\n`); continue; }
            let s = `* ${msg.uid} FETCH (UID ${msg.uid} BODY[HEADER.FIELDS (${names.join(" ")})] {${Buffer.byteLength(hf, "latin1")}}\r\n${hf}`;
            if (textM) { const t = Buffer.from(body, "latin1").subarray(0, +textM[1]).toString("latin1"); s += ` BODY[TEXT]<0> {${Buffer.byteLength(t, "latin1")}}\r\n${t}`; }
            w(s + ")\r\n");
          }
          w(tag + " OK\r\n");
        } else w(tag + " BAD not allowed in tests: " + cmd + "\r\n");
      }
    });
    sock.on("error", () => {});
  });
  return new Promise((r) => srv.listen(port, "127.0.0.1", () => r(srv)));
}

// update 123: a tiny SMTP server (implicit TLS is skipped in tests). Checks the same passwords as the IMAP users.
export const smtp = { sent: [], log: [], failRcpt: null };
export function startSmtp(port) {
  const srv = net.createServer((sock) => {
    let buf = "", user = null, from = null, rcpt = [], data = null, authLogin = null;
    const w = (s) => sock.write(s + "\r\n");
    w("220 fake smtp ready");
    sock.on("data", (d) => {
      buf += d.toString("latin1");
      let i;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data !== null) { if (line === ".") { smtp.sent.push({ user, from, rcpt, raw: data.join("\r\n").replace(/^\.\./gm, ".") }); data = null; w("250 2.0.0 queued"); } else data.push(line); continue; }
        smtp.log.push(line.startsWith("AUTH") || authLogin ? "AUTH ***" : line);
        if (authLogin) {
          if (authLogin.step === 1) { authLogin.user = Buffer.from(line, "base64").toString(); authLogin.step = 2; w("334 UGFzc3dvcmQ6"); continue; }
          const pass = Buffer.from(line, "base64").toString(); const u = imap.users[authLogin.user];
          if (u && u.pass === pass) { user = authLogin.user; w("235 ok"); } else w("535 5.7.8 Authentication failed");
          authLogin = null; continue;
        }
        const up = line.toUpperCase();
        if (up.startsWith("EHLO")) { w("250-fake"); w("250-AUTH LOGIN"); w("250 SIZE 1000000"); }
        else if (up.startsWith("AUTH LOGIN")) { authLogin = { step: 1 }; w("334 VXNlcm5hbWU6"); }
        else if (up.startsWith("AUTH PLAIN")) w("504 not here");
        else if (up.startsWith("MAIL FROM:")) { if (!user) { w("530 auth first"); continue; } from = line.slice(10).replace(/[<>]/g, ""); rcpt = []; w("250 ok"); }
        else if (up.startsWith("RCPT TO:")) { const r = line.slice(8).replace(/[<>]/g, ""); if (smtp.failRcpt && r === smtp.failRcpt) w("550 no such user"); else { rcpt.push(r); w("250 ok"); } }
        else if (up === "DATA") { data = []; w("354 go ahead"); }
        else if (up === "QUIT") { w("221 bye"); sock.end(); }
        else w("502 unknown");
      }
    });
    sock.on("error", () => {});
  });
  return new Promise((r) => srv.listen(port, "127.0.0.1", () => r(srv)));
}
