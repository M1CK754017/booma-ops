import { need as __need } from "./need.mjs";
// Update 57 in the browser: termite job type when booking, the Termite job panel in the job window, To do programs, builder customers.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const page = await (await browser.newContext({ viewport: { width: 1360, height: 950 } })).newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
const api = (path, method, body) => page.evaluate(async ([p, m, b]) => { const r = await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [path, method, body]);
const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
let day = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
while ([0, 6].includes(new Date(day + "T00:00:00Z").getUTCDay())) day = new Date(Date.parse(day + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);

// ---- booking: title guesses the type, pre-construction shows owner/certifier fields
await page.goto(B + "/forms/#/schedule/new?customer=" + cust.id + "&date=" + day); await page.waitForSelector("#bkTitle");
await page.fill("#bkTitle", "Pre-con termite – Lot 12 Smith St");
ok(await page.locator("#bkTT [data-bk-tt=preconstruction].on").count() === 1, "title 'Pre-con termite' picks Pre-construction");
ok(await page.locator("#bkB_certifierEmail").isVisible(), "owner / certifier / approval fields shown");
ok(!(await page.locator("#bkAgr [data-bk-agr='1'].on").count()), "pre-inspection agreement not ticked for a pre-construction job");
await page.fill("#bkB_ownerName", "Pat Owner"); await page.fill("#bkB_certifierEmail", "bad");
await page.fill("#bkStart", "09:00");
const tech = await page.locator("#bkTech option").count(); if (tech > 1) await page.selectOption("#bkTech", { index: 1 });
await page.click("#bkGo"); await page.waitForTimeout(500);
ok(page.url().includes("schedule/new") && !(await page.$eval("#bkB_certifierEmail", (e) => e.checkValidity())), "bad certifier email stops the booking (browser check)");
await page.fill("#bkB_certifierEmail", "cert@example.com"); await page.fill("#bkB_approvalNumber", "BA-77");
await page.screenshot({ path: "out/u57-book.png", fullPage: true });
await page.click("#bkGo"); await page.waitForURL(/schedule\/day/);

// ---- job window
await page.waitForSelector('.job:has-text("Pre-con termite")'); await page.click('.job:has-text("Pre-con termite")');
await page.waitForSelector(".termite-job");
ok(await page.locator(".termite-job [data-tt=preconstruction].on").count() === 1, "job window shows Pre-construction");
ok((await page.textContent(".termite-job")).includes("BA-77") && (await page.textContent(".termite-job")).includes("Pat Owner"), "building details shown");
await page.locator(".termite-job").screenshot({ path: "out/u57-job.png" });
await page.click(".termite-job [data-tt=installation]"); await page.waitForSelector(".termite-job [data-tt=installation].on");
ok(await page.locator('.termite-job a:has-text("Certificate of Installation")').count() === 1, "installation → + Certificate of Installation");
await page.click('[data-modal="tt-bld-edit"]'); await page.fill("#jbB_lotPlan", "Lot 12 SP123456"); await page.click('[data-modal="tt-bld-save"]');
await page.waitForSelector('.termite-job:has-text("Lot 12 SP123456")');
ok(true, "building details edited in the job window");
await page.click('.termite-job a:has-text("Certificate of Installation")'); await page.waitForSelector("[data-section=certify]", { state: "attached" });
const sid = page.url().match(/edit\/(sub_[^?/]+)/)?.[1] || page.url().split("/").pop();
const subData = (await api("/api/submissions/" + sid)).submission.data;
ok(subData.emailReportTo === "cert@example.com" && subData.ownerName === "Pat Owner", "certificate filled with certifier email + owner");

// ---- To do: open programs
const pr = (await api("/api/termite-programs/open")).programs;
await page.goto(B + "/forms/#/todo"); await page.waitForSelector("#progCard");
ok((await page.textContent("#progCard")).includes("Active termite programs"), "To do shows the programs card (" + pr.length + " open)");

// ---- customer page: builder
await page.goto(B + "/forms/#/customer/" + cust.id); await page.waitForSelector("[data-builder]");
await page.click("[data-builder='1']"); await page.waitForSelector("#builderPill");
ok(true, "Mark as builder → Builder pill");
await page.click("[data-builder='0']"); await page.waitForSelector("[data-builder='1']");
ok(!(await page.locator("#builderPill").count()), "and back");
ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close();
