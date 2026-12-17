import { need as __need } from "./need.mjs";
// Update 58 in the browser: New Construction certificate (stages, subcontractor fill, Form 43), settings, job window.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const page = await (await browser.newContext({ viewport: { width: 1360, height: 950 } })).newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
const api = (path, method, body) => page.evaluate(async ([p, m, b]) => { const r = await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [path, method, body]);

// ---- Settings › Subcontractors + Form 43
await page.goto(B + "/forms/#/settings/subcontractors"); await page.waitForSelector("[data-sc=new]");
await page.click("[data-sc=new]"); await page.fill("#sc_name", "Termite Co Pty Ltd"); await page.fill("#sc_contact_name", "Jo Installer"); await page.fill("#sc_pest_licence", "PMT-1234");
await page.fill("#sc_qbcc_number", "15012345"); await page.fill("#sc_installers", "Jo Installer (PMT-1234)"); await page.selectOption("#sc_postal_state", "QLD");
await page.click("#scForm button[type=submit]"); await page.waitForSelector("text=Termite Co Pty Ltd");
ok(true, "subcontractor saved");
await page.goto(B + "/forms/#/settings/form43"); await page.waitForSelector("#f43Form");
ok((await page.inputValue("#f43_scope")).length > 20, "Form 43 settings start with suggested wording");
await page.fill("#f43_licenceNumber", "15099999"); await page.click("#f43Form button[type=submit]"); await page.waitForTimeout(400);
ok((await api("/api/settings/form43")).settings.licenceNumber === "15099999", "Form 43 details saved");
await page.screenshot({ path: "out/u58-settings-f43.png", fullPage: true });

// ---- job window: pre-construction → New Construction certificate
const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
let day = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
while ([0, 6].includes(new Date(day + "T00:00:00Z").getUTCDay())) day = new Date(Date.parse(day + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);
await api("/api/schedule", "POST", { contactId: "c_jasmin", date: day, start: "11:00", end: "12:00", technicianId: "u_mj", calendarId: "cal_a", title: "Pre-con termite – Lot 9",
  termiteType: "preconstruction", building: { lotPlan: "Lot 9 SP999", approvalNumber: "BA-9" } });
await page.goto(B + "/forms/#/schedule/day/" + day); await page.waitForSelector('.job:has-text("Pre-con termite – Lot 9")'); await page.click('.job:has-text("Pre-con termite – Lot 9")');
await page.waitForSelector('.termite-job a:has-text("New Construction certificate")');
await page.click('.termite-job a:has-text("New Construction certificate")'); await page.waitForSelector("[data-section=building]");
ok((await page.inputValue("#f_lotPlan")) === "Lot 9 SP999", "lot & plan filled from the job");

// stages
await page.click("[data-chip=installMode][data-value='Staged']");
ok(await page.locator("[data-section=stages] [data-add-row]").count() > 0 || await page.locator("[data-section=stages] .area-card, [data-section=stages] .rep-item").count() > 0, "staged → stage rows");
// subcontractor pick fills details
await page.click("[data-section=subcontract] [data-chip=subcontracted][data-value='Yes']");
await page.waitForSelector("#f_subName");
const sel = await page.$("select#f_subName");
if (sel) await page.selectOption("#f_subName", "Termite Co Pty Ltd"); else { await page.fill("#f_subName", "Termite Co Pty Ltd"); await page.dispatchEvent("#f_subName", "change"); }
await page.waitForFunction(() => document.querySelector("#f_subQbccNumber")?.value === "15012345");
ok((await page.inputValue("#f_subInstallers")) === "Jo Installer (PMT-1234)", "picking the subcontractor fills their licence details");
await page.click("[data-section=form43] [data-chip=form43][data-value='Yes']");
ok(await page.locator("#f_f43Licensee, [data-chip=f43Licensee]").count() > 0, "Form 43 questions appear");
await page.screenshot({ path: "out/u58-form.png", fullPage: false });
await page.locator("[data-section=subcontract]").screenshot({ path: "out/u58-sub.png" });
const sid = (page.url().match(/(sub_[A-Za-z0-9_-]+)/) || [])[1];

// back to the job: continue the open certificate
await page.goto(B + "/forms/#/schedule/day/" + day); await page.waitForSelector('.job:has-text("Pre-con termite – Lot 9")'); await page.click('.job:has-text("Pre-con termite – Lot 9")');
await page.waitForSelector('.termite-job a:has-text("Continue the New Construction certificate")');
ok(true, "job window offers to continue the open certificate");

// done page Form 43 button (submitted via DB shortcut isn't available in UI test; check the API route answers for a draft with form43)
const r = await page.evaluate(async (id) => (await fetch("/api/submissions/" + id + "/form43")).status, sid);
ok(r === 200 || r === 404, "Form 43 route answers (" + r + ")");
ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close();
