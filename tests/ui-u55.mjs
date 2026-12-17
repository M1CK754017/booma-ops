import { need as __need } from "./need.mjs";
// Update 54 in the browser: Active Termite report – program picker, Use this plan (stations + activity), station cards, sections by method, submit, report, phone.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const ctx = await browser.newContext({ viewport: { width: 1360, height: 950 } });
const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
const api = (path, method, body) => page.evaluate(async ([p, m, b]) => { const r = await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [path, method, body]);
const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;
const plan = await api("/api/plans", "POST", { customerId: cust.id });
await api("/api/plans/" + plan.id, "PUT", { rev: 1, data: { chains: [{ id: "c1", closed: true, pts: [{ x: 0, y: 6 }, { x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }] }], treats: [], piers: [], areas: [],
  marks: [{ id: "s1", kind: "station", x: -1, y: 1, label: "S1", text: "Side fence" }, { id: "s2", kind: "station", x: 9, y: 1, label: "S2", text: "Back corner" }, { id: "a1", kind: "live", x: 4, y: 6, label: "A1", text: "Laundry door frame" }] } });

await page.goto(B + "/forms/#/new/active-termite-service-report?contact=c_jasmin&preset="); await page.waitForSelector("[data-section=program]");
ok(await page.locator("[data-section=stations]").isHidden(), "stations section waits until baiting is ticked");
await page.click("[data-chip=jobKind][data-value='Management program (multiple visits)']");
await page.waitForSelector("#tpProg");
ok((await page.inputValue("#tpProg")) === "", "no earlier program → Start a new program");
ok((await page.inputValue("#f_visitNumber")) === "1", "visit number starts at 1");
ok(await page.locator("[data-chip=programOutcome]").first().isVisible(), "after-this-visit question shown for programs");
await page.click("[data-chip=programOutcome][data-value='Continue – termites still active']");
ok(await page.locator("#f_nextVisitDate").isVisible(), "next visit date asked when the program continues");

// Use this plan → stations + activity area
await page.waitForSelector("#cfPlan option:not([value=''])", { state: "attached" });
await page.click("[data-plan-fill]"); await page.waitForSelector("[data-section=stations]:not([hidden])");
ok((await page.locator("[data-section=stations] .area-card").count()) === 2, "2 stations from the plan");
ok((await page.inputValue("#f_activityAreas_0_location")) === "Laundry door frame", "live termite mark → activity area");
const methods = await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith("draft")) || "null") || "null"));
void methods;
ok(await page.locator("[data-section=stations] [data-stations-clear]").isVisible(), "mark unchecked stations button");
ok((await page.textContent("[data-section=stations] [data-stations-clear]")).includes("no activity, Inspected"), "termite wording on the bulk button");
await page.click("[data-section=stations] [data-stations-clear]");
ok((await page.textContent("[data-section=stations]")).includes("No activity"), "stations marked no activity");
// a dusting method shows its questions
await page.click("[data-section=treatment] [data-multi=treatmentMethods][data-value='Dusting']");
ok(await page.locator("#f_dustLocations").isVisible(), "Dusting asks where");
ok((await page.textContent("[data-section=terms]")).includes("Baiting and monitoring programs"), "termite terms in the form");
await page.screenshot({ path: "out/u54-form.png", fullPage: false });
await page.locator("[data-section=program]").screenshot({ path: "out/u54-program.png" });

// phone
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
const pp = await phone.newPage(); pp.on("pageerror", (e) => errors.push(e.message));
await pp.goto(B + "/forms/"); await pp.fill("#email", "michael@boomapests.com.au"); await pp.fill("#password", "correct-horse-battery"); await pp.click("button[type=submit]");
await pp.waitForSelector("#mainNav a", { state: "attached" });
await pp.goto(B + "/forms/#/new/active-termite-service-report?contact=c_jasmin&preset="); await pp.waitForSelector("[data-section=program]");
await pp.click("[data-chip=jobKind][data-value='Management program (multiple visits)']"); await pp.waitForSelector("#tpProg");
const w = await pp.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
ok(w[0] <= w[1] + 1, "form fits a phone");

ok(!errors.length, "no page errors " + errors.join(" | "));
await browser.close();
