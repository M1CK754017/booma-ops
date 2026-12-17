import { need as __need } from "./need.mjs";
// Update 50 in the browser: My email signature (More), Settings › Email signature, live preview, save, copy, phone layout.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const ctx = await browser.newContext({ viewport: { width: 1360, height: 950 }, permissions: ["clipboard-read", "clipboard-write"] });
const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });

await page.goto(B + "/forms/#/more"); await page.click("a[href='#/signature']"); await page.waitForSelector("#sgTitle");
const frame = () => page.frameLocator("#sgPreview");
await frame().locator("text=Kind regards").waitFor();
await page.fill("#sgTitle", "Owner · Senior Technician"); await page.fill("#sgMobile", "0400 123 456");
await frame().locator("text=Owner · Senior Technician").waitFor({ timeout: 5000 });
ok(true, "live preview updates as you type");
await page.click("#sgSaveMe"); await page.waitForSelector(".toast:has-text('saved')");
await page.fill("#sbTag", "Protecting Brisbane homes"); await page.fill("#sbWeb", "boomapests.com.au"); await page.fill("#sbReview", "https://g.page/r/booma/review");
await page.click("label.swatch-pick:has-text('Gold')");
await page.click("#sgSaveBiz"); await page.waitForSelector(".toast:has-text('Business footer saved')");
await page.reload(); await page.waitForSelector("#sgTitle");
ok(await page.inputValue("#sgTitle") === "Owner · Senior Technician" && await page.inputValue("#sbTag") === "Protecting Brisbane homes", "details kept after reload");
await frame().locator("text=Leave us a Google review").waitFor();
ok(true, "review link in the signature");
await page.fill("#sbReview", "http://bad"); await page.click("#sgSaveBiz"); await page.waitForSelector(".toast:has-text('https://')");
ok(true, "bad link refused with a message");
await page.click("#sgCopyHtml"); await page.waitForSelector(".toast:has-text('HTML code copied')");
const clip = await page.evaluate(() => navigator.clipboard.readText());
ok(/Owner · Senior Technician/.test(clip) && /\/e\/logo\.png/.test(clip), "HTML copied for HighLevel");
await page.click("#sgCopy"); await page.waitForSelector(".toast:has-text('copied')");
ok(true, "signature copied for Gmail/Outlook");
await page.screenshot({ path: "out/u50-desktop.png" });

await page.goto(B + "/forms/#/settings/signature"); await page.waitForSelector("#sbName");
ok((await page.locator(".settings-tabs a.on").innerText()) === "Email signature", "Settings › Email signature tab");

const m = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, storageState: await ctx.storageState() });
const mp = await m.newPage(); mp.on("pageerror", (e) => errors.push(e.message));
await mp.goto(B + "/forms/#/signature"); await mp.waitForSelector("#sgTitle");
const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
ok(!overflow, "phone: no sideways scrolling");
await mp.screenshot({ path: "out/u50-phone.png", fullPage: true });
console.log("page errors:", errors.join(" | ") || "none");
await browser.close();
