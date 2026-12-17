import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const ctx = await browser.newContext({ ...devices["Pixel 7"] });
const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
const api = (path, method, body) => page.evaluate(async ([p, m, b]) => { const r = await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [path, method, body]);
await api("/api/settings/payments", "PUT", { stripeAccount: "091", squareAccount: "092" });
await page.evaluate(() => fetch("/__test/xero-payments-scope"));
const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const inv = (await api("/api/invoices", "POST", { customerId: cust.id, reference: "General pest", lineItems: [{ description: "General pest – standard house", quantity: 1, unitPrice: 285 }] })).invoice;

await page.goto(B + "/forms/#/settings/payments"); await page.waitForSelector(".checklist");
ok((await page.textContent("body")).includes("Connected to Square (view payments only)"), "settings: Square connected, view payments only");
console.log("  callback URL shown:", await page.inputValue('input[value$="/sq/return"]'));
await page.screenshot({ path: "out/s-1-settings.png", fullPage: true });

await page.goto(B + "/forms/#/invoice/" + inv.id); await page.waitForSelector('[data-pay="tap"]');
ok((await page.textContent('[data-pay="tap"]')).includes("Tap to pay (Square)"), "Tap to pay button first");
// Update 111: the Square link is fetched when the panel opens; "Open Square" is then a plain link
const [resp] = await Promise.all([page.waitForResponse((r) => r.url().includes("/square-tap")), page.click('[data-pay="tap"]')]);
await page.waitForSelector("#tapForm"); await page.waitForSelector("#sqOpen[href]");
await page.screenshot({ path: "out/s-2-tap.png", fullPage: false });
const tap = await resp.json();
ok(await page.getAttribute("#sqOpen", "href") === tap.url, "Open Square is a link to the Square app");
ok(tap.url.startsWith("intent:#Intent;action=com.squareup.pos.action.CHARGE") && tap.url.includes("TOTAL_AMOUNT=28500"), "Android: opens Square app for $285.00");
// Square takes the card, then returns to Booma
const txn = await (await page.request.get(B + "/__test/square-pay?cents=28500")).text();
await page.goto(B + `/sq/return?com.squareup.pos.SERVER_TRANSACTION_ID=${txn}&com.squareup.pos.REQUEST_METADATA=${tap.state}`);
await page.waitForSelector("h1");
console.log("  return page:", (await page.textContent("h1")).trim(), "·", (await page.textContent(".box p")).trim());
await page.screenshot({ path: "out/s-3-return.png", fullPage: false });
await page.click("text=Back to the invoice"); await page.waitForSelector("h1 .pill");
ok(/Paid/.test(await page.textContent("h1")), "invoice paid: " + (await page.textContent("h1")).trim());
ok((await page.textContent(".card:has(h2:text('Payments'))")).includes("Square tap"), "listed as Square tap, in Xero: " + /In Xero/.test(await page.textContent(".card:has(h2:text('Payments'))")));
await page.screenshot({ path: "out/s-4-paid.png", fullPage: true });
// desktop: tap button explains
const desk = await (await browser.newContext()).newPage();
await desk.goto(B + "/forms/"); await desk.fill("#email", "michael@boomapests.com.au"); await desk.fill("#password", "correct-horse-battery"); await desk.click("button[type=submit]"); await desk.waitForSelector("#mainNav a", { state: "attached" });
const inv2 = await desk.evaluate(async (cid) => (await (await fetch("/api/invoices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customerId: cid, lineItems: [{ description: "x", quantity: 1, unitPrice: 50 }] }) })).json()).invoice, cust.id);
await desk.goto(B + "/forms/#/invoice/" + inv2.id); await desk.click('[data-pay="tap"]');
ok((await desk.textContent("#tapForm")).includes("Open Booma on the phone that has the Square app"), "on a computer it says to use the phone");
console.log("page errors:", errors.length ? errors : "none"); await browser.close();
