import { need as __need } from "./need.mjs";
// Update 84 in the browser: payroll settings, the technician's pay details, sending to Xero, timesheets and a draft pay run.
import { createRequire } from "node:module";
const req = createRequire(import.meta.url);
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const signIn = async (page, email) => { await page.goto(B + "/forms/"); await page.fill("#email", email); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]"); await page.waitForSelector("#mainNav a", { state: "attached" }); };

const ad = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const a = await ad.newPage(); a.on("pageerror", (e) => errors.push("admin: " + e.message));
await signIn(a, "michael@boomapests.com.au");
await a.goto(B + "/forms/#/settings/payroll"); await a.waitForSelector("#pyOn");
await a.check("#pyOn"); await a.click("#pySave"); await a.waitForSelector("text=doesn’t have permission");
ok(true, "turning payroll on asks to reconnect Xero for payroll permission");
await a.evaluate(() => fetch("/__test/payroll-setup"));
await a.reload(); await a.waitForSelector("#pyCal");
await a.selectOption("#pyCal", "cal-1"); await a.selectOption("#pyRate_ordinary", "er-ord"); await a.selectOption("#pyRate_overtime", "er-ot"); await a.selectOption("#pyRate_saturday", "er-sat");
await a.selectOption("#pyLeave_annual", "lt-annual"); await a.click("#pySave"); await a.waitForSelector("a:has-text('Open payroll')");
ok(true, "calendar, earnings rates and leave types chosen");

// the technician gives their details and pay details
const ph = await browser.newContext({ ...devices["iPhone 13"] });
const t = await ph.newPage(); t.on("pageerror", (e) => errors.push("tech: " + e.message));
await signIn(t, "sam@boomapests.com.au");
await t.goto(B + "/forms/#/hr/me"); await t.waitForSelector("#hfEdit");
await t.click("#hfEdit"); await t.fill("#hf_dateOfBirth", "1998-03-14"); await t.fill("#hf_homeAddress", "12 Board Street, Deagon QLD 4017"); await t.fill("#hf_mobile", "0411 222 333");
await t.click("#hfForm button.primary"); await t.waitForSelector("#hrPay");
ok(/Not in Xero Payroll yet/.test(await t.textContent("#hrPay")), "Pay details card shows for the technician");
await t.fill("#pd_tfn", "123 456 789"); await t.fill("#pd_accountName", "S NGUYEN"); await t.fill("#pd_bsb", "064-000"); await t.fill("#pd_accountNumber", "12345678");
await t.fill("#pd_superFund", "AustralianSuper"); await t.fill("#pd_superUsi", "STA0100AU"); await t.fill("#pd_superMember", "998877");
await t.check("#pd_agree"); await t.fill("#pd_typedName", "Sam Nguyen"); await t.click("#pdF button.primary");
ok(await t.waitForSelector(".toast:has-text('tax file number')", { timeout: 5000 }).then(() => true).catch(() => false), "a wrong TFN is caught");
await t.fill("#pd_tfn", "123 456 782"); await t.click("#pdF button.primary");
await t.waitForSelector("#hrPay .pill.warn");
ok(/waiting for the owner/.test(await t.textContent("#hrPay")), "details saved, waiting for the owner");
await t.screenshot({ path: "out/u84-tech.png", fullPage: true });

// the owner sets pay and sends to Xero
await a.goto(B + "/forms/#/hr"); await a.waitForSelector("a.hr-row:has-text('Sam')"); await a.click("a.hr-row:has-text('Sam')"); await a.waitForSelector("#ppF");
await a.click("#hfEdit"); await a.fill("#hf_legalName", "Samuel Nguyen"); await a.fill("#hf_startDate", "2026-11-02"); await a.selectOption("#hf_employmentType", "full_time");
await a.click("#hfForm button.primary"); await a.waitForSelector("#ppF");
await a.fill("#pp_hourlyRate", "32.50"); await a.fill("#pp_hoursPerWeek", "38");
await a.click("#ppSend"); await a.waitForSelector("text=✓ In Xero Payroll");
const pay = await a.textContent("#hrPay");
ok(/ending 782/.test(pay) && /ending 678/.test(pay) && /AustralianSuper/.test(pay), "sent to Xero; only the last 3 digits shown");
await a.screenshot({ path: "out/u84-staff.png", fullPage: true });

// timesheets and pay run
await a.goto(B + "/forms/#/payroll/2026-11-30"); await a.waitForSelector(".pay-grid");
const ord = await a.inputValue('.pay-person input[data-k="ordinary"][data-j="0"]'), ot = await a.inputValue('.pay-person input[data-k="overtime"][data-j="0"]'), sat = await a.inputValue('.pay-person input[data-k="saturday"][data-j="5"]');
ok(ord === "7.6" && ot === "1.4" && sat === "4", "hours from the time records, split as a starting point: " + [ord, ot, sat]);
await a.fill('.pay-person input[data-k="overtime"][data-j="0"]', "0.4"); await a.dispatchEvent('.pay-person input[data-k="overtime"][data-j="0"]', "input");
ok(/20\.00 h/.test(await a.textContent(".pay-total")), "total updates when changed");
await a.click("#paySend"); await a.waitForSelector(".pay-person .pill.ok");
ok(/Sent to Xero/.test(await a.textContent(".pay-person")), "timesheet sent");
await a.click("#payRun"); await a.waitForSelector("text=review and post it in Xero");
ok(true, "draft pay run started");
await a.screenshot({ path: "out/u84-payroll.png", fullPage: true });

ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close();
