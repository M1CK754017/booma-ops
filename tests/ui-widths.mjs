import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
const routes = ["#/", "#/customers", "#/schedule/week", "#/quotes/open", "#/invoices/all", "#/reports", "#/reports/recent", "#/services-due", "#/settings", "#/weather", "#/register", "#/start", "#/more", "#/jobs/uninvoiced"];
for (const r of routes) {
  await page.goto(B + "/forms/" + r); await page.waitForTimeout(1800);
  const w = await page.$eval("#app", (el) => Math.round(el.getBoundingClientRect().width));
  console.log(r.padEnd(22), w + "px");
}
await page.goto(B + "/forms/#/customers"); await page.waitForTimeout(1500); await page.screenshot({ path: "out/w-customers.png" });
await page.goto(B + "/forms/#/quotes/open"); await page.waitForTimeout(1500); await page.screenshot({ path: "out/w-quotes.png" });
await page.goto(B + "/forms/#/reports"); await page.waitForTimeout(1500); await page.screenshot({ path: "out/w-reports.png" });
await browser.close();
