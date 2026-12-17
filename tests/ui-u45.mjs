import { need as __need } from "./need.mjs";
// Update 45 in the browser: site contact on the booking form, job numbers, job picker on invoices.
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
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const plus = (n) => new Date(Date.parse(today + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// ---- book a job with a site contact
await page.goto(B + "/forms/#/schedule/new?customer=" + cust.id + "&date=" + plus(5)); await page.waitForSelector("#bkSite");
ok(await page.locator("#bkScName").count() === 1, "site contact fields on the booking form (one site)");
await page.fill("#bkTitle", "General pest – Spletter");
await page.selectOption("#bkTech", { index: 1 }).catch(() => {});
await page.fill("#bkScName", "Tom Lee"); await page.fill("#bkScRole", "Tenant"); await page.fill("#bkScPhone", "04");
await page.click("#bkGo"); await page.waitForSelector("#bkError .alert");
ok((await page.textContent("#bkError")).includes("too short"), "short mobile refused before booking");
await page.fill("#bkScPhone", "0411 222 333"); await page.fill("#bkScEmail", "tom@lee.com");
await page.screenshot({ path: "out/u45-book.png", fullPage: true });
await page.click("#bkGo"); await page.waitForSelector(".toast");
const t1 = await page.textContent(".toast");
ok(/Job BPC-J260\d\d booked/.test(t1), "toast shows the job number: " + t1.trim());
let sites = (await api(`/api/customers/${cust.id}/sites`)).sites;
ok(sites[0].contactName === "Tom Lee" && sites[0].contactPhone === "0411 222 333", "site contact saved to the site");

// next booking: contact filled in; add a new site
await page.goto(B + "/forms/#/schedule/new?customer=" + cust.id + "&date=" + plus(6)); await page.waitForSelector("#bkScName");
ok(await page.inputValue("#bkScName") === "Tom Lee", "saved site contact filled in next time");
await page.selectOption("#bkSite", "__new"); await page.waitForSelector("#bkSiteAddr");
await page.fill("#bkTitle", "Rodent baiting – Bakery");
await page.fill("#bkSiteName", "Bakery"); await page.fill("#bkSiteAddr", "12 Bay Rd, Sandgate");
ok(await page.inputValue("#bkAddr") === "12 Bay Rd, Sandgate", "new site address fills the job address");
await page.fill("#bkScName", "Dave Brown"); await page.fill("#bkScPhone", "0400 111 222");
await page.screenshot({ path: "out/u45-newsite.png", fullPage: true });
await page.click("#bkGo"); await page.waitForSelector(".toast");
sites = (await api(`/api/customers/${cust.id}/sites`)).sites;
ok(sites.some((s) => s.name === "Bakery" && s.contactName === "Dave Brown"), "new site with its contact created");

// ---- job window shows the number
await page.goto(B + "/forms/#/schedule/day/" + plus(6)); await page.waitForSelector(".job");
await page.click(".job >> nth=0"); await page.waitForSelector(".job-no");
ok(/BPC-J260\d\d/.test(await page.textContent(".job-no")), "job window shows the job number");
await page.screenshot({ path: "out/u45-jobwin.png", fullPage: true });

// ---- invoice: pick a job
await page.goto(B + "/forms/#/invoice/for/" + cust.id); await page.waitForSelector("#invJob");
const opts = await page.locator("#invJob option").allTextContents();
ok(opts.length >= 3 && opts.some((o) => /^BPC-J260\d\d · Rodent baiting – Bakery/.test(o)), "job picker lists the customer's jobs: " + opts.slice(0, 3).join(" | "));
const val = await page.locator("#invJob option", { hasText: "Rodent baiting" }).getAttribute("value");
await page.selectOption("#invJob", val);
ok(/goes on the invoice/.test(await page.textContent("#invJob + .hint")), "hint says the number goes on the reference");
await page.fill("#invRef", "PO 12");
await page.fill("#ld_0", "Rodent baiting"); await page.fill("#lp_0", "180");
await page.click("#invPreviewBtn"); await page.waitForSelector("#invPreview");
const prev = await page.textContent("#invPreview");
ok(/BPC-J260\d\d · PO 12/.test(prev), "preview reference shows job number");
await page.screenshot({ path: "out/u45-invoice.png", fullPage: true });
await page.click("#invCreate"); await page.waitForURL(/#\/invoice\/inv_/);
await page.waitForSelector("h1");
ok(/BPC-J260\d\d · PO 12/.test(await page.textContent("#app")), "invoice page shows the reference with the job number");

// desktop list column
const dctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }); const d = await dctx.newPage(); d.on("pageerror", (e) => errors.push(e.message));
await d.goto(B + "/forms/"); await d.fill("#email", "michael@boomapests.com.au"); await d.fill("#password", "correct-horse-battery"); await d.click("button[type=submit]");
await d.waitForSelector("#mainNav a", { state: "attached" });
await d.goto(B + "/forms/#/jobs/uninvoiced"); await d.waitForSelector("h1");
ok((await d.textContent("#app")).includes("Completed jobs not invoiced"), "Not invoiced list draws");
ok(!errors.length, "no page errors " + errors.join("; "));
await browser.close();
