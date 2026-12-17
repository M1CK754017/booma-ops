import { need as __need } from "./need.mjs";
// Update 46 in the browser: advice on the booking form, the job window, the customer's page; agreement PDF button.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
const api = (path, method, body) => page.evaluate(async ([p, m, b]) => { const r = await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [path, method, body]);
const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const plus = (n) => new Date(Date.parse(today + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

await page.goto(B + "/forms/#/schedule/new?customer=" + cust.id + "&date=" + plus(8)); await page.waitForSelector("#bkTitle");
await page.fill("#bkTitle", "Rodent baiting – Spletter");
await page.waitForSelector("#bkAdv [data-bk-advkind='rodent'].on");
ok(await page.locator("#bkAdv [data-bk-adv='1'].on").count() === 1, "advice ticked automatically for a pest job, Rodent chosen from the title");
await page.fill("#bkTitle", "Termite inspection – Spletter");
ok(await page.locator("#bkAdv [data-bk-adv='0'].on").count() === 1, "untick for termite jobs (agreement instead)");
await page.fill("#bkTitle", "General pest – Spletter");
ok(await page.locator("#bkAdv [data-bk-advkind='general-pest'].on").count() === 1, "back to general pest");
await page.screenshot({ path: "out/u46-book.png", fullPage: true });
await page.click("#bkGo"); await page.waitForSelector(".toast:has-text('booked')");
const bt = await page.textContent(".toast"); ok(bt.includes("Pre-service advice sent"), "booking toast says advice sent: " + bt);

await page.goto(B + "/forms/#/schedule/day/" + plus(8)); await page.waitForSelector(".job");
await page.click(".job >> nth=0"); await page.waitForSelector(".agr-row");
const row = await page.textContent(".modal");
ok(/Pre-service advice · General pest · Sent/.test(row), "job window shows advice sent");
ok(await page.locator(".modal button:has-text('Print / Save PDF')").count() === 1, "Print / Save PDF on the job"); // update 72
const link = await page.getAttribute(".modal .agr-row a:has-text('View')", "href");
await page.screenshot({ path: "out/u46-jobwin.png", fullPage: true });

// customer page
const cp = await ctx.newPage(); cp.on("pageerror", (e) => errors.push(e.message));
await cp.goto(link); await cp.waitForSelector("#advForm");
await cp.check("input[name=preparations][value='Yes']"); await cp.check("input[name=sensitive][value='Dogs, cats or other pets']");
await cp.check("input[name=roof][value='No']"); await cp.fill("textarea[name=details]", "Dog in back yard");
await cp.click("button[type=submit]"); await cp.waitForSelector(".err");
ok((await cp.textContent(".err")).includes("tick the box"), "needs the tick");
ok(await cp.isChecked("input[name=sensitive][value='Dogs, cats or other pets']"), "answers kept after the error");
await cp.check("input[name=agree]");
const pad = await cp.locator("#pad").boundingBox();
await cp.mouse.move(pad.x + 20, pad.y + 40); await cp.mouse.down(); await cp.mouse.move(pad.x + 120, pad.y + 90, { steps: 8 }); await cp.mouse.move(pad.x + 200, pad.y + 30, { steps: 8 }); await cp.mouse.up();
await cp.screenshot({ path: "out/u46-customer.png", fullPage: true });
await cp.click("button[type=submit]"); await cp.waitForSelector(".box.ok");
ok((await cp.textContent(".box.ok")).includes("Thank you"), "thank-you shown");
ok(await cp.locator("img.sig").count() === 1, "signature shown on the acknowledged copy");
await cp.screenshot({ path: "out/u46-thanks.png", fullPage: true });

await page.click("[data-modal=close]"); await page.click(".job >> nth=0"); await page.waitForSelector(".agr-row.ok");
ok(/acknowledged[\s\S]*Sensitive: Dogs, cats or other pets · Roof access: No · Details: Dog in back yard/.test(await page.textContent(".modal")), "job window shows the answers");

// settings tab
await page.goto(B + "/forms/#/settings/advice"); await page.waitForSelector("#advSettingsForm");
ok((await page.inputValue("#advW_rodent")).includes("bait stations"), "settings show the rodent wording");
ok(!errors.length, "no page errors " + errors.join("; "));
await browser.close();
