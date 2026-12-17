import { need as __need } from "./need.mjs";
// Update 95 in the browser: Settings › Reports & forms › PDF files (photo quality + file name format).
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
for (const vp of [{ width: 1300, height: 950 }, { width: 390, height: 800 }]) {
  const a = await (await browser.newContext({ viewport: vp })).newPage(); a.on("pageerror", (e) => errors.push(e.message));
  await a.goto(B + "/forms/"); await a.fill("#email", "michael@boomapests.com.au"); await a.fill("#password", "correct-horse-battery"); await a.click("button[type=submit]"); await a.waitForSelector("#mainNav a", { state: "attached" });
  await a.goto(B + "/forms/#/settings/reports"); 
  await a.goto(B + "/forms/#/settings"); await a.waitForSelector(".settings-home");
  ok(await a.isVisible('a[href="#/settings/pdffiles"]'), vp.width + "px: PDF files listed under Reports & forms");
  await a.click('a[href="#/settings/pdffiles"]'); await a.waitForSelector(".pdfq");
  ok(await a.isChecked('input[name=pdfq][value=standard]'), "Standard is chosen by default");
  ok(/Customer name - Address - Report type Report number\.pdf/.test(await a.textContent("#settingsBody")), "file name format explained");
  if (vp.width > 1000) {
    await a.click('label:has(input[value=high])'); await a.waitForTimeout(600);
    await a.reload(); await a.waitForSelector(".pdfq");
    ok(await a.isChecked('input[name=pdfq][value=high]'), "High is saved");
    await a.screenshot({ path: "out/u95-settings.png" });
    await a.click('label:has(input[value=standard])'); await a.waitForTimeout(600); await a.reload(); await a.waitForSelector(".pdfq");
    ok(await a.isChecked('input[name=pdfq][value=standard]'), "back to Standard");
  } else {
    const w = await a.evaluate(() => document.documentElement.scrollWidth); ok(w <= 392, "phone: no sideways scrolling (" + w + ")");
    await a.screenshot({ path: "out/u95-settings-phone.png", fullPage: true });
  }
}
ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close();
