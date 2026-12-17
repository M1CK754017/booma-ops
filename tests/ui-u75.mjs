import { need as __need } from "./need.mjs";
// Update 75 in the browser: Print / Save PDF on an invoice – share sheet on a phone, new tab on a computer.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
async function signIn(ctx) {
  const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
  await page.waitForSelector("#mainNav a", { state: "attached" }); return page;
}
const phone = await browser.newContext({ ...devices["iPhone 13"] });
await phone.addInitScript(() => {
  window.__shared = [];
  Object.defineProperty(navigator, "canShare", { configurable: true, value: (d) => Boolean(d && d.files && d.files.length) });
  Object.defineProperty(navigator, "share", { configurable: true, value: async (d) => { const f = d.files[0]; window.__shared.push({ name: f.name, type: f.type, head: await f.slice(0, 5).text() }); } });
});
let page = await signIn(phone);
const api = (p, m, b) => page.evaluate(async ([p, m, b]) => (await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined })).json(), [p, m, b]);
const cust = (await api("/api/customers/new", "POST", { kind: "person", firstName: "Jo", lastName: "Banks", phone: "0412 111 222", address: { street: "1 Main St", suburb: "Deagon", state: "QLD", postcode: "4017" } })).customer;
const inv = (await api("/api/invoices", "POST", { customerId: cust.id, reference: "Pest", lineItems: [{ description: "General pest", quantity: 1, unitPrice: 220 }] })).invoice;
await page.goto(B + "/forms/#/invoice/" + inv.id); await page.waitForSelector("button[data-print-pdf]");
ok((await page.textContent("button[data-print-pdf]")).trim() === "Print / Save PDF", "invoice page has Print / Save PDF");
await page.waitForLoadState("networkidle");
await page.click("button[data-print-pdf]");
await page.waitForFunction(() => window.__shared.length === 1, null, { timeout: 15000 });
const sh = await page.evaluate(() => window.__shared[0]);
await page.screenshot({ path: "out/u75-invoice.png", fullPage: true });
ok(sh.name === inv.invoice_number + ".pdf" && sh.type === "application/pdf" && sh.head === "%PDF-", "phone: share sheet gets " + sh.name);
await phone.close();
const desk = await browser.newContext({ viewport: { width: 1280, height: 900 } });
page = await signIn(desk);
await page.goto(B + "/forms/#/invoice/" + inv.id); await page.waitForSelector("button[data-print-pdf]"); await page.waitForLoadState("networkidle");
const [tab] = await Promise.all([desk.waitForEvent("page"), page.click("button[data-print-pdf]")]);
const dl = await tab.waitForEvent("download", { timeout: 15000 }).catch(() => null);
ok((dl && dl.url().startsWith("blob:")) || tab.url().startsWith("blob:"), "computer: the PDF opens in a new tab");
await desk.close();
console.log("page errors:", errors.length ? errors.join(" | ") : "none");
if (errors.length) process.exitCode = 1;
await browser.close();
