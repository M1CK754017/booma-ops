import { need as __need } from "./need.mjs";
// Update 74 in the browser (iPhone size): Billing names card, "Did you mean", Bill to on invoices (nothing pre-selected) and quotes.
import { createRequire } from "node:module";
const { chromium, devices } = __need("playwright");
const B = "http://localhost:8787";
const browser = await chromium.launch(); const errors = [];
const ok = (c, m) => { if (!c) { console.log("FAIL:", m); process.exitCode = 1; } else console.log("ok -", m); };
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push(e.message));
await page.goto(B + "/forms/"); await page.fill("#email", "michael@boomapests.com.au"); await page.fill("#password", "correct-horse-battery"); await page.click("button[type=submit]");
await page.waitForSelector("#mainNav a", { state: "attached" });
const api = (path, method, body) => page.evaluate(async ([p, m, b]) => { const r = await fetch(p, { method: m || "GET", headers: b ? { "Content-Type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [path, method, body]);
const cust = (await api("/api/customers/new", "POST", { kind: "person", firstName: "Jo", lastName: "Banks", phone: "0412 111 222", email: "jo@example.com", address: { street: "1 Main St", suburb: "Deagon", state: "QLD", postcode: "4017" } })).customer;

// ---- customer page card ----
await page.goto(B + "/forms/#/customer/" + cust.id); await page.waitForSelector("#billCard #bnList");
ok(/Jo Banks/.test(await page.textContent("#bnList")) && /Customer’s own name/.test(await page.textContent("#bnList")), "card lists the customer's own name");
await page.click("[data-bn-open]");
await page.fill("#bnName", "Banks Holdings Pty Ltd"); await page.fill("#bnAbn", "51824753556"); await page.fill("#bnEmail", "accounts@banksholdings.com.au");
await page.click("[data-bn-save]"); await page.waitForSelector("[data-bn-row]");
ok(/ABN 51 824 753 556 · Invoices to accounts@banksholdings.com.au/.test(await page.textContent("#bnList")), "added with ABN and accounts email");
await page.click("[data-bn-open]"); await page.fill("#bnName", "Bnaks Holdings"); await page.click("[data-bn-save]");
await page.waitForSelector("#bnForm .alert.warn");
ok(/Did you mean “?"?Banks Holdings Pty Ltd/.test(await page.textContent("#bnForm .alert")), "near-duplicate: Did you mean …?");
await page.screenshot({ path: "out/u74-didyoumean.png", fullPage: true });
await page.click("[data-bn-use]"); await page.waitForSelector("[data-bn-open]");
ok((await page.$$("[data-bn-row]")).length === 1, "kept the existing name – nothing added");
await page.click("[data-bn-open]"); await page.fill("#bnName", "Banks Rentals"); await page.click("[data-bn-save]");
await page.waitForFunction(() => document.querySelectorAll("[data-bn-row]").length === 2);
await page.screenshot({ path: "out/u74-card.png", fullPage: true });

// ---- invoice: Bill to required, nothing pre-selected ----
await page.goto(B + "/forms/#/invoice/for/" + cust.id); await page.waitForSelector("#billTo");
ok((await page.inputValue("#billTo")) === "" && (await page.getAttribute("#billTo", "class")) === "needs-choice", "Bill to starts on Choose who to bill… (highlighted)");
const opts = await page.$$eval("#billTo option", (os) => os.map((o) => o.textContent));
ok(JSON.stringify(opts) === JSON.stringify(["Choose who to bill…", "Jo Banks (customer’s own name)", "Banks Holdings Pty Ltd", "Banks Rentals"]), "options: " + opts.join(" | "));
await page.fill("#ld_0", "General pest control"); await page.fill("#lp_0", "330");
await page.click("#invPreviewBtn"); await page.waitForSelector("#invError .alert");
ok(/Choose who this invoice is billed to/.test(await page.textContent("#invError")), "can't preview without choosing");
// add a new one from the invoice, with the did-you-mean step
await page.click("[data-bill-new]"); await page.fill("#billNewName", "Banks Rental"); await page.click("[data-bill-add]");
await page.waitForSelector("#billNew .alert.warn");
ok(/Did you mean "Banks Rentals"/.test(await page.textContent("#billNew")), "invoice: near-duplicate asks too");
await page.click("[data-bill-use]");
await page.waitForFunction(() => document.getElementById("billTo") && document.getElementById("billTo").selectedOptions[0].textContent === "Banks Rentals");
ok(true, "choosing the suggestion selects it");
await page.selectOption("#billTo", { label: "Banks Holdings Pty Ltd" });
ok((await page.inputValue("#ld_0")) === "General pest control", "items kept while choosing");
await page.click("#invPreviewBtn"); await page.waitForSelector("#invPreview");
ok((await page.textContent("#pvBillTo")) === "Banks Holdings Pty Ltd" && /Attention: Jo Banks/.test(await page.textContent("#invPreview")), "preview: billed to the business, attention the customer");
await page.screenshot({ path: "out/u74-preview.png", fullPage: true });
await page.click("#invCreate"); await page.waitForFunction(() => /^#\/invoice\/inv/.test(location.hash), null, { timeout: 15000 });
await page.waitForSelector("#invBilledTo");
ok(/Billed to Banks Holdings Pty Ltd · for/.test(await page.textContent("#invBilledTo")) && /Jo Banks/.test(await page.textContent("p.muted.small")), "invoice page: Billed to … for Jo Banks");

// ---- quote: Bill to ----
await page.goto(B + "/forms/#/quote/for/" + cust.id); await page.waitForSelector("#billTo");
ok((await page.inputValue("#billTo")) === "", "quote: nothing pre-selected");
await page.selectOption("#billTo", { label: "Banks Rentals" });
await page.fill("#qTitle", "Rodent proofing");
await page.fill("#qd_0_0", "Seal entry points"); await page.fill("#qp_0_0", "600");
await page.click("#qSaveDraft");
await page.waitForFunction(() => /^#\/quote(s\/drafts|\/quo)/.test(location.hash) || /^#\/quotes/.test(location.hash), null, { timeout: 15000 });
const qid = (await api("/api/quotes?customer=" + cust.id)).quotes[0].id;
await page.goto(B + "/forms/#/quote/" + qid);
await page.waitForSelector("#qBillTo");
ok(/Bill to Banks Rentals/.test(await page.textContent("#qBillTo")), "quote page shows Bill to Banks Rentals");

// ---- the card shows what each business owes ----
await page.goto(B + "/forms/#/customer/" + cust.id); await page.waitForSelector("[data-bn-row]");
ok(/\$330\.00 owing/.test(await page.textContent("#bnList")), "card: Banks Holdings $330.00 owing");

console.log("page errors:", errors.length ? errors.join(" | ") : "none");
if (errors.length) process.exitCode = 1;
await browser.close();
