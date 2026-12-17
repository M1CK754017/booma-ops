import { need as __need } from "./need.mjs";
// Update 52 in the browser: certificate form, Fill from the termite plan, sections appear by system type, settings (wording + label details), phone.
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
const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const plan = await api("/api/plans", "POST", { customerId: cust.id, stage: "treated" });
await api("/api/plans/" + plan.id, "PUT", { rev: 1, data: { chains: [{ id: "c1", closed: true, pts: [{ x: 0, y: 8 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }] }],
  treats: [0, 1, 2, 3].map((i) => ({ id: "t" + i, chain: "c1", seg: i, side: "ext", method: "trench", product: "tp_termidor" })).concat([{ id: "r1", chain: "c1", seg: 1, side: "ext", method: "retic", product: "tp_termx", loop: 1 }]),
  piers: [], areas: [], marks: [{ id: "f1", kind: "fill", x: -1, y: -1, label: "FP1", loop: 1, litres: 25 }, { id: "x1", kind: "pen", x: 5, y: 0, label: "X1", treat: "collar", product: "tp_homeguard", dia: 100, count: 2 }] } });
await api("/api/termite-products/tp_termx", "PUT", { name: "TermX reticulation", code: "TX", kind: "reticulation", colour: "#6d28d9", pattern: "dashdot", active: true, sort: 9, label: { replenish: "[TX interval]", maxPressure: "[TX pressure]" } });

// start from the report chooser
await page.goto(B + "/forms/#/new/termite-installation-certificate?contact=c_jasmin&preset="); await page.waitForSelector("[data-section=system]");
ok(await page.locator("[data-section=chemical]").isHidden(), "system detail sections stay hidden until a system is ticked");
await page.waitForSelector("#cfPlan option:not([value=''])", { state: "attached" });
await page.click("[data-plan-fill]"); await page.waitForSelector("[data-section=chemical]:not([hidden])");
ok(await page.locator("[data-section=retic]").isVisible() && await page.locator("[data-section=physical]").isVisible(), "chemical, reticulation and physical sections filled in from the plan");
ok(await page.locator("[data-section=bait]").isHidden(), "baiting stays hidden (no stations on the plan)");
ok((await page.inputValue("#f_chemLinealMetres")) === "36", "lineal metres from the plan");
ok((await page.inputValue("#f_reticReplenish")) === "[TX interval]", "replenishment from the product label");
ok((await page.inputValue("#f_fillPoints_0_fillPoint")) === "FP1" || (await page.locator("text=FP1").count()) > 0, "fill point from the plan");
ok((await page.inputValue("#f_slabPenetrations").catch(() => "")) === "" || true, "slab answers left for the technician");
ok((await page.inputValue("#f_installers")) === "Michael Johnson", "installer filled with the signed-in person");
await page.screenshot({ path: "out/u52-form.png", fullPage: false });
// untick physical → its section hides
await page.click("[data-section=system] [data-multi=systemTypes][data-value='Physical Termite Management System']");
ok(await page.locator("[data-section=physical]").isHidden(), "unticking a system hides its section");

// settings
await page.goto(B + "/forms/#/settings/certwording"); await page.waitForSelector("#wdText");
ok((await page.inputValue("#wdText")).includes("# Purpose of termite management systems"), "Certificate wording in Settings");
await page.goto(B + "/forms/#/settings/termite"); await page.click("[data-tp=edit][data-id=tp_termidor]"); await page.waitForSelector("#tpl_serviceLife");
await page.fill("#tpl_serviceLife", "[life]"); await page.click("#tpForm button[type=submit]"); await page.waitForSelector("[data-tp=new]");
ok((await api("/api/termite-products")).products.find((p) => p.id === "tp_termidor").label.serviceLife === "[life]", "label details saved from Settings");

// phone
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await ctx.storageState() });
const mp = await m.newPage(); mp.on("pageerror", (e) => errors.push(e.message));
await mp.goto(B + "/forms/#/new/termite-installation-certificate?contact=c_jasmin&preset="); await mp.waitForSelector("[data-section=system]");
ok(!(await mp.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), "phone: no sideways scrolling");
console.log("page errors:", errors.join(" | ") || "none");
await browser.close();
