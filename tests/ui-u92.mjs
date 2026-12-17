import { need as __need } from "./need.mjs";
// Update 92 in the browser: label rates in Settings › Products; on the phone report, the rate box is wide and grows,
// surface/treatment/pest fill in the matching label rate, typed text isn't overwritten, "Use this" picks another.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const signIn = async (page, email) => { await page.goto(B + "/forms/"); await page.fill("#email", email); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]"); await page.waitForSelector("#mainNav a", { state: "attached" }); };

// --- office: label rates on a product
const d = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); d.on("pageerror", (e) => errors.push("desk: " + e.message));
await signIn(d, "michael@boomapests.com.au");
await d.goto(B + "/forms/#/settings/products"); await d.waitForSelector("[data-edit-product]");
const prodName = (await d.textContent("li[data-product] strong")).trim();
await d.click("[data-edit-product] >> nth=0"); await d.waitForSelector(".lr-box");
const addRate = async (sit, tr, pest, rate) => { await d.click("[data-lr-add]"); const r = d.locator(".lr-row").last();
  await r.locator('[data-lr="situation"]').fill(sit); await r.locator('[data-lr="treatment"]').fill(tr); await r.locator('[data-lr="pest"]').fill(pest); await r.locator('[data-lr="rate"]').fill(rate); };
await addRate("Porous surface", "Initial clean-out", "Cockroaches", "RATE-A per 10 L");
await addRate("Non-porous surface", "", "", "RATE-B per 10 L");
await addRate("Porous surface", "Maintenance", "", "RATE-C per 10 L");
await d.screenshot({ path: "out/u92-settings.png", fullPage: true });
await d.click('form[data-product-form] [type=submit]'); await d.waitForTimeout(700);
const saved = await d.evaluate(async () => (await (await fetch("/api/settings/products")).json()).products.find((p) => p.label_rates));
ok(saved && JSON.parse(saved.label_rates).length === 3, "three label rates saved on " + prodName);

// --- technician's phone: the report
const p = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage(); p.on("pageerror", (e) => errors.push("phone: " + e.message));
await signIn(p, "michael@boomapests.com.au");
const sub = await p.evaluate(async () => (await (await fetch("/api/submissions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general" }) })).json()).submission);
await p.goto(B + "/forms/#/edit/" + sub.id); await p.waitForSelector("[data-section=products]");
if (!(await p.$("[data-path='products.0.productId']"))) await p.click('[data-add-row="products"]');
await p.waitForSelector("[data-path='products.0.productId']");
await p.selectOption("[data-path='products.0.productId']", saved.id); await p.waitForTimeout(300);
const box = await (await p.$("textarea[data-path='products.0.rate']")).boundingBox();
ok(box.width > 300, "the rate box is full width on the phone (" + Math.round(box.width) + " px)");
ok(/label rates saved/.test(await p.textContent("[data-rate-hint='products.0']")), "it says label rates are saved for this product");
await p.selectOption("[data-combo='products.0.situation']", "Porous surface");
await p.click("[data-chip='products.0.treatment'][data-value='Initial clean-out']");
await p.click("[data-multi='products.0.pests'][data-value='Cockroaches']");
await p.waitForTimeout(300);
ok((await p.inputValue("textarea[data-path='products.0.rate']")) === "RATE-A per 10 L", "porous + initial clean-out + cockroaches fills in RATE-A");
await p.click("[data-chip='products.0.treatment'][data-value='Maintenance']"); await p.waitForTimeout(300);
ok((await p.inputValue("textarea[data-path='products.0.rate']")) === "RATE-C per 10 L", "switching to maintenance changes it to RATE-C");
// typing by hand: never overwritten
const ta = "textarea[data-path='products.0.rate']";
await p.fill(ta, "RATE-C per 10 L\nDoubled up behind the fridge – heavy activity\nLine three\nLine four");
const h1 = (await (await p.$(ta)).boundingBox()).height;
ok(h1 > 80, "the box grows with what's written (" + Math.round(h1) + " px)");
await p.click("[data-chip='products.0.treatment'][data-value='Initial clean-out']"); await p.waitForTimeout(300);
ok(/Doubled up/.test(await p.inputValue(ta)), "what was typed isn't replaced when the choices change");
ok(Boolean(await p.$("[data-use-rate]")), "…but the matching label rate is offered with Use this");
await p.click("[data-use-rate]"); await p.waitForTimeout(200);
ok((await p.inputValue(ta)) === "RATE-A per 10 L", "Use this puts the label rate in");
await p.fill("[data-path='products.0.whereTreated']", "Kitchen skirting, behind fridge\nLaundry cupboard");
await p.locator("[data-section=products] .repeater-row").first().screenshot({ path: "out/u92-report.png" });
await p.waitForTimeout(1500);
const data = await p.evaluate(async (id) => (await (await fetch("/api/submissions/" + id)).json()).submission.data.products[0], sub.id);
ok(data.situation === "Porous surface" && data.treatment === "Initial clean-out" && data.pests.join() === "Cockroaches" && /Laundry/.test(data.whereTreated || ""), "the draft saves surface, treatment, pests and where treated");
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await browser.close();
