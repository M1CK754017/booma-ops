import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
await ctx.addInitScript(() => {
  window.__trace = [];
  const add = window.addEventListener.bind(window);
  window.addEventListener = (type, fn, o) => add(type, type === "hashchange" ? (ev) => { window.__trace.push("hc:" + location.hash); return fn(ev); } : fn, o);
  document.addEventListener("DOMContentLoaded", () => {
    const app = document.getElementById("app");
    if (app) { const d = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
      Object.defineProperty(app, "innerHTML", { set(v) { const m = /<h1>([^<]{0,20})/.exec(v); if (m && m[1].startsWith("Schedule") && location.hash.startsWith("#/settings")) window.__trace.push("STACK:" + (new Error().stack || "").split("\n").slice(1, 6).map((x) => x.trim().replace(/https?:\/\/[^/]+\/forms\//, "")).join(" <- ")); d.set.call(this, v); }, get() { return d.get.call(this); } }); }
    if (app) new MutationObserver(() => { const h = app.querySelector("h1"); const t = h ? h.textContent.slice(0, 20) : "?"; if (window.__trace.at(-1) !== "h1:" + t) window.__trace.push("h1:" + t); }).observe(app, { childList: true });
  });
});
const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message)); const logs = []; page.on("console", (m) => logs.push(m.type() + ":" + m.text())); page.on("requestfailed", (r) => logs.push("reqfail:" + r.url()));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
await page.goto(B + "/forms/#/schedule/day/" + today); await page.waitForSelector('[data-sheets="open"]');
await page.click('[data-sheets="open"]'); await page.waitForSelector(".modal h2:text('Job sheets')");
await page.click('[data-sh-range="today"]'); await page.selectOption("#shTech", "u_mj");
await page.screenshot({ path: "out/j-1-modal.png" });
const href = await page.getAttribute(".modal a.btn:has-text('View')", "href"); // update 72: "View & print" is now "View"
ok(href === "/jobsheet?range=today&date=" + today + "&tech=u_mj", "View link: " + href);
ok(await page.getAttribute(".modal button.btn.primary", "data-print-pdf") === href + "&format=pdf", "Print / Save PDF is the main button");
const [tab] = await Promise.all([ctx.waitForEvent("page"), page.click(".modal a.btn:has-text('View')")]);
await tab.waitForSelector(".sheet"); 
ok((await tab.locator(".sheet").count()) >= 2, "job sheet opens in a new tab with " + (await tab.locator(".sheet").count()) + " pages");
await tab.screenshot({ path: "out/j-2-sheet.png", fullPage: false });
await tab.close(); await page.bringToFront();
// QR link opens the job window
const qrLink = B + "/forms/#/schedule/day/" + today + "?job=e1";
await page.goto(B + "/forms/#/reports"); await page.goto(qrLink); await page.waitForSelector(".modal");
ok((await page.textContent(".modal")).includes("General pest – Jasmin Spletter"), "QR link opens that job's window");
// email button
await page.goto(B + "/forms/#/schedule/day/" + today); await page.waitForSelector('[data-sheets="open"]'); await page.click('[data-sheets="open"]');
await page.click('[data-sh-range="today"]'); await page.click('[data-sheets="email"]'); await page.waitForSelector("text=Emailed:");
console.log("  ", (await page.textContent("text=Emailed:")).trim());
// leaving while an email is still sending must not pull the Schedule back over the new screen
await page.click('[data-modal="close"]'); await page.click('[data-sheets="open"]'); await page.click('[data-sh-range="today"]');
await page.route("**/api/jobsheet/send", async (r) => { await new Promise((res) => setTimeout(res, 2500)); await r.continue(); });
await page.click('[data-sheets="email"]'); await page.goto(B + "/forms/#/reports"); await page.waitForTimeout(4000);
ok(!(await page.textContent("#app")).includes("Job sheets"), "moving away mid-send stays on the new screen");
await page.unroute("**/api/jobsheet/send");
// users + settings
await page.goto(B + "/forms/#/settings/users"); try { await page.waitForSelector("text=📅 Jobs: Michael Johnson", { timeout: 15000 }); } catch (e) { await page.screenshot({ path: "out/j-fail.png", fullPage: true }); console.log("BODY:", (await page.textContent("#app")).slice(0, 120)); console.log("HASH:", await page.evaluate(() => location.hash)); console.log("TRACE:", (await page.evaluate(() => window.__trace)).slice(-6).join(" > ")); console.log("CONSOLE:", logs.slice(-8).join(" | "));
    await page.evaluate(() => window.dispatchEvent(new HashChangeEvent("hashchange"))); await page.waitForTimeout(3000);
    console.log("AFTER MANUAL HASHCHANGE:", (await page.textContent("#app")).slice(0, 80)); throw e; }
ok(true, "Users page shows the HighLevel link");
await page.click('[data-u="edit"]'); ok(await page.locator("#uGhl").count() === 1, "edit form has the HighLevel technician choice");
await page.goto(B + "/forms/#/settings/jobs"); await page.waitForSelector("#jsAuto");
ok(await page.isChecked("#jsAuto"), "6pm job sheets on by default");
await page.click("#jsAuto"); await page.waitForSelector("text=6pm job sheets off"); await page.click("#jsAuto"); await page.waitForSelector("text=6pm job sheets on");
console.log("page errors:", errors.length ? errors : "none"); await browser.close();
