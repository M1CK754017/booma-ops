import { need as __need } from "./need.mjs";
// Update 96 in the browser: each area lists only its group's observations, grouped by heading; "caused by" chips write the finding;
// access starts Hindered with the group's reasons; a bridged barrier marks the termite management system; Settings edits.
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
await page.waitForSelector("[data-section=areas]");
const names = () => page.$$eval(".cond-option strong", (o) => o.map((x) => x.textContent));
const heads = () => page.$$eval(".cond-group-h", (o) => o.map((x) => x.textContent));
async function addArea(name) {
  await page.click('[data-add-area="areas"]'); await page.waitForSelector(".area-card.open");
  const i = await page.$eval(".area-card.open", (el) => el.id.replace("area_", ""));
  await page.selectOption(`select[data-combo="areas.${i}.area"]`, name); await page.waitForTimeout(400);
  return i;
}
// the form keeps its working copy in localStorage (saveLocal) – read the area's access from there
const draft = () => page.evaluate(() => { for (let k = 0; k < localStorage.length; k++) { const key = localStorage.key(k); try { const v = JSON.parse(localStorage.getItem(key)); if (v && v.data && v.data.areas) return v.data; } catch (e) {} } return {}; });
const access = async (i) => { await page.waitForTimeout(300); const d = await draft(); const r = (d.areas || [])[i] || {}; return [r.access, r.accessReasons || []]; };
const openPicker = async (i) => { await page.click(`[data-cond-open="areas.${i}.conditionItems"]`); await page.waitForSelector(".cond-picker"); };

// Kitchen
let i = await addArea("Kitchen");
let a = await access(i);
ok(/^Hindered/.test(a[0] || ""), "Kitchen starts Hindered: " + a[0]);
const reasonsText = await page.textContent(`.area-card.open`);
ok(a[1].length === 5 && ["Fixed building linings (walls and ceilings)", "Wall and floor coverings", "Furniture and stored items", "Built-in cabinetry", "Fixed fittings (baths, shower bases, appliances)"].every((t) => a[1].includes(t)), "kitchen access reasons include linings, coverings, cabinetry and fixed fittings");
await openPicker(i);
let n = await names();
ok(n.length === 8 && !n.some((x) => /\broof\b|fence|weep|slab edge/i.test(x)), "Kitchen shows only its 8: " + n.join(" | "));
ok((await heads()).join("|") === "Moisture and drainage|Bridging and breaching|Timber damage (not termites)", "grouped by heading: " + (await heads()).join(" | "));
ok(/For Kitchen/.test(await page.textContent(".cond-picker-head")), "headed For Kitchen");
await page.locator(".cond-picker").scrollIntoViewIfNeeded(); await page.screenshot({ path: "out/u96-kitchen-picker.png" });
await page.fill(`[data-cond-search="areas.${i}.conditionItems"]`, "weep"); await page.waitForTimeout(300);
ok((await names()).length === 0, "search stays inside the Kitchen list");
await page.click(`[data-cond-all="areas.${i}.conditionItems"][data-value="1"]`); await page.waitForTimeout(300);
ok((await names()).includes("Weep holes obstructed"), "Search all observations finds it");
await page.fill(`[data-cond-search="areas.${i}.conditionItems"]`, ""); await page.waitForTimeout(200);
await page.click(`[data-cond-all="areas.${i}.conditionItems"][data-value="0"]`); await page.waitForTimeout(200);
await page.click('.cond-option:has-text("Failed seals or waterproofing")'); await page.waitForTimeout(300);
const fp = `textarea[data-path="areas.${i}.conditionItems.0.finding"]`;
ok(/Failed \[tap what caused it\] was found at kitchen/.test(await page.inputValue(fp)), "added with a placeholder until a cause is tapped: " + (await page.inputValue(fp)).slice(0, 70));
await page.click(`[data-cond-choice="areas.${i}.conditionItems.0"][data-value="benchtop or splashback seal"]`); await page.waitForTimeout(250);
await page.click(`[data-cond-choice="areas.${i}.conditionItems.0"][data-value="shower grout or silicone"]`); await page.waitForTimeout(250);
ok(/^Failed shower grout or silicone and benchtop or splashback seal was found at kitchen\./.test(await page.inputValue(fp)), "two causes written in list order: " + (await page.inputValue(fp)).slice(0, 90));
await page.click(`[data-cond-choice="areas.${i}.conditionItems.0"][data-value="shower grout or silicone"]`); await page.waitForTimeout(250);
ok(/^Failed benchtop or splashback seal was found at kitchen\./.test(await page.inputValue(fp)), "untapping takes it out");
await page.fill(fp, "My own wording."); await page.dispatchEvent(fp, "input"); await page.waitForTimeout(300);
await page.click(`[data-cond-choice="areas.${i}.conditionItems.0"][data-value="bath or hob edge"]`); await page.waitForTimeout(300);
ok((await page.inputValue(fp)) === "My own wording." && /wasn.t changed/.test(await page.textContent("#toast").catch(() => "")), "edited wording is never overwritten");
await page.locator(".cond-choices").first().scrollIntoViewIfNeeded(); await page.screenshot({ path: "out/u96-kitchen-choices.png" });
await page.click(`[data-cond-close="areas.${i}.conditionItems"]`); await page.click('[data-close-row="areas"]').catch(() => {});

// Roof void starts Hindered with insulation etc.
i = await addArea("Roof void – main");
a = await access(i); const rtxt = await page.textContent(".area-card.open");
ok(/^Hindered/.test(a[0] || "") && ["Insulation in roof void", "Ducting and services", "Low clearance / small crawl space"].every((x) => a[1].includes(x)), "Roof void starts Hindered (insulation, ducting, low clearance)");
await openPicker(i); n = await names();
ok(n.length === 3, "Roof void shows 3: " + n.join(" | "));
await page.click(`[data-cond-close="areas.${i}.conditionItems"]`); await page.click('[data-close-row="areas"]').catch(() => {});

// Fences, then rear of house + bridged barrier
i = await addArea("Fences – rear");
a = await access(i);
ok(a[0] === "Accessible", "fences start Accessible");
await openPicker(i); n = await names();
ok(n.length === 5 && n.includes("Fence timber in soil"), "Fences show only fence ones: " + n.join(" | "));
await page.click(`[data-cond-close="areas.${i}.conditionItems"]`); await page.click('[data-close-row="areas"]').catch(() => {});
i = await addArea("Rear of house");
await openPicker(i);
ok((await heads()).includes("Bridging and breaching") && (await names()).length === 22, "outside walls: 22 under headings");
await page.click('.cond-option:has-text("Physical barrier bridged or breached")'); await page.waitForTimeout(400);
await page.click(`[data-cond-choice="areas.${i}.conditionItems.0"][data-value="Bridged: soil or landscaping built up over the barrier"]`); await page.waitForTimeout(300);
const bf = await page.inputValue(`textarea[data-path="areas.${i}.conditionItems.0.finding"]`);
ok(/compromised: bridged – soil or landscaping built up over the barrier\./.test(bf), "barrier finding: " + bf.slice(0, 120));
await page.waitForTimeout(300); const tms = (await draft()).tmsCondition;
ok(tms === "Bridged or compromised", "termite management system set to Bridged or compromised: " + tms);
await page.screenshot({ path: "out/u96-barrier.png" });

// Settings
const d = await (await browser.newContext({ viewport: { width: 1300, height: 950 } })).newPage(); d.on("pageerror", (e) => errors.push(e.message));
await d.goto(B + "/forms/"); await d.fill("#email", "michael@boomapests.com.au"); await d.fill("#password", "correct-horse-battery"); await d.click("button[type=submit]"); await d.waitForSelector("#mainNav a", { state: "attached" });
await d.goto(B + "/forms/#/settings/conditions"); await d.waitForSelector("[data-cf-cat]");
const chips = await d.$$eval("[data-cf-cat]", (c) => c.map((x) => x.textContent));
ok(chips.length === 7 && /Moisture and drainage \(13\)/.test(chips[0]), "Termite comments opens on the 7 new headings: " + chips.join(" | "));
await d.click('[data-cf-cat="Bridging and breaching"]'); await d.click('[data-cf-edit="OBS-B02"]'); await d.waitForSelector("#condForm");
ok(await d.isChecked('[data-cf-group][value="Outside walls"]') && /mulch/.test(await d.inputValue("#cfChoices")), "editor shows groups and caused-by choices");
await d.fill("#cfChoices", (await d.inputValue("#cfChoices")) + "\npot plants"); await d.check('[data-cf-group][value="Garage"]');
await d.screenshot({ path: "out/u96-settings-obs.png" });
await d.click('#condForm button[type=submit]'); await d.waitForTimeout(600);
const lib = await d.evaluate(() => fetch("/api/condition-library").then((r) => r.json()));
const w = lib.items.find((x) => x.id === "OBS-B02");
ok(w.choices.includes("pot plants") && w.areaGroups.includes("Garage"), "saved: choices + groups");
await d.click('[data-cf="old"]'); ok((await d.$$("[data-cf-cat]")).length > 7, "old observations can still be shown");
await d.goto(B + "/forms/#/settings/lists/termite_areas"); await d.waitForSelector("[data-edit-item]");
await d.click('li:has-text("Pantry") [data-edit-item]'); await d.waitForSelector('select[name="obs_group"]');
ok((await d.inputValue('select[name="obs_group"]')) === "Kitchen", "Lists: each area's observation group can be changed");
await d.goto(B + "/forms/#/settings/lists/termite_access_reasons"); await d.waitForSelector("[data-edit-item]");
await d.click('li:has-text("Built-in cabinetry") [data-edit-item]'); await d.waitForSelector("[data-dfor]");
ok(await d.isChecked('[data-dfor][value="Kitchen"]') && !(await d.isChecked('[data-dfor][value="Living & bedrooms"]')), "Lists: 'starts ticked for these area groups' shown");
await d.screenshot({ path: "out/u96-settings-access.png" });
ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close();
