import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const { chromium, devices } = __need("playwright");
const sharp = __need("sharp");
const B = "http://localhost:8787";
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
const shot = (n) => page.screenshot({ path: `out/${n}.png`, fullPage: false });

await page.goto(B + "/forms/");
await page.fill("#email", "michael@boomapests.com.au");
await page.fill("#password", "correct-horse-battery");
await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" }); await page.goto(B + "/forms/#/reports"); await page.waitForSelector("text=Start a report");
await shot("01-home");
await page.click("text=+ Pest Service Report");
await page.click('[data-preset=""]');
await page.fill("#custq", "jas");
await page.waitForSelector("[data-contact]");
await shot("02-customer");
await page.click("[data-contact]");
await page.waitForSelector("[data-section=job]");
await page.waitForTimeout(300);
await shot("03-form-top");

// fill job details
await page.fill("[data-path=startTime]", "16:15");
await page.fill("[data-path=finishTime]", "16:45");
await page.click('[data-chip="serviceInterval"][data-value="Other"]');
for (const [path, v] of [["serviceType","Initial"],["serviceType","End of lease"],["propertyType","Domestic"],["buildingType","Single storey"],["buildingType","Highset"]])
  await page.click(`[data-multi="${path}"][data-value="${v}"]`);
for (const p of ["Cockroaches","Spiders","Ants","Other"]) await page.click(`[data-multi="targetPests"][data-value="${p}"]`);
await page.waitForSelector("[data-path=targetPestsOther]");
await page.fill("[data-path=targetPestsOther]", "Silverfish");
await page.fill("[data-path=serviceDate]", "2026-11-11");
// weather
await page.click("[data-weather]");
await page.waitForFunction(() => document.querySelector('[data-path=windSpeed]')?.value === "19");
await page.locator("[data-section=weather]").scrollIntoViewIfNeeded();
await shot("04-weather");
// products
await page.click("[data-add-row=products]");
await page.selectOption('select[data-path="products.0.productId"]', "prd_temprid_75");
await page.fill('[data-path="products.0.totalApplied"]', "1.5");
await page.click("[data-add-row=products]");
await page.selectOption('select[data-path="products.1.productId"]', "prd_biflex_aqua_max");
await page.fill('[data-path="products.1.totalApplied"]', "10");
await page.locator("[data-section=products]").scrollIntoViewIfNeeded();
await shot("05-products");
// risk
for (const k of ["spillKit","msds","ppeAvailable","firstAid","safeToCommence"]) await page.click(`[data-chip="${k}"][data-value="Yes"]`);
for (const p of ["Overalls","Gloves","Respirator"]) await page.click(`[data-multi="ppeUsed"][data-value="${p}"]`);
// comments via library
await page.selectOption('select[data-comment-for="technicianComments"]', { label: "Low activity – preventative" });
// photo
const img = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: { r: 120, g: 160, b: 130 } } }).jpeg().toBuffer();
writeFileSync("out/photo.jpg", img);
await page.setInputFiles('input[data-photo-input="photos"]', "out/photo.jpg");
await page.waitForSelector(".photo-item img");
// report photo
await page.setInputFiles('input[data-photo-input="reportPhoto"]', "out/house.jpg");
await page.waitForSelector(".cover-photo img");
await page.locator("[data-section=reportPhoto]").scrollIntoViewIfNeeded();
await shot("06a-report-photo");
// second additional photo + comments
await page.setInputFiles('input[data-photo-input="photos"]', "out/detail.jpg");
await page.waitForSelector('[data-path="photos.1.caption"]');
await page.fill('[data-path="photos.0.caption"]', "Gel bait placed along kitchen cabinet hinges and under the sink.");
await page.fill('[data-path="photos.1.caption"]', "Rear perimeter treated; leaf litter against the wall should be cleared.");
await page.locator("[data-section=photos]").scrollIntoViewIfNeeded();
await shot("06-signoff");

await page.click('[data-chip="baitStationsServiced"][data-value="No"]');
// submit with one thing missing: clear finish time
await page.fill("[data-path=finishTime]", "");
await page.click("#submitBtn");
await page.waitForSelector(".has-error");
await shot("07-errors");
await page.fill("[data-path=finishTime]", "16:45");
await page.waitForTimeout(1500);
await page.click("#submitBtn");
await page.waitForSelector("text=Send to customer");
await shot("08-done");
const id = page.url().split("/done/")[1];

// report + pdf
const rpage = await ctx.newPage();
await rpage.setViewportSize({ width: 900, height: 1200 });
await rpage.goto(B + "/reports/" + id);
await rpage.screenshot({ path: "out/09-report-web.png", fullPage: true });
const pdf = await page.request.get(B + "/api/submissions/" + id + "/pdf");
console.log("pdf status", pdf.status(), pdf.headers()["content-type"], pdf.headers()["content-disposition"]);
writeFileSync("out/report.pdf", await pdf.body());

// draft restore after offline edit
await page.goto(B + "/forms/#/new/pest-service-report?contact=c_jasmin&preset=");
await page.waitForSelector("[data-section=job]");
await page.waitForTimeout(1600);
await ctx.setOffline(true);
await page.fill("[data-path=finishTime]", "09:30");
await page.waitForTimeout(1600);
console.log("offline status:", await page.textContent("#saveStatus"));
await ctx.setOffline(false);
await page.reload(); await page.waitForSelector("[data-section=job]");
console.log("after reload finishTime =", await page.inputValue("[data-path=finishTime]"));
await page.waitForTimeout(1600);
console.log("status:", await page.textContent("#saveStatus"));
await page.goto(B + "/forms/#/reports"); await page.waitForSelector("text=In progress");
await shot("10-home-after");
console.log("errors:", errors.length ? errors : "none");
await browser.close();
