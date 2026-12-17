import { need as __need } from "./need.mjs";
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

// ---- settings tab
await page.goto(B + "/forms/#/settings/agreement"); await page.waitForSelector("#agrSettingsForm");
ok((await page.inputValue('[name="terms"]')).startsWith("1: Agreement"), "settings shows the wording");
await page.fill('[name="price"]', "289.50"); await page.click("#agrSettingsForm button[type=submit]"); await page.waitForSelector("text=Agreement settings saved");
ok((await api("/api/settings/agreement")).settings.price === 289.5, "price saved");

// ---- booking: ticked automatically when the title says termite
await page.goto(B + "/forms/#/schedule/new?customer=" + cust.id); await page.waitForSelector("#bkTitle");
ok((await page.locator('[data-bk-agr="0"].on').count()) === 1, "not ticked for a general job");
await page.fill("#bkTitle", "Termite inspection – Spletter");
await page.waitForSelector('[data-bk-agr="1"].on');
ok(await page.inputValue("#bkAgrPrice") === "289.5", "standard price filled");
await page.fill("#bkAgrCond", "Includes the garage");
await page.fill("#bkDate", today); await page.fill("#bkStart", "14:00");
await page.screenshot({ path: "out/agr-1-book.png", fullPage: true });
await page.click("#bkGo"); await page.waitForSelector("text=Agreement BPC-A");
ok(true, "booked and agreement sent");

// ---- job window shows "not signed" with buttons
await page.goto(B + "/forms/#/schedule/day/" + today); await page.waitForSelector('.job:has-text("Termite inspection – Spletter")');
await page.click('.job:has-text("Termite inspection – Spletter")'); await page.waitForSelector(".agr-row");
ok((await page.textContent(".agr-row")).includes("Agreement not signed"), "job shows not signed");
await page.screenshot({ path: "out/agr-2-job.png", fullPage: false });
const [pop] = await Promise.all([ctx.waitForEvent("page"), page.click('[data-modal="agr-onsite"]')]);
await pop.waitForURL(/\/a\/[A-Z0-9]{8}\?onsite=1/); await pop.waitForSelector("#pad");
const dt = await pop.textContent(".box dl"); if (!dt.includes("Includes the garage")) console.log("  details:", dt.replace(/\s+/g, " ").slice(0, 600));
ok(dt.includes("Includes the garage"), "special conditions on the agreement");
await pop.screenshot({ path: "out/agr-3-page.png", fullPage: false });
// draw a signature with the touch-sized pointer
await pop.locator("#pad").scrollIntoViewIfNeeded(); const box = await pop.locator("#pad").boundingBox();
await pop.mouse.move(box.x + 30, box.y + 100); await pop.mouse.down();
for (let i = 0; i < 20; i++) await pop.mouse.move(box.x + 30 + i * 12, box.y + 100 + Math.sin(i / 2) * 30);
await pop.mouse.up();
await pop.check('[name="agree"]');
await pop.screenshot({ path: "out/agr-4-signing.png", fullPage: false });
await pop.click("#signForm button[type=submit]"); await pop.waitForSelector("text=Your agreement is signed");
await pop.screenshot({ path: "out/agr-5-signed.png", fullPage: true });
ok((await pop.locator("img.sig").evaluate((i) => i.naturalWidth)) > 0, "signature image shows");
await pop.close();

// ---- reopen the job: signed
await page.click('[data-modal="close"]');
await page.click('.job:has-text("Termite inspection – Spletter")'); await page.waitForSelector(".agr-row.ok");
ok((await page.textContent(".agr-row")).includes("on site"), "job shows signed on site");
console.log("page errors:", errors.length ? errors.join(" | ") : "none");
await browser.close();
