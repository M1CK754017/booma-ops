import { need as __need } from "./need.mjs";
// Update 47 in the browser: the Conversation card on the customer page.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
for (const [name, opts] of [["phone", devices["iPhone 13"]], ["desktop", { viewport: { width: 1300, height: 950 } }]]) {
  const ctx = await browser.newContext(opts); const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
  await page.waitForSelector("#mainNav a", { state: "attached" });
  const cust = await page.evaluate(async () => (await (await fetch("/api/invoicing/customers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ghlContactId: "c_jasmin" }) })).json()).customer);
  await page.goto(B + "/forms/#/customer/" + cust.id); await page.waitForSelector("#convCard .msg");
  ok(await page.locator("#convCard .msg").count() === 4, name + ": four messages shown");
  ok((await page.textContent("#convCard .msg.in >> nth=0")).includes("The dog will be inside"), name + ": customer's SMS on the left");
  ok((await page.textContent("#convCard")).includes("failed"), name + ": failed SMS flagged");
  await page.click("[data-conv-email]"); await page.waitForSelector("#convCard :text('Kind regards')");
  ok(true, name + ": whole email opens");
  await page.locator("#convCard").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `out/u47-${name}.png`, fullPage: true });
  await ctx.close();
}
ok(!errors.length, "no page errors " + errors.join("; "));
await browser.close();
