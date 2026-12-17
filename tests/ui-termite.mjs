import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
const shot = (n) => page.screenshot({ path: `out/t-${n}.png` });
await page.goto(B + "/forms/");
await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" }); await page.goto(B + "/forms/#/reports"); await page.waitForSelector("text=Start a report");
await page.click("text=+ Termite Inspection");
await page.waitForSelector("#presetChips");
await page.fill("#custq", "jas"); await page.waitForSelector("[data-contact]"); await page.click("[data-contact]");
await page.waitForSelector("[data-section=areas]");
await page.waitForTimeout(300);
console.log("area cards:", await page.$$eval(".area-card", (c) => c.length));
// property
await page.selectOption('select[data-path="facadeFaces"]', "East");
await page.selectOption('select[data-path="topography"]', "Falls to the west");
await page.setInputFiles('input[data-photo-input="reportPhoto"]', "out/house.jpg");
await page.waitForSelector(".cover-photo img");
// area 1: front of house
await page.locator("[data-section=areas]").scrollIntoViewIfNeeded();
await shot("1-area-list");
await page.click('[data-open-row="areas"][data-index="0"]');
await page.waitForSelector(".area-card.open");
await page.setInputFiles('input[data-photo-input="areas.0.photos"]', "out/house.jpg");
await page.waitForSelector(".area-card.open .photo img");
await page.click('[data-cond-open="areas.0.conditionItems"]'); await page.waitForSelector(".cond-picker");
// update 96: front of house lists the Outside walls observations; tap one, then what caused it
await page.locator('[data-cond-add="areas.0.conditionItems"][data-id="OBS-O02"]').evaluate((el) => el.scrollIntoView({ block: "center" }));
await page.click('[data-cond-add="areas.0.conditionItems"][data-id="OBS-O02"]');
await page.click('[data-cond-choice="areas.0.conditionItems.0"][data-value="dense shrubs"]');
await page.locator('[data-cond-add="areas.0.conditionItems"][data-id="OBS-B02"]').evaluate((el) => el.scrollIntoView({ block: "center" }));
await page.click('[data-cond-add="areas.0.conditionItems"][data-id="OBS-B02"]');
await page.click('[data-cond-choice="areas.0.conditionItems.1"][data-value="soil"]');
await page.click('[data-cond-close="areas.0.conditionItems"]');
await page.click('[data-chip="areas.0.concern"][data-value="Monitor"]');
await page.selectOption('select[data-comment-for="areas.0.observations"]', { label: "Weep holes – keep clear" });
await page.locator(".area-card.open").scrollIntoViewIfNeeded();
await shot("2-area-open");
await page.locator('.cond-item').first().scrollIntoViewIfNeeded();
await shot("3-area-conditions");
await page.click('[data-close-row="areas"]');
await page.waitForTimeout(300);
// kitchen (index 6): workings found -> species appears
await page.click('[data-open-row="areas"][data-index="6"]');
await page.click('[data-multi="areas.6.findings"][data-value="No visible evidence of termites"]');
await page.click('[data-multi="areas.6.findings"][data-value="Termite mud leads / workings"]');
await page.waitForSelector('select[data-path="areas.6.species"]');
await page.selectOption('select[data-path="areas.6.species"]', "Coptotermes");
await page.fill('[data-path="areas.6.affectedElements"]', "Skirting behind the fridge");
await page.click('[data-chip="areas.6.extent"][data-value="Minor / localised"]');
await page.click('[data-cond-open="areas.6.conditionItems"]');
await page.fill('[data-cond-search="areas.6.conditionItems"]', "leak"); await page.waitForSelector('[data-cond-add="areas.6.conditionItems"]');
await page.locator('[data-cond-add="areas.6.conditionItems"]').first().evaluate((el) => el.scrollIntoView({ block: "center" }));
await page.locator('[data-cond-add="areas.6.conditionItems"]').first().click();
await page.click('[data-cond-choice="areas.6.conditionItems.0"][data-value="sink waste or trap"]'); // update 96: what caused it
await page.click('[data-cond-close="areas.6.conditionItems"]');
await page.fill('[data-path="areas.6.moisture"]', "28");
if (!(await page.$('[data-chip="areas.6.concern"][data-value="Action required"].on'))) throw new Error("concern should be raised automatically by the condition");
await page.setInputFiles('input[data-photo-input="areas.6.photos"]', "out/detail.jpg");
await page.waitForSelector(".area-card.open .photo img");
await page.fill('[data-path="areas.6.observations"]', "Mud leads found behind the fridge. Do not disturb.");
await page.locator('[data-multi="areas.6.findings"]').first().scrollIntoViewIfNeeded();
await shot("4-kitchen-findings");
await page.click('[data-close-row="areas"]');
// roof void restricted (14)
await page.click('[data-open-row="areas"][data-index="14"]');
await page.click('[data-chip="areas.14.access"][data-value="Restricted (permanent / locked)"]');
await page.waitForSelector('[data-multi="areas.14.accessReasons"]');
await page.click('[data-multi="areas.14.accessReasons"][data-value="Insulation in roof void"]');
await page.click('[data-close-row="areas"]');
// add a custom area
await page.click('[data-add-area="areas"]');
await page.waitForSelector(".area-card.open");
await page.selectOption('select[data-combo="areas.19.area"]', "__other");
await page.fill('input.combo-other[data-path="areas.19.area"]', "Granny flat");
await page.click('[data-close-row="areas"]');
await page.waitForTimeout(300);
// update 35: add an ensuite (lands at the bottom), move it after the main bedroom, then nudge the granny flat up one
await page.click('[data-add-area="areas"]'); await page.waitForSelector(".area-card.open");
await page.selectOption('select[data-combo="areas.20.area"]', "__other");
await page.fill('input.combo-other[data-path="areas.20.area"]', "Ensuite"); await page.waitForTimeout(400);
await page.selectOption('select[data-move-after="areas"]', { label: "After Bedroom 1 (main)" });
await page.waitForSelector('#area_11');
const names = async () => page.evaluate(async () => { const id = location.hash.split("/edit/")[1]; await new Promise((r) => setTimeout(r, 1500)); return (await (await fetch("/api/submissions/" + id)).json()).submission.data.areas.map((a) => a.area); });
let order = await names();
if (order[10] !== "Bedroom 1 (main)" || order[11] !== "Ensuite" || order[20] !== "Granny flat") throw new Error("move after failed: " + order.join(", "));
console.log("ok - Ensuite moved to just after Bedroom 1 (main), still open:", await page.textContent("#area_11 .row-head span"));
await page.fill('[data-path="areas.11.observations"]', "Typed after moving");
await page.click('[data-close-row="areas"]'); await page.waitForTimeout(300);
await page.click('[data-move-row="areas"][data-index="20"][data-to="19"]');
order = await names();
if (order[19] !== "Granny flat" || order[20] !== "Garden beds & landscaping") throw new Error("move up failed: " + order.slice(17).join(", "));
if (!(await page.$('[data-move-row="areas"][data-index="0"][data-to="-1"][disabled]'))) throw new Error("first area's up arrow should be disabled");
console.log("ok - ↑ moved Granny flat up one; first area can't go up; typed text stayed with the Ensuite:", (await page.evaluate(async () => (await (await fetch("/api/submissions/" + location.hash.split("/edit/")[1])).json()).submission.data.areas[11].observations)));
await page.locator('.area-card:has-text("Ensuite")').scrollIntoViewIfNeeded(); await shot("5b-area-moved");
// more photos on the front of house: main + 4 extra
await page.click('[data-open-row="areas"][data-index="0"]'); await page.waitForSelector(".area-card.open");
await page.setInputFiles('input[data-photo-input="areas.0.photos"]', ["out/detail.jpg", "out/house.jpg", "out/detail.jpg", "out/house.jpg"]);
await page.waitForFunction(() => document.querySelectorAll(".area-card.open .photo img").length === 5, null, { timeout: 30000 });
// mark up the main photo: circle + numbered marker
await page.click('[data-markup="areas.0.photos"][data-index="0"]'); await page.waitForFunction(() => document.querySelector(".markup canvas") && !document.querySelector(".mk-loading"));
{ const bx = await page.locator(".markup canvas").boundingBox(); const P = (x, y) => [bx.x + bx.width * x, bx.y + bx.height * y];
  await page.click('[data-mk-tool="circle"]'); await page.mouse.move(...P(0.25, 0.3)); await page.mouse.down(); await page.mouse.move(...P(0.5, 0.5)); await page.mouse.move(...P(0.75, 0.8)); await page.mouse.up();
  await page.click('[data-mk-tool="number"]'); await page.mouse.click(...P(0.85, 0.2)); }
await page.click('[data-mk="save"]'); await page.waitForSelector(".markup", { state: "detached" });
await page.click('[data-close-row="areas"]'); await page.waitForTimeout(300);
// durable notice found, with a photo
await page.click('[data-chip="durableNotice"][data-value="Yes"]');
await page.waitForSelector('input[data-photo-input="durableNoticePhotos"]', { state: "attached" });
await page.setInputFiles('input[data-photo-input="durableNoticePhotos"]', "out/notice.jpg");
await page.waitForSelector('[data-path="durableNoticePhotos"] .photo img, .photo img[src*="attachments"]');
await page.fill('[data-path="durableNoticeDate"]', "14/03/2019");
await page.waitForTimeout(1500);
await page.locator("[data-section=areas]").scrollIntoViewIfNeeded();
await shot("5-area-list-after");
// recommendations: leave recommendations blank to test error then fill
await page.click('[data-chip="treatmentRecommended"][data-value="Yes"]');
await page.waitForSelector('[data-multi="treatmentOptions"]');
await page.click('[data-multi="treatmentOptions"][data-value="Termite baiting and monitoring system"]');
await page.click('[data-chip="susceptibility"][data-value="High"]');
await page.click('[data-chip="agreementSigned"][data-value="No"]');
await page.click("#submitBtn");
await page.waitForSelector(".has-error");
console.log("errors shown:", await page.$$eval(".field.has-error", (e) => e.length));
await page.selectOption('select[data-comment-for="recommendations"]', { label: "Treatment recommended" });
await page.waitForTimeout(1400);
await page.click("#submitBtn");
await page.waitForSelector("text=Send to customer");
await shot("6-done");
console.log("done:", (await page.textContent(".alert.ok")).trim());
const id = page.url().split("/done/")[1];
const pdf = await page.request.get(B + "/api/submissions/" + id + "/pdf");
console.log("pdf", pdf.status()); writeFileSync("out/termite.pdf", await pdf.body());
// settings lists
await page.goto(B + "/forms/#/settings/lists/termite_conditions"); await page.waitForSelector("#addItem");
await shot("7-lists");
console.log("page errors:", errors.length ? errors : "none");
await browser.close();
