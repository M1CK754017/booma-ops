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
const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;

await page.goto(B + "/forms/#/customer/" + cust.id); await page.waitForSelector(".cust-title");
ok((await page.getAttribute("a.btn:has-text('Directions')", "href")).startsWith("https://maps.apple.com/?daddr="), "Directions opens Apple Maps");
await page.click("text=Edit details"); await page.waitForSelector("#ncFirst");
ok(await page.inputValue("#ncFirst") === "Jasmin" && await page.inputValue("#ncStreet") === "259 Brighton Road", "form filled from HighLevel");
ok((await page.locator('#ncTagChips .chip.on').allTextContents()).join().includes("nurture-active"), "current tags ticked");
await page.screenshot({ path: "out/edit-1.png", fullPage: true });
await page.fill("#ncEmail", "bad"); await page.click("#ncGo"); await page.waitForSelector("#ncError .alert");
ok((await page.textContent("#ncError")).includes("email"), "bad email refused");
await page.fill("#ncEmail", "jasmin.new@example.com"); await page.fill("#ncStreet", "7 New St");
await page.click("#ncGo"); await page.waitForSelector("text=updated in HighLevel and Booma");
await page.waitForSelector("#custLine");
ok((await page.textContent("#custLine")).includes("7 New St") && (await page.textContent("#custLine")).includes("jasmin.new@example.com"), "customer page shows new details");
// job window directions
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
await page.goto(B + "/forms/#/schedule/day/" + today); await page.waitForSelector(".job");
await page.click(".job >> nth=0"); await page.waitForSelector(".contact-bar");
const dir = page.locator(".contact-bar a:has-text('Directions')");
ok(!(await dir.count()) || (await dir.getAttribute("href")).startsWith("https://maps.apple.com/"), "job directions use Apple Maps");
// technician can't see Edit details
console.log("page errors:", errors.length ? errors.join(" | ") : "none");
await browser.close();
