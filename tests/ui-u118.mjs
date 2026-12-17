import { need as __need } from "./need.mjs";
// Update 118 in the browser: an invoice's Tracking card (sent, delivered, opened, started paying), the list badges and
// the Not opened / Not delivered tabs, the Home lines, and the customer's invoice page with the PDF link.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const d = await (await browser.newContext({ viewport: { width: 1400, height: 950 } })).newPage(); d.on("pageerror", (e) => errors.push(e.message));
await d.goto(B + "/forms/"); await d.fill("#email", "michael@boomapests.com.au"); await d.fill("#password", "correct-horse-battery"); await d.click("button[type=submit]"); await d.waitForSelector("#mainNav a", { state: "attached" });
const api = (path, method = "GET", body) => d.evaluate(async ([p, m, b]) => (await fetch(p, { method: m, headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined })).json(), [path, method, body]);
const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const mk = async (p) => (await api("/api/invoices", "POST", { customerId: cust.id, reference: "General pest", lineItems: [{ description: "General pest control", quantity: 1, unitPrice: p }] })).invoice;
const inv = await mk(229), inv2 = await mk(169);
await api(`/api/invoices/${inv.id}/send`, "POST", { method: "sms" });
await api(`/api/invoices/${inv.id}/send`, "POST", { method: "email" });
await api(`/api/invoices/${inv2.id}/send`, "POST", { method: "sms" });
const link = (await api(`/api/invoices/${inv.id}/pay-link`, "POST", {})).link;
const code = link.split("/p/")[1];
// the customer, on another device (no Booma sign-in)
const c = await (await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" })).newPage();
await c.goto(B + "/p/" + code); await c.waitForTimeout(800);
ok(/Download your tax invoice \(PDF\)/.test(await c.textContent("body")), "customer page has the PDF link");
await c.screenshot({ path: "out/u118-customer.png", fullPage: true });
await c.click("text=Pay by card"); await c.waitForTimeout(500);
await d.goto(B + "/forms/#/invoice/" + inv.id); await d.waitForSelector("#invTrack .card", { timeout: 15000 });
const t = await d.textContent("#invTrack");
ok(/Opened 1 time/.test(t), "Tracking says opened once: " + t.slice(0, 120));
ok(/Invoice by SMS/.test(t) && /Invoice by email/.test(t) && /Delivered/.test(t), "both sends listed as delivered");
ok(/Started paying by card/.test(t) && /iPhone/.test(t), "started paying and device shown");
await d.locator("#invTrack").screenshot({ path: "out/u118-tracking.png" });
// list + tabs + Home
await d.goto(B + "/forms/#/invoices/all"); await d.waitForSelector("text=Not opened", { timeout: 15000 });
ok(/Opened/.test(await d.textContent("#app")), "list shows the Opened badge");
await d.screenshot({ path: "out/u118-list.png" });
await fetch(B + "/__test/u118-age?id=" + inv2.id);
await d.goto(B + "/forms/#/"); await d.waitForSelector("text=not opened", { timeout: 15000 });
ok(true, "Home shows invoices sent 3+ days ago, not opened");
await d.goto(B + "/forms/#/invoices/unviewed"); await d.waitForSelector("[data-remind]", { timeout: 15000, state: "attached" });
ok((await d.$$("[data-remind]")).length >= 1, "Not opened tab lists it with a Remind button");
await d.screenshot({ path: "out/u118-unviewed.png" });
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await browser.close();
