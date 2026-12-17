import { need as __need } from "./need.mjs";
// Update 106 in the browser: the whole width of a computer screen is used; phones unchanged.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const login = async (p) => { await p.goto(B + "/forms/"); await p.fill("#email", "michael@boomapests.com.au"); await p.fill("#password", "correct-horse-battery"); await p.click("button[type=submit]"); await p.waitForSelector("#mainNav a", { state: "attached" }); };
const d = await (await browser.newContext({ viewport: { width: 1900, height: 950 } })).newPage(); d.on("pageerror", (e) => errors.push(e.message));
await login(d); await d.waitForSelector("#homeAttention");
const w = await d.$eval("#app", (a) => Math.round(a.getBoundingClientRect().width));
ok(w > 1600, "home uses the screen width on 1900px (" + w + "px)");
const row = await d.$$eval(".board .board-card", (cs) => cs.map((c) => Math.round(c.getBoundingClientRect().top)));
ok(row[0] === row[1] && row[1] === row[2], "Needs attention, Money and Quotes side by side");
await d.screenshot({ path: "out/u106-home-1900.png" });
for (const [h, sel, name] of [["#/customers", "table.dt, .card", "customers"], ["#/invoices/all", "table.dt, .card", "invoices"], ["#/incidents", ".card", "incidents"], ["#/hazchem", "h1", "hazchem"], ["#/todo", "h1", "to do"]]) {
  await d.goto(B + "/forms/" + h); await d.waitForSelector(sel); await d.waitForTimeout(400);
  const ww = await d.$eval("#app", (a) => Math.round(a.getBoundingClientRect().width));
  ok(ww > 1600, name + " is full width (" + ww + "px)");
  await d.screenshot({ path: "out/u106-" + name.replace(/ /g, "") + ".png" });
}
await d.goto(B + "/forms/#/new/pest-service-report"); await d.waitForSelector(".form-layout").catch(() => {}); await d.waitForTimeout(800);
const fw = await d.$eval("#app", (a) => Math.round(a.getBoundingClientRect().width));
ok(fw > 1300 && fw <= 1440, "report editor is wider but still readable (" + fw + "px)");
await d.screenshot({ path: "out/u106-report.png" });
const p = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage(); p.on("pageerror", (e) => errors.push(e.message));
await login(p); await p.waitForSelector("#homeAttention");
const pc = await p.$$eval(".board .board-card", (cs) => cs.map((c) => Math.round(c.getBoundingClientRect().left)));
ok(pc.every((x) => x === pc[0]), "phone: cards still one under another");
await p.screenshot({ path: "out/u106-phone.png" });
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await browser.close();
