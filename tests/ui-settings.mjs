import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/");
await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
// settings: products
await page.click('.mainnav a[href="#/more"]'); await page.click('.more-list a[href="#/settings"]'); await page.waitForSelector(".settings-home"); await page.click('a.more-link[href="#/settings/products"]');
await page.waitForSelector("#addProduct");
await page.click("#addProduct");
await page.fill('[data-product-form=""] [name=name]', "Advion Ant Gel");
await page.fill('[data-product-form=""] [name=active_constituent]', "Indoxacarb 0.5 g/kg");
await page.fill('[data-product-form=""] [name=apvma_number]', "61234");
await page.fill('[data-product-form=""] [name=label_rate]', "Small spots along ant trails and entry points");
await page.selectOption('[data-product-form=""] [data-unit-pick]', "g");
await page.selectOption('[data-product-form=""] [name=default_area]', "External");
await page.screenshot({ path: "out/13-add-product.png" });
await page.click('[data-product-form=""] [type=submit]');
await page.waitForSelector("text=Advion Ant Gel");
await page.screenshot({ path: "out/14-products.png" });
// new report with preset
await page.goto(B + "/forms/#/new/pest-service-report");
await page.waitForSelector("#presetChips");
await page.screenshot({ path: "out/15-preset-choose.png" });
await page.fill("#custq", "jas"); await page.waitForSelector("[data-contact]"); await page.click("[data-contact]");
await page.waitForSelector("[data-section=products]");
await page.waitForTimeout(400);
const rows = await page.$$eval(".repeater-row", (r) => r.length);
const pests = await page.$$eval('[data-multi="targetPests"].on', (b) => b.map((x) => x.textContent));
console.log("preset rows:", rows, "| pests:", pests.join(", "));
await page.locator("[data-section=products]").scrollIntoViewIfNeeded();
await page.screenshot({ path: "out/16-preset-products.png" });
// add new product row with new product, check multi area
await page.click("[data-add-row=products]");
await page.selectOption('select[data-path="products.4.productId"]', { label: "Advion Ant Gel (Indoxacarb 0.5 g/kg)" });
await page.waitForTimeout(200);
await page.click('[data-multi="products.4.area"][data-value="Perimeter"]');
const area = await page.$$eval('[data-multi="products.4.area"].on', (b) => b.map((x) => x.textContent));
console.log("new row area:", area.join(", "), "| rate:", await page.inputValue('[data-path="products.4.rate"]'));
// save as preset button visible
console.log("save-as-preset card:", !!(await page.$("#savePreset")));
console.log("errors:", errors.length ? errors : "none");
await browser.close();
