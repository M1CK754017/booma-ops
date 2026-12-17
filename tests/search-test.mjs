import { register as __reg } from "node:module"; __reg(new URL("./loader.mjs", import.meta.url).href); // update 122: cloudflare:sockets stand-in
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets } from "./shims.mjs";
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l" };
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES ('u','a@b.com','A','admin',?)").run(await hashPassword("password-123"));
const all = Array.from({ length: 250 }, (_, i) => ({ id: "c" + i, firstName: "Customer", lastName: "Number" + i, phone: "+614000" + String(10000 + i), email: `c${i}@x.com` }));
all[180] = { id: "c_me", firstName: "Michael", lastName: "Johnson", phone: "+61432439997", email: "mj@example.com", address: "75 Finnie Road", city: "DEAGON", state: "QLD", postalCode: "4017" };
let supportsQuery = true, calls = [];
globalThis.fetch = async (url, init = {}) => {
  const b = JSON.parse(init.body); calls.push(b);
  if (b.query !== undefined) {
    if (!supportsQuery) return Response.json({ message: "property query should not exist" }, { status: 422 });
    const t = b.query.toLowerCase();
    return Response.json({ contacts: all.filter((c) => (c.firstName + " " + c.lastName).toLowerCase().includes(t) || c.phone.includes(t) || c.email.includes(t)).slice(0, 100) });
  }
  return Response.json({ contacts: all.slice((b.page - 1) * 100, b.page * 100) });
};
const ctx = { waitUntil() {} };
const cookie = (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email: "a@b.com", password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const search = async (q) => (await (await worker.fetch(new Request("https://t/api/customers/search?q=" + encodeURIComponent(q), { headers: { Cookie: cookie } }), env, ctx)).json()).contacts;
for (const mode of [true, false]) {
  supportsQuery = mode;
  for (const q of ["michael", "Johnson", "0432 439 997", "0432439997", "+61432439997", "mj@example"]) {
    calls = [];
    const r = await search(q);
    assert.equal(r[0]?.id, "c_me", `${mode ? "query" : "paging"} mode: "${q}" -> ${JSON.stringify(r.slice(0, 2))}`);
    assert.match(r[0].address, /75 Finnie Road/);
  }
  assert.equal((await search("zzzz")).length, 0);
  console.log("✓", mode ? "HighLevel search" : "fallback (page through list)", "finds contact #181 of 250 by name, phone (0432… and +61…) and email;", calls.length, "request(s)");
}
console.log("SEARCH TESTS PASSED");
