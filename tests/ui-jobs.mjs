import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
let day = new Date(Date.parse(today + "T00:00:00Z") + 7 * 864e5); while ([0, 6].includes(day.getUTCDay())) day = new Date(day.getTime() + 864e5); day = day.toISOString().slice(0, 10);

// settings
await page.goto(B + "/forms/#/settings/jobs"); await page.waitForSelector("#jobsSettingsForm");
const sel = async (n) => page.$eval(`#jobsSettingsForm [name=${n}]`, (e) => e.options[e.selectedIndex].text);
ok((await sel("pipelineId")) === "Quotes" && (await sel("bookedStageId")) === "Booked - Job Confirmed" && (await sel("completedStageId")) === "Job Completed", "settings pre-filled: Quotes → Booked - Job Confirmed / Job Completed");
await page.click("#jobsSettingsForm button[type=submit]"); await page.waitForSelector("text=Saved");
await page.screenshot({ path: "out/j-1-settings.png" });

// book a recurring quarterly job x 4
await page.goto(B + "/forms/#/schedule/new?date=" + day); await page.waitForSelector("#bkQ");
await page.fill("#bkQ", "jas"); await page.waitForSelector("[data-bk-contact]"); await page.click("[data-bk-contact]"); await page.waitForSelector("#bkChange");
await page.fill("#bkTitle", "Quarterly pest – Spletter"); await page.selectOption("#bkTech", "u_mj"); await page.fill("#bkStart", "09:00");
await page.click('[data-bk-rec="1"]'); await page.waitForSelector(".series-list li");
ok((await page.inputValue("#recCount")) === "20", "quarterly defaults to 20 jobs");
await page.click('[data-freq="yearly"]'); await page.waitForFunction(() => document.getElementById("recCount").value === "10");
ok((await page.locator(".series-list li").count()) === 10, "yearly defaults to 10, list of 10 dates");
await page.click('[data-freq="quarterly"]'); await page.waitForSelector(".series-list li");
await page.fill("#recCount", "4"); await page.waitForFunction(() => document.querySelectorAll(".series-list li").length === 4);
console.log("  dates:", (await page.locator(".series-list li").allInnerTexts()).map((t) => t.replace(/\s+/g, " ")).join(" / "));
await page.screenshot({ path: "out/j-2-book-recurring.png", fullPage: true });
await page.click("#bkGo"); await page.waitForSelector("text=See the schedule", { timeout: 20000 });
console.log("  result:", (await page.textContent("#bookForm")).replace(/\s+/g, " ").slice(0, 160));
ok((await page.textContent("#bookForm")).includes("The other 3 visits are planned"), "first job booked, 3 planned (update 48)");

// job window: complete (first job), with follow-up by hand
await page.goto(B + "/forms/#/schedule/day/" + day); await page.waitForSelector(".job");
await page.click('.job:has-text("Quarterly pest")'); await page.waitForSelector(".modal");
console.log("  modal:", (await page.textContent(".modal")).replace(/\s+/g, " ").slice(0, 200));
ok((await page.textContent(".modal")).includes("Recurring job 1 of 4"), "shows job 1 of 4");
await page.click('[data-modal="complete"]'); await page.waitForSelector("#completeForm");
ok(await page.isChecked("#completeForm [name=review]"), "review ticked on the first job");
await page.check("#fuOn"); await page.waitForSelector("[name=fuDate]");
await page.screenshot({ path: "out/j-3-complete.png", fullPage: true });
await page.click('#completeForm button[type=submit]'); await page.waitForSelector("text=Job completed");
console.log("  steps:", (await page.locator(".modal li").allInnerTexts()).map((t) => t.replace(/\s+/g, " ")).join(" | "));
await page.screenshot({ path: "out/j-4-completed.png" });
await page.click('[data-modal="close"]'); await page.waitForSelector(".job.done");
ok(true, "job shows as done on the schedule");

// job 2: not confirmed -> confirm; review off
const d2 = await page.evaluate(async (d) => (await (await fetch("/api/schedule/series/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date: d, frequency: "quarterly", count: 4 }) })).json()).dates[1], day);
await page.goto(B + "/forms/#/schedule/week/" + d2); await page.waitForSelector(".sched-range"); await page.waitForTimeout(500);
// update 48: job 2 is a planned visit; book it from the schedule, then confirm and complete it
await page.click('.job.planned:has-text("(2/4)")'); await page.waitForSelector('.modal a:has-text("Book this visit")');
await page.click('.modal a:has-text("Book this visit")'); await page.waitForSelector("#bkTitle");
await page.click('[data-bk-conf="0"]'); await page.click("#bkGo"); await page.waitForSelector(".toast:has-text('booked')");
await page.goto(B + "/forms/#/schedule/week/" + d2); await page.waitForSelector(".sched-range"); await page.waitForTimeout(800);
const j2 = page.locator('.job:not(.planned):has-text("(2/4)")');
if (await j2.count()) {
  ok((await j2.first().innerText()).includes("not confirmed"), "job 2 booked, not confirmed");
  await j2.first().click(); await page.waitForSelector('[data-modal="confirm-job"]');
  await page.click('[data-modal="confirm-job"]'); await page.waitForSelector("text=Job confirmed");
  ok(true, "Confirm job works");
  await page.click('.job:not(.planned):has-text("(2/4)")'); await page.click('[data-modal="complete"]'); await page.waitForSelector("#completeForm");
  ok(!(await page.isChecked("#completeForm [name=review]")), "review unticked on job 2 (first job only)");
  await page.click('[data-modal="close"]');
  await page.click('.job:has-text("(2/4)")'); await page.click('[data-modal="stop"]'); await page.click('[data-modal="stop-go"]');
  await page.waitForSelector("text=job(s) cancelled"); console.log("  stop:", await page.textContent(".modal p"));
} else console.log("FAIL: job 2 not found in month view"), process.exitCode = 1;

// drafts: delete from lists; quote withdraw; invoice issue date
await page.goto(B + "/forms/#/quote/start"); await page.fill("#qCustQ", "jas"); await page.waitForSelector("[data-q-contact]"); await page.click("[data-q-contact]");
await page.waitForSelector("#qTitle"); await page.fill("#qTitle", "Delete me"); await page.fill("#qd_0_0", "x"); await page.fill("#qp_0_0", "10"); await page.click("#qSaveDraft"); await page.waitForSelector("table.dt .row-del");
await page.click("table.dt .row-del"); await page.click("table.dt .row-del"); await page.waitForSelector("text=Draft quote deleted");
ok(await page.locator("text=Delete me").count() === 0, "draft quote deleted from the list");
await page.goto(B + "/forms/#/quote/start"); await page.fill("#qCustQ", "jas"); await page.waitForSelector("[data-q-contact]"); await page.click("[data-q-contact]");
await page.waitForSelector("#qTitle"); await page.fill("#qTitle", "Withdraw me"); await page.fill("#qd_0_0", "Proofing"); await page.fill("#qp_0_0", "500"); await page.click("#qNext"); await page.waitForSelector('[data-q-send="link"]');
await page.click('[data-q-send="link"]'); await page.waitForSelector("#qWithdraw"); await page.click("#qWithdraw"); await page.click("#qWithdraw"); await page.waitForSelector("text=Withdrawn");
ok((await page.textContent(".alert.warn")).includes("no longer available"), "quote withdrawn");
await page.goto(B + "/forms/#/invoice/start"); await page.fill("#invCustQ", "jas").catch(() => {});
await page.waitForSelector("[data-inv-contact]"); await page.click("[data-inv-contact]"); await page.waitForSelector("#issueDate");
const back = new Date(Date.parse(today + "T00:00:00Z") - 5 * 864e5).toISOString().slice(0, 10);
await page.fill("#issueDate", back); await page.dispatchEvent("#issueDate", "input");
ok((await page.inputValue("#dueDate")) === new Date(Date.parse(back + "T00:00:00Z") + 3 * 864e5).toISOString().slice(0, 10), "due date follows the issue date");
await page.fill("#ld_0", "Follow-up visit"); await page.fill("#lp_0", "150");
await page.click("#invSaveDraft").catch(() => {}); await page.waitForTimeout(800);
await page.goto(B + "/forms/#/invoices/drafts"); await page.waitForSelector("table.dt .row-del");
await page.screenshot({ path: "out/j-5-drafts.png" });
const n0 = await page.locator("table.dt .row-del").count(); await page.click("table.dt .row-del >> nth=0"); await page.click("table.dt .row-del >> nth=0"); await page.waitForSelector("text=Draft invoice deleted");
ok((await page.locator("table.dt .row-del").count()) === n0 - 1, "draft invoice deleted from the list");
// home income
await page.goto(B + "/forms/#/"); await page.waitForSelector(".money");
console.log("  money:", (await page.locator(".money").innerText()).replace(/\s+/g, " "));
await page.locator(".money").scrollIntoViewIfNeeded(); await page.screenshot({ path: "out/j-6-home.png", fullPage: true });
console.log("page errors:", errors.length ? errors : "none"); await browser.close();
