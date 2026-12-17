import { need as __need } from "./need.mjs";
// Update 124 in the browser (server: BOOMA_DEMO=1 node tests/server.mjs): demo bar, made-up data on Home/Schedule/Invoices,
// pay link → pretend card page, Demo outbox, Start the demo again.
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const page = async (w, h) => { const p = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage(); p.on("pageerror", (e) => errors.push(e.message)); return p; };
const d = await page(1400, 950);
await d.goto(B + "/forms/"); await d.fill("#email", "michael@boomapests.com.au"); await d.fill("#password", "correct-horse-battery"); await d.click("button[type=submit]");
await d.waitForSelector("#demoBar", { timeout: 15000 });
ok(/made-up data, nothing is sent/.test(await d.textContent("#demoBar")), "demo bar on the screen");
await d.waitForTimeout(1500);
await d.screenshot({ path: "out/u124-home.png", fullPage: true });
const api = (path, method = "GET", body) => d.evaluate(async ([p, m, b]) => (await fetch(p, { method: m, headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined })).json(), [path, method, body]);
await d.goto(B + "/forms/#/schedule"); await d.waitForTimeout(2500);
await d.screenshot({ path: "out/u124-schedule.png", fullPage: true });
ok((await d.locator("#app").textContent()).match(/General pest|Cockroach|Ant treatment|Rodent|Spider|Flea|Termite/), "made-up jobs in the schedule");
await d.goto(B + "/forms/#/invoices"); await d.waitForTimeout(2500);
await d.screenshot({ path: "out/u124-invoices.png", fullPage: true });
ok(/BPC-INV/.test(await d.textContent("#app")), "made-up invoices listed");
await d.goto(B + "/forms/#/inbox/needs"); await d.waitForSelector("text=Hannah Price", { timeout: 15000 });
await d.screenshot({ path: "out/u124-inbox.png", fullPage: true });
ok(true, "made-up emails in the Inbox");
// pay link → pretend card page
const inv = (await api("/api/invoices?status=awaiting_payment")).invoices?.[0] || null;
const owing = inv ? inv.id : null;
ok(Boolean(owing), "an invoice still owing");
const link = await api(`/api/invoices/${owing}/pay-link`, "POST", { send: "sms" });
const url = typeof link.link === "string" ? link.link : link.link?.url;
const c = await page(390, 844);
await c.goto(url); await c.waitForTimeout(800);
await c.screenshot({ path: "out/u124-paylink.png", fullPage: true });
const payBtn = c.locator("form[action$='/checkout'] button, button:has-text('Pay')").first();
await payBtn.click(); await c.waitForSelector("text=Pretend it was paid", { timeout: 15000 });
await c.screenshot({ path: "out/u124-pretend-pay.png", fullPage: true });
await c.click("text=Pretend it was paid"); await c.waitForTimeout(1500);
await c.screenshot({ path: "out/u124-paid.png", fullPage: true });
ok(/paid|Thank/i.test(await c.textContent("body")), "customer sees it's paid");
// Demo outbox
await d.goto(B + "/forms/#/demo-outbox"); await d.waitForSelector(".demo-msg", { timeout: 15000 });
ok(/link to pay invoice/.test(await d.textContent(".demo-list")), "the pay-link text is in the Demo outbox");
await d.screenshot({ path: "out/u124-outbox.png", fullPage: false });
const m = await page(390, 844);
await m.goto(B + "/forms/"); await m.fill("#email", "michael@boomapests.com.au"); await m.fill("#password", "correct-horse-battery"); await m.click("button[type=submit]");
await m.waitForSelector("#demoBar", { timeout: 15000 }); await m.goto(B + "/forms/#/demo-outbox"); await m.waitForSelector(".demo-msg", { timeout: 15000 });
await m.screenshot({ path: "out/u124-outbox-phone.png", fullPage: false });
await m.evaluate(() => document.documentElement.setAttribute("data-theme", "dark")); await m.screenshot({ path: "out/u124-outbox-dark.png", fullPage: false });
// Start the demo again
await d.click("#demoReset"); ok(/Tap again/.test(await d.textContent("#demoReset")), "Start again asks for a second tap");
await d.screenshot({ path: "out/u124-reset.png", fullPage: true });
await d.click("#demoReset"); await d.waitForSelector("#demoBar", { timeout: 20000 }); await d.waitForTimeout(1500);
const again = await api(`/api/invoices/${owing}`);
ok((again.invoice || again).status === "awaiting_payment", "after starting again the paid invoice is owing again");
ok((await api("/api/me")).user.email === "michael@boomapests.com.au", "still signed in");
ok(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join(" | ") : ""));
await browser.close();
