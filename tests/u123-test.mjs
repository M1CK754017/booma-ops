// Update 123: replying from Booma's Inbox (SMTP through the mailbox, copy into Sent), Inbox Manager agent, and the preset editor
// (edit, save, save as new, copy, new preset from scratch).
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, makeAI, stubFetch } from "./shims.mjs";
import * as fake from "./fake-imap.mjs";
stubFetch();
await fake.start(1995); globalThis.__fakeImapPort = 1995;
await fake.startSmtp(2525); globalThis.__fakeSmtpPort = 2525;
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const { inboxCron, _test: T } = await import(new URL("../src/lib/inbox.js", import.meta.url).pathname);
const { buildMessage } = await import(new URL("../src/lib/smtp.js", import.meta.url).pathname);
const M = await import(new URL("../src/lib/mime.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), AI: makeAI(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l",
  XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_EMAIL: "admin@boomapests.com.au", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name, phone] of [["u_admin", "michael@boomapests.com.au", "admin", "Michael Johnson", "0400 111 222"], ["u_office", "office@b.com", "office", "Olivia Office", null], ["u_tech", "tech@b.com", "technician", "Sam Nguyen", null]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,phone) VALUES (?,?,?,?,?,?)").run(id, email, name, role, pw, phone);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const admin = await login("michael@boomapests.com.au"), office = await login("office@b.com"), tech = await login("tech@b.com");
const run = (sql, ...a) => env.DB.raw.prepare(sql).run(...a), row = (sql, ...a) => env.DB.raw.prepare(sql).get(...a);
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log("ok -", m); };
const bne = (hhmm) => { const d = new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 10); return new Date(d + "T" + hhmm + ":00+10:00"); };

// ---------------- message building ----------------
const built = buildMessage({ fromName: "Michael Jöhnson", from: "admin@boomapests.com.au", to: [{ email: "jane@example.com" }], subject: "Re: Termite inspection – Sandgate", inReplyTo: "<web1@site>", text: "Hi Jane,\n.leading dot\nThanks", html: "<p>Hi Jane</p>" });
ok(/^From: "=\?UTF-8\?B\?[^"]+\?=" <admin@boomapests\.com\.au>/m.test(built.raw) && /^In-Reply-To: <web1@site>/m.test(built.raw) && /^References: <web1@site>/m.test(built.raw) && /^Message-ID: <booma\.[0-9a-f]+@boomapests\.com\.au>/m.test(built.raw), "reply headers: encoded name, In-Reply-To, References, Message-ID on our domain");
const back = M.readEmail(new TextEncoder().encode(built.raw.split("\r\n\r\n")[0] + "\r\n\r\n"), new TextEncoder().encode(built.raw.split("\r\n\r\n").slice(1).join("\r\n\r\n")));
ok(back.subject === "Re: Termite inspection – Sandgate" && back.from.name === "Michael Jöhnson" && /\.leading dot/.test(back.text), "the built email reads back correctly (subject with a dash, accented name, text)");

// ---------------- set up mailboxes, one email in ----------------
fake.addUser("admin@boomapests.com.au", "pw-admin");
fake.addUser("contact@boomapests.com.au", "pw-contact");
await J(admin, "/api/inbox/settings", "PUT", { on: true, mailboxes: [{ address: "admin@boomapests.com.au", password: "pw-admin" }, { address: "contact@boomapests.com.au", password: "pw-contact" }] });
let r = await J(admin, "/api/inbox/test", "POST", { address: "contact@boomapests.com.au" });
ok(r.success && r.sending.ok, "Test also checks sending (logs in to the outgoing server): " + JSON.stringify(r.sending));
fake.addUser("michael@boomapests.com.au", "right");
await J(admin, "/api/inbox/settings", "PUT", { mailboxes: [{ address: "admin@boomapests.com.au" }, { address: "contact@boomapests.com.au" }, { address: "michael@boomapests.com.au", password: "right" }] });
fake.imap.users["michael@boomapests.com.au"].pass = "right"; // IMAP fine…
const smtpUsers = fake.imap.users; // (the fake SMTP checks the same table)
const mail = (to, h, body) => fake.addMail(to, "INBOX", Object.entries(h).map(([k, v]) => k + ": " + v).join("\r\n") + "\r\n\r\n" + body, new Date(Date.now() - 3600e3));
mail("contact@boomapests.com.au", { From: "Booma Website <noreply@boomapests.com>", "Reply-To": "Jane Buyer <jane@example.com>", Subject: "New website enquiry", "Message-ID": "<web1@site>" }, "Name: Jane Buyer\nEmail: jane@example.com\nPhone: 0412 345 678\nTermite inspection please, Sandgate.");
mail("admin@boomapests.com.au", { From: "Jo Walker <jo@example.com>", Subject: "Re: your visit", "Message-ID": "<jo1@ex>" }, "Thursday instead?");
mail("admin@boomapests.com.au", { From: "Stripe <notifications@stripe.com>", Subject: "Payout", "Message-ID": "<s1@stripe>" }, "payout");
await inboxCron(env, bne("10:00"));
const web = row("SELECT id, reply_to, lead_email FROM inbox_messages WHERE msg_key = '<web1@site>'");
ok(web.reply_to === "jane@example.com", "the Reply-To is kept: " + web.reply_to);

// ---------------- the email screen offers a reply ----------------
r = await J(admin, "/api/inbox/messages/" + web.id);
ok(r.replyDraft.to === "jane@example.com" && r.replyDraft.from === "contact@boomapests.com.au" && r.replyDraft.subject === "Re: New website enquiry" && r.replyDraft.fromChoices.length === 3,
  "reply starts to Jane (not the no-reply sender), from the mailbox it came to, Re: subject: " + JSON.stringify(r.replyDraft));
const jo = row("SELECT id FROM inbox_messages WHERE msg_key = '<jo1@ex>'").id;
r = await J(admin, "/api/inbox/messages/" + jo);
ok(r.replyDraft.to === "jo@example.com" && r.replyDraft.subject === "Re: your visit", "an existing “Re:” subject isn't doubled");
const stripe = row("SELECT * FROM inbox_messages WHERE msg_key = '<s1@stripe>'");
ok(T.replyTarget(stripe) === "", "no-reply senders get no default address");

// ---------------- send ----------------
r = await J(office, "/api/inbox/messages/" + web.id + "/reply", "POST", { from: "contact@boomapests.com.au", to: "jane@example.com", text: "x" });
ok(r.__status === 403, "only the owner can send from the inbox");
r = await J(admin, "/api/inbox/messages/" + web.id + "/reply", "POST", { from: "contact@boomapests.com.au", to: "jane@example.com", text: "  " });
ok(r.__status === 400 && /Type your reply/.test(r.error), "an empty reply is refused");
r = await J(admin, "/api/inbox/messages/" + web.id + "/reply", "POST", { from: "contact@boomapests.com.au", to: "jane at example", text: "Hi" });
ok(r.__status === 400 && /isn't an email address/.test(r.error), "a bad address is refused before anything is sent");
r = await J(admin, "/api/inbox/messages/" + web.id + "/reply", "POST", { from: "someone@else.com", to: "jane@example.com", text: "Hi" });
ok(r.__status === 400 && /Choose one of your mailboxes/.test(r.error), "can only send from your own mailboxes");
ok(fake.smtp.sent.length === 0, "nothing sent yet");
r = await J(admin, "/api/inbox/messages/" + web.id + "/reply", "POST", { from: "contact@boomapests.com.au", to: "jane@example.com", cc: "admin@boomapests.com.au", subject: "Re: New website enquiry", text: "Hi Jane,\n\nThanks for getting in touch. We can inspect on Tuesday at 9am.\n\nMichael" });
ok(r.success && r.savedToSent && !r.note, "sent, and saved to Sent: " + JSON.stringify(r));
const sent = fake.smtp.sent.at(-1);
ok(sent.user === "contact@boomapests.com.au" && sent.from === "contact@boomapests.com.au" && JSON.stringify(sent.rcpt) === JSON.stringify(["jane@example.com", "admin@boomapests.com.au"]), "sent through contact@'s own login, to Jane with the cc");
const sentMail = M.readEmail(new TextEncoder().encode(sent.raw.split("\r\n\r\n")[0] + "\r\n\r\n"), new TextEncoder().encode(sent.raw.split("\r\n\r\n").slice(1).join("\r\n\r\n")));
ok(sentMail.inReplyTo[0] === "<web1@site>" && /Tuesday at 9am/.test(sentMail.text) && /Michael Johnson/.test(sentMail.text), "threads with her email; text plus your signature: " + JSON.stringify(sentMail.text.slice(-80)));
ok(/<p>Hi Jane,<\/p>/.test(Buffer.from(sent.raw.split("Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n")[1].split("\r\n--")[0].replace(/\r\n/g, ""), "base64").toString()), "an HTML version too");
const app1 = fake.imap.appended.at(-1);
ok(app1.user === "contact@boomapests.com.au" && app1.folder === "INBOX.Sent" && app1.raw === sent.raw.replace(/\r\n$/, "") || app1.raw.startsWith(sent.raw.slice(0, 200)), "the same email went into contact@'s Sent folder (shows in Outlook)");
ok(fake.imap.log.some((l) => /APPEND "INBOX\.Sent" \(\\Seen\)/.test(l)), "…marked as read");
const m2 = row("SELECT status, replied_at FROM inbox_messages WHERE id = ?", web.id);
ok(m2.status === "replied" && m2.replied_at, "the email is marked replied");
ok(row("SELECT status FROM tasks WHERE id = (SELECT task_id FROM inbox_messages WHERE id = ?)", web.id).status === "done", "the lead's To do task closes");
r = await J(admin, "/api/inbox/messages/" + web.id);
ok(r.replies.length === 1 && r.replies[0].to_addr === "jane@example.com" && r.replies[0].sent_by_name === "Michael Johnson" && r.replies[0].saved_to_sent === 1, "the reply shows on the email's screen");
// the copy in Sent doesn't confuse the next check
const before = row("SELECT COUNT(*) AS n FROM inbox_messages").n;
await inboxCron(env, bne("10:05"));
ok(row("SELECT COUNT(*) AS n FROM inbox_messages").n === before, "the sent copy isn't read as a new email");

// failures
fake.smtp.failRcpt = "nobody@example.com";
r = await J(admin, "/api/inbox/messages/" + jo + "/reply", "POST", { from: "admin@boomapests.com.au", to: "nobody@example.com", text: "Hi" });
ok(r.__status === 400 && /refused the address nobody@example.com/.test(r.error) && row("SELECT status FROM inbox_messages WHERE id = ?", jo).status === "open", "a refused address says so; nothing marked as replied");
fake.smtp.failRcpt = null;
const savedBox = JSON.parse(row("SELECT value FROM app_settings WHERE key = 'inbox'").value);
fake.imap.users["admin@boomapests.com.au"].pass = "changed";
r = await J(admin, "/api/inbox/messages/" + jo + "/reply", "POST", { from: "admin@boomapests.com.au", to: "jo@example.com", text: "Thursday is fine." });
ok(r.__status === 400 && /didn't accept the address and password/.test(r.error), "a changed mailbox password is explained: " + r.error);
fake.imap.users["admin@boomapests.com.au"].pass = "pw-admin";
// Sent folder copy fails but the email still went
const sentFolders = fake.imap.users["admin@boomapests.com.au"].folders;
const keep = sentFolders["INBOX.Sent"]; delete sentFolders["INBOX.Sent"]; run("UPDATE inbox_state SET sent_folder = 'INBOX.Sent' WHERE mailbox = 'admin@boomapests.com.au'");
r = await J(admin, "/api/inbox/messages/" + jo + "/reply", "POST", { from: "admin@boomapests.com.au", to: "jo@example.com", text: "Thursday is fine." });
ok(r.success && !r.savedToSent && /couldn't be put in your Sent folder/.test(r.note), "if Sent can't take the copy, it's still sent and you're told");
sentFolders["INBOX.Sent"] = keep;

// ---------------- Inbox Manager agent ----------------
let team = await J(admin, "/api/agents");
ok("inbox" in team.waiting, "Inbox Manager has its own waiting count");
r = await J(admin, "/api/agents/inbox/pause", "POST", { paused: true });
ok(r.success, "Inbox Manager can be paused");
r = await inboxCron(env, bne("10:10"));
ok(!r.ran && r.why === "paused", "pausing the Inbox Manager stops the checks");
await J(admin, "/api/agents/inbox/pause", "POST", { paused: false });
await J(admin, "/api/agents/support/pause", "POST", { paused: true });
r = await inboxCron(env, bne("10:15"));
ok(!r.ran && r.why === "paused", "pausing its team lead (Customer Support) does too");
await J(admin, "/api/agents/support/pause", "POST", { paused: false });

// ---------------- presets ----------------
const std = row("SELECT id, data FROM form_presets WHERE name = 'Standard general pest'");
r = await J(tech, "/api/presets/" + std.id + "/data");
ok(r.__status === 403, "technicians can't edit presets");
r = await J(office, "/api/presets/" + std.id + "/data");
ok(r.preset.name === "Standard general pest" && r.preset.templateKey === "pest-service-report" && typeof r.preset.data === "object", "office opens a preset for editing");
const data = { ...r.preset.data, targetPests: ["Cockroaches"], targetPestsOther: "German cockroach heavy infestation", serviceDate: "2026-12-17", clientName: "Should not be kept" };
r = await J(office, "/api/presets", "POST", { name: "Standard general pest", templateKey: "pest-service-report", data, asNew: true });
ok(r.__status === 409 && /already a preset called/.test(r.error), "Save as new with the same name is refused (nothing overwritten)");
r = await J(office, "/api/presets", "POST", { name: "General Pest – German Cockroaches", templateKey: "pest-service-report", data, asNew: true });
ok(r.__status === 201 && !r.updated, "Save as a new preset: General Pest – German Cockroaches");
const gc = JSON.parse(row("SELECT data FROM form_presets WHERE id = ?", r.id).data);
ok(JSON.stringify(gc.targetPests) === '["Cockroaches"]' && gc.targetPestsOther === "German cockroach heavy infestation" && !("serviceDate" in gc) && !("clientName" in gc), "the new preset keeps the job answers, not dates or the customer: " + JSON.stringify(gc).slice(0, 300));
ok(row("SELECT data FROM form_presets WHERE id = ?", std.id).data === std.data, "the standard General Pest is unchanged");
r = await J(office, "/api/presets/" + std.id + "/data", "PUT", { data: { ...JSON.parse(std.data), targetPests: ["Ants", "Spiders"] } });
ok(r.success && JSON.stringify(JSON.parse(row("SELECT data FROM form_presets WHERE id = ?", std.id).data).targetPests) === '["Ants","Spiders"]', "Save changes updates the preset itself");
r = await J(office, "/api/presets/" + std.id + "/data", "PUT", { data: { serviceDate: "2026-01-01" } });
ok(r.__status === 400, "a preset can't be saved empty");
r = await J(office, "/api/presets/" + std.id + "/copy", "POST", {});
ok(r.__status === 201 && r.name === "Standard general pest (copy)", "Copy: " + r.name);
r = await J(office, "/api/presets/" + std.id + "/copy", "POST", {});
ok(r.name === "Standard general pest (copy 2)", "a second copy gets a new name: " + r.name);
r = await J(office, "/api/presets", "POST", { name: "Rodent baiting", templateKey: "pest-service-report", data: { targetPests: ["Rodents"] }, asNew: true });
ok(r.__status === 201, "a brand-new preset from scratch");
r = await J(office, "/api/presets", "POST", { name: "Nope", templateKey: "not-a-form", data: { a: 1 }, asNew: true });
ok(r.__status === 400, "unknown form refused");
r = await J(office, "/api/presets?template=pest-service-report");
ok(r.presets.length === 5, "five presets now for the pest form: " + r.presets.map((x) => x.name).join(", "));

console.log(`\n${pass} checks passed`);
process.exit(0);
