import { need as __need } from "./need.mjs";
// Update 125 in the browser (server: BOOMA_DEMO=1 node tests/server.mjs – the demo's made-up data):
// customer page Timeline with "Coming up" above Today, Skip/Undo, show more, Coming up filter, phone + dark.
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
async function page(w, h) {
  const p = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage(); p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(B + "/forms/"); await p.fill("#email", "michael@boomapests.com.au"); await p.fill("#password", "correct-horse-battery"); await p.click("button[type=submit]");
  await p.waitForSelector("#demoBar", { timeout: 15000 }); return p;
}
const d = await page(1400, 1000);
await d.evaluate(() => fetch("/api/settings/reminders/on", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: true }) }));
const contact = await d.evaluate(async () => {
  const t = new Date(Date.now() + 36e6).toISOString().slice(0, 10), e = new Date(Date.now() + 36e6 + 3 * 864e5).toISOString().slice(0, 10);
  const r = await (await fetch(`/api/schedule?from=${t}&to=${e}`)).json();
  const j = r.jobs.find((x) => x.contactId && x.status === "confirmed" && !x.completed && Date.parse(x.startMs || x.start) !== 0 && x.startMs > Date.now() + 26 * 3600e3) || r.jobs.find((x) => x.contactId && !x.completed);
  return j && j.contactId;
});
ok(Boolean(contact), "a customer with a booked job");
await d.goto(B + "/forms/#/customer/ghl/" + contact);
await d.waitForSelector("#tlCard .tl-today", { timeout: 20000 });
await d.waitForFunction(() => !document.querySelector("#tlCard").textContent.includes("Checking what"), null, { timeout: 20000 });
const txt = await d.textContent("#tlCard");
ok(/Coming up/.test(txt) && /Today/.test(txt), "Coming up above Today");
ok(await d.locator("#tlCard li.future").count() >= 1, "future items with dashed dots");
const firstFuture = await d.locator("#tlCard li.future").first().boundingBox(), todayBox = await d.locator("#tlCard .tl-today").boundingBox();
ok(firstFuture.y < todayBox.y, "future items sit above the Today line");
await d.screenshot({ path: "out/u125-customer.png", fullPage: false });
const skip = d.locator("[data-up-skip]").first();
if (await skip.count()) {
  await skip.click(); ok(/Tap again/.test(await skip.textContent()), "Skip asks for a second tap");
  await skip.click(); await d.waitForSelector("[data-up-unskip]", { timeout: 15000 });
  ok(await d.locator(".up-skipped").count() >= 1, "skipped one is crossed out, with Undo");
  await d.screenshot({ path: "out/u125-skipped.png", fullPage: false });
  await d.click("[data-up-unskip]"); await d.waitForFunction(() => !document.querySelector("[data-up-unskip]"), null, { timeout: 15000 });
  ok(true, "Undo skip");
} else ok(false, "a reminder with Skip");
const more = d.locator("[data-up-more='1']");
if (await more.count()) { await more.click(); ok(await d.locator("[data-up-more='0']").count() === 1, "Show more ahead / Show less"); }
await d.click("[data-cust-filter='ahead']");
ok(!(await d.locator("#tlCard .tl-today").count()), "Coming up filter: only what's ahead");
await d.screenshot({ path: "out/u125-ahead.png", fullPage: false });
const m = await page(390, 844);
await m.goto(B + "/forms/#/customer/ghl/" + contact);
await m.waitForSelector("#tlCard .tl-today", { timeout: 20000 });
await m.waitForFunction(() => !document.querySelector("#tlCard").textContent.includes("Checking what"), null, { timeout: 20000 });
await m.locator("#tlCard").scrollIntoViewIfNeeded();
await m.screenshot({ path: "out/u125-phone.png", fullPage: false });
await m.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
await m.screenshot({ path: "out/u125-phone-dark.png", fullPage: false });
const wide = await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
ok(wide, "phone: nothing wider than the screen");
ok(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join(" | ") : ""));
await browser.close();
