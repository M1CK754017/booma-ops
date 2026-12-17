import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
async function signIn(ctx) {
  const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
  await page.waitForSelector("#mainNav a", { state: "attached" }); return page;
}
// Settings › Companies on desktop
const desk = await signIn(await browser.newContext({ viewport: { width: 1280, height: 900 } }));
await desk.goto(B + "/forms/#/settings/companies"); await desk.waitForSelector("#addCompany");
await desk.click("#addCompany");
const f = desk.locator('[data-company-form=""]');
await f.locator('[name="name"]').fill("Sample Pest Co (test)"); await f.locator('[name="reportEmail"]').fill("reports@sample.example");
await f.locator('[name="abn"]').fill("11 222 333 444"); await f.locator('[name="phone"]').fill("07 1111 2222");
await f.locator('[name="address"]').fill("1 Test St, Strathpine QLD 4500"); await f.locator('[name="website"]').fill("www.sample.example");
await f.locator('[name="brandColour"]').fill("#5b2a86"); await f.locator('[name="accentColour"]').fill("#e0a800");
await f.locator('button[type="submit"]').click(); await desk.waitForSelector('[data-edit-company]');
await desk.click('[data-edit-company]'); await desk.setInputFiles('input[data-company-logo]', "out/sample-logo.png");
await desk.waitForSelector(".co-item img"); ok(true, "company saved and logo uploaded");
await desk.click('[data-edit-company]'); await desk.screenshot({ path: "out/co-1-settings.png", fullPage: true });
// a report on the phone
const phone = await signIn(await browser.newContext({ ...devices["iPhone 13"] }));
await phone.goto(B + "/forms/#/reports"); await phone.waitForSelector("text=Start a report");
await phone.click("text=+ Termite Inspection"); await phone.waitForSelector("#presetChips");
await phone.fill("#custq", "jas"); await phone.waitForSelector("[data-contact]"); await phone.click("[data-contact]");
await phone.waitForSelector("#forCompany");
ok(!(await phone.isChecked("#forCompany")), "Booma by default (box not ticked)");
await phone.check("#forCompany");
await phone.waitForFunction(() => document.querySelector(".company-card.on") || document.querySelector("#companyPick"));
if (await phone.$("#companyPick")) await phone.selectOption("#companyPick", { label: "Sample Pest Co (test)" });
await phone.waitForSelector(".company-card.on"); await phone.waitForTimeout(500);
ok((await phone.textContent(".company-card")).includes("reports@sample.example"), "chosen company shows where it'll be emailed");
await phone.screenshot({ path: "out/co-2-report.png" });
const subId = phone.url().split("/edit/")[1];
const prev = await (await phone.request.get(B + "/reports/" + subId)).text();
ok(prev.includes("Sample Pest Co (test)") && prev.includes("--brand: #5b2a86"), "preview uses the company's branding");
// untick → back to Booma, tick again
await phone.uncheck("#forCompany"); await phone.waitForFunction(() => !document.querySelector(".company-card.on"));
let p2 = await (await phone.request.get(B + "/reports/" + subId)).text(); ok(p2.includes("--brand: #159447"), "unticking goes back to Booma");
await phone.check("#forCompany"); if (await phone.$("#companyPick")) await phone.selectOption("#companyPick", { label: "Sample Pest Co (test)" });
await phone.waitForSelector(".company-card.on");
// hindered access: the usual reasons start ticked
await phone.click('[data-open-row="areas"][data-index="0"]'); await phone.waitForSelector(".area-card.open");
await phone.click('[data-chip="areas.0.access"][data-value="Hindered (temporary obstruction)"]');
await phone.waitForSelector('[data-multi="areas.0.accessReasons"]');
const on = await phone.$$eval('[data-multi="areas.0.accessReasons"].on', (b) => b.map((x) => x.getAttribute("data-value")));
ok(on.join() === "Furniture and stored items,Wall and floor coverings" || on.sort().join() === "Furniture and stored items,Wall and floor coverings", "hindered: usual reasons ticked: " + on.join(", "));
await phone.click('[data-multi="areas.0.accessReasons"][data-value="Furniture and stored items"]');
await phone.click('[data-chip="areas.0.access"][data-value="Accessible"]'); await phone.click('[data-chip="areas.0.access"][data-value="Restricted (permanent / locked)"]');
const on2 = await phone.$$eval('[data-multi="areas.0.accessReasons"].on', (b) => b.map((x) => x.getAttribute("data-value")));
ok(on2.join() === "Wall and floor coverings", "your own choice is kept (not re-ticked): " + on2.join(", "));
await phone.locator('[data-multi="areas.0.accessReasons"]').first().scrollIntoViewIfNeeded(); await phone.screenshot({ path: "out/co-3-hindered.png" });
console.log("page errors:", errors.length ? errors : "none");
console.log("SUB", subId);
await browser.close();
