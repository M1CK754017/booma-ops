import { need as __need } from "./need.mjs";
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch();
const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
async function signIn(ctx) {
  const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(B + "/forms/");
  await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
  await page.waitForSelector("#mainNav a", { state: "attached" }); await page.goto(B + "/forms/#/reports"); await page.waitForSelector("text=Start a report");
  return page;
}
const page = await signIn(await browser.newContext({ viewport: { width: 1280, height: 900 } }));
// from the quote customer search
await page.goto(B + "/forms/#/quote/start"); await page.fill("#qCustQ", "Pat Murphy"); await page.waitForSelector("a.add-new");
console.log("  add link:", (await page.textContent("a.add-new")).trim());
await page.click("a.add-new"); await page.waitForSelector("#ncForm");
ok((await page.inputValue("#ncFirst")) === "Pat" && (await page.inputValue("#ncLast")) === "Murphy", "name carried over from the search");
await page.fill("#ncPhone", "0412 345 678");
await page.fill("#ncStreet", "12 board"); await page.waitForSelector("[data-addr]"); await page.click("[data-addr]");
ok((await page.inputValue("#ncStreet")) === "12 Board Street" && (await page.inputValue("#ncSuburb")) === "Deagon", "address filled from search: " + await page.inputValue("#ncStreet") + ", " + await page.inputValue("#ncSuburb"));
await page.fill("#ncPost", "4017");
await page.selectOption("#ncType", "Residential");
await page.click('[data-tag="vip"]'); await page.fill("#ncNewTag", "Facebook lead"); await page.press("#ncNewTag", "Enter");
ok((await page.locator("#ncTagChips .chip.on").allTextContents()).join("|") === "vip|Facebook lead ×", "tags chosen: " + (await page.locator("#ncTagChips .chip.on").allTextContents()).join(", "));
await page.screenshot({ path: "out/n-1-form.png", fullPage: true });
await page.click("#ncGo"); await page.waitForSelector("#qTitle");
ok((await page.textContent(".muted.small")).includes("Pat Murphy"), "lands on the new quote for Pat Murphy");
// duplicate: same number typed differently, from the Customers page
await page.goto(B + "/forms/#/customers"); await page.click("text=+ New customer"); await page.waitForSelector("#ncForm");
await page.click("#ncGo"); ok((await page.textContent("#ncError")).includes("name"), "needs a name");
await page.fill("#ncFirst", "Patrick"); await page.click("#ncGo"); ok((await page.textContent("#ncError")).includes("phone number or an email"), "needs phone or email");
await page.fill("#ncPhone", "+61 412 345 678"); await page.click("#ncGo"); await page.waitForSelector(".dup-card");
console.log("  duplicate card:", (await page.locator(".dup-card li").allInnerTexts()).map((t) => t.replace(/\n+/g, " ")).join(" / "));
ok((await page.inputValue("#ncFirst")) === "Patrick", "form kept what was typed");
await page.screenshot({ path: "out/n-2-duplicate.png", fullPage: true });
await page.click("[data-use]"); await page.waitForSelector("text=At a glance");
ok((await page.textContent("h1")) === "Pat Murphy", "Use this customer opens the existing one");
// report start + booking search show the add option too
await page.goto(B + "/forms/#/new/pest-service-report"); await page.fill("#custq", "zzz"); await page.waitForSelector("a.add-new");
ok((await page.getAttribute("a.add-new", "href")).includes("next=new%2Fpest-service-report"), "report search offers new customer");
await page.goto(B + "/forms/#/schedule/new"); await page.fill("#bkQ", "zzz"); await page.waitForSelector("a.add-new");
await page.click("a.add-new"); await page.waitForSelector("#ncForm"); await page.fill("#ncFirst", "Zed"); await page.fill("#ncEmail", "zed@example.com");
await page.click("#ncGo"); await page.waitForSelector("#bookForm");
ok((await page.textContent("#bookForm .card strong")).includes("Zed"), "booking carries on with the new customer");
const phone = await signIn(await browser.newContext({ ...devices["iPhone 13"] }));
await phone.goto(B + "/forms/#/customer/new?q=0499111222"); await phone.waitForSelector("#ncForm");
ok((await phone.inputValue("#ncPhone")) === "0499111222", "typed number goes into phone");
await phone.screenshot({ path: "out/n-3-phone.png", fullPage: true });
console.log("page errors:", errors.length ? errors : "none");
await browser.close();
