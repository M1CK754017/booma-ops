import { need as __need } from "./need.mjs";
// Update 76 in the browser: job addresses on the day and week schedule; the Bill to box with the business's details.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const today = new Date(Date.now() + 10 * 3600e3).toISOString().slice(0, 10);
async function signIn(ctx) {
  const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
  await page.waitForSelector("#mainNav a", { state: "attached" }); return page;
}
// ---- schedule (computer, so the week is 7 columns) ----
const desk = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
let page = await signIn(desk);
await page.goto(B + "/forms/#/schedule/day/" + today); await page.waitForSelector(".job[data-job]");
let addrs = await page.$$eval(".job .job-addr", (els) => els.map((e) => e.textContent));
ok(addrs.includes("📍 259 Brighton Road, Sandgate QLD 4017") && addrs.includes("📍 12 Board St, Deagon QLD 4017"), "day view: addresses on the cards – " + addrs.slice(0, 3).join(" | "));
await page.screenshot({ path: "out/u76-day.png" });
await page.goto(B + "/forms/#/schedule/week/" + today); await page.waitForSelector(".job[data-job] .job-addr");
const clamp = await page.$eval(".job .job-addr", (e) => getComputedStyle(e).webkitLineClamp || getComputedStyle(e).getPropertyValue("-webkit-line-clamp"));
addrs = await page.$$eval(".job .job-addr", (els) => els.map((e) => e.textContent));
ok(addrs.length >= 2 && String(clamp) === "2", "week view: addresses shown, cut to two lines (" + addrs.length + " cards)");
await page.screenshot({ path: "out/u76-week.png" });
const api = (p, m, b) => page.evaluate(async ([p, m, b]) => (await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined })).json(), [p, m, b]);
await desk.close();

// ---- invoice Bill to box (phone) ----
const phone = await browser.newContext({ ...devices["iPhone 13"] });
page = await signIn(phone);
const api2 = (p, m, b) => page.evaluate(async ([p, m, b]) => (await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined })).json(), [p, m, b]);
const cust = (await api2("/api/customers/new", "POST", { kind: "person", firstName: "Jo", lastName: "Banks", phone: "0412 111 222", email: "jo@example.com", address: { street: "1 Main St", suburb: "Deagon", state: "QLD", postcode: "4017" } })).customer;
await page.goto(B + "/forms/#/invoice/for/" + cust.id); await page.waitForSelector("#billToCard select#billTo");
ok((await page.inputValue("#billTo")) === "customer" && (await page.$$("#billTo option")).length === 1, "one name: Bill to box shows with the customer chosen");
let det = await page.textContent("#billDetails");
ok(/Invoices emailed tojo@example\.com/.test(det) && /Address1 Main St Deagon QLD 4017/.test(det) && /ABNNot set/.test(det), "customer's own details shown: " + det);
ok(/change them on the customer page/.test(await page.textContent("#billToCard")), "own details: points to the customer page");
await page.fill("#ld_0", "General pest control"); await page.fill("#lp_0", "220");
// add a business from the invoice, then change its details right there
await page.click("[data-bill-new]"); await page.fill("#billNewName", "Banks Holdings Pty Ltd"); await page.click("[data-bill-add]");
await page.waitForFunction(() => document.getElementById("billTo") && document.getElementById("billTo").selectedOptions[0].textContent === "Banks Holdings Pty Ltd");
ok(/ABNNot set/.test(await page.textContent("#billDetails")), "new business selected, details not set yet");
await page.click("[data-bill-edit]"); await page.waitForSelector("#billEditForm");
await page.fill("#beAbn", "51824753556"); await page.fill("#beEmail", "accounts@banksholdings.com.au"); await page.fill("#bePostal", "PO Box 1, Deagon QLD 4017");
await page.click("[data-bill-edit-save]"); await page.waitForFunction(() => !document.getElementById("billEditForm") && /51 824 753 556/.test((document.getElementById("billDetails") || {}).textContent || ""));
det = await page.textContent("#billDetails");
ok(/ABN51 824 753 556/.test(det) && /Invoices emailed toaccounts@banksholdings\.com\.au/.test(det) && /Postal addressPO Box 1, Deagon QLD 4017/.test(det), "details changed from the invoice: " + det);
ok((await page.inputValue("#ld_0")) === "General pest control" && (await page.inputValue("#lp_0")) === "220", "invoice items kept");
await page.screenshot({ path: "out/u76-billto.png", fullPage: true });
// switching back shows the customer's own details
await page.selectOption("#billTo", "customer");
ok(/jo@example\.com/.test(await page.textContent("#billDetails")), "choosing the customer shows their details");
// a bad ABN is refused in place
await page.selectOption("#billTo", { label: "Banks Holdings Pty Ltd" });
await page.click("[data-bill-edit]"); await page.fill("#beAbn", "12 345 678 901"); await page.click("[data-bill-edit-save]");
await page.waitForSelector("#billEditForm .alert");
ok(/ABN doesn't look right/.test(await page.textContent("#billEditForm .alert")), "a wrong ABN is refused in the form");
await page.click("[data-bill-edit-cancel]");
// create: goes to the business
await page.click("#invPreviewBtn"); await page.waitForSelector("#invPreview");
await page.click("#invCreate"); await page.waitForFunction(() => /^#\/invoice\/inv/.test(location.hash), null, { timeout: 15000 });
await page.waitForSelector("#invBilledTo");
ok(/Billed to Banks Holdings Pty Ltd/.test(await page.textContent("#invBilledTo")), "invoice billed to the business");
await phone.close();
console.log("page errors:", errors.length ? errors.join(" | ") : "none");
if (errors.length) process.exitCode = 1;
await browser.close();
