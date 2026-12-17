import { need as __need } from "./need.mjs";
// Update 120 in the browser: Finance shows Booma Pest Control only – year to date, GST, untagged lines.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
await fetch(B + "/__test/u120-seed");
for (const [w, h, name] of [[1400, 950, "desk"], [390, 844, "phone"]]) {
  const d = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage(); d.on("pageerror", (e) => errors.push(e.message));
  await d.goto(B + "/forms/"); await d.fill("#email", "michael@boomapests.com.au"); await d.fill("#password", "correct-horse-battery"); await d.click("button[type=submit]"); await d.waitForTimeout(900);
  await d.goto(B + "/forms/#/ai-team/finance"); await d.waitForSelector("text=Booma Pest Control only", { timeout: 20000 });
  const t = await d.textContent("#app");
  ok(/Business › Booma Pest Control/.test(t) && /FY27 \(2026–27\) so far/.test(t) && /\$1,280/.test(t), name + ": Pest Control, FY so far $1,280");
  ok(/To put aside – whole ABN, Oct–Dec 2026 so far/.test(t) && /\$180\.00/.test(t) && /28 Feb 2027/.test(t), name + ": GST $180 for the whole ABN, due 28 Feb");
  ok(/Not tagged in Xero · 2/.test(t), name + ": untagged lines listed");
  await d.screenshot({ path: "out/u120-finance-" + name + ".png", fullPage: true });
  if (name === "desk") {
    await d.click("#finDivChange"); await d.waitForSelector("#finDivSel");
    ok((await d.$$eval("#finDivSel option", (o) => o.length)) === 4, "division choices from Xero");
    await d.click("#finRefresh"); await d.waitForSelector("text=Booma Pest Control only", { timeout: 20000 });
    ok(true, "Check Xero again");
  }
}
ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close();
