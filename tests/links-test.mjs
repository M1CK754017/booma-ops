import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const { createPublicToken } = await import(new URL("../src/routes/forms.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "z".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017" };
const pw = await hashPassword("password-123");
for (const [id, email, role] of [["u", "a@b.com", "admin"], ["t2", "t2@b.com", "technician"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, "Michael Johnson", role, pw);
const ctx = { waitUntil() {} };
const login = async (e) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email: e, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const cookie = await login("a@b.com"), other = await login("t2@b.com");
const call = async (path, method = "GET", body, c = cookie) => worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx);
const pub = (path, ip = "1.1.1.1") => worker.fetch(new Request("https://t" + path, { headers: { "CF-Connecting-IP": ip } }), env, ctx);

// a submitted report
let j = await (await call("/api/submissions", "POST", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general" })).json();
const sub = j.submission;
j = await (await call(`/api/submissions/${sub.id}/submit`, "POST", { data: { ...sub.data, finishTime: "11:00", windDirection: "N", windSpeed: 5, temperature: 25 } })).json();
const url = j.publicUrl;
assert.match(url, /^https:\/\/t\/r\/[2-9A-HJ-NP-Z]{8}$/, url);
const code = url.split("/r/")[1];
console.log("✓ report link is short:", url, `(${url.length} characters)`);
let r = await pub("/r/" + code); assert.equal(r.status, 200); const page = await r.text(); assert.match(page, /Download PDF/); assert.match(page, new RegExp(`/r/${code}/a/|/r/${code}/pdf`));
r = await pub("/r/" + code + "/pdf/PSR-000001.pdf"); assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), "application/pdf");
j = await (await call(`/api/submissions/${sub.id}/link`)).json(); assert.equal(j.link, url); assert.equal(j.opens, 1);
console.log("✓ short link opens the report and the PDF (with a file name); opens counted:", j.opens);

// sending reuses the same code, email attaches the PDF
r = await call(`/api/submissions/${sub.id}/send`, "POST", { method: "email" }); assert.equal(r.status, 200, await r.clone().text());
const em = outbound.filter((o) => o.url.endsWith("/conversations/messages")).pop().body;
assert.deepEqual(em.attachments, [`${url}/pdf/${encodeURIComponent("PSR-000001")}`].map((u) => u.replace(/PSR-000001$/, em.attachments[0].split("/").pop())));
assert.match(em.attachments[0], new RegExp(`/r/${code}/pdf/.+\\.pdf$`)); assert.match(em.html, /PDF copy is attached/); assert.ok(em.html.includes(url));
r = await call(`/api/submissions/${sub.id}/send`, "POST", { method: "sms" });
const sms = outbound.filter((o) => o.url.endsWith("/conversations/messages")).pop().body.message; assert.ok(sms.includes(url), sms);
console.log("✓ email attaches", em.attachments[0].split("/").pop(), "and links", url, "· SMS:", sms.length, "characters");

// old long links still work
const longTok = await createPublicToken(env, sub.id);
assert.equal((await pub("/r/" + longTok)).status, 200);
console.log("✓ older long links keep working (", longTok.length, "characters )");

// turn off: short and long both stop; next send makes a new code
assert.equal((await call(`/api/submissions/${sub.id}/link/revoke`, "POST", {}, other)).status, 403);
assert.equal((await call(`/api/submissions/${sub.id}/link/revoke`, "POST")).status, 200);
assert.equal((await pub("/r/" + code)).status, 404); assert.equal((await pub("/r/" + longTok)).status, 404);
assert.equal((await pub("/r/" + code + "/pdf")).status, 404);
j = await (await call(`/api/submissions/${sub.id}/link`)).json(); assert.equal(j.link, null);
await call(`/api/submissions/${sub.id}/send`, "POST", { method: "sms" });
const sms2 = outbound.filter((o) => o.url.endsWith("/conversations/messages")).pop().body.message;
const code2 = sms2.match(/\/r\/([2-9A-HJ-NP-Z]{8})/)[1]; assert.notEqual(code2, code); assert.equal((await pub("/r/" + code2)).status, 200);
const newLong = await createPublicToken(env, sub.id); assert.equal((await pub("/r/" + newLong)).status, 200);
console.log("✓ turn off link: old short and long links stop; sending again makes a new one", code2);

// guessing is blocked
let last;
for (let i = 0; i < 31; i++) last = await pub("/r/ZZZZZZZ" + "23456789ABCDEFGH"[i % 16], "9.9.9.9");
assert.equal(last.status, 429);
assert.equal((await pub("/r/" + code2, "9.9.9.9")).status, 429, "blocked visitor can't open even a real link this hour");
assert.equal((await pub("/r/" + code2, "8.8.8.8")).status, 200, "other visitors fine");
console.log("✓ 30 wrong codes in an hour blocks that visitor only");

// quotes use short links too
const cust = (await (await call("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).json()).customer;
const q = (await (await call("/api/quotes", "POST", { customerId: cust.id, title: "Rodent proofing", options: [{ lineItems: [{ description: "Seal", quantity: 1, unitPrice: 500 }] }] })).json()).quote;
j = await (await call(`/api/quotes/${q.id}/send`, "POST", { method: "link" })).json();
assert.match(j.link, /^https:\/\/t\/q\/[2-9A-HJ-NP-Z]{8}$/);
r = await pub(j.link.replace("https://t", "")); assert.equal(r.status, 200); assert.match(await r.text(), /Accept quote/);
const acc = await worker.fetch(new Request(j.link + "/accept", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "1.1.1.1" }, body: "option=0&name=Jas" }), env, ctx);
assert.equal(acc.status, 303); assert.equal(env.DB.raw.prepare("SELECT status FROM quotes WHERE id = ?").get(q.id).status, "accepted");
console.log("✓ quote link is short too:", j.link, "and accepting through it works");

// own domain when set
env.PUBLIC_BASE_URL = "https://app.boomapests.com.au";
j = await (await call(`/api/submissions/${sub.id}/link`)).json(); assert.equal(j.link, "https://app.boomapests.com.au/r/" + code2);
console.log("✓ with PUBLIC_BASE_URL set, links use", j.link);
console.log("LINK TESTS PASSED");
