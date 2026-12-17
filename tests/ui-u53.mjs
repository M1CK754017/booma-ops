import { need as __need } from "./need.mjs";
// Update 53 in the browser: label rates in Settings, Products needed on the plan, plans on quote options (fill items), customer quote page, phone.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const ctx = await browser.newContext({ viewport: { width: 1360, height: 950 } });
const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
const api = (path, method, body) => page.evaluate(async ([p, m, b]) => { const r = await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [path, method, body]);
for (const x of (await api("/api/termite-products?all=1")).products.filter((x) => ["tp_termidor", "tp_homeguard"].includes(x.id))) await api("/api/termite-products/" + x.id, "PUT", { ...x, rates: {} });
const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const plan = await api("/api/plans", "POST", { customerId: cust.id });
await api("/api/plans/" + plan.id, "PUT", { rev: 1, title: "Slab perimeter", data: { chains: [{ id: "c1", closed: true, pts: [{ x: 0, y: 8 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }] }],
  treats: [{ id: "a", chain: "c1", seg: 0, side: "ext", method: "trench", product: "tp_termidor", depth: 300 }, { id: "b", chain: "c1", seg: 1, side: "ext", method: "trench", product: "tp_termidor", depth: 300 },
    { id: "d", chain: "c1", seg: 3, side: "ext", method: "physical", product: "tp_homeguard" }],
  piers: [], areas: [], marks: [{ id: "x1", kind: "pen", x: 5, y: 8, label: "X1", treat: "collar", product: "tp_homeguard", dia: 100, count: 2 }] } });

// ---- plan editor before rates: missing rates named, link to settings
await page.goto(B + "/forms/#/plan/" + plan.id); await page.waitForSelector(".pe-needed");
ok((await page.textContent(".pe-needed")).includes("No label rate for Trench & treat"), "Products needed names the missing Termidor rate");
await page.click(".pe-needed a[href='#/settings/termite/tp_termidor']"); await page.waitForSelector("#tpRates");
ok(await page.locator("#tru_trench").isVisible(), "link opens Termidor with its label rates");

// ---- enter Termidor rates in Settings
await page.fill("#tr_source", "TEST – not real label rates"); await page.fill("#tr_mixMl", "600");
await page.fill("#tru_trench", "5"); await page.selectOption("#trp_trench", "m100");
await page.fill("#tr_packSize", "1"); await page.selectOption("#tr_packUnit", "L"); await page.fill("#tr_packCost", "300");
await page.fill("#trs_trench", "45");
await page.click("#tpForm button[type=submit]"); await page.waitForSelector("[data-tp=new]");
let p = (await api("/api/termite-products")).products.find((x) => x.id === "tp_termidor");
ok(p.rates.mixMl === 600 && p.rates.use.trench.per === "m100" && p.rates.packUnit === "L" && p.rates.sell.trench === 45, "Termidor rates saved from the form");
// physical product: the form changes to rolls/collars when the kind is physical
await page.click("[data-tp=edit][data-id=tp_homeguard]"); await page.waitForSelector("#tpRates");
ok(await page.locator("#tr_collarCost").isVisible() && !(await page.locator("#tr_mixMl").count()), "barrier products ask for roll length, offcuts and collar cost");
await page.fill("#tr_packSize", "30"); await page.fill("#tr_packCost", "900"); await page.fill("#tr_waste", "10"); await page.fill("#tr_collarCost", "12"); await page.fill("#trs_physical", "85");
await page.selectOption("#tpKind", "chemical"); ok(await page.locator("#tr_mixMl").isVisible(), "changing the kind redraws the rate fields");
await page.selectOption("#tpKind", "physical"); ok((await page.inputValue("#tr_packSize")) === "30", "typed values kept when the kind is switched back");
await page.screenshot({ path: "out/u53-settings.png" });
await page.click("#tpForm button[type=submit]"); await page.waitForSelector("[data-tp=new]");
p = (await api("/api/termite-products")).products.find((x) => x.id === "tp_homeguard");
ok(p.rates.packSize === 30 && p.rates.packUnit === "m" && p.rates.collarCost === 12, "HomeGuard rates saved (metres per roll)");

// ---- Products needed on the plan
await page.goto(B + "/forms/#/plan/" + plan.id); await page.waitForSelector(".pe-needed");
const needed = await page.textContent(".pe-needed");
ok(/Mixed product\s*270 L/.test(needed), "Termidor: 18 m × 15 L/m = 270 L mixed");
ok(/Concentrate\s*1,620 mL/.test(needed) && needed.includes("2 × 1 L"), "concentrate and containers");
ok(needed.includes("1 × 30 m") && /Order \(with offcuts\)\s*11 m/.test(needed), "HomeGuard: 10 m + 10% = 11 m, 1 roll");
ok(/Product cost/.test(needed), "office sees the product cost");
await page.locator(".pe-needed").screenshot({ path: "out/u53-needed.png" });

// ---- quote from the plan
await page.click(".pe-more summary"); await page.click("[data-pe=newquote]");
await page.waitForSelector("[data-qplan='0']");
ok((await page.inputValue("[data-qplan='0']")) === plan.id, "Start a quote from this plan picks the plan for the first option");
await page.fill("#qTitle", "Termite barrier – Sandgate");
await page.click("[data-plan-items='0']"); await page.waitForFunction(() => [...document.querySelectorAll("[data-k=description][data-l]")].some((e) => e.value.includes("Termidor HE – trench")));
const descs = await page.$$eval("[data-k=description][data-l]", (els) => els.map((e) => e.value));
ok(descs.some((d) => /Termidor HE – trench & treat \(W1, W2\)/.test(d)) && descs.some((d) => /HomeGuard collars/.test(d)), "Fill items from the plan: " + descs.length + " items");
ok((await page.inputValue("#qp_0_0")) === "45", "price from Settings");
const collarPrice = await page.inputValue("#qp_0_2");
ok(collarPrice === "", "collar has no sell price → left blank for you to fill");
await page.screenshot({ path: "out/u53-quote-edit.png", fullPage: true });
await page.click("#qNext"); await page.waitForSelector("#qError .alert");
ok((await page.textContent("#qError")).includes("enter a price"), "can't save for review with a blank price");
await page.fill("#qp_0_2", "35");
await page.click("#qNext"); await page.waitForURL(/#\/quote\/quo/);
await page.waitForSelector("text=Termite plan");
ok((await page.textContent("#app")).includes(plan.number || "BPC-TP"), "quote view links the plan");
const qid = page.url().split("#/quote/")[1];
const send = await api("/api/quotes/" + qid + "/send", "POST", { method: "link" });

// ---- customer page on a phone
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
const cp = await phone.newPage(); cp.on("pageerror", (e) => errors.push(e.message));
await cp.goto(send.link.replace(/^https?:\/\/[^/]+/, B)); await cp.waitForSelector(".plan svg");
const w = await cp.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
ok(w[0] <= w[1] + 1, "customer quote with plan fits a phone");
ok(await cp.locator(".plan .leg").isVisible(), "legend shown under the drawing");
await cp.screenshot({ path: "out/u53-customer-quote.png", fullPage: true });

ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close();
