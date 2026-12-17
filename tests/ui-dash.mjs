import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
async function signIn(ctx, email, pw) {
  const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(B + "/forms/"); await page.fill("#email", email); await page.fill("#password", pw); await page.click("button[type=submit]");
  await page.waitForSelector("#mainNav a", { state: "attached" }); return page;
}
const admin = await signIn(await browser.newContext({ viewport: { width: 1360, height: 900 } }), "michael@boomapests.com.au", "correct-horse-battery");
// seed: reports, invoices, a completed job with no report, a technician linked to HighLevel
await admin.evaluate(async () => {
  const post = (u, b, m) => fetch(u, { method: m || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b || {}) }).then((r) => r.json());
  const mk = async () => { const j = await post("/api/submissions", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general" });
    return (await post(`/api/submissions/${j.submission.id}/submit`, { data: { ...j.submission.data, finishTime: "10:00", windDirection: "N", windSpeed: 5, temperature: 24 } })).submission; };
  const a = await mk(); await mk();
  await post(`/api/submissions/${a.id}/send`, { method: "sms" });
  await post("/api/invoices", { submissionId: a.id, lineItems: [{ description: "General pest treatment", quantity: 1, unitPrice: 285 }] });
  await post("/api/users", { name: "Sam Tech", email: "sam@boomapests.com.au", role: "technician", password: "sam-password-123456", ghlUserId: "u_sam" });
});
await admin.reload(); await admin.waitForSelector("#homeAttention"); await admin.waitForSelector("#homeJobs .stat"); await admin.waitForSelector("#homeNurture .stat, #homeNurture .muted:not(:has-text('Checking'))");
ok(await admin.locator(".mainnav .nav-brand").isVisible() && await admin.locator('.mainnav a[href="#/services-due"]').isVisible(), "desktop: side menu with Nurture");
ok(await admin.locator(".money").count() === 1, "admin sees Money");
ok((await admin.textContent("#homeAttention")).includes("not sent to the customer"), "attention lists unsent report");
ok(await admin.locator(".hbar").count() === 3, "quote bars");
await admin.screenshot({ path: "out/d-1-desktop.png", fullPage: true });
await admin.click('.quick a:has-text("Start a report")'); await admin.waitForURL(/#\/start/);
ok(true, "Submit report opens the report chooser");
// customer page
await admin.goto(B + "/forms/#/customers"); await admin.waitForSelector("text=Recent customers"); await admin.click("table.dt tbody tr >> nth=0"); await admin.waitForSelector(".tl");
ok(await admin.locator(".tl li").count() >= 4 && (await admin.textContent(".tl")).includes("Customer added"), "timeline with icons, includes Customer added");
ok((await admin.textContent(".card:has-text('At a glance')")).includes("Next general pest due"), "glance shows next general pest due");
await admin.screenshot({ path: "out/d-2-customer.png", fullPage: true });
await admin.click('[data-cust-filter="invoice"]'); ok(await admin.locator(".tl li").count() >= 1 && (await admin.locator(".tl li").allInnerTexts()).every((t) => /invoice/i.test(t)), "filter to invoices");
await admin.click(".tl a.tl-card >> nth=0"); await admin.waitForURL(/#\/invoice\//); ok(true, "timeline card opens the invoice");
// no-report page
await admin.goto(B + "/forms/#/jobs/no-report"); await admin.waitForSelector("text=Completed jobs with no report"); ok(true, "no-report page loads");
// phone, admin
const phone = await signIn(await browser.newContext({ ...devices["iPhone 13"] }), "michael@boomapests.com.au", "correct-horse-battery");
await phone.waitForSelector("#homeJobs .stat");
const tabs = await phone.$$eval(".mainnav a", (as) => as.filter((a) => getComputedStyle(a).display !== "none").map((a) => a.textContent));
ok(tabs.join(",") === "Home,Customers,Jobs,Reports,More", "phone tab bar: " + tabs.join(","));
await phone.screenshot({ path: "out/d-3-phone-home.png", fullPage: true });
await phone.click('.mainnav a[href="#/more"]'); await phone.waitForSelector(".more-list");
ok((await phone.textContent(".more-list")).includes("Customer nurture"), "More lists nurture");
await phone.goto(B + "/forms/#/customers"); await phone.waitForSelector("text=Recent customers"); await phone.click(".card ul.list a >> nth=0"); await phone.waitForSelector(".tl");
await phone.screenshot({ path: "out/d-4-phone-customer.png", fullPage: true });
await phone.goto(B + "/forms/#/new/pest-service-report"); await phone.waitForTimeout(800);
ok(!(await phone.locator(".mainnav").isVisible()), "tab bar hidden while filling in a report");
// technician
const tech = await signIn(await browser.newContext({ ...devices["iPhone 13"] }), "sam@boomapests.com.au", "sam-password-123456");
await tech.waitForSelector(".run-list, .run-top");
console.log("  run:", (await tech.locator(".run-card").allInnerTexts()).map((t) => t.replace(/\n+/g, " | ")).join("  //  "));
ok(await tech.locator(".run-card").count() === 1 && (await tech.textContent(".run-card")).includes("Up next"), "technician home is today's run with Up next");
ok(!(await tech.locator(".money").count()), "technician doesn't see Money");
await tech.screenshot({ path: "out/d-5-tech-run.png", fullPage: true });
await tech.click('.run-card a:has-text("Start report")'); await tech.waitForURL(/#\/(new|edit)\//); await tech.waitForTimeout(1500);
if (tech.url().includes("/new/")) { const b = tech.locator("#startWithContact"); if (await b.count()) await b.click(); }
await tech.waitForURL(/#\/edit\//); ok(true, "Start report creates a report for the job");
await tech.goto(B + "/forms/#/"); await tech.waitForSelector(".run-card");
ok((await tech.textContent(".run-card")).includes("In progress") && await tech.locator('.run-card a:has-text("Continue report")').count() === 1, "card now shows In progress + Continue report");
await tech.click('.mainnav a[href="#/run/tomorrow"], .run-top a[href="#/run/tomorrow"]'); await tech.waitForSelector("text=Tomorrow's run");
ok(await tech.locator(".run-card").count() === 1, "tomorrow's run");
// office: no money
console.log("page errors:", errors.length ? errors : "none"); await browser.close();
