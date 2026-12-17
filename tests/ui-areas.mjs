import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const page = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" }); await page.goto(B + "/forms/#/reports"); await page.waitForSelector("text=Start a report");
await page.click("text=+ Termite Inspection"); await page.waitForSelector("#presetChips");
await page.fill("#custq", "jas"); await page.waitForSelector("[data-contact]"); await page.click("[data-contact]");
await page.waitForSelector("[data-section=areas]"); await page.waitForTimeout(1800);
const subId = page.url().split("/edit/")[1];
const saved = async () => { await page.waitForTimeout(1600); return page.evaluate(async (id) => (await (await fetch("/api/submissions/" + id)).json()).submission.data, subId); };
let d = await saved();
const ki = d.areas.findIndex((a) => a.area === "Kitchen"), fi = d.areas.findIndex((a) => a.area === "Front of house");
console.log("  preset areas:", d.areas.map((a) => a.area + "=" + a.zone + "/" + (a.access || "").split(" ")[0]).join(", "));
ok(ki >= 0 && d.areas[ki].zone === "Internal" && /^Hindered/.test(d.areas[ki].access) && d.areas[ki].accessReasons.length === 5 && d.areas[ki].accessReasons.includes("Built-in cabinetry"), "Kitchen: Internal, Hindered by linings, coverings, furniture, cabinetry and fixed fittings (update 96; no taps needed)");
ok(d.areas[fi].zone === "External" && d.areas[fi].access === "Accessible", "Front of house: External, Accessible");
// kitchen observations
await page.click(`[data-open-row="areas"][data-index="${ki}"]`); await page.waitForSelector(".area-card.open");
await page.click(`[data-cond-open="areas.${ki}.conditionItems"]`); await page.waitForSelector(".cond-picker");
// update 96: only the Kitchen group's observations, grouped by heading
const cats = await page.$$eval(".cond-group-h", (b) => b.map((x) => x.textContent));
console.log("  kitchen headings:", cats.join(" | "));
ok(!cats.includes("Other conditions") && cats.includes("Moisture and drainage"), "kitchen only shows its own headings");
await page.fill(`[data-cond-search="areas.${ki}.conditionItems"]`, "leak"); await page.waitForTimeout(300);
const leaks = await page.$$eval(".cond-option strong", (b) => b.map((x) => x.textContent));
ok(leaks.includes("Leaking plumbing – kitchen") && !leaks.includes("Leaking plumbing – outside or subfloor"), "search 'leak' in kitchen: " + leaks.join(", "));
await page.screenshot({ path: "out/ar-1-kitchen-picker.png" });
await page.fill(`[data-cond-search="areas.${ki}.conditionItems"]`, "decay"); await page.waitForTimeout(300);
await page.click('.cond-option:has-text("Timber decay or moisture damage")');
await page.click(`[data-cond-choice="areas.${ki}.conditionItems.0"][data-value="skirting or architrave"]`); await page.waitForTimeout(300);
await page.click(`[data-cond-close="areas.${ki}.conditionItems"]`).catch(() => {});
await page.locator(".area-card.open .cond-item").first().scrollIntoViewIfNeeded(); await page.evaluate(() => window.scrollBy(0, -260));
await page.screenshot({ path: "out/ar-2-kitchen.png" });
d = await saved(); ok(d.areas[ki].conditionItems[0].condition === "Timber decay or moisture damage" && /skirting or architrave at kitchen/.test(d.areas[ki].conditionItems[0].finding), "observation recorded under the kitchen: " + d.areas[ki].conditionItems[0].finding.slice(0, 90));
await page.click('[data-close-row="areas"]');
// unfurnished → furniture comes off the untouched internal rooms; kitchen (also untouched access) too
await page.click('[data-chip="furnished"][data-value="Unfurnished"]'); await page.waitForTimeout(400);
d = await saved();
const internals = d.areas.filter((a) => a.zone === "Internal");
ok(internals.every((a) => a.accessReasons.length && !a.accessReasons.includes("Furniture and stored items") && a.accessReasons.includes("Wall and floor coverings")), "Unfurnished: " + internals.length + " internal rooms lose furniture, keep the rest");
await page.click('[data-chip="furnished"][data-value="Fully furnished"]'); await page.waitForTimeout(400);
d = await saved(); ok(d.areas.filter((a) => a.zone === "Internal").every((a) => a.accessReasons.includes("Furniture and stored items")), "Fully furnished: furniture back on");
// a room you changed yourself isn't overridden
const bi = d.areas.findIndex((a) => a.area === "Bedroom 2");
if (bi >= 0) {
  await page.click(`[data-open-row="areas"][data-index="${bi}"]`); await page.waitForSelector(".area-card.open");
  await page.click(`[data-chip="areas.${bi}.access"][data-value="Accessible"]`); await page.click('[data-close-row="areas"]');
  await page.click('[data-chip="furnished"][data-value="Unfurnished"]'); await page.waitForTimeout(300);
  d = await saved(); ok(d.areas[bi].access === "Accessible", "a room you set yourself stays as you set it");
  await page.click('[data-chip="furnished"][data-value="Fully furnished"]');
}
// add a new area: Laundry → Internal + Hindered; Garden shed → External
await page.click('[data-add-area="areas"]'); await page.waitForSelector(".area-card.open");
d = await saved(); const ni = d.areas.length - 1;
await page.selectOption(`select[data-combo="areas.${ni}.area"]`, "Laundry"); await page.waitForTimeout(400);
ok(await page.$(`[data-chip="areas.${ni}.zone"][data-value="Internal"].on`) && await page.$(`[data-chip="areas.${ni}.access"][data-value="Hindered (temporary obstruction)"].on`), "new area Laundry → Internal + Hindered automatically");
await page.locator(`[data-chip="areas.${ni}.zone"]`).first().scrollIntoViewIfNeeded(); await page.evaluate(() => window.scrollBy(0, -200));
await page.screenshot({ path: "out/ar-3-new-laundry.png" });
await page.selectOption(`select[data-combo="areas.${ni}.area"]`, "Garden shed"); await page.waitForTimeout(400);
ok(await page.$(`[data-chip="areas.${ni}.zone"][data-value="External"].on`) && await page.$(`[data-chip="areas.${ni}.access"][data-value="Accessible"].on`), "changed to Garden shed → External + Accessible");
// report preview: grouped access table
const html = await (await page.request.get(B + "/reports/" + subId)).text();
const rows = (html.match(/<tr><td>[^<]*Bedroom[^<]*<\/td>/g) || []);
ok(/occupied and fully furnished|fully furnished at the time/.test(html) && rows.length === 1, "report: rooms with the same reasons (the bedrooms) share one line");
console.log("page errors:", errors.length ? errors : "none"); await browser.close();
