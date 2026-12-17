import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
await page.evaluate(async () => {
  const post = (u, b, m) => fetch(u, { method: m || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b || {}) }).then((r) => r.json());
  for (let k = 0; k < 3; k++) {
    const j = await post("/api/submissions", { templateKey: "pest-service-report", ghlContactId: "c_jasmin", presetId: "pre_standard_general" });
    const sub = (await post(`/api/submissions/${j.submission.id}/submit`, { data: { ...j.submission.data, finishTime: "10:00", windDirection: "N", windSpeed: 5, temperature: 24 } })).submission;
    if (k < 2) await post("/api/invoices", { submissionId: sub.id, lineItems: [{ description: "General pest treatment", quantity: 1, unitPrice: 285 + k * 40 }] });
  }
  await post("/api/submissions", { templateKey: "termite-inspection-report", ghlContactId: "c_jasmin" });
});
const shots = [["#/reports/recent", "dk-reports"], ["#/invoices/all", "dk-invoices"], ["#/customers", "dk-customers"], ["#/settings/lists", "dk-settings"], ["#/more", "dk-more"]];
for (const [r, n] of shots) { await page.goto(B + "/forms/" + r); await page.waitForTimeout(1800); await page.screenshot({ path: "out/" + n + ".png" }); }
await page.goto(B + "/forms/#/customers"); await page.waitForSelector("table.dt tbody tr"); await page.click("table.dt tbody tr >> nth=0"); await page.waitForSelector(".cust-grid"); await page.waitForTimeout(1200);
await page.screenshot({ path: "out/dk-customer.png" });
await page.goto(B + "/forms/#/reports/drafts"); await page.waitForSelector("table.dt tbody tr"); await page.click("table.dt tbody tr >> nth=0"); await page.waitForSelector(".form-nav"); await page.waitForTimeout(1200);
await page.screenshot({ path: "out/dk-editor.png" });
await page.click('.form-nav [data-jump="areas"]'); await page.waitForTimeout(800); await page.screenshot({ path: "out/dk-editor-jump.png" });
// sorting
await page.goto(B + "/forms/#/invoices/all"); await page.waitForSelector("table.dt tbody tr");
const before = await page.$$eval("table.dt tbody tr td:nth-child(4)", (t) => t.map((x) => x.textContent));
await page.click('table.dt .th-sort[data-sort-col="3"]'); await page.click('table.dt .th-sort[data-sort-col="3"]');
const after = await page.$$eval("table.dt tbody tr td:nth-child(4)", (t) => t.map((x) => x.textContent));
console.log("amount column before/after sort desc:", before.join(","), "→", after.join(","));
console.log("page errors:", errors.length ? errors : "none"); await browser.close();
