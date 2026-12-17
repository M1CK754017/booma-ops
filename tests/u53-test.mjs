// Update 53: label rates, product calculator, termite plans as quote options.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const P = await import(ROOT + "/public/forms/plan-draw.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  XERO_CLIENT_ID: "c", XERO_CLIENT_SECRET: "s", BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", BUSINESS_EMAIL: "info@boomapests.com.au" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"]]) env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
env.DB.raw.prepare("INSERT OR REPLACE INTO xero_connection (id, tenant_id, tenant_name, access_token, refresh_token, expires_at, scopes) VALUES (1,'tenant-1','Booma','a','r','2999-01-01T00:00:00Z','offline_access accounting.invoices accounting.settings.read')").run();
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const call = async (c, path, method = "GET", body) => worker.fetch(new Request("https://t" + path, { method, redirect: "manual", headers: { Cookie: c, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, ctx);
const J = async (c, path, method, body) => { const r = await call(c, path, method, body); const j = await r.json().catch(() => ({})); j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com");
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.051, `${msg}: ${a} vs ${b}`);

// ---- rates are tidied: junk dropped, nothing invented
const cr = P.cleanRates({ mixMl: "600", use: { trench: { v: "15", per: "m100" }, rod: { v: "-3" }, pier: { v: 2, per: "hole" } }, packSize: "1", packUnit: "L", packCost: "abc", sell: { trench: "32.5", bogus: 4 }, source: " Label 28/11 " });
assert.deepEqual(cr, { mixMl: 600, use: { trench: { v: 15, per: "m100" } }, packSize: 1, packUnit: "L", sell: { trench: 32.5 }, source: "Label 28/11" });
assert.deepEqual(P.cleanRates(undefined), { use: {}, sell: {} });
console.log("✓ rates cleaned (bad numbers and per-hole pier rates dropped)");

// ---- a plan: 10 × 8 m slab; W1 & W3 trench 300 mm deep (Termidor), W2 drill @ 200 mm (Termidor), W4 HomeGuard barrier, 4 brick piers Biflex, retic + fill points, collars, stations
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const plan = await J(tech, "/api/plans", "POST", { customerId: cust.id });
const pdata = { chains: [{ id: "c1", closed: true, pts: [{ x: 0, y: 8 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }] }],
  treats: [
    { id: "a", chain: "c1", seg: 0, side: "ext", method: "trench", product: "tp_termidor", depth: 300 },
    { id: "b", chain: "c1", seg: 1, side: "ext", method: "drill", product: "tp_termidor", spacing: 200 },
    { id: "c", chain: "c1", seg: 2, side: "ext", method: "trench", product: "tp_termidor", depth: 300 },
    { id: "d", chain: "c1", seg: 3, side: "ext", method: "physical", product: "tp_homeguard" },
    { id: "e", chain: "c1", seg: 1, side: "ext", method: "retic", product: "tp_termx", loop: 1 }],
  piers: [0, 1, 2, 3].map((i) => ({ id: "p" + i, x: 2 + i * 2, y: 4, label: "P" + (i + 1), type: "square", w: 230, h: 230, product: "tp_biflex" })),
  marks: [{ id: "f1", kind: "fill", x: -1, y: -1, label: "FP1", loop: 1, litres: 25 }, { id: "f2", kind: "fill", x: 11, y: -1, label: "FP2", loop: 1, litres: 20 },
    { id: "x1", kind: "pen", x: 5, y: 8, label: "X1", treat: "collar", product: "tp_homeguard", dia: 100, count: 3 },
    { id: "s1", kind: "station", x: 12, y: 4, label: "S1" }], areas: [] };
assert.equal((await J(tech, "/api/plans/" + plan.id, "PUT", { data: pdata, rev: 1 })).__status, 200);

// nothing set yet: every product says what's missing, nothing is made up
let prods = (await J(tech, "/api/termite-products")).products;
let c = P.calculate(pdata, prods);
const td0 = c.products.find((x) => x.id === "tp_termidor");
assert.equal(td0.mixedL, 0); assert.equal(td0.concentrateMl, undefined);
assert.ok(td0.missing.some((m) => /Trench & treat/.test(m)) && td0.missing.some((m) => /Drill & inject/.test(m)), td0.missing.join(" | "));
assert.equal(c.cost, 0); assert.ok(c.missing.length >= 4);
console.log("✓ no label rates → nothing guessed, each missing rate named");

// technicians can't change rates; office can
const td = prods.find((p) => p.id === "tp_termidor");
assert.equal((await J(tech, "/api/termite-products/tp_termidor", "PUT", { ...td, rates: { mixMl: 1 } })).__status, 403);
const put = (p, rates) => J(admin, "/api/termite-products/" + p.id, "PUT", { ...p, rates });
assert.equal((await put(td, { mixMl: 600, use: { trench: { v: 5, per: "m100" }, drill: { v: 1.5, per: "hole" } }, packSize: 1, packUnit: "L", packCost: 300, sell: { trench: 45, drill: 60 }, source: "TEST rates only" })).__status, 200);
const bf = prods.find((p) => p.id === "tp_biflex"), hg = prods.find((p) => p.id === "tp_homeguard"), tx = prods.find((p) => p.id === "tp_termx");
await put(bf, { mixMl: 200, use: { pier: { v: 10, per: "m" } }, packSize: 500, packUnit: "mL", packCost: 50 });
await put(hg, { packSize: 30, packCost: 900, waste: 10, collarCost: 12, sell: { physical: 85, collar: 35 } });
await put(tx, { packSize: 50, packCost: 400, fillCost: 30, sell: { retic: 70, fill: 90 } });
// a PUT without rates (older screens) keeps them
await J(admin, "/api/termite-products/tp_termx", "PUT", { name: tx.name, code: tx.code, kind: tx.kind, colour: tx.colour, pattern: tx.pattern, active: true, sort: tx.sort, label: tx.label });
prods = (await J(tech, "/api/termite-products")).products;
assert.equal(prods.find((p) => p.id === "tp_termx").rates.packSize, 50, "rates kept when not sent");
assert.equal(prods.find((p) => p.id === "tp_termidor").rates.source, "TEST rates only");
console.log("✓ office saves label rates; technicians can't; omitted rates are kept");

c = P.calculate(pdata, prods);
const T = c.products.find((x) => x.id === "tp_termidor");
// W1 8 m + W3 8 m trench at 5 L/m per 100 mm × 300 mm = 15 L/m → 240 L; W2 10 m drill @200 = 50 holes × 1.5 = 75 L
near(T.mixedL, 315, "Termidor mixed litres");
assert.equal(T.concentrateMl, 1890); assert.equal(T.packText, "2 × 1 L"); near(T.cost, 567, "Termidor cost = 1.89 L × $300");
assert.equal(T.per10, 60); assert.deepEqual(T.missing, []);
const B = c.products.find((x) => x.id === "tp_biflex");
near(B.mixedL, 36.8, "Biflex piers: 4 × 0.92 m × 10 L"); assert.equal(B.concentrateMl, 74); assert.equal(B.packText, "1 × 500 mL");
const H = c.products.find((x) => x.id === "tp_homeguard");
assert.equal(H.orderMetres, 11); assert.equal(H.packText, "1 × 30 m"); near(H.cost, 936, "HomeGuard roll + 3 collars");
const X = c.products.find((x) => x.id === "tp_termx");
assert.equal(X.fills, 2); assert.equal(X.chargeL, 45); near(X.cost, 460, "TermX roll + 2 fill points");
assert.equal(c.costComplete, true); near(c.cost, 567 + 7.4 + 936 + 460, "total cost");
// a trench with no depth when the rate is per 100 mm depth → named, left out
const noDepth = JSON.parse(JSON.stringify(pdata)); noDepth.treats[0].depth = null;
const T2 = P.calculate(noDepth, prods).products.find((x) => x.id === "tp_termidor");
assert.ok(T2.missing.some((m) => /W1.*depth/.test(m)), T2.missing.join("|")); near(T2.mixedL, 195, "W1 left out");
console.log("✓ calculator: mixed litres, concentrate, containers, rolls with offcuts, collars, fill points, cost");

// ---- quote items from the plan
const items = P.quoteItems(pdata, prods);
const it = (re) => items.find((l) => re.test(l.description));
assert.equal(it(/Termidor HE – trench & treat/).quantity, 16); assert.equal(it(/Termidor HE – trench & treat/).unitPrice, 45);
assert.equal(it(/Termidor HE – drill & inject/).quantity, 10);
assert.equal(it(/HomeGuard – physical barrier/).unitPrice, 85); assert.equal(it(/HomeGuard collars/).quantity, 3);
assert.equal(it(/Biflex – subfloor piers \(4\)/).unitPrice, "", "no sell price → blank, never guessed");
assert.equal(it(/fill points/).quantity, 2); assert.equal(it(/fill points/).unitPrice, 90);
console.log("✓ quote items: one per product and method, priced from Settings, blank when no price");

// ---- quote option with a plan
env.DB.raw.prepare("INSERT INTO customers (id, name, ghl_contact_id) VALUES ('cus_other', 'Someone Else', 'c_else')").run();
const other = { id: "cus_other" };
const otherPlan = await J(admin, "/api/plans", "POST", { customerId: other.id });
let r = await J(admin, "/api/quotes", "POST", { customerId: cust.id, title: "Termite barrier", options: [{ name: "A", planId: otherPlan.id, lineItems: [] }] });
assert.equal(r.__status, 400, "another customer's plan refused");
assert.equal((await J(admin, "/api/quotes?customer=" + cust.id)).quotes.length, 0, "refused quote not left behind");
const variant = await J(tech, "/api/plans/" + plan.id + "/copy", "POST", { variant: true });
assert.equal(variant.__status, 201);
assert.equal((await J(tech, "/api/plans/" + plan.id)).plan.status, "draft", "copy for another option leaves the original as it is");
r = await J(admin, "/api/quotes", "POST", { customerId: cust.id, title: "Termite barrier", options: [
  { name: "Chemical + barrier", planId: plan.id, lineItems: items.map((l) => ({ ...l, unitPrice: l.unitPrice === "" ? 20 : l.unitPrice })) },
  { name: "Chemical only", planId: variant.id, lineItems: [{ description: "Termidor perimeter", quantity: 36, unitPrice: 45 }] }] });
assert.equal(r.__status, 201);
const quote = r.quote;
assert.equal(quote.options[0].planId, plan.id);
assert.equal((await J(tech, "/api/plans/" + plan.id)).plan.quoteId, quote.id, "plan linked to the quote");
let g = await J(admin, "/api/quotes/" + quote.id);
assert.deepEqual(g.plans.map((x) => x.id).sort(), [plan.id, variant.id].sort());
// junk plan ids are dropped
r = await J(admin, "/api/quotes/" + quote.id, "PUT", { ...g.quote, title: "Termite barrier", options: [...g.quote.options.map((o) => ({ name: o.name, planId: o.planId, lineItems: o.lineItems })), { name: "C", planId: "../etc", lineItems: [{ description: "x", quantity: 1, unitPrice: 1 }] }] });
assert.equal(r.__status, 200); assert.equal(r.quote.options[2].planId, undefined);
r = await J(admin, "/api/quotes/" + quote.id, "PUT", { title: "Termite barrier", options: g.quote.options.map((o) => ({ name: o.name, planId: o.planId, lineItems: o.lineItems })) });

// customer's page shows the drawing + legend with each option
const sent = await J(admin, "/api/quotes/" + quote.id + "/send", "POST", { method: "link" });
assert.equal(sent.__status, 200);
const page = await (await worker.fetch(new Request(sent.link.replace("https://app.boomapests.com", "https://t").replace(/^https:\/\/[^/]+/, "https://t")), env, ctx)).text();
assert.equal((page.match(/class="plan"/g) || []).length, 2, "both options show their plan");
assert.match(page, /<svg[^>]*viewBox/); assert.match(page, /View the full plan/); assert.match(page, /HomeGuard/);
console.log("✓ quote options carry a plan; customer sees each option's drawing and legend");

// ---- accepting locks the chosen plan; the other stays a draft
r = await J(admin, "/api/quotes/" + quote.id + "/accept", "POST", { option: 0, name: "Jasmin" });
assert.equal(r.__status, 200);
assert.equal((await J(tech, "/api/plans/" + plan.id)).plan.status, "final", "accepted plan locked as quoted");
assert.equal((await J(tech, "/api/plans/" + variant.id)).plan.status, "draft");

// booking from the quote puts the plan on the job
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
let day = new Date(Date.parse(today + "T00:00:00Z") + 7 * 864e5).toISOString().slice(0, 10);
while ([0, 6].includes(new Date(day + "T00:00:00Z").getUTCDay())) day = new Date(Date.parse(day + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);
const job = await J(admin, "/api/schedule", "POST", { contactId: "c_jasmin", title: "Termite barrier – Spletter", date: day, start: "09:00", end: "12:00", technicianId: "u_mj", calendarId: "cal_a", quoteId: quote.id });
assert.equal(job.__status, 201, JSON.stringify(job));
const jobId = job.id || job.appointmentId || job.appointment?.id;
const onJob = await J(tech, "/api/plans?job=" + encodeURIComponent(jobId));
assert.deepEqual(onJob.plans.map((x) => x.id), [plan.id], "the accepted plan shows on the job's paperwork");
console.log("✓ accepting locks the chosen plan; booking from the quote links it to the job");
console.log("\nAll update 53 checks passed.");
