import { register as __reg } from "node:module"; __reg(new URL("./loader.mjs", import.meta.url).href); // update 122: cloudflare:sockets stand-in
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const stubbed = globalThis.fetch;
// HighLevel returns a contact with NO address/phone in the usual fields
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url;
  if (/leadconnectorhq\.com\/contacts\/c_x$/.test(url)) return Response.json({ contact: { id: "c_x", firstName: "Sam", lastName: "Lee", email: "sam@example.com" } });
  if (/leadconnectorhq\.com\/contacts\/c_y$/.test(url)) return Response.json({ contact: { id: "c_y", firstName: "Ana", address: "5 Kate St", city: "Shorncliffe", state: "QLD", postalCode: "4017", phoneNumber: "+61400111222" } });
  return stubbed(input, init);
};
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "z".repeat(40), GHL_API_TOKEN: "t" };
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES ('u','a@b.com','A','admin',?)").run(await hashPassword("password-123"));
const ctx = { waitUntil() {} };
let r = await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email: "a@b.com", password: "password-123" }), redirect: "manual" }), env, ctx);
const cookie = r.headers.get("Set-Cookie").split(";")[0];
const post = (b) => worker.fetch(new Request("https://t/api/submissions", { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify(b) }), env, ctx).then((x) => x.json());
let j = await post({ templateKey: "pest-service-report", ghlContactId: "c_x", contact: { name: "Sam Lee", phone: "0400 999 888", address: "9 Bay St Sandgate QLD 4017", suburb: "Sandgate" } });
console.log("fallback:", j.submission.data.siteAddress, "|", j.submission.data.clientPhone, "|", j.submission.data._suburb);
assert.equal(j.submission.data.siteAddress, "9 Bay St Sandgate QLD 4017"); assert.equal(j.submission.data.clientPhone, "0400 999 888");
j = await post({ templateKey: "pest-service-report", ghlContactId: "c_y" });
console.log("alt field names:", j.submission.data.siteAddress, "|", j.submission.data.clientPhone, "|", j.submission.data._suburb);
assert.equal(j.submission.data.siteAddress, "5 Kate St Shorncliffe QLD 4017"); assert.equal(j.submission.data.clientPhone, "+61400111222");
console.log("PREFILL TESTS PASSED");
