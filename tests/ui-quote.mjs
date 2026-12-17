import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch();
const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
async function signIn(ctx) {
  const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.goto(B + "/forms/");
  await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
  await page.waitForSelector("#mainNav a", { state: "attached" }); await page.goto(B + "/forms/#/reports"); await page.waitForSelector("text=Start a report");
  return page;
}
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: B });
const page = await signIn(ctx);
ok((await page.locator("#mainNav a").allTextContents()).includes("Quotes"), "Quotes in the nav");

// 1. new quote with two options and a 30% deposit
await page.goto(B + "/forms/#/"); await page.click('.quick a[href="#/quote/start"]');
await page.fill("#qCustQ", "jas"); await page.waitForSelector("[data-q-contact]"); await page.click("[data-q-contact]");
await page.waitForSelector("#qTitle");
await page.fill("#qTitle", "Termite treatment – 259 Brighton Rd");
await page.selectOption("#qs_0_0", "svc1");
await page.click("#optAdd");
await page.fill("#on_0", "Chemical barrier");
await page.fill("#qd_1_0", "Baiting system – install and 12 months monitoring"); await page.fill("#qp_1_0", "2400");
await page.click('[data-line-add="1"]'); await page.fill("#qd_1_1", "Extra station"); await page.fill("#qq_1_1", "2"); await page.fill("#qp_1_1", "150");
ok((await page.textContent('[data-opt-total="1"]')).includes("2,700"), "option B total updates live: " + await page.textContent('[data-opt-total="1"]'));
await page.click('[data-deposit="percent"]');
ok((await page.inputValue("#qDep")) === "30", "percent deposit defaults to 30");
console.log("  deposit hint:", await page.textContent("#qDepHint"));
await page.click('[data-deposit="amount"]'); await page.fill("#qDep", "500");
console.log("  amount hint:", await page.textContent("#qDepHint"));
await page.click('[data-deposit="percent"]');
await page.screenshot({ path: new URL("./out/q-1-editor.png", import.meta.url).pathname, fullPage: true });
await page.click("#qNext"); await page.waitForSelector("text=Send to customer");
const qid = page.url().split("#/quote/")[1];
ok(/BPC-Q\d{4}/.test(await page.textContent("h1")), "saved: " + (await page.textContent("h1")).trim());
await page.screenshot({ path: new URL("./out/q-2-draft.png", import.meta.url).pathname, fullPage: true });

// 2. edit then send by SMS, then the customer accepts option B online
await page.click("text=Edit quote"); await page.waitForSelector("#qTitle");
ok((await page.inputValue("#on_1")) === "Option B", "edit keeps the options");
await page.click("#qNext"); await page.waitForSelector("text=Send to customer");
await page.click('[data-q-send="sms"]'); await page.waitForSelector("h1 .pill.info");
ok((await page.textContent("h1")).includes("Sent"), "status Sent after SMS");
const link = await page.getAttribute("text=View as the customer sees it", "href");
const pub = await browser.newPage(); await pub.goto(link);
await pub.screenshot({ path: new URL("./out/q-3-public.png", import.meta.url).pathname, fullPage: true });
await pub.check('input[name=option][value="1"]'); await pub.fill('input[name=name]', "Jasmin Spletter");
await pub.click("text=Accept quote"); await pub.waitForLoadState();
await pub.screenshot({ path: new URL("./out/q-4-public-accepted.png", import.meta.url).pathname, fullPage: true });
await page.reload(); await page.waitForSelector("text=Next steps");
ok((await page.textContent(".alert.ok")).includes("Option B"), "accepted option B: " + (await page.textContent(".alert.ok")).trim());
const steps = (await page.locator(".timeline li").allInnerTexts()).map((t) => t.replace(/\n+/g, " "));
console.log("  next steps:", steps.join(" / "));
ok(/Deposit \$810\.00 Invoiced/.test(steps[0]), "deposit invoice created automatically (30% of 2,700)");
await page.screenshot({ path: new URL("./out/q-5-accepted.png", import.meta.url).pathname, fullPage: true });

// 3. book the job from the quote, double-booking Michael at 8:30 today
await page.click("text=Book job"); await page.waitForSelector("#bookForm");
ok((await page.inputValue("#bkTitle")).startsWith("Termite treatment"), "booking title prefilled from quote");
ok((await page.inputValue("#bkNotes")).includes("Option B"), "notes mention the quote");
await page.fill("#bkStart", "08:30"); await page.selectOption("#bkTech", "u_mj");
await page.waitForSelector("#bkClash .alert");
console.log("  clash:", (await page.textContent("#bkClash")).trim());
ok((await page.textContent("#bkGo")) === "Book anyway", "button says Book anyway");
await page.screenshot({ path: new URL("./out/q-6-book-clash.png", import.meta.url).pathname, fullPage: true });
await page.selectOption("#bkTech", "u_sam"); await page.waitForTimeout(100);
ok((await page.textContent("#bkGo")) === "Book job" && !(await page.locator("#bkClash .alert").count()), "no warning for Sam at 8:30");
await page.selectOption("#bkTech", "u_mj"); await page.waitForSelector("#bkClash .alert");
await page.click("#bkGo"); await page.waitForSelector(".sched-range");
ok(page.url().includes("#/schedule/day/"), "went to the day view");
ok(await page.locator(".job", { hasText: "Termite treatment – 259" }).count() === 1, "new job on the schedule");
await page.goto(B + "/forms/#/quote/" + qid); await page.waitForSelector("text=Next steps");
ok((await page.locator(".timeline li >> nth=1").innerText()).includes("Booked"), "quote marked as booked");

// 4. final invoice less the deposit
await page.click("text=Create final invoice"); await page.waitForSelector("#qFinalGo");
const finalLines = (await page.locator(".card .list li").allInnerTexts()).map((t) => t.replace(/\n+/g, " "));
console.log("  final lines:", finalLines.join(" / "));
ok(finalLines.some((l) => /Less deposit invoiced.*-\$810\.00|−\$810/.test(l)), "deposit line deducted");
await page.screenshot({ path: new URL("./out/q-7-final.png", import.meta.url).pathname, fullPage: true });
await page.click("#qFinalGo"); await page.waitForSelector("text=Send to customer");
ok((await page.textContent("h1")).includes("BPC-INV"), "final invoice created: " + (await page.textContent("h1")).trim());
console.log("  invoice total:", (await page.locator(".settings-item strong >> nth=-1").textContent()));
await page.goto(B + "/forms/#/quote/" + qid); await page.waitForSelector("text=Next steps");
ok((await page.textContent("h1")).includes("Invoiced"), "quote now Invoiced");
ok(!(await page.locator("#qReopen").count()), "can't reopen once invoiced");

// 5. a second quote: staff marks declined, then reopen; lists
await page.goto(B + "/forms/#/quote/start"); await page.fill("#qCustQ", "jas"); await page.waitForSelector("[data-q-contact]"); await page.click("[data-q-contact]");
await page.waitForSelector("#qTitle"); await page.fill("#qTitle", "Rodent proofing"); await page.fill("#qd_0_0", "Seal roof entry points"); await page.fill("#qp_0_0", "650");
await page.click("#qSaveDraft"); await page.waitForSelector("table.dt >> text=Not sent");
ok(page.url().endsWith("#/quotes/draft"), "save draft goes to drafts list");
await page.click("table.dt tbody tr >> nth=0"); await page.waitForSelector("text=They said no");
await page.click("text=They said no"); await page.fill("#qDeclineWhy", "Going with a builder"); await page.click("#qDeclineGo");
await page.waitForSelector("text=Reopen quote");
ok((await page.textContent(".alert")).includes("Going with a builder"), "declined with reason");
await page.click("#qReopen"); await page.click("#qReopen"); await page.waitForSelector("text=Send to customer");
ok((await page.textContent("h1")).includes("Draft"), "reopened back to draft");
await page.click("text=They said yes"); await page.click("#qAcceptGo"); await page.waitForSelector("text=Next steps");
await page.goto(B + "/forms/#/quotes/accepted"); await page.waitForSelector("table.dt tbody tr");
console.log("  accepted list:", (await page.locator("table.dt tbody tr").allInnerTexts()).map((t) => t.replace(/\n+/g, " ")).join(" / "));
await page.screenshot({ path: new URL("./out/q-8-list.png", import.meta.url).pathname, fullPage: true });

// 6. home tile + attention, customer page, settings
await page.goto(B + "/forms/#/"); await page.waitForSelector(".board");
console.log("  attention:", (await page.locator(".list.attention li").allInnerTexts()).map((t) => t.replace(/\n+/g, " ")).join(" / "));
const tile = (await page.locator(".board-card", { has: page.locator("h2", { hasText: /^Quotes$/ }) }).innerText()).replace(/\n+/g, " ");
console.log("  quotes tile:", tile);
ok(!/Coming next/.test(await page.content()), "Coming next tile replaced");
await page.screenshot({ path: new URL("./out/q-9-home.png", import.meta.url).pathname, fullPage: true });
await page.click('.list.attention a[href="#/quotes/accepted"] >> nth=0'); await page.waitForSelector("table.dt >> text=Not booked");
await page.goto(B + "/forms/#/customers"); await page.waitForSelector("text=Recent customers"); await page.click("table.dt tbody tr >> nth=0"); await page.waitForSelector(".tl");
console.log("  customer filters:", (await page.locator("[data-cust-filter]").allTextContents()).join(" · "));
await page.click('[data-cust-filter="quote"]'); ok(await page.locator(".tl li").count() === 2, "two quotes on the customer timeline");
await page.click('a:has-text("Book job")'); await page.waitForSelector("#bookForm");
ok((await page.textContent("#bookForm .card strong")).includes("Jasmin"), "customer page Book job prefills customer");
await page.goto(B + "/forms/#/settings/quotes"); await page.waitForSelector("#quoteSettingsForm");
await page.fill('#quoteSettingsForm [name=validDays]', "21"); await page.click("#quoteSettingsForm button[type=submit]"); await page.waitForSelector("text=Quote settings saved");
await page.goto(B + "/forms/#/quote/start"); await page.fill("#qCustQ", "jas"); await page.waitForSelector("[data-q-contact]"); await page.click("[data-q-contact]"); await page.waitForSelector("#qValid");
const d21 = new Date(Date.now() + 36e6 + 21 * 864e5).toISOString().slice(0, 10);
ok((await page.inputValue("#qValid")) === d21, "valid-until follows the 21-day setting");
await page.click("#qNext"); ok((await page.textContent("#qError")).includes("Say what the quote is for"), "checks before saving");

// 7. schedule: + New job, search a customer, book with no clash
await page.goto(B + "/forms/#/schedule/week"); await page.waitForSelector(".sched-range");
await page.click("text=+ New job"); await page.waitForSelector("#bkQ");
await page.fill("#bkQ", "jas"); await page.waitForSelector("[data-bk-contact]"); await page.click("[data-bk-contact]");
await page.waitForSelector("#bkChange");
await page.fill("#bkStart", "16:00"); ok((await page.inputValue("#bkEnd")) === "17:00", "finish moves to an hour after start");
await page.selectOption("#bkTech", "u_sam"); await page.fill("#bkTitle", "General pest – Spletter");
await page.click("#bkGo"); await page.waitForSelector(".sched-range");
ok(await page.locator(".job", { hasText: "General pest – Spletter" }).count() === 1, "booked from the schedule");

// 8. phone
const phone = await signIn(await browser.newContext({ ...devices["iPhone 13"] }));
await phone.goto(B + "/forms/#/quote/edit/" + qid); await phone.waitForTimeout(800);
await phone.goto(B + "/forms/#/quote/" + qid); await phone.waitForSelector("text=Next steps");
await phone.screenshot({ path: new URL("./out/q-10-phone-quote.png", import.meta.url).pathname, fullPage: true });
await phone.goto(B + "/forms/#/schedule/new"); await phone.waitForSelector("#bookForm");
await phone.screenshot({ path: new URL("./out/q-11-phone-book.png", import.meta.url).pathname, fullPage: true });
console.log("page errors:", errors.length ? errors : "none");
await browser.close();
