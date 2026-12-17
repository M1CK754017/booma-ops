import { need as __need } from "./need.mjs";
// Update 77 in the browser (iPhone size): the technician's job screen – one job, big buttons, every detail; stepping through to the next job.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "sam@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
await page.evaluate(() => sessionStorage.removeItem("booma.runFocus"));
await page.goto(B + "/forms/#/run"); await page.waitForSelector("#runFocus .rf-name");
await page.waitForFunction(() => /Today in/.test(document.getElementById("runFocus").textContent));
ok((await page.textContent(".rf-bar")).startsWith("Job 1 of 2 · Not started"), "Job 1 of 2 · Not started");
ok((await page.textContent(".rf-name")) === "Jasmin Spletter" && /259 Brighton Road/.test(await page.textContent(".rf-addr")), "customer name and address");
const chips = await page.$$eval(".rf-chip", (e) => e.map((x) => x.textContent));
ok(chips[0] === "8:00am–9:00am" && /^BPC-J/.test(chips[1]) && chips.includes("Confirmed"), "chips: " + chips.join(" | "));
const tiles = await page.$$eval(".rf-tile", (e) => e.map((x) => [x.tagName, x.textContent.trim(), x.getAttribute("href") || ""]));
ok(tiles[0][1] === "Navigate" && /maps/.test(tiles[0][2]) && tiles[1][1] === "Text" && tiles[2][1] === "Call" && tiles[2][2] === "tel:+61447895616" && tiles[3][1] === "Report" && /#\/new\/pest-service-report/.test(tiles[3][2]), "tiles: " + JSON.stringify(tiles));
const big = await page.$eval(".rf-tile", (e) => e.getBoundingClientRect().height);
ok(big >= 100, "tiles are at least 100px tall (" + Math.round(big) + ")");
const det = await page.textContent(".rf-details");
ok(/Booking notes: Dog in yard/.test(det) && /Who’s there/.test(det) && /Last visit/.test(det) && /Nothing owing/.test(det) && /No pre-service advice/.test(det), "details sections shown");
await page.screenshot({ path: "out/u77-before.png", fullPage: true });

// start the day from the big button
await page.click(".rf-next[data-wd=start]"); await page.waitForSelector("#wdStartForm");
await page.selectOption("#wdVehicle", "veh_ute"); await page.fill("#wdOdo", "45012"); await page.click("#wdStartForm button[type=submit]");
await page.waitForSelector(".rf-next[data-step=travel]");
ok((await page.textContent(".rf-next")) === "On my way", "after Start day the big button is On my way");
await page.click(".rf-next[data-step=travel]");
await page.waitForSelector("#runFocus .text-sheet");
const chipH = await page.$eval("#runFocus .text-sheet .chip", (e) => e.getBoundingClientRect().height);
ok(chipH >= 56, "text sheet opens inside the job screen with big buttons (" + Math.round(chipH) + "px)");
await page.screenshot({ path: "out/u77-text.png", fullPage: true });
await page.click("#runFocus [data-wd=cancel]");
await page.waitForSelector(".rf-next[data-step=arrive]");
ok(/Travelling/.test(await page.textContent(".rf-bar")) && /On my way/.test(await page.textContent(".rf-trail")), "Travelling, with the time so far");
await page.click(".rf-next[data-step=arrive]"); await page.waitForSelector(".rf-next[data-step=job_start]");
await page.click(".rf-next[data-step=job_start]"); await page.waitForSelector(".rf-next[data-step=job_finish]");
ok(/On the job/.test(await page.textContent(".rf-bar")), "On the job");
await page.click(".rf-next[data-step=job_finish]");
await page.waitForFunction(() => /^#\/new\//.test(location.hash), null, { timeout: 5000 });
ok(true, "Finish job goes to the report (none yet)");
await page.goto(B + "/forms/#/run"); await page.waitForSelector("#runFocus .rf-name");
await page.waitForFunction(() => /^Job 2 of 2/.test(document.querySelector(".rf-bar").textContent));
ok(/1:00pm–3:00pm/.test(await page.textContent(".rf-chips")) && (await page.textContent(".rf-next")) === "On my way", "back from the report: straight onto job 2 (1:00pm), On my way");
// All jobs → Show this job on the finished one
await page.click("[data-run-all]");
await page.click(".run-list li:first-child [data-run-focus]");
await page.waitForFunction(() => /^Job 1 of 2/.test(document.querySelector(".rf-bar").textContent));
ok(/Finished/.test(await page.textContent(".rf-donebox")) && /^Next job: /.test(await page.textContent(".rf-next")), "job 1 shows Finished with a Next job button");
await page.screenshot({ path: "out/u77-finished.png", fullPage: true });
await page.click(".rf-next[data-run-focus]");
await page.waitForFunction(() => /^Job 2 of 2/.test(document.querySelector(".rf-bar").textContent));
ok(true, "Next job opens job 2");
await page.click("[data-run-all]"); await page.click(".run-list li:first-child [data-run-focus]");
await page.waitForFunction(() => /^Job 1 of 2/.test(document.querySelector(".rf-bar").textContent));
// remembered when coming back
await page.goto(B + "/forms/#/customers"); await page.goto(B + "/forms/#/run"); await page.waitForSelector("#runFocus .rf-bar");
ok(/^Job 1 of 2/.test(await page.textContent(".rf-bar")), "the chosen job is remembered");
// tomorrow keeps the plain list
await page.goto(B + "/forms/#/run/tomorrow"); await page.waitForSelector(".run-list, .card");
ok(!(await page.$("#runFocus")), "tomorrow: the plain list, no job screen");
console.log("page errors:", errors.length ? errors.join(" | ") : "none");
if (errors.length) process.exitCode = 1;
await browser.close();
