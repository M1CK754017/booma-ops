// Update 118: invoice tracking – Booma's invoice page link in invoice messages, every send logged with delivery status,
// customer opens recorded (script beacon; not staff, not Stripe returns), Home and list filters, Xero marked sent.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound, xeroState, ghlState } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const { checkSendStatuses, mapStatus, deviceFrom } = await import(new URL("../src/lib/invoicetrack.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a", XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", PUBLIC_BASE_URL: "https://app.boomapests.com", STRIPE_SECRET_KEY: "rk_test_booma", STRIPE_WEBHOOK_SECRET: "whsec_test123" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_office", "office@b.com", "office", "Olivia Office"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.payments accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (c, path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const pub = (path, init = {}) => worker.fetch(new Request("https://t" + path, { redirect: "manual", ...init }), env, ctx);
const admin = await login("admin@b.com"), office = await login("office@b.com"), tech = await login("tech@b.com");
const lastMsg = () => outbound.filter((o) => String(o.url).endsWith("/conversations/messages")).pop().body;
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const newInv = async (price) => (await J(admin, "/api/invoices", "POST", { customerId: cust.id, reference: "General pest", lineItems: [{ description: "General pest control", quantity: 1, unitPrice: price }] })).invoice;
const row = (sql, ...a) => env.DB.raw.prepare(sql).get(...a);
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

// ---- unit bits
assert.deepEqual(["Delivered", "undelivered", "bounced", "pending", "READ", "weird", ""].map(mapStatus), ["delivered", "failed", "failed", "sent", "read", null, null]);
assert.deepEqual([IPHONE, "Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile", "Mozilla/5.0 (Windows NT 10.0)", "curl/8"].map(deviceFrom), ["iPhone", "Android phone", "Windows computer", "Other device"]);
console.log("✓ HighLevel statuses and devices are read sensibly");

// ---- first send by SMS: Booma's invoice page link, logged, Xero ticked "Sent"
const inv = await newInv(229);
let r = await J(office, `/api/invoices/${inv.id}/send`, "POST", { method: "sms" });
assert.equal(r.__status, 200, JSON.stringify(r));
const sms = lastMsg();
const code = (sms.message.match(/https:\/\/app\.boomapests\.com\/p\/([2-9A-HJ-NP-Z]{8})/) || [])[1];
assert.ok(code, "the SMS carries Booma's invoice page: " + sms.message);
assert.ok(!/in\.xero\.com/.test(sms.message), "no Xero link in the SMS");
assert.ok(!(sms.attachments || []).length, "nothing attached to a text");
let s1 = row("SELECT * FROM invoice_sends WHERE invoice_id = ?", inv.id);
assert.deepEqual([s1.kind, s1.method, s1.link_kind, s1.status, s1.sent_by], ["invoice", "sms", "booma", "sent", "u_office"]);
assert.ok(s1.ghl_message_id);
assert.ok((xeroState.markedSent || []).includes(inv.xero_invoice_id), "invoice ticked Sent in Xero");
assert.ok(row("SELECT xero_marked_sent_at FROM invoices WHERE id = ?", inv.id).xero_marked_sent_at);
console.log("✓ invoice SMS links to Booma's invoice page; the send is logged (office, SMS, HighLevel id) and the invoice is ticked Sent in Xero");

// ---- email: same link in the button; Xero isn't asked to tick Sent twice
const markedBefore = (xeroState.markedSent || []).length;
r = await J(admin, `/api/invoices/${inv.id}/send`, "POST", { method: "email" });
assert.equal(r.__status, 200);
const em = lastMsg();
assert.ok(em.html.includes("/p/" + code), "the email button goes to the same invoice page");
assert.equal((em.attachments || []).length, 1, "the email has one attachment");
assert.ok(new RegExp("/p/" + code + "/invoice/[A-Za-z0-9-]+\\.pdf$").test(em.attachments[0]), "the attachment is Xero's PDF through the invoice page: " + em.attachments[0]);
const pdfRes = await pub(new URL(em.attachments[0]).pathname);
assert.equal(pdfRes.status, 200); assert.match(pdfRes.headers.get("content-type") || "", /pdf/);
assert.equal((xeroState.markedSent || []).length, markedBefore, "Sent is ticked in Xero only once");
console.log("✓ invoice email uses the same tracked page; Xero isn't updated a second time");

// ---- delivery status from HighLevel when the invoice is opened in Booma
r = await J(admin, `/api/invoices/${inv.id}/tracking`);
assert.equal(r.__status, 200);
assert.deepEqual(r.sends.map((x) => [x.kind, x.method, x.status]), [["invoice", "email", "delivered"], ["invoice", "sms", "delivered"]]);
assert.equal(r.summary.last_send_status, "delivered");
assert.equal((await J(tech, `/api/invoices/${inv.id}/tracking`)).__status, 403, "technicians don't see tracking");
console.log("✓ tracking shows both messages delivered (HighLevel checked on opening the invoice); technicians can't see it");

// ---- the customer opens the page: beacon counted once a minute; staff, Stripe returns and robots don't count
let page = await (await pub("/p/" + code, { headers: { "User-Agent": IPHONE } })).text();
assert.ok(page.includes(`/p/${code}/seen`), "page carries the opened signal");
assert.ok(page.includes(`/p/${code}/invoice/`) && page.includes("Download your tax invoice (PDF)"), "PDF link on the page");
assert.equal(row("SELECT view_count FROM invoices WHERE id = ?", inv.id).view_count, 0, "loading the page alone (a link preview robot) doesn't count");
assert.equal((await pub(`/p/${code}/seen`, { method: "POST", headers: { "User-Agent": IPHONE } })).status, 204);
assert.equal((await pub(`/p/${code}/seen`, { method: "POST", headers: { "User-Agent": IPHONE } })).status, 204);
let iv = row("SELECT view_count, first_viewed_at FROM invoices WHERE id = ?", inv.id);
assert.equal(iv.view_count, 1, "two signals within a minute = one open"); assert.ok(iv.first_viewed_at);
assert.equal(row("SELECT device FROM invoice_views WHERE invoice_id = ? AND kind = 'page'", inv.id).device, "iPhone");
const staffPage = await (await pub("/p/" + code, { headers: { Cookie: admin } })).text();
assert.ok(!staffPage.includes("/seen"), "staff signed in on this device aren't counted");
const cancelled = await (await pub("/p/" + code + "?m=cancelled")).text();
assert.ok(!cancelled.includes("/seen") && cancelled.includes("Payment cancelled"), "coming back from Stripe isn't a new open");
assert.equal((await pub("/p/ZZZZZZZZ/seen", { method: "POST" })).status, 404);
console.log("✓ customer opening counted once (iPhone); robots, staff and Stripe returns aren't counted; bad codes refused");

// ---- starting to pay is recorded
r = await pub(`/p/${code}/checkout`, { method: "POST", headers: { "User-Agent": IPHONE } });
assert.equal(r.status, 303);
assert.ok(row("SELECT 1 AS y FROM invoice_views WHERE invoice_id = ? AND kind = 'checkout'", inv.id));
r = await J(admin, `/api/invoices/${inv.id}/tracking`);
assert.deepEqual(r.views.map((v) => v.kind).sort(), ["checkout", "page"]);
console.log("✓ \"started paying by card\" appears in tracking");

// ---- a reminder that doesn't get through → Home + Not delivered filter
env.DB.raw.prepare("UPDATE invoices SET due_date = '2026-01-01' WHERE id = ?").run(inv.id);
r = await J(admin, `/api/invoices/${inv.id}/send`, "POST", { method: "sms", reminder: true });
assert.equal(r.__status, 200, JSON.stringify(r));
const rem = row("SELECT * FROM invoice_sends WHERE invoice_id = ? AND kind = 'reminder'", inv.id);
ghlState.msgStatus = { [rem.ghl_message_id]: "undelivered" };
let res = await checkSendStatuses(env, {});
assert.equal(res.changed >= 1, true);
assert.equal(row("SELECT status FROM invoice_sends WHERE id = ?", rem.id).status, "failed");
assert.equal(row("SELECT last_send_status FROM invoices WHERE id = ?", inv.id).last_send_status, "failed");
let home = await J(admin, "/api/home");
assert.equal(home.attention.invoicesUndelivered, 1);
assert.deepEqual((await J(admin, "/api/invoices?status=undelivered")).invoices.map((i) => i.id), [inv.id]);
res = await checkSendStatuses(env, {});
assert.equal(res.checked, 0, "finished messages aren't asked about again");
console.log("✓ an undelivered reminder (hourly check) shows on Home and under Not delivered; it isn't checked again");

// ---- sent 3+ days ago and never opened → Home + Not opened filter (with Remind)
const inv2 = await newInv(169);
r = await J(admin, `/api/invoices/${inv2.id}/send`, "POST", { method: "sms" });
assert.equal(r.__status, 200);
home = await J(admin, "/api/home");
assert.equal(home.attention.invoicesNotViewed, 0, "not yet: sent today");
env.DB.raw.prepare("UPDATE invoices SET sent_at = ? WHERE id = ?").run(new Date(Date.now() - 4 * 864e5).toISOString(), inv2.id);
home = await J(admin, "/api/home");
assert.equal(home.attention.invoicesNotViewed, 1);
assert.deepEqual((await J(admin, "/api/invoices?status=unviewed")).invoices.map((i) => i.id), [inv2.id], "the opened invoice isn't listed");
const listed = (await J(admin, "/api/invoices?status=all")).invoices.find((i) => i.id === inv.id);
assert.deepEqual([listed.view_count, listed.last_send_status], [1, "failed"], "list rows carry the tracking summary");
console.log("✓ invoices sent 3+ days ago and never opened show on Home and under Not opened");

// ---- HighLevel refuses the message: logged as Not sent, the error shown
ghlState.sendFail = true;
r = await J(admin, `/api/invoices/${inv2.id}/send`, "POST", { method: "email" });
assert.notEqual(r.__status, 200);
ghlState.sendFail = false;
const ns = row("SELECT * FROM invoice_sends WHERE invoice_id = ? ORDER BY sent_at DESC, rowid DESC LIMIT 1", inv2.id);
assert.deepEqual([ns.status, ns.method], ["not_sent", "email"]); assert.ok(ns.error);
assert.equal(row("SELECT last_send_status FROM invoices WHERE id = ?", inv2.id).last_send_status, "not_sent");
console.log("✓ a message HighLevel refuses is logged as Not sent, with the reason");

// ---- Take payment › Text pay link is logged too
r = await J(tech, `/api/invoices/${inv2.id}/pay-link`, "POST", { send: "sms" });
assert.equal(r.__status, 200);
assert.ok(row("SELECT 1 AS y FROM invoice_sends WHERE invoice_id = ? AND kind = 'pay_link' AND sent_by = 'u_tech'", inv2.id));
console.log("✓ texting the pay link is logged");

// ---- card payments not set up: falls back to Xero's online invoice, marked as a Xero link
delete env.STRIPE_SECRET_KEY;
const inv3 = await newInv(99);
r = await J(admin, `/api/invoices/${inv3.id}/send`, "POST", { method: "sms" });
assert.equal(r.__status, 200);
assert.match(lastMsg().message, /https:\/\/in\.xero\.com\//);
assert.equal(row("SELECT link_kind FROM invoice_sends WHERE invoice_id = ?", inv3.id).link_kind, "xero");
env.STRIPE_SECRET_KEY = "rk_test_booma";
console.log("✓ without Stripe, invoices still go out with Xero's link (tracked as a Xero link)");

// ---- the hourly run includes the status check and doesn't fail
await worker.scheduled({ scheduledTime: Date.now() }, env, { waitUntil: (p) => p });
console.log("✓ hourly run includes the delivery check");
console.log("u118: all checks passed");
