import { need as __need } from "./need.mjs";
// Update 112 in the browser: customer names open the customer's page, without the row's own link firing.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const login = async (p) => { await p.goto(B + "/forms/"); await p.fill("#email", "michael@boomapests.com.au"); await p.fill("#password", "correct-horse-battery"); await p.click("button[type=submit]"); await p.waitForSelector("#mainNav a", { state: "attached" }); };
await fetch(B + "/__test/u112-seed");
const d = await (await browser.newContext({ viewport: { width: 1600, height: 950 } })).newPage(); d.on("pageerror", (e) => errors.push(e.message));
await login(d);
const opens = async (where, sel) => {
  await d.waitForSelector(sel, { timeout: 15000 });
  await d.click(sel);
  await d.waitForFunction(() => /#\/customer\//.test(location.hash), null, { timeout: 8000 }).catch(() => {});
  const h = await d.evaluate(() => location.hash);
  ok(/#\/customer\/(cus_jas|ghl\/c_jasmin)/.test(h), where + " → customer page (" + h + ")");
};
await d.goto(B + "/forms/#/reports/recent"); await opens("reports list (desktop table)", '.desk-only [data-cust="cus_jas"]');
await d.waitForSelector(".cust-head h1"); ok(/Jasmin/.test(await d.textContent(".cust-head h1")), "customer page shows Jasmin");
await d.goto(B + "/forms/#/invoices/all"); await opens("invoices list", '.desk-only [data-cust="cus_jas"]');
await d.goto(B + "/forms/#/invoice/inv_jas"); await opens("top of the invoice", '[data-cust="cus_jas"]');
await d.goto(B + "/forms/#/done/sub_jas"); await opens("top of the report", 'h1 [data-cust="cus_jas"]');
await d.goto(B + "/forms/#/"); await opens("home activity timeline", '#homeActivity [data-cust="cus_jas"]');
// The row itself still opens the record
await d.goto(B + "/forms/#/reports/recent"); await d.waitForSelector('.desk-only tr[data-href] td:nth-child(3)');
await d.click('.desk-only tr:has([data-cust="cus_jas"]) td:first-child a');
await d.waitForFunction(() => /#\/done\//.test(location.hash)); ok(true, "clicking the report number still opens the report");
// Schedule job window and map
const today = await d.evaluate(() => { const t = new Date(Date.now() + 10 * 3600e3); return t.toISOString().slice(0, 10); });
await d.goto(B + "/forms/#/schedule/day/" + today + "?job=e1"); await opens("job window", '.modal [data-cust="cus_jas"]');
const p = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage(); p.on("pageerror", (e) => errors.push(e.message));
await login(p);
await p.goto(B + "/forms/#/reports/recent"); await p.waitForSelector('.phone-only [data-cust="cus_jas"]');
await p.tap('.phone-only [data-cust="cus_jas"]'); await p.waitForFunction(() => /#\/customer\/cus_jas/.test(location.hash), null, { timeout: 8000 }).catch(() => {});
ok(/#\/customer\/cus_jas/.test(await p.evaluate(() => location.hash)), "phone: tapping the name in a report row opens the customer, not the report");
await p.goto(B + "/forms/#/reports/recent"); await p.waitForSelector('.phone-only li:has([data-cust="cus_jas"]) .pill');
await p.tap('.phone-only li:has([data-cust="cus_jas"]) .pill'); await p.waitForFunction(() => /#\/done\//.test(location.hash), null, { timeout: 8000 }).catch(() => {});
ok(/#\/done\//.test(await p.evaluate(() => location.hash)), "phone: the rest of the row still opens the report");
await p.screenshot({ path: "out/u112-phone.png" });
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await browser.close();
