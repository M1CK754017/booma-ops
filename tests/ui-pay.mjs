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
const inv = (await api("/api/invoices", "POST", { customerId: cust.id, reference: "General pest", lineItems: [{ description: "General pest – standard house", quantity: 1, unitPrice: 285 }] })).invoice;

// settings: checklist, reconnect prompt, choose accounts
await page.goto(B + "/forms/#/settings/payments"); await page.waitForSelector(".checklist");
console.log("  checklist:", (await page.locator(".checklist li").allTextContents()).join(" | "));
ok(await page.locator('a:has-text("Reconnect Xero")').count() === 1, "asks to reconnect Xero for the payments permission");
await page.selectOption("[name=stripeAccount]", "091"); await page.selectOption("[name=squareAccount]", "092");
await page.click('#paySettingsForm button[type=submit]'); await page.waitForSelector("text=Saved");
await page.screenshot({ path: "out/p-1-settings.png", fullPage: true });

// Square part payment
await page.goto(B + "/forms/#/invoice/" + inv.id); await page.waitForSelector("#takePay");
await page.click('[data-pay="square"]'); await page.fill("#sqAmt", "85"); await page.fill("#sqRef", "7Hx9");
await page.click('#squareForm button[type=submit]'); await page.waitForSelector(".card:has(h2:text('Payments'))");
const payTxt = await page.textContent(".card:has(h2:text('Payments'))");
ok(/\$85\.00 · Square/.test(payTxt) && /Not in Xero yet/.test(payTxt) && /reconnect Xero/.test(payTxt), "Square payment listed, waiting for the Xero reconnect");
await page.screenshot({ path: "out/p-1b-waiting.png", fullPage: true });
// admin reconnects Xero (simulated), then taps Try again
await page.evaluate(() => fetch("/__test/xero-payments-scope"));
await page.click("[data-pay-xero]"); await page.waitForSelector("text=Recorded in Xero");
await page.waitForSelector(".card:has(h2:text('Payments')) .pill.ok");
ok(true, "after reconnecting, Try again records it in Xero");
ok((await page.textContent(".hint")).includes("$200.00 owing"), "owing drops to $200");
// QR
await page.click('[data-pay="qr"]'); await page.waitForSelector(".qr svg");
ok((await page.textContent(".pay-amt")).trim() === "$200.00", "QR for $200.00");
await page.screenshot({ path: "out/p-2-qr.png", fullPage: false });
// customer opens the pay link on their phone
const link = (await api(`/api/invoices/${inv.id}/pay-link`, "POST", {})).link;
const cust2 = await ctx.newPage(); await cust2.goto(link); await cust2.waitForSelector(".amt");
await cust2.screenshot({ path: "out/p-3-paypage.png", fullPage: true });
await cust2.click("button.btn").catch(() => {}); // goes to fake Stripe URL; ignore
await page.evaluate(() => fetch("/__test/stripe-pay"));
await page.waitForSelector(".pay-done", { timeout: 15000 });
console.log("  staff screen:", (await page.textContent(".pay-done h3")).trim());
await page.screenshot({ path: "out/p-4-paid.png", fullPage: false });
await page.waitForSelector("h1 .pill", { timeout: 10000 }); await page.waitForTimeout(3000);
ok(/Paid/.test(await page.textContent("h1")), "invoice now shows Paid: " + (await page.textContent("h1")).trim());
await page.screenshot({ path: "out/p-5-invoice.png", fullPage: true });
await page.goto(B + "/forms/#/payments/not-in-xero"); await page.waitForSelector("h1");
console.log("  not-in-xero screen:", (await page.textContent("body")).includes("All payments are in Xero") ? "all in Xero" : "some waiting");
console.log("page errors:", errors.length ? errors : "none"); await browser.close();
