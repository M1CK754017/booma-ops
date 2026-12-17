// Update 63: editable message templates (Settings › Message templates).
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, ghlState } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const T = await import(ROOT + "/src/lib/templates.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.payments accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const msgs = () => outbound.filter((o) => String(o.url).endsWith("/conversations/messages")).map((o) => o.body);

// ---------- the engine ----------
assert.equal(T.fill("Your quote {quote number}[ for {quote title}] is ready", { "quote number": "Q1", "quote title": "" }), "Your quote Q1 is ready");
assert.equal(T.fill("Your quote {Quote Number}[ for {quote title}] is ready", { "quote number": "Q1", "quote title": "Termites" }), "Your quote Q1 for Termites is ready");
assert.equal(T.fill("Call [us] on {phone}", { phone: "1300" }), "Call [us] on 1300", "brackets without fill-ins stay");
let r = await T.renderMessage(env, "agreement.send", { "first name": "Jo", business: "Booma Pest Control", link: "https://x/a/1", date: "", "inspection type": "Visual", address: "1 St", price: "" },
  { button: { href: "https://x/a/1", label: "Read and sign the agreement" } });
assert.equal(r.sms, "Hi Jo, it's Booma Pest Control. Before your termite inspection, please read and sign the inspection agreement here: https://x/a/1");
assert.equal(r.subject, "Please sign your termite inspection agreement");
assert.match(r.html, /<p>Inspection: Visual<br>Property: 1 St<\/p>/); assert.doesNotMatch(r.html, /Price/);
assert.match(r.html, /<p><a href="https:\/\/x\/a\/1" style="display:inline-block;background:#159447[^>]*>Read and sign the agreement<\/a><\/p>/);
r = await T.renderMessage(env, "plan.email", { "first name": "Jo", link: "https://x/tp/1", "plan number": "TP1", stage: "", address: "1 St", "pdf note": "" });
assert.match(r.html, /<p><a href="https:\/\/x\/tp\/1">https:\/\/x\/tp\/1<\/a><\/p>/, "web addresses become links");
assert.match(r.html, /plan for 1 St is ready\. It shows/, "empty optional parts leave no double spaces");
assert.equal(T.smsParts("a".repeat(160)).parts, 1); assert.equal(T.smsParts("a".repeat(161)).parts, 2); assert.equal(T.smsParts("hi 😀").unicode, true);
assert.equal(Object.keys(T.MESSAGES).length, 20); // update 70 added Running late, 97 Third party report, 102 review request + win-back
for (const [k, m] of Object.entries(T.MESSAGES)) {
  assert.deepEqual(T.checkWording(k, { sms: m.sms ?? undefined, subject: m.subject ?? undefined, body: m.body ?? undefined }), [], k + " original wording passes its own checks");
  for (const n of [m.sms, m.subject, m.body].flatMap((x) => T.tokensIn(x))) assert.ok(m.fills.includes(n), `${k}: {${n}} listed`);
}
console.log("✓ engine: fill-ins, [optional parts], {button}, links, SMS counting; all 16 originals valid");

// ---------- settings API ----------
assert.equal((await J(tech, "/api/message-templates")).__status, 403);
let list = (await J(admin, "/api/message-templates")).templates;
assert.deepEqual([...new Set(list.map((t) => t.group))], ["Reports", "Quotes", "Invoices & payments", "Bookings", "Termite"]);
const inv0 = list.find((t) => t.key === "invoice.sent");
assert.equal(inv0.current.sms, "Hi {first name}, invoice {invoice number} from {business} for {amount} is ready. View and pay: {link}"); assert.equal(inv0.changed, false);
r = await J(admin, "/api/message-templates/invoice.sent", "PUT", { sms: "Hi {first name}, here's your invoice {invoice number} for {amount}. Pay online: {linky}" });
assert.equal(r.__status, 400); assert.match(r.error, /\{linky\} isn't a fill-in/);
r = await J(admin, "/api/message-templates/invoice.sent", "PUT", { sms: "Hi {first name}, invoice {invoice number} for {amount}." });
assert.equal(r.__status, 400); assert.match(r.error, /keep \{link\}/);
r = await J(admin, "/api/message-templates/invoice.sent", "PUT", { sms: "Hi {first name} {button} {link}" }); assert.match(r.error, /only works in the email/);
r = await J(admin, "/api/message-templates/invoice.sent", "PUT", { body: "Hi {first name}, pay soon." }); assert.match(r.error, /keep \{button\} or \{link\}/);
r = await J(admin, "/api/message-templates/invoice.sent", "PUT", { sms: "  " }); assert.match(r.error, /can't be empty/);
r = await J(admin, "/api/message-templates/payment.link", "PUT", { body: "x {link}" }); assert.match(r.error, /has no email/);
r = await J(admin, "/api/message-templates/nope", "PUT", { sms: "x" }); assert.equal(r.__status, 404);
// preview while editing
r = await J(admin, "/api/message-templates/invoice.sent/preview", "POST", { sms: "G'day {first name}! Invoice {invoice number} ({amount}) is ready – pay here {link}" });
assert.equal(r.sms, "G'day Jasmin! Invoice BPC-INV0123 ($285.00) is ready – pay here https://app.boomapests.com/r/K7QX2MPA");
assert.equal(r.smsInfo.unicode, true, "the – dash isn't a plain SMS character"); assert.equal(r.smsInfo.parts, 2, "so 70 characters per SMS"); assert.match(r.html, /View and pay invoice/); assert.deepEqual(r.problems, []);
// save
r = await J(admin, "/api/message-templates/invoice.sent", "PUT", { sms: "G'day {first name}, invoice {invoice number} for {amount} from {business}. Pay here: {link} Thanks!",
  subject: "Your invoice {invoice number}", body: "Hi {first name},\n\nYour invoice {invoice number} for **{amount}** is due {due date}.\n\n{button}" });
assert.equal(r.__status, 200); assert.equal(r.changed, true);
list = (await J(admin, "/api/message-templates")).templates;
assert.equal(list.find((t) => t.key === "invoice.sent").changed, true);
console.log("✓ settings: list by group (admin/office only); bad fill-ins, missing link, {button} in a text, empty text refused; preview + SMS count; save");

// ---------- the saved wording is what customers get ----------
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const inv = (await J(admin, "/api/invoices", "POST", { customerId: cust.id, reference: "General pest", lineItems: [{ description: "General pest control", quantity: 1, unitPrice: 285 }] })).invoice;
await J(admin, `/api/invoices/${inv.id}/send`, "POST", { method: "sms" });
assert.match(msgs().at(-1).message, /^G'day Jasmin, invoice BPC-INV\d+ for \$285\.00 from Booma Pest Control\. Pay here: https:\/\/in\.xero\.com\/xinv-1 Thanks!$/);
await J(admin, `/api/invoices/${inv.id}/send`, "POST", { method: "email" });
let m = msgs().at(-1);
assert.match(m.subject, /^Your invoice BPC-INV\d+$/); assert.match(m.html, /^<p>Hi Jasmin,<\/p><p>Your invoice BPC-INV\d+ for <strong>\$285\.00<\/strong> is due \d\d\/\d\d\/\d{4}\.<\/p><p><a href="https:\/\/in\.xero\.com\/xinv-1"[^>]*>View and pay invoice<\/a><\/p>/);
assert.match(m.html, /Kind regards/);
// the reminder still uses its own (original) wording
await J(admin, `/api/invoices/${inv.id}/send`, "POST", { method: "sms", reminder: true });
assert.match(msgs().at(-1).message, /^Hi Jasmin, a friendly reminder from Booma Pest Control: invoice BPC-INV\d+ for \$285\.00 is due \d\d\/\d\d\/\d{4}\. Pay here: https:\/\/in\.xero\.com\/xinv-1 If you've already paid/);
// reset
r = await J(admin, "/api/message-templates/invoice.sent", "DELETE");
assert.equal(r.current.sms, inv0.current.sms);
await J(admin, `/api/invoices/${inv.id}/send`, "POST", { method: "sms" });
assert.match(msgs().at(-1).message, /^Hi Jasmin, invoice BPC-INV\d+ from Booma Pest Control for \$285\.00 is ready\. View and pay: /);
// saving the original wording stores nothing
await J(admin, "/api/message-templates/quote.sent", "PUT", { sms: T.MESSAGES["quote.sent"].sms });
assert.equal((await J(admin, "/api/message-templates")).templates.find((t) => t.key === "quote.sent").changed, false);
console.log("✓ customers get the saved wording (SMS + email with button and **bold**); reset brings back the original");

// ---------- On my way and rebook ----------
await J(admin, "/api/message-templates/job.onmyway", "PUT", { sms: "Hi {first name}, {technician} from {business} here – about {minutes} min away[ ({place})]." });
assert.equal((await J(tech, "/api/message-templates/job.onmyway/text")).sms, "Hi {first name}, {technician} from {business} here – about {minutes} min away[ ({place})].", "technicians can read it for the preview");
r = await J(tech, "/api/schedule/e1/on-my-way", "POST", { contactId: "c_jasmin", minutes: 20 });
assert.equal(r.message, "Hi Jasmin, Sam from Booma Pest Control here – about 20 min away."); assert.equal(msgs().at(-1).message, r.message);
await J(admin, "/api/message-templates/job.onmyway", "PUT", { sms: "Hi {first name} – {time}" });
assert.equal((await J(admin, "/api/message-templates/job.onmyway", "PUT", { sms: "Hi {first name} – {time}" })).__status, 400, "minutes must stay");
await J(admin, "/api/message-templates/job.onmyway", "DELETE");
r = await J(tech, "/api/schedule/e1/on-my-way", "POST", { contactId: "c_jasmin", minutes: 15 });
assert.match(r.message, /^Hi Jasmin, it's Sam from Booma Pest Control\. I'm on my way and should be there in about 15 minutes \(around \d{1,2}:\d\d[ap]m\)\.$/, "original, without the site part");
await J(admin, `/api/customers/${cust.id}/rebook`, "POST", { type: "sms", nextDue: "2026-01-05" });
assert.equal(msgs().at(-1).message, "Hi Jasmin, your next pest service with Booma Pest Control is overdue (due 05/01/2026). Reply to this message or call us on 1300 004 017 to book a time that suits.");
await J(admin, `/api/customers/${cust.id}/rebook`, "POST", { type: "email", nextDue: "2099-01-05" });
m = msgs().at(-1); assert.equal(m.subject, "Time for your next pest service");
assert.match(m.html, /^<p>Hi Jasmin,<\/p><p>Your next pest service with Booma Pest Control is coming up \(due 05\/01\/2099\)\. Reply to this email/);
console.log("✓ On my way (customer, edited + original; preview text for technicians) and rebook (SMS + email) use the templates");

// ---------- send me a test ----------
const before = msgs().length;
r = await J(admin, "/api/message-templates/quote.sent/test", "POST", { channel: "sms" });
assert.equal(r.__status, 200);
m = msgs().at(-1); assert.equal(msgs().length, before + 1);
assert.match(m.message, /^TEST – Hi Jasmin, your quote BPC-Q0042 from Booma Pest Control is ready\./); assert.equal(m.contactId, "c_staff_admin");
r = await J(admin, "/api/message-templates/quote.sent/test", "POST", { channel: "email" });
m = msgs().at(-1); assert.match(m.subject, /^TEST – Quote BPC-Q0042 from Booma Pest Control$/); assert.match(m.html, /Test of the "Quote sent" email/); assert.match(m.html, /for Termite management system/);
assert.equal((await J(admin, "/api/message-templates/agreement.signed/test", "POST", { channel: "sms" })).__status, 400, "no text message for that one");
console.log("✓ Send me a test: sample details, to your own staff contact, marked TEST");

const js = await (await worker.fetch(new Request("https://t/forms/app.js", { headers: { Cookie: admin } }), env, ctx)).text();
assert.match(js, /\["messages", "Message templates"\]/); assert.match(js, /function settingsMessages/);
console.log("\nAll update 63 checks passed.");
