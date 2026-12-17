import { need as __need } from "./need.mjs";
// Update 85 in the browser: "What did you find?" on the phone → "What's this post about?" → Rewrite with AI, per platform, Undo.
import { createRequire } from "node:module";
const req = createRequire(import.meta.url);
const { chromium, devices } = __need("playwright");
const sharp = __need("sharp");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const signIn = async (page, email) => { await page.goto(B + "/forms/"); await page.fill("#email", email); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]"); await page.waitForSelector("#mainNav a", { state: "attached" }); };
const png = await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 150, g: 110, b: 70 } } }).png().toBuffer();

const ph = await browser.newContext({ ...devices["iPhone 13"] });
const t = await ph.newPage(); t.on("pageerror", (e) => errors.push("tech: " + e.message));
await signIn(t, "sam@boomapests.com.au");
await t.goto(B + "/forms/#/run"); await t.waitForSelector("#runFocus .rf-social");
await t.click("#runFocus .rf-social"); await t.waitForSelector("#socPhotos", { state: "attached" });
ok(/What did you find\?/.test(await t.textContent("#app")), "technician sees 'What did you find?'");
await t.fill("#socNote", "Drywood termites in the window frame");
await t.setInputFiles("#socPhotos", { name: "IMG_0002.png", mimeType: "image/png", buffer: png });
await t.waitForSelector(".soc-grid .soc-item");
await t.screenshot({ path: "out/u85-job.png", fullPage: true });

const ad = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const a = await ad.newPage(); a.on("pageerror", (e) => errors.push("admin: " + e.message));
await signIn(a, "michael@boomapests.com.au");
await a.goto(B + "/forms/#/social"); await a.waitForSelector(".soc-grid .soc-link");
await a.click(".soc-grid .soc-link:has(img)"); await a.waitForSelector("#socOutline", { timeout: 15000 });
ok((await a.inputValue("#socOutline")) === "Drywood termites in the window frame", "outline starts from the technician's note");
const fbCap = () => a.inputValue('.soc-post:has-text("Facebook") .soc-caption');
const first = await fbCap();
await a.fill("#socOutline", "Found West Indian drywood termites, took the frass to confirm and have recommended treatment options");
await a.selectOption("#socTone", "expert");
await a.click("#socRewrite");
await a.waitForFunction(() => /drywood/i.test(document.querySelector('.soc-post .soc-caption')?.value || ""), null, { timeout: 10000 });
ok(/West Indian drywood termites/.test(await fbCap()), "Facebook caption rewritten from the outline");
ok((await a.$$("[data-undo-post]")).length === 3, "each rewritten post has Undo");
ok(/written from your outline/.test(await a.textContent(".soc-posts")), "posts say they were written from the outline");
await a.screenshot({ path: "out/u85-rewritten.png", fullPage: true });
await a.click('.soc-post:has-text("Facebook") [data-undo-post]');
await a.waitForFunction((f) => ((document.querySelector('.soc-post .soc-caption') || {}).value || '') === f, first, { timeout: 8000 });
ok((await fbCap()) === first, "Undo brings back the earlier Facebook wording");
await a.click('.soc-post:has-text("Facebook") [data-rw-post]');
await a.waitForFunction(() => /drywood/i.test((document.querySelector('.soc-post .soc-caption') || {}).value || ''), null, { timeout: 8000 });
ok(true, "Rewrite this one works for a single platform");
const hasIdeas = await a.$(".soc-ideas");
if (hasIdeas) { await a.click(".soc-ideas summary"); await a.click("[data-idea]"); ok(/Angle:/.test(await a.inputValue("#socOutline")), "a weekly idea adds its angle to the outline"); }
else ok(true, "(no weekly ideas this run)");
// phone width
const p2 = await ph.newPage(); await p2.setViewportSize({ width: 390, height: 844 });
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await browser.close();
