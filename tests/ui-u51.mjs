import { need as __need } from "./need.mjs";
// Update 51 in the browser: start a plan from the customer page, type walls, treat sides with split products, piers, collars, B&W, save + reload, finish, As treated, settings, phone.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 } });
const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
const api = (path, method, body) => page.evaluate(async ([p, m, b]) => { const r = await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [path, method, body]);
const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;

await page.goto(B + "/forms/#/customer/" + cust.id); await page.waitForSelector("#plansCard a:has-text('New plan'), #plansCard a:has-text('+ ')");
ok((await page.textContent("#plansCard")).includes("Termite plans"), "Termite plans card on the customer page");
await page.click("#plansCard a.btn"); await page.waitForSelector(".pe-canvas svg");
ok(/BPC-TP\d{4}/.test(await page.textContent(".pe-title")), "plan numbered");

// walls by typing: 10 right, 8 down, 10 left, then close
await page.click("[data-tool=wall]"); await page.click("[data-pe=startline]");
for (const [len, dir] of [["10", "right"], ["8", "down"], ["10", "left"]]) { await page.click(`[data-dir=${dir}]`); await page.fill("#pwLen", len); await page.click("[data-pe=addwall]"); }
await page.click("[data-pe=close]");
await page.waitForSelector(".pe-row:has-text('Perimeter') strong:has-text('36.00 m')");
ok(true, "typed walls close into a 36 m perimeter");

// select W1 (top wall) by clicking its middle
await page.click("[data-tool=select]");
const box = await page.locator(".pe-canvas").boundingBox();
const hitW1 = await page.evaluate(() => { const l = document.querySelector('[data-kind="wall"]'); const r = l.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
await page.mouse.click(hitW1.x, hitW1.y); await page.waitForSelector(".pe-card h3:has-text('Wall W1')");
ok(true, "tap a wall to select it");
await page.click("[data-pe=addtreat][data-side=ext]");
await page.locator(".pe-treat").first().locator("[data-tf=method]").selectOption("physical");
await page.locator(".pe-treat").first().locator("[data-tf=product]").selectOption({ label: "TS · TermSeal" });
await page.click(".pe-treat >> nth=0 >> [data-pe=split]");
await page.locator(".pe-treat").nth(1).locator("[data-tf=product]").selectOption({ label: "HG · HomeGuard" });
await page.waitForSelector(".pe-card:has-text('By product') :text('HomeGuard')");
const totals = await page.textContent("#peTotals");
ok(/TermSeal\s*5\.00 m/.test(totals) && /HomeGuard\s*5\.00 m/.test(totals), "wall split between TermSeal and HomeGuard with metres for each");
await page.click("[data-pe=addtreat][data-side=int]");
ok((await page.locator(".pe-treat").nth(2).locator("[data-tf=side]").inputValue()) === "int", "internal side treatment added");

// piers: grid of 2×3 brick 230
await page.click("[data-tool=pier]"); await page.click("[data-preset=b230]"); await page.check("#ppGrid"); await page.fill("#pgR", "2"); await page.fill("#pgC", "3");
await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.45);
await page.waitForSelector(".pe-row:has-text('Piers · 6')");
ok((await page.textContent("#peTotals")).includes("5.52 m"), "6 brick piers = 5.52 m");

// pipe with collar
await page.click("[data-tool=pen]"); await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.3);
await page.waitForSelector("#pmTreat"); await page.click("[data-dia='50']"); await page.fill("#pmCount", "2");
await page.selectOption("#pmProd", { label: "HG · HomeGuard" });
await page.waitForSelector(".pe-row:has-text('2 collars')");
ok(true, "pipe with 2 HomeGuard collars counted");

// findings + B&W
await page.click("[data-tool=live]"); await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.3);
await page.click("[data-pe=bw]");
const svgHtml = await page.innerHTML(".pe-canvas");
ok(!/#0f766e|#1e3a8a/.test(svgHtml), "B&W preview drops product colours");
ok((await page.textContent(".pe-legend")).includes("Pipe with collar fitted"), "legend lists the collar symbol");
await page.screenshot({ path: "out/u51-editor.png" });

// saved + reload
await page.waitForTimeout(1500); await page.waitForSelector("#peSave:text-is(\"Saved\")", { timeout: 8000 });
await page.reload(); await page.waitForSelector(".pe-canvas svg");
const t2 = await page.textContent("#peTotals");
ok(/Perimeter\s*36\.00 m/.test(t2) && /Piers · 6/.test(t2) && /2 collars/.test(t2), "everything kept after reload"); if (!/2 collars/.test(t2)) console.log("T2:", t2.replace(/\s+/g, " ").slice(0, 400));

// finish → locked, then As treated
await page.click(".pe-more summary"); await page.click("[data-pe=finish]"); await page.click("[data-pe=finish]");
await page.waitForSelector(".alert:has-text('locked')");
ok(!(await page.locator(".pe-tools").count()), "finished plan has no drawing tools");
await page.click(".pe-more summary"); await page.click("[data-pe=treated]");
await page.waitForSelector(".pill:has-text('As treated')"); await page.waitForSelector(".pe-tools");
ok(true, "As treated version opens for editing");

// printable page opens
const [pop] = await Promise.all([page.waitForEvent("popup"), (async () => { await page.click(".pe-more summary"); await page.click("[data-pe=preview]"); })()]);
await pop.waitForLoadState(); console.log("POP:", pop.url(), (await pop.textContent("body")).slice(0, 200)); ok((await pop.textContent("body")).includes("Treatment schedule"), "printable page"); await pop.close();

// customer card lists both
await page.goto(B + "/forms/#/customer/" + cust.id); await page.waitForSelector("#plansCard li");
ok((await page.locator("#plansCard li").count()) >= 2, "customer card lists the quoted and treated plans");

// settings
await page.goto(B + "/forms/#/settings/termite"); await page.waitForSelector("[data-tp=new]");
await page.click("[data-tp=new]"); await page.fill("#tpName", "Exterra"); await page.fill("#tpCode", "EX"); await page.selectOption("#tpKind", "bait"); await page.selectOption("#tpPattern", "stipple");
await page.waitForSelector("#tpPreview svg");
await page.click("#tpForm button[type=submit]"); await page.waitForSelector(".settings-item:has-text('EX · Exterra')");
ok(true, "add a product in Settings › Termite products");
await page.screenshot({ path: "out/u51-settings.png" });

// phone
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await ctx.storageState() });
const mp = await m.newPage(); mp.on("pageerror", (e) => errors.push(e.message));
const plans = (await api("/api/plans?customer=" + cust.id)).plans;
await mp.goto(B + "/forms/#/plan/" + plans[0].id); await mp.waitForSelector(".pe-canvas svg");
ok(!(await mp.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), "phone: no sideways scrolling");
await mp.click("[data-tool=wall]"); await mp.waitForSelector("[data-pe=startline]");
await mp.screenshot({ path: "out/u51-phone.png", fullPage: true });
console.log("page errors:", errors.join(" | ") || "none");
await browser.close();
