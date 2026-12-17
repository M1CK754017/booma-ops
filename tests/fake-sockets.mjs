// update 122: cloudflare:sockets for local tests – every connection goes to the fake IMAP server.
import net from "node:net";
import { Duplex } from "node:stream";
export function connect(addr, opts) {
  const port = addr.port === 465 || addr.port === 587 ? globalThis.__fakeSmtpPort : globalThis.__fakeImapPort; // update 123: SMTP too
  if (!port) throw new Error("connect: no fake server");
  globalThis.__fakeImapConnects = (globalThis.__fakeImapConnects || []).concat({ hostname: addr.hostname, port: addr.port, secure: opts?.secureTransport });
  const sock = net.connect(port, "127.0.0.1");
  const { readable, writable } = Duplex.toWeb(sock);
  return { readable, writable, closed: new Promise((r) => sock.on("close", r)), close: async () => sock.destroy() };
}
