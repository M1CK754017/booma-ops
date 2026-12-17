import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch();
const errors = [];
async function signIn(ctx) {
  const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(B + "/forms/");
  await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
  await page.waitForSelector("#mainNav a", { state: "attached" }); await page.goto(B + "/forms/#/reports"); await page.waitForSelector("text=Start a report");
  return page;
}
// desktop
const page = await signIn(await browser.newContext({ viewport: { width: 1360, height: 860 } }));
await page.click('a[href="#/schedule"]'); await page.waitForSelector(".week-grid");
console.log("week: jobs shown =", await page.locator(".job").count(), "| technicians:", (await page.locator("[data-tech]").allTextContents()).join(", "));
await page.screenshot({ path: "out/c-1-week.png" });
// drag e2 (today) to the day after tomorrow
const cols = page.locator(".week-grid .day-col");
const src = page.locator('[data-job="e2"]');
const fromDate = await src.evaluate((el) => el.closest("[data-drop-date]").getAttribute("data-drop-date"));
const idx = await cols.evaluateAll((els, d) => els.findIndex((e) => e.getAttribute("data-drop-date") === d), fromDate);
const targetIdx = idx < 5 ? idx + 1 : idx - 1;
const targetDate = await cols.nth(targetIdx).getAttribute("data-drop-date");
await src.dragTo(cols.nth(targetIdx));
await page.waitForSelector("text=Move this job?");
await page.screenshot({ path: "out/c-2-move.png" });
await page.click('[data-modal="confirm-move"]');
await page.waitForSelector("text=Job updated");
const nowDate = await page.locator('[data-job="e2"]').evaluate((el) => el.closest("[data-drop-date]").getAttribute("data-drop-date"));
console.log("drag: e2 moved", fromDate, "->", nowDate, nowDate === targetDate ? "(as dropped)" : "(WRONG)");
// open + edit
await page.click('[data-job="e3"]'); await page.waitForSelector('[data-modal="edit"]');
await page.screenshot({ path: "out/c-3-detail.png" });
await page.click('[data-modal="edit"]'); await page.waitForSelector("#jobForm");
await page.fill('#jobForm [name="start"]', "14:00"); await page.fill('#jobForm [name="end"]', "16:00");
await page.selectOption('#jobForm [name="technicianId"]', { label: "Sam Nguyen" });
await page.screenshot({ path: "out/c-4-edit.png" });
await page.waitForTimeout(3500);
await page.click("#jobForm button[type=submit]"); await page.waitForSelector("#jobForm", { state: "detached" });
console.log("edit: e3 now reads:", (await page.locator('[data-job="e3"]').innerText()).replace(/\n/g, " | "));
// filter by technician
await page.click('[data-tech="u_sam"]');
console.log("filter Sam: jobs shown =", await page.locator(".job").count());
await page.click('[data-tech="all"]');
// day view with technician columns
await page.goto(B + "/forms/#/schedule/day"); await page.waitForSelector(".day-col");
console.log("day: technician columns =", await page.locator(".tech-grid .day-col").count());
await page.screenshot({ path: "out/c-5-day.png" });
// month
await page.goto(B + "/forms/#/schedule/month"); await page.waitForSelector(".month-grid");
console.log("month: cells =", await page.locator(".mcell").count(), "| jobs listed =", await page.locator(".mjob").count());
await page.screenshot({ path: "out/c-6-month.png" });
await page.click(".mcell.today .mday"); await page.waitForSelector(".sched-range");
console.log("tap a day in month ->", page.url().split("#")[1]);
// phone
const phone = await signIn(await browser.newContext({ ...devices["iPhone 13"] }));
await phone.goto(B + "/forms/#/schedule/week"); await phone.waitForSelector(".week-grid");
await phone.screenshot({ path: "out/c-7-phone-week.png" });
await phone.goto(B + "/forms/#/schedule/month"); await phone.waitForSelector(".month-grid");
await phone.screenshot({ path: "out/c-8-phone-month.png" });
console.log("page errors:", errors.length ? errors : "none");
await browser.close();
