import { need as __need } from "./need.mjs";
// Update 104 in the browser: ARMP on a phone (fumigation fields appear), its printed plan, Vehicle & Storage Check, sub link page.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const p = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage(); p.on("pageerror", (e) => errors.push(e.message));
await p.goto(B + "/forms/"); await p.fill("#email", "michael@boomapests.com.au"); await p.fill("#password", "correct-horse-battery"); await p.click("button[type=submit]"); await p.waitForSelector("#mainNav a", { state: "attached" });
const id = await p.evaluate(async () => (await (await fetch("/api/submissions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ templateKey: "activity-risk-plan" }) })).json()).submission.id);
await p.goto(B + "/forms/#/edit/" + id); await p.waitForSelector('[data-key="placeType"], select[name="placeType"], #f_placeType', { timeout: 15000 }).catch(() => {});
const txt = await p.textContent("#app");
ok(/Activity Risk Management Plan/.test(txt) && /Part of the place where it/.test(txt), "ARMP form opens with its questions");
ok(!/How the fumigant is introduced/.test(await p.evaluate(() => [...document.querySelectorAll("label")].filter((l) => l.offsetParent).map((l) => l.textContent).join("|"))), "fumigation questions hidden at first");
let sel = await p.$$eval("select", (ss) => { const s = ss.find((x) => [...x.options].some((o) => o.value === "Fumigation")); if (!s) return false; s.value = "Fumigation"; s.dispatchEvent(new Event("change", { bubbles: true })); return true; });
if (!sel) { await p.click("text=Fumigation"); sel = true; }
await p.waitForTimeout(400);
ok(sel && /How the fumigant is introduced/.test(await p.evaluate(() => [...document.querySelectorAll("label")].filter((l) => l.offsetParent).map((l) => l.textContent).join("|"))), "choosing Fumigation shows its questions");
await p.screenshot({ path: "out/u104-armp.png", fullPage: true });
const sub = await p.evaluate(() => fetch("/__test/sub-link", { method: "POST" }).then((r) => r.text()));
await p.goto(B + sub); await p.waitForSelector(".sa-grid");
ok((await p.$$(".sa-day")).length === 56, "subcontractor sees 8 weeks of days");
await p.selectOption(".sa-day >> nth=0 >> select", "available"); await p.click("button[type=submit]"); await p.waitForSelector(".box.ok");
ok(/Saved/.test(await p.textContent(".box.ok")) && (await p.getAttribute(".sa-day >> nth=0", "class")).includes("sa-available"), "saved and shown green");
await p.screenshot({ path: "out/u104-sublink.png", fullPage: false });
ok(errors.length === 0, "no page errors " + errors.join(" | "));
await browser.close();
