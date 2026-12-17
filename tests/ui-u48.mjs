import { need as __need } from "./need.mjs";
// Update 48 in the browser: recurring → planned visits, book a planned visit, To do, Settings › Reminders.
import { createRequire } from "node:module";
const { chromium } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const ctx = await browser.newContext({ viewport: { width: 1300, height: 950 } });
const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
const api = (path, method, body) => page.evaluate(async ([p, m, b]) => { const r = await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [path, method, body]);
const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const plus = (n) => new Date(Date.parse(today + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
let d0 = plus(3); while ([0, 6].includes(new Date(d0 + "T00:00:00Z").getUTCDay())) d0 = plus((Date.parse(d0) - Date.parse(today)) / 864e5 + 1);
const cust = (await api("/api/invoicing/customers", "POST", { ghlContactId: "c_jasmin" })).customer;

// book a job, then make it recurring from the job window
await page.goto(B + "/forms/#/schedule/new?customer=" + cust.id + "&date=" + d0); await page.waitForSelector("#bkTitle");
await page.fill("#bkTitle", "General pest – Spletter");
await page.click("[data-bk-rec='1']"); await page.waitForSelector("#bkRec .series-list");
await page.click("[data-freq='monthly']"); await page.fill("#recCount", "3"); await page.waitForTimeout(700);
ok((await page.textContent("#bkRec")).includes("Planned"), "recurring list says Planned");
await page.click("#bkGo"); await page.waitForSelector("text=visits are planned in Booma");
ok((await page.textContent("#bookForm")).includes("The other 2 visits are planned"), "result: 2 planned visits");
await page.screenshot({ path: "out/u48-recur.png", fullPage: true });

const visits = (await api("/api/todo")).visits;
const v = (await api("/api/schedule?from=" + plus(20) + "&to=" + plus(60))).jobs.find((j) => j.planned);
ok(v, "planned visit on the schedule");
await page.goto(B + "/forms/#/schedule/week/" + v.date); await page.waitForSelector(".job.planned");
await page.screenshot({ path: "out/u48-week.png", fullPage: false });
await page.click(".job.planned"); await page.waitForSelector(".modal :text('Book this visit')");
ok((await page.textContent(".modal")).includes("Not booked in HighLevel yet"), "planned visit window");
await page.click(".modal a:has-text('Book this visit')"); await page.waitForSelector("#bkTitle");
ok((await page.textContent("h1")) === "Book planned visit" && (await page.inputValue("#bkDate")) === v.date && (await page.inputValue("#bkStart")) === v.start, "booking form filled from the visit");
ok(await page.locator("[data-bk-rec]").count() === 0, "no recurring question when booking a planned visit");
await page.fill("#bkStart", "10:30");
await page.click("#bkGo"); await page.waitForSelector(".toast");
const after = await api("/api/schedule?from=" + v.date + "&to=" + v.date);
ok(!after.jobs.some((j) => j.planned && j.plannedId === v.plannedId) && after.jobs.some((j) => j.start === "10:30" && j.seriesIndex === v.seriesIndex), "visit booked at 10:30, still part of the series");

// To do
await api("/api/tasks", "POST", { title: "Call Jasmin about the shed", dueDate: today });
await page.goto(B + "/forms/#/todo"); await page.waitForSelector("h1:has-text('To do')");
ok((await page.textContent("#app")).includes("Call Jasmin about the shed"), "task listed");
await page.click("[data-done]"); await page.waitForTimeout(500);
ok(!(await page.textContent("#app")).includes("Call Jasmin about the shed"), "task done");
await page.screenshot({ path: "out/u48-todo.png", fullPage: true });

// Settings › Reminders
await page.goto(B + "/forms/#/settings/reminders"); await page.waitForSelector(".card.rr");
ok(await page.locator(".card.rr").count() === 6, "six starter rules");
ok((await page.textContent("#settingsBody")).includes("Reminders are paused"), "paused banner");
await page.click(".card.rr >> nth=0 >> [data-rr=edit]"); await page.waitForSelector("#rrForm");
await page.selectOption("#rrAnchor", "after_job"); await page.waitForTimeout(200);
ok(await page.locator("#rrSkip").count() === 1, "after-job shows 'don't send if booked'");
await page.selectOption("#rrAnchor", "before_planned"); await page.waitForTimeout(200);
await page.click("#rrForm [data-fill='technician']");
ok((await page.inputValue("#rrMsg")).includes("{technician}"), "fill-in inserted");
await page.screenshot({ path: "out/u48-reminders-edit.png", fullPage: true });
await page.click("#rrForm button[type=submit]"); await page.waitForSelector(".toast");
await page.click("[data-rr=preview] >> nth=0"); await page.waitForTimeout(600);
await page.click("[data-rr=on]"); await page.waitForSelector("text=Reminders are on.");
ok(true, "reminders turned on");
await page.screenshot({ path: "out/u48-reminders.png", fullPage: true });
ok(!errors.length, "no page errors " + errors.join("; "));
await browser.close();
