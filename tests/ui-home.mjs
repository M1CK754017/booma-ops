import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch();
const errors = [];
async function signIn(ctx) {
  const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(B + "/forms/");
  await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
  await page.waitForSelector("#mainNav a", { state: "attached" }); await page.goto(B + "/forms/#/reports"); await page.waitForSelector("text=Start a report");
  return page;
}
const page = await signIn(await browser.newContext({ viewport: { width: 1360, height: 900 } }));
// seed through the real API: three reports, one sent+invoiced, one invoiced, one bare; a draft invoice
await page.evaluate(async () => {
  const post = (u, b) => fetch(u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b || {}) }).then((r) => r.json());
  const mk = async () => { const j = await post("/api/submissions", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general" });
    return (await post(`/api/submissions/${j.submission.id}/submit`, { data: { ...j.submission.data, finishTime: "10:00", windDirection: "N", windSpeed: 5, temperature: 24 } })).submission; };
  const a = await mk(), b = await mk(); await mk();
  await post(`/api/submissions/${a.id}/send`, { method: "sms" });
  const i1 = await post("/api/invoices", { submissionId: a.id, lineItems: [{ description: "General pest treatment", quantity: 1, unitPrice: 285 }] });
  await post("/api/invoices", { submissionId: b.id, lineItems: [{ description: "General pest + rodent baiting", quantity: 1, unitPrice: 420 }] });
  await post(`/api/invoices/${i1.invoice.id}/paid-on-site`, { method: "Cash" });
  const c = await post("/api/invoicing/customers", { ghlContactId: "c_jasmin" });
  await post("/api/invoice-drafts", { customerId: c.customer.id, lineItems: [{ description: "Call-out", quantity: 1, unitPrice: 99 }], reference: "Call-out" });
});
await page.goto(B + "/forms/#/"); await page.waitForSelector(".list.attention"); await page.waitForSelector("#homeJobs .stat");
console.log("home heading:", await page.textContent("h1"), "|", await page.textContent("#homeSub"));
console.log("attention:", (await page.locator(".list.attention li").allInnerTexts()).map((t) => t.replace(/\n+/g, " ")).join(" / "));
console.log("nav:", (await page.locator("#mainNav a").allTextContents()).join(" · "), "| active:", await page.textContent("#mainNav a.on"));
await page.screenshot({ path: "out/h-1-home.png", fullPage: true });
await page.click('a[href="#/reports/unsent"]'); await page.waitForSelector("text=not sent to the customer");
console.log("not-sent list rows:", await page.locator(".card ul.list li").count());
await page.click('#mainNav a[href="#/customers"]'); await page.waitForSelector("text=Recent customers");
await page.fill("#custFind", "jas"); await page.waitForSelector("[data-open-contact]"); await page.click("[data-open-contact]");
await page.waitForSelector(".tl");
console.log("customer:", await page.textContent("h1"), "| filters:", (await page.locator("[data-cust-filter]").allTextContents()).join(" · "));
await page.screenshot({ path: "out/h-2-customer.png", fullPage: true });
await page.click('[data-cust-filter="invoice"]');
console.log("invoices filter rows:", await page.locator(".tl li").count());
await page.click(".tl a.tl-card >> nth=0"); await page.waitForTimeout(800);
console.log("first 'Open/Continue' link went to:", page.url().split("#")[1].replace(/[a-z]+_[A-Za-z0-9]+$/, "<id>"));
await page.goBack(); await page.waitForSelector(".tl");
await page.click('[data-cust-filter="job"]'); await page.click(".tl a.tl-card >> nth=0"); await page.waitForSelector(".sched-range");
console.log("'Open job' went to:", page.url().split("#")[1].replace(/\d{4}-\d{2}-\d{2}/, "<date>"));
await page.click(".job >> nth=0"); await page.waitForSelector("text=Customer page"); await page.click("text=Customer page"); await page.waitForSelector(".tl");
console.log("schedule -> Customer page:", await page.textContent("h1"));
// phone
const phone = await signIn(await browser.newContext({ ...devices["iPhone 13"] }));
await phone.goto(B + "/forms/#/"); await phone.waitForSelector("#homeJobs .stat");
await phone.screenshot({ path: "out/h-3-phone-home.png", fullPage: true });
await phone.goto(B + "/forms/#/customers"); await phone.waitForSelector("text=Recent customers"); await phone.click(".card ul.list a >> nth=0"); await phone.waitForSelector(".tl");
await phone.screenshot({ path: "out/h-4-phone-customer.png", fullPage: true });
console.log("page errors:", errors.length ? errors : "none");
await browser.close();
