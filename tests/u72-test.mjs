// Update 72: one Print / Save PDF helper (public/forms/print-pdf.js) for the app, the report bar and the job sheet page.
import { register } from "node:module"; register(new URL("./loader.mjs", import.meta.url).href);
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeD1, makeR2, makeAssets, stubFetch } from "./shims.mjs";
stubFetch();
const worker = (await import(new URL("../src/index.js", import.meta.url).pathname)).default;
const { hashPassword } = await import(new URL("../src/lib/auth.js", import.meta.url).pathname);
const { withAppBar } = await import(new URL("../src/routes/forms.js", import.meta.url).pathname);
const env = { TWO_FACTOR_OFF: "1", DB: makeD1(), FILES: makeR2(), ASSETS: makeAssets(), BROWSER: {}, SESSION_SECRET: "q".repeat(40), GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_CALENDAR_ID: "cal_a" };
env.DB.raw.prepare("INSERT INTO users (id,email,name,role,password_hash,ghl_user_id) VALUES ('u_admin','michael@boomapests.com.au','Michael Johnson','admin',?,'u_mj')").run(await hashPassword("password-123"));
const ctx = { waitUntil() {} };
const cookie = (await worker.fetch(new Request("https://ops.example/login", { method: "POST", body: new URLSearchParams({ email: "michael@boomapests.com.au", password: "password-123" }), redirect: "manual" }), env, ctx)).headers.get("set-cookie").split(";")[0];
const get = async (path, e = env) => { const r = await worker.fetch(new Request("https://ops.example" + path, { headers: { Cookie: cookie } }), e, ctx); return { status: r.status, type: r.headers.get("content-type"), text: await r.text() }; };

// the helper is served (signed in) and loaded by the app before app.js
let r = await get("/forms/print-pdf.js");
assert.equal(r.status, 200); assert.match(r.text, /window\.printPdf = printPdf/); assert.match(r.text, /PDF ready – tap to print or save/);
r = await get("/forms/");
assert.match(r.text, /<script src="\/forms\/print-pdf\.js"><\/script>\s*<script src="\/forms\/app\.js"><\/script>/);
console.log("✓ print-pdf.js served and loaded before the app");

// the app: no plain PDF download links or "Share / Save PDF" left
const js = (await get("/forms/app.js")).text;
assert.doesNotMatch(js, /Share \/ Save PDF|Download PDF<\/a>|data-share-pdf=|View &amp; print/);
assert.match(js, /pdfButton\(sheetUrl\(sh\) \+ "&format=pdf"/); assert.match(js, /window\.printPdf\(b, "\/api\/plans\//); assert.match(js, />Print \/ Save Form 43</);
console.log("✓ app: job sheets, plans, agreements, advice and reports all use Print / Save PDF");

// job sheet page: Print / Save PDF with the helper; without PDF making it falls back to the browser's Print
r = await get("/jobsheet?range=today");
assert.match(r.text, /<button type="button" data-print-pdf="\/jobsheet\?range=today&amp;format=pdf" data-name="Job sheet [^"]+\.pdf">Print \/ Save PDF<\/button><\/div><script src="\/forms\/print-pdf\.js"><\/script>/);
assert.doesNotMatch(r.text, /Download PDF|window\.print\(\)/);
const noPdf = Object.assign({}, env); delete noPdf.BROWSER;
r = await get("/jobsheet?range=today", noPdf);
assert.match(r.text, /<button onclick="window\.print\(\)">Print<\/button>/); assert.doesNotMatch(r.text, /data-print-pdf|print-pdf\.js/);
console.log("✓ job sheet page: Print / Save PDF; plain Print when PDFs aren't set up");

// report bar
const bar = withAppBar("<html><body><p>x</p></body></html>", { id: "s1", report_number: "TPC-000010", status: "submitted", template_key: "termite-preconstruction-certificate", data: { form43: "Yes" } }, "#/reports");
assert.match(bar, /data-print-pdf="\/api\/submissions\/s1\/pdf" data-name="[^"]* - New Construction Certificate TPC-000010\.pdf"[^>]*>Print \/ Save PDF</);
assert.match(bar, /data-print-pdf="\/api\/submissions\/s1\/form43" data-name="[^"]* - Form 43 TPC-000010\.pdf"[^>]*>Print \/ Save Form 43</);
assert.match(bar, /<script src="\/forms\/print-pdf\.js"><\/script>/); assert.doesNotMatch(bar, /navigator\.share/);
console.log("✓ report bar: Print / Save PDF and Print / Save Form 43 through the same helper");

// the helper still understands data-share-pdf (old pages) and never uses window.print on phones
const helper = readFileSync(new URL("../public/forms/print-pdf.js", import.meta.url).pathname, "utf8");
assert.match(helper, /\[data-print-pdf\],\[data-share-pdf\]/); assert.doesNotMatch(helper, /window\.print\(/);
console.log("✓ update 72 API checks pass");
