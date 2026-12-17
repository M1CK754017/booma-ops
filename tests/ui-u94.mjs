import { need as __need } from "./need.mjs";
// Update 94 in the browser: Job value in Book a job, day totals on the schedule, change it in the job window.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const a = await (await browser.newContext({ viewport: { width: 1300, height: 950 } })).newPage(); a.on("pageerror", (e) => errors.push(e.message));
await a.goto(B + "/forms/"); await a.fill("#email", "michael@boomapests.com.au"); await a.fill("#password", "correct-horse-battery"); await a.click("button[type=submit]"); await a.waitForSelector("#mainNav a", { state: "attached" });
const today = await a.evaluate(() => new Date(Date.now() + 36e6).toISOString().slice(0, 10));
// job window: add a value to today's job
await a.goto(B + "/forms/#/schedule/day/" + today + "?job=e1"); await a.waitForSelector(".job-value [data-modal='jv-edit']", { timeout: 15000 });
ok(/Not set/.test(await a.textContent(".job-value")), "the job window shows Job value: Not set");
await a.click("[data-modal='jv-edit']"); await a.fill("#jvVal", "1,250"); await a.fill("#jvNote", "Agreed on the phone");
await a.click("[data-modal='jv-save']"); await a.waitForFunction(() => /1,250/.test(document.querySelector(".job-value")?.textContent || ""));
const jvText = (await a.textContent(".job-value")).replace(/\s+/g, " ");
ok(/\$1,250\.00 incl GST/.test(jvText) && /Agreed on the phone/.test(jvText) && /Not invoiced yet/.test(jvText), "value, note and 'not invoiced yet': " + jvText.slice(0, 120));
await a.screenshot({ path: "out/u94-job.png" });
await a.click("[data-modal-back]", { position: { x: 5, y: 5 } }); await a.waitForTimeout(500);
// day totals
await a.reload(); await a.waitForSelector(".day-head");
ok(/\$1,250/.test(await a.textContent(".tech-grid")), "the day shows the technician's total value");
await a.goto(B + "/forms/#/schedule/week/" + today); await a.waitForSelector(".week-grid"); await a.reload(); await a.waitForSelector(".week-grid .day-value");
ok(/\$1,250/.test(await a.textContent(".week-grid .day-value")), "the week shows each day's total");
// booking form
await a.goto(B + "/forms/#/schedule/new?date=" + today); await a.waitForSelector("#bkValue");
ok(/incl GST/.test(await a.textContent("label[for=bkValue]")), "Book a job has Job value (incl GST)");
await a.fill("#bkValue", "330"); await a.fill("#bkValueNote", "Quoted on site");
ok((await a.inputValue("#bkValue")) === "330", "the value is kept while filling in the form");
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await browser.close();
