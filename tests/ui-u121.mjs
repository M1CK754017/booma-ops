import { need as __need } from "./need.mjs";
// Update 121 in the browser: View jobs tile and the Jobs list with filters, Back on every screen, Today for technicians,
// "Whose customer?" on the customer page, Company work details, "No quote needed".
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const signIn = async (p, email, pw) => { await p.goto(B + "/forms/"); await p.fill("#email", email); await p.fill("#password", pw); await p.click("button[type=submit]"); await p.waitForSelector("#mainNav a", { state: "attached" }); };
const d = await (await browser.newContext({ viewport: { width: 1400, height: 950 } })).newPage(); d.on("pageerror", (e) => errors.push(e.message));
await signIn(d, "michael@boomapests.com.au", "correct-horse-battery");
await d.waitForSelector("text=View jobs", { timeout: 15000 });
ok(!(await d.isVisible("#backBar [data-back]")), "no Back button on Home");
await d.screenshot({ path: "out/u121-home.png" });
await d.click("text=View jobs"); await d.waitForSelector("#jlTech", { timeout: 15000 });
ok(await d.isVisible("#backBar [data-back]"), "Back button shows on the Jobs screen");
await d.click('[data-jl-period="week"]'); await d.waitForSelector("#jlTech"); await d.waitForTimeout(600);
const n1 = await d.$$eval("table.dt tbody tr", (x) => x.length).catch(() => 0);
ok(n1 > 0, "this week's jobs listed: " + n1);
await d.selectOption("#jlTech", "__none"); await d.waitForTimeout(200);
const t1 = await d.textContent("#app");
ok(/Not allocated/.test(t1), "Not allocated filter");
await d.selectOption("#jlTech", ""); await d.selectOption("#jlStatus", "todo"); await d.waitForTimeout(200);
await d.screenshot({ path: "out/u121-jobs.png", fullPage: true });
await d.click('[data-jl-period="custom"]'); await d.waitForSelector("#jlFrom"); ok(true, "date picker for custom range");
// Back goes back to Home
await d.click("#backBar [data-back]"); await d.waitForTimeout(800);
ok(/View jobs/.test(await d.textContent("#app")), "Back returns to Home");
// Customer page: whose customer
const api = (path, method = "GET", body) => d.evaluate(async ([p, m, b]) => (await fetch(p, { method: m, headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined })).json(), [path, method, body]);
await fetch(B + "/__test/u121-seed");
const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
await d.goto(B + "/forms/#/customer/" + cust.id); await d.waitForSelector("[data-owner-edit]", { timeout: 15000 });
await d.click("[data-owner-edit]"); await d.selectOption("#ownerSel", "co_conq"); await d.click("[data-owner-save]");
await d.waitForSelector("#ownerLine >> text=Conquest Pest Control’s customer", { timeout: 10000 });
ok(true, "customer marked as Conquest's");
await d.locator(".cust-head").screenshot({ path: "out/u121-customer.png" }).catch(() => {});
// Company work details
await d.goto(B + "/forms/#/reports/company"); await d.waitForSelector("text=Customer and address", { timeout: 15000 });
ok(/Garage|garage/.test(await d.textContent("#app")), "company work shows what was found");
await d.screenshot({ path: "out/u121-companywork.png", fullPage: true });
// No quote needed
await d.goto(B + "/forms/#/reports/needsquote"); await d.waitForSelector("table [data-noquote]", { timeout: 15000 });
await d.locator("table [data-noquote]").first().click(); await d.waitForSelector('[data-nqr="declined"]'); await d.click('[data-nqr="declined"]'); await d.click('[data-nqs="save"]'); await d.waitForTimeout(900);
ok(!(await d.$("table [data-noquote]")), "No quote needed clears it from the list");
// Phone, technician: Today button
const p = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); p.on("pageerror", (e) => errors.push(e.message));
await signIn(p, "sam@boomapests.com.au", process.env.SAMPW || "correct-horse-battery");
await p.goto(B + "/forms/#/reports/recent"); await p.waitForSelector("#backBar", { timeout: 15000 });
ok(/Today/.test(await p.textContent("#backBar")), "technician sees a Today button");
await p.screenshot({ path: "out/u121-tech.png" });
await p.click("#backBar >> text=Today"); await p.waitForTimeout(800);
ok(!(await p.isVisible("#backBar [data-back]")), "Today goes to the main view");
ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close();
