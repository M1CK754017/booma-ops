// Update 47: conversation history from HighLevel on the customer page.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, ghlState } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", BUSINESS_NAME: "Booma Pest Control" };
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES ('u_tech','tech@b.com','Sam','technician',?)").run(await hashPassword("password-123"));
const ctx = { waitUntil() {} };
const c = (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email: "tech@b.com", password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const J = async (path, method = "GET", body) => { const r = await worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx); const j = await r.json(); j.__status = r.status; return j; };
const cust = (await J("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;

let r = await J(`/api/customers/${cust.id}/conversation`);
assert.equal(r.__status, 200);
assert.deepEqual(r.messages.map((m) => m.id), ["m5", "m4", "m2", "m1"], "newest first, activity entries left out");
const [sms, email, call, failed] = r.messages;
assert.deepEqual([sms.kind, sms.direction, sms.text], ["sms", "in", "Great, see you then. The dog will be inside."]);
assert.deepEqual([email.kind, email.direction, email.subject, email.emailId, email.text], ["email", "out", "Your quote Q-0012", "em_1", "Hi Jasmin,\nYour quote is attached."]);
assert.deepEqual(email.attachments, ["https://files.example.com/q.pdf"]);
assert.deepEqual([call.kind, call.callMinutes, call.status], ["call", 2, "completed"]);
assert.equal(failed.status, "failed");
console.log("✓ SMS, emails and calls from HighLevel, newest first; activity entries hidden; HTML emails as text");

r = await J(`/api/customers/${cust.id}/conversation?limit=5`);
ghlState.convMessages = Array.from({ length: 12 }, (_, i) => ({ id: "x" + i, messageType: "TYPE_SMS", direction: "outbound", body: "msg " + i, dateAdded: new Date(Date.UTC(2026, 10, 20, 12 - i)).toISOString() }));
r = await J(`/api/customers/${cust.id}/conversation?limit=5`);
assert.equal(r.messages.length, 5); assert.deepEqual(r.next, { conversation: "conv_j", before: "x4" });
r = await J(`/api/customers/${cust.id}/conversation?limit=5&conversation=conv_j&before=x4`);
assert.deepEqual(r.messages.map((m) => m.id), ["x5", "x6", "x7", "x8", "x9"]);
ghlState.convMessages = null;
console.log("✓ older messages page by page");

r = await J(`/api/customers/${cust.id}/conversation/email/em_1`);
assert.equal(r.email.subject, "Your quote Q-0012"); assert.equal(r.email.text, "Hi Jasmin,\nYour quote is attached.\nKind regards,\nMichael");
assert.equal((await J(`/api/customers/${cust.id}/conversation/email/nope`)).__status, 404);
console.log("✓ whole email on request");

ghlState.convFail = true;
r = await J(`/api/customers/${cust.id}/conversation`);
assert.equal(r.__status, 200); assert.equal(r.permission, false); assert.match(r.note, /View Conversations/);
ghlState.convFail = false;
console.log("✓ missing HighLevel permission explained instead of an error");

env.DB.raw.prepare("INSERT INTO customers (id, ghl_contact_id, name) VALUES ('cus_other', 'c_other', 'Other')").run();
r = await J(`/api/customers/cus_other/conversation`); assert.deepEqual(r.messages, []);
assert.equal((await J(`/api/customers/nope/conversation`)).__status, 404);
console.log("\nALL UPDATE 47 TESTS PASSED");
