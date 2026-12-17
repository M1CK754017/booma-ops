// Update 51: termite management plans – products, plans, versions, totals, files, PDF/printable page, email, customer link.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { makeD1, makeR2, makeAssets, stubFetch, outbound } from "./shims.mjs";
stubFetch();
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(ROOT + "/src/index.js")).default;
const { hashPassword } = await import(ROOT + "/src/lib/auth.js");
const P = await import(ROOT + "/public/forms/plan-draw.js");
const env = { DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, TWO_FACTOR_OFF: "1", SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a",
  BUSINESS_NAME: "Booma Pest Control", BUSINESS_PHONE: "1300 004 017", PUBLIC_BASE_URL: "https://app.boomapests.com" };
const pw = await hashPassword("password-123");
for (const [id, email, role, name] of [["u_admin", "admin@b.com", "admin", "Michael Johnson"], ["u_tech", "tech@b.com", "technician", "Sam Nguyen"], ["u_tech2", "tech2@b.com", "technician", "Alex Tan"]])
  env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash) VALUES (?,?,?,?,?)").run(id, email, name, role, pw);
const ctx = { waitUntil() {} };
const login = async (email) => (await worker.fetch(new Request("https://t/login", { method: "POST", body: new URLSearchParams({ email, password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("Set-Cookie").split(";")[0];
const req = async (c, path, method = "GET", body, headers = {}) => worker.fetch(new Request("https://t" + path, { method, headers: { Cookie: c, ...headers }, body }), env, ctx);
const J = async (c, path, method = "GET", body) => { const r = await req(c, path, method, body ? JSON.stringify(body) : undefined, body ? { "Content-Type": "application/json" } : {}); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { text: t }; } j.__status = r.status; return j; };
const admin = await login("admin@b.com"), tech = await login("tech@b.com"), tech2 = await login("tech2@b.com");

// ---- drawing engine: lengths, sides, holes, piers, collars, per-product split
const plan = P.emptyPlan();
plan.chains = [{ id: "c1", closed: true, pts: [{ x: 0, y: 8 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 3 }, { x: 14, y: 3 }, { x: 14, y: 8 }] }, { id: "c2", closed: false, pts: [{ x: 10, y: 3 }, { x: 10, y: 8 }] }];
plan.treats = [
  { id: "t1", chain: "c1", seg: 0, side: "ext", method: "trench", product: "tp_termidor" },
  { id: "t2", chain: "c1", seg: 1, side: "ext", method: "trench", product: "tp_termidor" },
  { id: "t3", chain: "c1", seg: 3, side: "ext", method: "physical", product: "tp_termseal", from: 0, to: 2.4 },
  { id: "t4", chain: "c1", seg: 3, side: "ext", method: "physical", product: "tp_homeguard", from: 2.4 },
  { id: "t5", chain: "c1", seg: 5, side: "ext", method: "drill", product: "tp_termidor", spacing: 200 },
  { id: "t6", chain: "c2", seg: 0, side: "int", method: "drill", product: "tp_biflex", spacing: 250 },
  { id: "t7", chain: "c1", seg: 0, side: "ext", method: "retic", product: "tp_termx", loop: 1 }];
plan.piers = [...Array(12)].map((_, i) => ({ id: "p" + i, x: 1 + (i % 3), y: 2 + Math.floor(i / 3), type: "square", w: 230, h: 230, label: "P" + (i + 1), product: "tp_termidor" })).concat([{ id: "pr", x: 5, y: 5, type: "round", d: 350, label: "P13" }, { id: "pc", x: 6, y: 5, type: "square", w: 300, perim: 1.6, label: "P14" }]);
plan.marks = [{ id: "m1", kind: "pen", x: 5, y: 0, label: "X1", pipe: "water", dia: 100, count: 2, treat: "collar", product: "tp_homeguard" }, { id: "m2", kind: "pen", x: 0, y: 4, label: "X2", pipe: "gas", dia: 25, treat: "none", reason: "Gas – plumber only" },
  { id: "m3", kind: "fill", x: -1, y: -1, label: "FP1", loop: 1, litres: 22 }, { id: "m4", kind: "live", x: 4, y: 0.5, label: "A1", text: "Mud tubes W2" }];
plan.areas = [{ id: "a1", kind: "nt", x: -4, y: 2, w: 2, h: 2, text: "Water tank" }];
const products = [{ id: "tp_termidor", name: "Termidor HE", code: "TD", kind: "chemical", colour: "#15803d", pattern: "hatch" }, { id: "tp_termseal", name: "TermSeal", code: "TS", kind: "physical", colour: "#0f766e", pattern: "horizontal" },
  { id: "tp_homeguard", name: "HomeGuard", code: "HG", kind: "physical", colour: "#1e3a8a", pattern: "cross" }, { id: "tp_biflex", name: "Biflex", code: "BF", kind: "chemical", colour: "#c2410c", pattern: "hatch-rev" }, { id: "tp_termx", name: "TermX", code: "TX", kind: "reticulation", colour: "#6d28d9", pattern: "dashdot" }];
const segs = P.segments(plan);
assert.deepEqual(segs.map((s) => [s.label, s.len]), [["W1", 8], ["W2", 10], ["W3", 3], ["W4", 4], ["W5", 5], ["W6", 14], ["W7", 5]]);
assert.deepEqual([segs[0].nx, segs[1].ny], [-1, -1], "external side faces out");
let t = P.totals(plan, products);
assert.equal(t.perimeter, 44);
assert.equal(t.byMethod.trench, 18); assert.equal(t.byMethod.physical, 4); assert.equal(t.byMethod.drill, 19); assert.equal(t.byMethod.retic, 8);
assert.equal(t.holes, 70 + 20, "14 m @ 200 mm + 5 m @ 250 mm");
assert.equal(Math.round(t.piers.metres * 1000) / 1000, Math.round((12 * 0.92 + Math.PI * 0.35 + 1.6) * 1000) / 1000);
assert.equal(t.byProduct.tp_termseal.metres, 2.4); assert.equal(Math.round(t.byProduct.tp_homeguard.metres * 10) / 10, 1.6); assert.equal(t.byProduct.tp_homeguard.collars, 2);
assert.deepEqual(t.collars, { "HomeGuard · 100 mm": 2 });
assert.equal(t.pens.find((x) => x.label === "X2").reason, "Gas – plumber only");
assert.equal(t.loops[1], 8); assert.equal(t.fills[0].litres, 22); assert.equal(t.findings.length, 1); assert.equal(t.areas[0].text, "Water tank");
assert.equal(Math.round(t.treated * 100) / 100, Math.round((18 + 4 + 19 + t.piers.metres) * 100) / 100, "reticulation isn't double counted");
const svgBw = P.renderSvg(plan, products, { bw: true }), svgC = P.renderSvg(plan, products, {});
assert.ok(!/#15803d|#0f766e/.test(svgBw), "black & white has no product colours"); assert.ok(/#15803d/.test(svgC));
assert.ok(/TS 2\.40 m/.test(svgBw) && /HG 1\.60 m/.test(svgBw), "split sections labelled with product codes");
const leg = P.legend(plan, products, true).map((l) => l.text);
assert.ok(leg.includes("TS · TermSeal – physical barrier") && leg.includes("Pipe with collar fitted") && leg.includes("Not treated / no access"), leg.join(" | "));
assert.throws(() => P.cleanPlan({ chains: [...Array(61)].map((_, i) => ({ id: "c" + i, pts: [] })) }), /Too many wall lines/);
const cleaned = P.cleanPlan({ ...plan, treats: [...plan.treats, { id: "bad", chain: "nope", seg: 0 }], marks: [...plan.marks, { id: "z", kind: "<script>", x: 1, y: 1 }] });
assert.equal(cleaned.treats.length, plan.treats.length); assert.equal(cleaned.marks.length, plan.marks.length);
console.log("✓ drawing engine: lengths, sides, holes, piers, collars, product splits, legend, B&W");

// ---- products
let pr = await J(tech, "/api/termite-products");
assert.equal(pr.__status, 200); assert.ok(pr.products.length >= 9);
assert.deepEqual(["TD", "BF", "HG", "GZ", "TS"].every((c) => pr.products.some((p) => p.code === c)), true);
assert.equal(new Set(pr.products.map((p) => p.pattern)).size, pr.products.length, "each starter product prints differently");
assert.equal((await J(tech, "/api/termite-products", "POST", { name: "X", code: "XX", kind: "physical", colour: "#123456", pattern: "hatch" })).__status, 403);
assert.equal((await J(admin, "/api/termite-products", "POST", { name: "Dup", code: "HG", kind: "physical", colour: "#123456", pattern: "dots" })).__status, 409);
assert.equal((await J(admin, "/api/termite-products", "POST", { name: "Bad", code: "TOOLONG", kind: "physical", colour: "#123456", pattern: "dots" })).__status, 400);
let np = await J(admin, "/api/termite-products", "POST", { name: "Exterra", code: "EX", kind: "bait", colour: "#b91c1c", pattern: "hatch" });
assert.equal(np.__status, 201); assert.match(np.warning, /same print pattern/);
assert.equal((await J(admin, "/api/termite-products/" + np.id, "PUT", { name: "Exterra", code: "EX", kind: "bait", colour: "#b91c1c", pattern: "stipple", active: true })).__status, 200);
console.log("✓ products: starter list, codes unique, pattern warning, office only");

// ---- plans
const cust = (await J(admin, "/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
assert.equal((await J(tech, "/api/plans", "POST", {})).__status, 400);
let mk = await J(tech, "/api/plans", "POST", { customerId: cust.id, jobId: "e1", title: "Full perimeter" });
assert.equal(mk.__status, 201, JSON.stringify(mk)); const id = mk.id;
let g = await J(tech, "/api/plans/" + id);
assert.equal(g.plan.number, "BPC-TP0001"); assert.equal(g.plan.stage, "quoted"); assert.equal(g.plan.status, "draft"); assert.match(g.plan.address, /Brighton/i);
assert.ok(g.products.length >= 10); assert.equal(g.techName, "Sam Nguyen");
let put = await J(tech, "/api/plans/" + id, "PUT", { data: plan, rev: g.plan.rev, title: "Full perimeter + garage" });
assert.equal(put.__status, 200, JSON.stringify(put)); assert.equal(put.rev, 2); assert.equal(put.totals.perimeter, 44);
assert.equal((await J(admin, "/api/plans/" + id, "PUT", { data: plan, rev: 1 })).__status, 409, "stale device can't overwrite");
assert.equal((await J(tech, "/api/plans?customer=" + cust.id)).plans[0].treated > 40, true);
assert.equal((await J(tech, "/api/plans?job=e1")).plans.length, 1);
console.log("✓ plans: create, save with totals, stale-save protection, lists by customer and job");

// photos / background
const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (ch) => ch.charCodeAt(0));
let up = await req(tech, "/api/plans/" + id + "/files", "POST", png, { "Content-Type": "image/png" });
assert.equal(up.status, 201); const file = (await up.json()).file;
assert.equal((await req(tech, "/api/plans/" + id + "/files", "POST", "x", { "Content-Type": "text/plain" })).status, 400);
assert.equal((await req(tech, "/api/plans/" + id + "/files/" + file)).status, 200);
const withPhoto = { ...plan, marks: [...plan.marks, { id: "ph", kind: "photo", x: 2, y: 2, label: "Ph1", file, text: "Collar at X1" }], bg: { file, x: -2, y: -2, w: 20, opacity: 0.4 } };
put = await J(tech, "/api/plans/" + id, "PUT", { data: withPhoto, rev: 2 });
assert.equal(put.__status, 200);
console.log("✓ photos and traced background");

// printable page + PDF (colour and black & white)
const pv = await req(tech, "/api/plans/" + id + "/preview");
const pvHtml = await pv.text();
for (const s of ["Termite Management Plan", "BPC-TP0001", "Treatment schedule", "Totals by product", "TermSeal", "HomeGuard", "Subfloor piers", "P1–P12", "Pipes and penetrations", "Gas – plumber only", "Collars fitted", "Reticulation fill points", "FP1", "Findings", "Not treated", "Water tank", "Photos", "As quoted"])
  assert.ok(pvHtml.includes(s), "printable page shows " + s);
assert.ok(!pvHtml.includes("<script"), "no scripts in the document");
const bwHtml = await (await req(tech, "/api/plans/" + id + "/preview?bw=1")).text();
assert.ok(/B&amp;W/.test(bwHtml) && !/#15803d/.test(bwHtml.split("<style>")[1] || bwHtml));
const pdf = await req(tech, "/api/plans/" + id + "/pdf?bw=1");
assert.equal(pdf.status, 200); assert.equal(pdf.headers.get("Content-Type"), "application/pdf");
assert.match(pdf.headers.get("Content-Disposition"), /BPC-TP0001-termite-plan-bw\.pdf/);
assert.equal(new TextDecoder().decode(new Uint8Array(await pdf.arrayBuffer()).slice(0, 5)), "%PDF-");
console.log("✓ printable page and PDF (colour + black and white)");

// email + customer link
outbound.length = 0;
const em = await J(tech, "/api/plans/" + id + "/email", "POST", { bw: true });
assert.equal(em.__status, 200, JSON.stringify(em));
const msg = outbound.filter((o) => o.url.endsWith("/conversations/messages")).at(-1).body;
assert.match(msg.subject, /BPC-TP0001/); assert.match(msg.attachments[0], /\/tp\/[A-Z0-9]{8}\/pdf\/BPC-TP0001-termite-plan-bw\.pdf$/);
const code = /\/tp\/([A-Z0-9]{8})\//.exec(msg.attachments[0])[1];
const pub = await worker.fetch(new Request("https://t/tp/" + code), env, ctx);
assert.equal(pub.status, 200); assert.match(await pub.text(), /Treatment schedule/);
assert.equal((await worker.fetch(new Request("https://t/tp/" + code + "/files/" + file), env, ctx)).status, 200);
assert.equal((await worker.fetch(new Request("https://t/tp/" + code + "/files/pf_notmine1"), env, ctx)).status, 404, "only the plan's own files");
assert.equal((await worker.fetch(new Request("https://t/tp/ZZZZZZZZ"), env, ctx)).status, 404);
console.log("✓ email with PDF + customer link");

// versions: As treated copy locks the quoted plan; finished plans can't change
const cp = await J(tech, "/api/plans/" + id + "/copy", "POST", { stage: "treated" });
assert.equal(cp.__status, 201);
g = await J(tech, "/api/plans/" + id); assert.equal(g.plan.status, "final");
assert.equal((await J(tech, "/api/plans/" + id, "PUT", { data: plan, rev: g.plan.rev })).__status, 409, "finished plan is locked");
const tr = await J(tech, "/api/plans/" + cp.id);
assert.equal(tr.plan.stage, "treated"); assert.equal(tr.plan.parentId, id); assert.equal(tr.plan.number, "BPC-TP0002"); assert.equal(tr.plan.data.treats.length, plan.treats.length);
assert.equal(tr.others.length, 1);
// from the job window: new "As treated" from a quoted draft also locks it
const q2 = await J(tech, "/api/plans", "POST", { customerId: cust.id, jobId: "e1" });
const t2 = await J(tech, "/api/plans", "POST", { customerId: cust.id, jobId: "e1", copyFrom: q2.id, stage: "treated" });
assert.equal(t2.__status, 201); assert.equal((await J(tech, "/api/plans/" + q2.id)).plan.status, "final");
// delete: drafts by their maker or the office; finished ones only by the office
assert.equal((await J(tech2, "/api/plans/" + t2.id, "DELETE")).__status, 403);
assert.equal((await J(tech, "/api/plans/" + t2.id, "DELETE")).__status, 200);
assert.equal((await J(tech, "/api/plans/" + id, "DELETE")).__status, 403);
assert.equal((await J(admin, "/api/plans/" + id, "DELETE")).__status, 200);
assert.equal((await J(tech, "/api/plans/" + id)).__status, 404);
console.log("✓ versions: quoted locked when work starts, finished plans locked, delete rules");
console.log("\nAll update 51 checks passed.");
