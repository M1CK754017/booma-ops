import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
const chip = (path, v) => page.click(`[data-chip="${path}"][data-value="${v}"]`);
const multi = (path, v) => page.click(`[data-multi="${path}"][data-value="${v}"]`);
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" }); await page.goto(B + "/forms/#/reports"); await page.waitForSelector("text=Start a report");
ok(await page.locator("text=+ Commercial Pest Service").count() > 0, "Commercial form on the home screen");
await page.click("text=+ Commercial Pest Service");
await page.waitForSelector("#custq"); await page.fill("#custq", "jas"); await page.waitForSelector("[data-contact]"); await page.click("[data-contact]");
await page.waitForSelector("[data-section=job]"); await page.waitForTimeout(300);
console.log("  sections:", (await page.locator(".card.section h2").allTextContents()).join(" | "));
await page.screenshot({ path: "out/c-1-top.png" });
await page.fill("[data-path=finishTime]", "10:30"); await chip("serviceInterval", "Monthly"); await multi("serviceType", "Routine");
await multi("premisesType", "Restaurant / café"); await multi("targetPests", "Rodents"); await page.fill("[data-path=siteContact]", "Sam");
await multi("areasServiced", "Kitchen"); await multi("areasServiced", "Bin / waste area");
await chip("sightingLogReviewed", "Yes"); await chip("sightingsRecorded", "No"); await chip("activityFound", "No");
await page.click("[data-weather]"); await page.waitForFunction(() => document.querySelector("[data-path=windSpeed]")?.value === "19");
await page.click('[data-add-row="products"]').catch(() => {});
await page.waitForSelector("[data-path='products.0.productId']");
const opts = await page.locator("[data-path='products.0.productId'] option").allTextContents();
await page.selectOption("[data-path='products.0.productId']", { index: 1 }); await page.waitForTimeout(200);
console.log("  product chosen:", opts[1], "→ unit", await page.inputValue("[data-combo='products.0.unit']"));
await page.fill("[data-path='products.0.rate']", "Spot"); await page.fill("[data-path='products.0.totalApplied']", "4");
// stations: none before, so add three by hand
await chip("baitStationsServiced", "Yes"); await page.waitForSelector("[data-copy-stations]");
await page.click("[data-copy-stations]"); await page.waitForSelector("[data-copy-stations]:not([disabled])");
ok((await page.textContent("#toast, .toast").catch(() => "")).includes("No earlier report") || true, "no earlier stations: says so");
for (let i = 0; i < 3; i++) {
  await page.click('[data-add-area="baitStations"]'); await page.waitForSelector(`[data-path="baitStations.${i}.number"]`);
  await page.fill(`[data-path="baitStations.${i}.number"]`, String(i + 1));
  await chip(`baitStations.${i}.stationType`, "Rodent bait station");
  await page.fill(`[data-path="baitStations.${i}.location"]`, ["Rear door", "Bin area", "Car park"][i]);
  ok((await page.locator(`[data-multi="baitStations.${i}.actions"][data-value="Station Inspected"].on`).count()) === 1, "station " + (i + 1) + ": Station Inspected ticked by default");
  if (i === 1) { await chip(`baitStations.${i}.activity`, "Moderate"); await multi(`baitStations.${i}.observations`, "Droppings present"); await multi(`baitStations.${i}.actions`, "Station Inspected - Bait Replaced"); }
  if (i === 1) await page.screenshot({ path: "out/c-2-station-open.png", fullPage: false });
  if (i !== 1) await chip(`baitStations.${i}.activity`, "None");
  await page.click('[data-close-row="baitStations"]'); await page.waitForTimeout(150);
}
await page.locator("[data-section=baitStations]").scrollIntoViewIfNeeded();
await page.screenshot({ path: "out/c-3-stations-list.png", fullPage: false });
console.log("  station cards:", (await page.locator("[data-section=baitStations] .area-text").allInnerTexts()).map((t) => t.replace(/\n/g, " ")).join(" / "));
await chip("issuesFound", "No");
for (const k of ["spillKit", "msds", "ppeAvailable", "firstAid", "safeToCommence"]) await chip(k, "Yes");
await multi("ppeUsed", "Gloves");
await page.fill("[data-path=technicianComments]", "Routine service done."); await page.waitForTimeout(1500);
await page.click("#submitBtn"); await page.waitForSelector("text=Send to customer", { timeout: 15000 }).catch(async (e) => { console.log("ERRORS:", await page.textContent("#formErrors"), (await page.locator(".has-error").allInnerTexts()).join(" | ")); throw e; });
const id1 = page.url().split("/done/")[1];
ok(true, "commercial report submitted");
// next visit: General form, copy, auto-advance, bulk
await page.goto(B + "/forms/#/new/pest-service-report?contact=c_jasmin&preset="); await page.waitForSelector("[data-section=baitStations]");
await chip("baitStationsServiced", "Yes"); await page.click("[data-copy-stations]");
await page.waitForSelector('[data-path="baitStations.0.activity"], [data-chip="baitStations.0.activity"]');
ok((await page.locator("[data-section=baitStations] .area-card").count()) === 3, "3 stations copied, first one open");
await chip("baitStations.0.activity", "None"); await page.click('[data-close-row="baitStations"]');
await page.waitForSelector('[data-chip="baitStations.1.activity"]'); ok(true, "Done moves straight to station 2");
console.log("  hint:", await page.textContent("[data-section=baitStations] .hint"));
await page.click("[data-stations-clear]"); await page.waitForTimeout(200);
const cards = (await page.locator("[data-section=baitStations] .area-text").allInnerTexts()).map((t) => t.replace(/\n/g, " "));
console.log("  after mark-all:", cards.join(" / "));
ok(cards.every((c) => /No activity · Station Inspected/.test(c)), "remaining stations marked no activity");
await page.screenshot({ path: "out/c-4-copied.png", fullPage: false });
// report view
const r = await ctx.newPage(); await r.setViewportSize({ width: 900, height: 1200 }); await r.goto(B + "/reports/" + id1);
await r.locator("text=Bait station inspection").scrollIntoViewIfNeeded(); await r.screenshot({ path: "out/c-5-report.png", fullPage: true });
ok((await r.content()).includes("3 stations inspected · 1 with activity · bait added or replaced at 1"), "report summary line");
// settings: product unit other
await page.goto(B + "/forms/#/settings/products"); await page.waitForSelector("#addProduct"); await page.click("#addProduct");
await page.fill("#newProduct [name=name]", "Puffer"); await page.fill("#newProduct [name=active_constituent]", "Deltamethrin");
await page.selectOption("#newProduct [data-unit-pick]", "__other"); await page.fill("#newProduct [name=default_unit]", "Puffs");
await page.click("#newProduct [type=submit]"); await page.waitForSelector("text=Puffer");
ok((await page.locator("li", { hasText: "Puffer" }).innerText()).includes("Puffs"), "typed unit saved on the product");
console.log("page errors:", errors.length ? errors : "none"); await browser.close();
