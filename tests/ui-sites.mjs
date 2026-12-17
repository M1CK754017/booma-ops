import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
const api = (path, method, body) => page.evaluate(async ([p, m, b]) => { const r = await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [path, method, body]);
const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c3" })).customer;

// ---- customer page: one site, add a second with a site contact
await page.goto(B + "/forms/#/customer/" + cust.id); await page.waitForSelector(".sites-card");
ok((await page.textContent(".sites-card h2")).trim() === "Site", "single site card");
await page.click('[data-site="add"]'); await page.waitForSelector("#siteName");
await page.click('[data-site="save"]'); await page.waitForSelector("#siteErr .alert");
ok((await page.textContent("#siteErr")).includes("address"), "address required");
await page.fill("#siteName", "Brown's Cafe"); await page.fill("#siteAddress", "7 Esplanade, Sandgate QLD 4017");
await page.fill("#siteCName", "Priya Shah"); await page.fill("#siteCRole", "Cafe manager"); await page.fill("#siteCPhone", "0411 222 333");
await page.click('[data-site="save"]'); await page.waitForSelector("text=Site saved");
const txt = await page.textContent(".sites-card");
ok(/Sites\s*2/.test(await page.textContent(".sites-card h2")) && txt.includes("Priya Shah, Cafe manager") && txt.includes("Main"), "two sites, site contact shown");
await page.locator(".sites-card li.site").nth(1).locator('[data-site="notes"]').click();
await page.fill("#siteNotesText", "Back door key with Priya."); await page.click('[data-site="notes-save"]'); await page.waitForSelector("text=Site notes saved");
ok((await page.locator(".sites-card li.site").nth(1).textContent()).includes("Back door key"), "notes on the cafe site");
await page.screenshot({ path: "out/sites-1-customer.png", fullPage: true });
const sites = (await api(`/api/customers/${cust.id}/sites`)).sites, cafe = sites[1], main = sites[0];

// ---- report: start "Report here" → editor shows site picker on the cafe, fields filled; switch to main
await page.locator(".sites-card li.site").nth(1).locator("text=Report here").click();
await page.waitForSelector("text=Which report?"); await page.click("text=Pest Service Report");
await page.waitForSelector("#sitePick", { timeout: 15000 }).catch(async () => { const b = page.locator("#startWithContact"); if (await b.count()) await b.click(); await page.waitForSelector("#sitePick"); });
ok(await page.inputValue("#sitePick") === cafe.id, "report starts at the cafe");
ok(await page.inputValue('[name="siteContact"], #f_siteContact') === "Priya Shah" || (await page.content()).includes('value="Priya Shah"'), "site contact filled");
ok((await page.textContent(".notes-banner")).includes("Back door key"), "cafe site notes shown");
await page.selectOption("#sitePick", main.id); await page.waitForSelector("text=Site set to");
const html = await page.content();
console.log("  dbg:", html.includes('value="Priya Shah"'), await page.locator(".notes-banner").count() ? await page.textContent(".notes-banner") : "no banner"); ok(!html.includes('value="Priya Shah"') && !(await page.locator(".notes-banner").count() && (await page.textContent(".notes-banner")).includes("Back door")), "switched to main: contact cleared, no cafe notes");
await page.selectOption("#sitePick", cafe.id); await page.waitForSelector('text=Site set to Brown');
await page.waitForTimeout(1800);
const sub = (await api("/api/submissions/" + location_id(page.url()))).submission;
function location_id(u) { return u.split("#/edit/")[1]; }
ok(sub.site_id === cafe.id && sub.data.siteContact === "Priya Shah" && sub.data.siteAddress === "7 Esplanade, Sandgate QLD 4017", "saved on the server");
await page.screenshot({ path: "out/sites-2-report.png", fullPage: false });

// ---- booking: site select fills the address and shows the site contact
await page.goto(B + "/forms/#/schedule/new?customer=" + cust.id + "&site=" + cafe.id); await page.waitForSelector("#bkSite");
ok(await page.inputValue("#bkAddr") === "7 Esplanade, Sandgate QLD 4017", "booking address from the cafe");
ok(await page.inputValue("#bkScName") === "Priya Shah" && await page.inputValue("#bkScRole") === "Cafe manager", "booking shows site contact (editable since update 45)");
await page.selectOption("#bkSite", main.id);
ok(await page.inputValue("#bkAddr") === main.address, "switching site changes the address");
await page.screenshot({ path: "out/sites-3-book.png", fullPage: false });

// ---- quote: site select and service address line
await page.goto(B + "/forms/#/quote/for/" + cust.id + "?site=" + cafe.id); await page.waitForSelector("#qSite");
ok(await page.inputValue("#qSite") === cafe.id && (await page.textContent("h1 + p")).includes("Service address: 7 Esplanade"), "quote at the cafe");
await page.selectOption("#qSite", main.id);
ok((await page.textContent("h1 + p")).includes("Service address: " + main.address), "quote site switched");

// ---- desktop layout of the customer page
const d = await browser.newContext({ viewport: { width: 1400, height: 900 } }); const dp = await d.newPage(); dp.on("pageerror", (e) => errors.push(e.message));
await dp.goto(B + "/forms/"); await dp.fill("#email", "michael@boomapests.com.au"); await dp.fill("#password", "correct-horse-battery"); await dp.click("button[type=submit]");
await dp.waitForSelector("#mainNav a", { state: "attached" });
await dp.goto(B + "/forms/#/customer/" + cust.id); await dp.waitForSelector(".sites-card");
await dp.screenshot({ path: "out/sites-4-desktop.png", fullPage: false });
console.log("page errors:", errors.length ? errors.join(" | ") : "none");
await browser.close();
