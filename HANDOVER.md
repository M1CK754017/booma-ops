# Booma Operations – project handover

Saved 13 December 2026. Latest update delivered: **update 126** (18 Dec 2026, on GitHub – Conquest job sheets → Work orders; installed with `git pull`, not a zip; 125 = customer timeline "Coming up", 124 = the demo copy). Updates 122–123 are live (95fb8be3). Install order for the 13–18 Dec updates: 106 → 108 → 107 → 109 → 110 → 111 → 112 → 113 → 114 → 115 → 116 → 117 → 121 → 123 → 124 → 125 → 126. The next update is 127 (agreed: Inbox folder filing, after the watch-only week).
**16 Dec 2026:** update 117 was uploaded with `wrangler versions upload` (version be344cd3; check it was then made live with `versions deploy`) after a first attempt where the zip landed in a nested folder; an accidental `wrangler rollback` went to 14 Dec (de8ac974) and was put back to 116 (1a088d70) before 117 went up. Tell Michael: a rollback without a version ID goes back one deployment, not one update. Checked in Cloudflare 16 Dec 9pm: 117 is live as **75032fb7** (deployed 8:53pm); that upload did NOT contain the 118 files and migration 0064 wasn't applied – the second 118 zip extracts flat (src/public/migrations at the top) and its notes include a check that the files landed.
**14 Dec 2026:** Michael's deploy failed ("Could not resolve ../lib/billingstate.js / ./companybilling.js" – update 110's files were missing on his PC). He was given `booma-catchup-106-to-113.zip`: every file changed in 106–113 at its update 113 version (checked: update 105 + this zip = update 113), then `npm run db:migrate` (0059–0061) and `npm run deploy`. Update 114 goes on top of that.
**17 Dec 2026, 6:13am:** update 121 (with 118–120) is LIVE as version **da5cf0b6** (deployed 6:13am Brisbane). Checked in Cloudflare (read only): migrations 0064, 0065 and 0066 are applied, and the deployed code has the 118–121 changes. To undo: `npx wrangler rollback 75032fb7-43cd-41a0-9fc0-c060ae26006a` (117), but the database changes stay.
**17 Dec 2026, 2:47pm check (read only):** updates 122 and 123 are LIVE – version **f0eec869** deployed 7:37am Brisbane, migrations 0067 and 0068 applied. But Cloudflare still has only the hourly cron: `versions deploy` doesn't apply wrangler.toml's `*/5` trigger, so the Inbox only checks on "Check now" until Michael runs `npx wrangler triggers deploy` (or `npm run deploy`).
**17 Dec 2026, 5:17pm:** Michael's PC is linked to GitHub (Git 2.56 installed; `git init`, remote origin, `git reset origin/main`, upstream set; backup at C:\BPCProjects\booma-ops-backup-17dec). `git status` showed his `src/routes/alerts.js` was an OLD copy missing update 101's incidents badge (`out.incidents = await safe(incidentsNeedingNotice(env))`) – live had been missing it too, since some earlier zip overwrote it. After `git restore .` he deployed **95fb8be3** (live, checked: incidents badge back, 122/123 present) and ran `npx wrangler triggers deploy` – crons now `0 * * * *` and `*/5 * * * *`; custom domain app.boomapests.com still attached. His folder has harmless untracked leftovers (old test files at the top level, `tools\`, a nested `booma-ops\` folder, INSTALL-update-54.txt, package-lock.json) – tidy later; package-lock.json could be committed. **Installing an update from now on:** `git pull`, `npm run db:migrate` (if any), `npx wrangler versions upload`, `npx wrangler versions deploy`, and `npx wrangler triggers deploy` only when crons change.
**GitHub (17 Dec 2026):** the code now lives in the private repository **https://github.com/M1CK754017/booma-ops** (Michael's account M1CK754017; Claude GitHub App installed for it). History starts at update 121 (as live, da5cf0b6), then one commit per update (122, 123), then "Tests in the project" (`tests/` – the automated checks with relative paths, `npm test` runs every API test via tests/run-all.mjs; needs Node ≥ 22.5; `npm i --no-save sharp pdf-lib` for a few; browser tests need Playwright – see tests/README.md). GitHub push protection is on: test files must never contain key-shaped strings (u68 builds its fake Stripe keys at run time). wrangler.toml (Michael's live copy, 17 Dec 2:47pm) is in the repo; all 96 API test files pass (`npm test`). **From now on the GitHub repo is the source of truth** – build from a fresh clone, commit each update, push. Michael's PC is not yet linked to the repo (next: install Git, clone/link C:\BPCProjects\booma-ops, then updates arrive as `git pull` instead of zips). Agreed restructure plan (Michael asked for a code review 17 Dec): (1) history + tests (done, apart from wrangler.toml and the PC link); (2) one connector file per outside service – folded into the demo copy, update 124 (approved in principle; build not started); (3) split public/forms/app.js (12,800 lines – one typo stops every screen) into per-area screen files loaded on demand, a few areas per update; (4) routes import only lib helpers (133 route→route imports, a 23-file import loop today) and retire src/routes/legacy.js.
Owner: Michael Johnson, Booma Pest Control (Brisbane).

## Working rule (set by Michael, 27 Nov 2026)

**Ask before building anything.** Don't start a new update, build, or code change for this project until
Michael has said yes to it. Suggest what's next and wait for the go-ahead. This is a standing setting for
the whole project.

## Direction (Michael, 27 Nov 2026)

Long term, everything moves into Booma Operations and HighLevel is retired. For now the two run together.
When building, keep Booma the owner of each feature (reminders, jobs, messages) and talk to HighLevel through
one replaceable layer, so SMS/email/calendar can later move to Booma's own providers.
Update 48 (built 27 Nov 2026): planned visits + Settings › Reminders + To do. All customer SMS/email/tasks from
reminders go through `src/lib/messaging.js` – the one file to change when moving off HighLevel.

## Commercial shell (Michael, 2 Dec 2026)

Michael wants to sell Booma Operations to other pest businesses as a **shell with configurable branding and integrations**.
Decided: **a separate copy of the app for each business** (own Worker, D1 database and R2 bucket, all set up from the same code),
not one shared app; revisit a shared app only past ~20 customers. Michael has a HighLevel subscription and may act as a
**HighLevel agency**: each customer gets a HighLevel sub-account (from a Booma snapshot) plus their own copy of Booma Operations,
billed by Michael. A version that doesn't need HighLevel (direct SMS/email providers, jobs held in Booma) stays possible later
through `src/lib/messaging.js`. Plan (each update needs Michael's go-ahead first):
- 65 Business & branding settings, Booma's name/colour taken out of the code (done).
- 66 Tools tab (termite plan builder, weather) and the classic dashboard retired (done – Michael asked for these first).
- 67 Settings organised into six categories (done – Michael's request).
- 68 Settings › Integrations: each copy connects its own HighLevel sub-account, Xero, Stripe and Square from the app (keys stored
  encrypted), instead of `wrangler secret put` (done). A new copy now needs only SESSION_SECRET set with `wrangler secret put`.
- 69 First-run setup checklist, generic starter pack, `scripts/new-copy.mjs`, and `docs/NEW-CUSTOMER.md` (HighLevel snapshot +
  onboarding steps) (done). Terms & conditions are NOT rewritten: in a new copy they start blank and each business enters its own
  (from their solicitor/insurer) – the Formitize-derived wording stays Booma's only.
- Later, optional: no-HighLevel version.
Before selling: legal advice on structure (separate company), customer terms and liability; check HighLevel's terms allow
bundling sub-accounts with Booma; the Australian SMS sender rules for each customer's number.

## What this is

Booma Operations is the web app replacing Formitize. It runs on Cloudflare as the Worker
`operations-interface-dev`:

- App: https://operations-interface-dev.polished-wind-cf27.workers.dev/forms/ (and https://app.boomapests.com/forms/)
- The classic dashboard was retired in update 66: the address without `/forms/` opens the app.

It connects to **HighLevel** (customers, calendars, SMS and email) and **Xero** (sales invoices for
Booma Pest Control only, inside the "Booma Strategic Holdings" Xero organisation).

On Michael's PC the project lives in `C:\BPCProjects\booma-ops`. To deploy a change:

```
npm run db:migrate
npm run deploy
```

Update zips hold only the changed files. They never include wrangler.toml, the logo or node_modules.
Secrets (HighLevel token, Xero client secret, session secret) are stored in Cloudflare with
`npx wrangler secret put NAME`. They are not in these files and should never be pasted into a chat.
Since update 68 the HighLevel, Xero, Stripe and Square keys can instead be saved (encrypted) in Settings › Business › Integrations;
a value saved there wins over the Cloudflare one. **SESSION_SECRET must never be changed**: it is also the key the saved
integration secrets are encrypted with (changing it signs everyone out and the saved keys must be entered again).

Users are added under Settings → Users. `scripts/create-user.mjs` still works for
password resets from PowerShell.

## What's built

| Area | Status |
|---|---|
| Pest Service Report and Termite Inspection forms (photos, signatures, presets, saved comments, amendments, PDF, send by SMS/email) | Done |
| Invoices to Xero: several items per invoice, preview, drafts, standalone invoices, BPC-INV numbering, branding theme, tracking, paid-on-site, payment check | Done |
| Customer search across all HighLevel contacts | Done |
| Schedule: day, week and month views by technician, edit jobs, drag to move | Done (update 17) |
| Home status board and customer timeline | Done (update 18) |
| Quotes: up to 4 options, % or set-amount deposit, 30-day validity, customer accepts online, deposit invoice, book job, final invoice less deposit | Done (update 19) |
| Book new jobs from the schedule, with a double-booking warning | Done (update 19) |
| New customers created in HighLevel, with duplicate check, tags, customer type and address lookup | Done (update 20) |
| Settings → Users: add, edit, reset password, turn off | Done (update 21) |
| Fix: a slow screen can no longer draw over the screen you've moved to | Done (update 21) |
| Fix: booking into HighLevel team calendars (technician required, only team members listed) | Done (update 22) |
| Team members missing from HighLevel's user list are looked up by name; Weather screen (menu, home, job shortcut) | Done (update 23) |
| Complete job (HighLevel Showed, service fields, review + nurture tags, pipeline), recurring jobs (same weekday, no weekends, no drift, clashes go after the tech's other jobs, not confirmed), follow-ups from product days (SAGR 35 → booked ~day 28), Jobs & pipeline settings, delete drafts from lists, withdraw quotes, invoice issue date, income incl. drafts and quotes | Done (update 25) |
| Short customer links (/r/XXXXXXXX, /q/XXXXXXXX; 180 days; turn off; 30 wrong guesses/hour limit; old long links still work), PDF attached to report emails, PUBLIC_BASE_URL for own domain | Done (update 26) |
| Commercial Pest Control Service Report (separate form, shared parts), bait station inspection on both pest forms (copy from last report, mark-all, auto-advance), product units list + type-your-own | Done (update 24) |

## Open items
- Payments set-up (update 28) still to do on Michael's side: Stripe restricted key (Checkout Sessions: Write) → `npx wrangler secret put STRIPE_SECRET_KEY`; Stripe webhook to https://<host>/stripe/webhook for checkout.session.completed → `npx wrangler secret put STRIPE_WEBHOOK_SECRET`; Cloudflare Access bypass for `p/*` and `stripe/webhook`; reconnect Xero; choose Stripe/Square clearing accounts in Settings > Payments. Refunds are done in Stripe/Square + credit note in Xero (not in Booma).
- Square tap set-up (update 29): Square Developer Console → create app → Production credentials: Application ID → `npx wrangler secret put SQUARE_APPLICATION_ID`, Application secret → `npx wrangler secret put SQUARE_APPLICATION_SECRET`; OAuth redirect URL = https://<host>/square/callback; Point of Sale API web callback URL = https://<host>/sq/return (must match exactly; re-enter both if the address changes to app.boomapests.com.au); Access bypass for `sq/*`; Settings > Payments > Connect Square. Each phone: Square Point of Sale app signed in + reader paired. and decisions to remember

- **Xero sales account:** invoices still use **200 – Sales Booma Environmental**. Michael wants
  **201 – Sales – Booma Pest Control**, but said "don't change anything yet, we can sort later".
  Don't change it until he asks.
- **Xero "Pay online" button:** investigated 16 Dec 2026 (see "Xero Pay button" below) – customers can pay; from update 118
  invoices link to Booma's own pay page instead.
- **Test invoices in Xero** (e.g. BPC-INV2613 and the $0.01 / $2 tests) need voiding.
- **HighLevel tag list:** the new-customer form loads tags only if the HighLevel key has permission
  to read tags. Without it, the form lets you type tags in.
- **Technicians on the schedule** come from HighLevel users, so new staff need adding in HighLevel too.
- **Privacy:** Booma's Xero access is limited to sales invoices (and, from update 84 once payroll is turned on, Xero Payroll). From update 117 (Michael, 16 Dec 2026:
  "please link xero, read only at this stage") the Finance agent also READS bills, spend money and the Profit and Loss (scopes
  `accounting.banktransactions.read`, `accounting.reports.profitandloss.read`; GET requests only, nothing goes to AI). Don't send Michael's personal email
  to outside services without asking.

- **Cloudflare Access:** the Worker is behind Cloudflare Access, which asked customers to sign in on
  quote links. The paths `/q/*` (quotes) and `/r/*` (report links) need Bypass ("Everyone") Access
  applications so customers can open them. Check this is still in place if customers report a sign-in page.
  Since update 54 the PDF maker also fetches report photos through `/r/img.…/a/…`, so `/r/*` must stay reachable without sign-in.

- **HighLevel opportunities:** the pipeline steps need **View Opportunities** and **Edit Opportunities** on the
  HighLevel integration. Pipeline: Quotes; confirmed booking → "Booked - Job Confirmed"; completion → "Job Completed";
  an opportunity is created if missing. Tags on completion: `review-request-ready` (first job of a series only) and
  `service-completed-12-month-nurture`.

- **Own domain (planned):** `app.boomapests.com.au`. Domain registered at VentraIP; email moving from Hostinger to
  VentraIP first. Then move the domain's nameservers to Cloudflare (free), check every DNS record (especially email:
  MX, SPF/TXT, DKIM), add the Worker custom domain, add Cloudflare Access bypass apps for `q/*` and `r/*` on the new
  hostname, and set `PUBLIC_BASE_URL` = `https://app.boomapests.com` in wrangler.toml [vars].

- **Install steps for updates 45–104** are in the project doc `claude/HANDOVER-install-notes-45-104.md` (all installed).
- **Update 105, to do on Michael's side:** install after 104 – copy the zip (it adds `src\lib\items.js` and `src\routes\items.js`),
  `npm run db:migrate` (0058), `npm run deploy`. No Xero reconnect is needed: Booma's Xero connection already has
  `accounting.settings.read`, which covers reading items and accounts. Then Settings › Money › Price list: **Paste a table** (the 27-item
  sheet, header row included – loads code, name, wording, price incl GST, account, pricing basis, division), then **Sync from Xero** ›
  check the preview (any account Xero doesn't have is flagged – e.g. add 1000–1012 to Xero's chart of accounts first) › Update the price
  list. Check Item links (agreement → BPC-TI, termite plan barrier → BPC-TM-CHEM, stations → BPC-TM-BAIT) and the "Xero prices include
  GST" tick (off = Xero item prices are ex GST, Booma adds 10%). Lines without an item still go to the default account (200). Ask the
  accountant whether deposits should go to the job's income account (as built) or a separate deposits account. Formitize product file:
  still needs Michael's Formitize product export.
- **Update 106, to do on Michael's side:** install after 105 – copy the zip, `npm run deploy` (no migration). On a computer the lists,
  home page and forms now use the whole screen width; phones are unchanged.
- **Update 108, to do on Michael's side:** install after 106 – copy the zip (it adds `src\routes\activity.js`), `npm run deploy` (no
  migration). Home now has an Activity column (phones: under the cards, and More › Activity). Messages come from HighLevel's recent
  conversations and need the "View Conversations" scope (already needed since update 47 – if not, a note says which box to tick).
  "Job booked" shows only jobs booked in Booma from now on; bookings made in HighLevel or online aren't listed (Booma has no record of when they were made).
- **Update 107, to do on Michael's side:** install last (after 108) – copy the zip, `npm run db:migrate` (0059), `npm run deploy`. Choose
  Light / Dark / Auto under your name on the home page, or More › Light or dark. Saved per person with their login. Printing stays light.
- **Update 109, to do on Michael's side:** install after 107 – copy the zip (it adds `src\routes\compose.js`), `npm run deploy` (no
  migration). Customer page › SMS/Email: emoji, formatting buttons, Picture, and **Preview** (Send from the preview). Settings › Message
  templates: same buttons, "Show it as sent to" a real customer, full-size email. Nurture "Text all" shows the first text before sending.
  Pictures load in customers' email apps from `/e/img/…` (the same `/e/` path as the email logo), so nothing new is needed in Cloudflare –
  if a picture ever shows as broken in a customer's email, check `/e/*` isn't behind Cloudflare Access.
- **Update 110, to do on Michael's side:** install after 109 – copy the zip (it adds `src\lib\billingstate.js` and `src\routes\companybilling.js`),
  `npm run db:migrate` (0060), `npm run deploy`. Reports done "for another company" (and their jobs) leave "Reports with no invoice" /
  "Completed jobs not invoiced"; Home shows "Company work to bill" → Reports › Company work: tick a company's reports › Invoice <company>
  (one Xero invoice to the company, a line per job; same item/price for all) – the company's email/ABN come from Settings › Companies, so
  check each company has its accounts email. Any invoice › "Link reports or jobs" to record that it covers several jobs (Xero unchanged).
  "No invoice needed" (with a reason) on a report, a completed job, and the Not invoiced lists – Undo puts it back.
- **Update 111, to do on Michael's side:** install after 110 – copy the zip, `npm run deploy` (no migration). Close and reopen the
  home-screen app on each phone. Then at the next card payment: invoice › Tap to pay (Square) – the panel now scrolls into view and
  "Open Square" turns green when ready; tap it. If Square still doesn't open, the yellow box says what to check (Square Point of Sale app
  installed and signed in, reader paired) – tell Claude what it says.
- **Update 112, to do on Michael's side:** install after 111 – copy the zip, `npm run deploy` (no migration). Close and reopen the app.
  Customer names (green, underlined) now open the customer's page almost everywhere; tapping the rest of a row still opens the record.
- **Update 113, to do on Michael's side:** install after 112 – copy the zip (it adds `src\lib\subcheck.js` and
  `src\routes\invoicechanges.js`), `npm run db:migrate` (0061), `npm run deploy`. Then for each subcontractor who works as a technician:
  check their company is in Settings › Subcontractors and their licences/insurance (with expiry dates) are in HR › the subcontractor; add
  them as a HighLevel user (the schedule takes technicians from HighLevel – may cost a seat); Settings › Users › + Add user › Subcontractor?
  › their company (role becomes Technician; their licence number comes from the company if left empty) › link their HighLevel jobs.
  In Square, add each one to your Square team so they can sign in to the Point of Sale app on their phone. Tell technicians: an unpaid
  invoice › **Change invoice** (add a service / change or lower a price, choose why); a paid one › **Add a service (new invoice)**; a price
  different from the price list asks why. Check Home › "Invoices changed in the field" and press OK on each.
- **Update 114, to do on Michael's side:** install after 113 (or after the catch-up zip) – copy the zip, `npm run deploy` (no migration).
  Close and reopen the app. Open Jobs › Map: the first time, Booma looks up again every address it had only placed roughly (20 at a time,
  so a busy week fills in over a few seconds) – pins should now sit on the house. Anything still "Not on the map" has an address the
  Queensland list doesn't know: fix it on the job in HighLevel. Google Maps was discussed (14 Dec 2026): not needed for now – Geocoding
  has 10,000 free look-ups a month then US$5 per 1,000; only worth adding as a backup for addresses the Queensland list can't find.
- **Update 115, to do on Michael's side:** install after 114 – copy the zip (it adds `src\routes\reviews.js`), `npm run db:migrate` (0062),
  `npm run deploy`. Then Nurture › Reviews › Reviews left › **Make the webhook address** › Copy (keep it private). In HighLevel: new workflow,
  trigger **Review Received** › action **Webhook** (POST) to that address with custom data `reviewer_name`, `rating`, `review_body` › Publish.
  In the "Booma – Review Request – Four Touch" workflow, add an If/Else before each of the 4 messages: contact has tag `review-left` → end
  (Claude can do the HighLevel steps with Michael's OK). Mark anyone who has already reviewed with the customer page's **Left a review** button.
  Contacts whose HighLevel first name is a full business name get "Hi <business name>" in review messages: fix the first name in HighLevel
  (Booma itself sends the person's name for new business customers).
- **Update 116, to do on Michael's side:** install after 115 – copy the zip (it adds `src\routes\custreport.js`), `npm run db:migrate` (0063),
  `npm run deploy`. Close and reopen the app. Then Customers › **Report** › **Update from HighLevel** once (reads every HighLevel contact, 100 at a
  time – a few thousand take a minute or two; after that it refreshes itself at 3am each night). Try a tile (e.g. Lapsed), a filter, Save these
  filters…, Download spreadsheet. "Text these customers" sends to up to 50 at once (no mobile / Do not disturb are left out) – preview first.
- **Update 117, to do on Michael's side:** install after 116 – copy the zip (it adds `src\routes\agents.js` and `public\agents\`), no
  migration. Safe rollout: `npx wrangler versions upload` (not live; open the preview link it prints and check AI team, Barry, Finance),
  then `npx wrangler versions deploy` (or `npm run deploy`). Undo: `npx wrangler rollback`. Then AI team › Finance › **Reconnect Xero** and
  allow the two read-only permissions (bank transactions, Profit and Loss). Until then Finance shows bills only.
- **Update 118, to do on Michael's side:** install after 117 – copy the zip (it adds `src\lib\invoicetrack.js`), `npm run db:migrate` (0064),
  `npx wrangler versions upload`, check the preview, `npx wrangler versions deploy`. Close and reopen the app. Test: a $1 invoice sent by SMS and
  email, opened on the phone; the invoice's Tracking card shows Delivered and Opened.
  Second build (Michael, 16 Dec 9pm, "yes please"): invoice/reminder emails also attach Xero's PDF (`invoicePdfAttachment`, via `/p/<code>/invoice/<n>.pdf`),
  and a quote's "View and pay deposit" button uses `invoiceLink` (Booma page) – quotes.js added to the zip.
- **Update 119, to do on Michael's side:** install on top of 117 (the 119 zip includes 118) – copy the zip (it adds `src\lib\invoicetrack.js`,
  `src\routes\leads.js`, `reportsend.js`, `revenue.js`), check with the Select-String/Test-Path lines in UPDATE-119.txt, `npm run db:migrate` (0064, 0065),
  `npx wrangler versions upload`, `npx wrangler versions deploy`. Before or after: paste `Booma price list.tsv` (Michael's 34 items, accounts
  1000–1012 and 1100–1104; checked live 16 Dec: the price list had 10 old services with no codes/accounts and no invoice line since mid-Nov
  used an item, so everything went to 200) into Settings › Money › Price list › Paste a table; make sure those accounts exist in Xero; Sync
  from Xero. Then record lead sources (customer page or Customers report › Set how they found us…) and, optionally, monthly ad spend
  (Lead sources report). Michael: lead source stays in Booma for now (not a Xero tracking category).
- **Update 120, to do on Michael's side:** install on top of 117 (the 120 zip includes 118 and 119) – checks in UPDATE-120.txt, `npm run db:migrate`
  (0064, 0065), `versions upload`, `versions deploy`. Then AI team › Finance: check it says "Counting Xero lines tagged Business › Booma Pest
  Control" (Change if the category is named differently), press Reconnect Xero if asked, and tag anything under "Not tagged in Xero" in Xero.
  Optional: Settings › Money › Invoicing & Xero › tracking = the Pest Control option, so Booma's invoices are tagged from now on.
- **Update 121, to do on Michael's side:** install on top of 117 (the 121 zip includes 118–120) – checks in UPDATE-121.txt, `npm run db:migrate`
  (0064–0066), `versions upload`, `versions deploy`. Then mark Conquest's customers (customer page › "A company's customer?"), and in HighLevel
  keep the tag `booma-subcontract` out of review/nurture/marketing workflows.
- **Update 122, to do on Michael's side:** install on top of 121 – checks in UPDATE-122.txt, wrangler.toml crons = `["0 * * * *", "*/5 * * * *"]` (checked live 17 Dec: only the hourly one), `npm run db:migrate` (0067), `versions upload`, `versions deploy` (if the 5-minute trigger doesn't appear, `npm run deploy` once). Then his mobile in Settings › Users; Inbox › Settings: admin@, michael@, contact@boomapests.com.au with passwords (typed there only), server ventraip.email:993, Test each, tick "Check every 5 minutes"; watch for a week and correct any wrong sorting ("This is:").
- **Update 123, to do on Michael's side:** install on top of 121 (the zip includes 122) – checks in UPDATE-123.txt, wrangler.toml crons `["0 * * * *", "*/5 * * * *"]`, `npm run db:migrate` (0067, 0068), `versions upload`, `versions deploy`. Then the 122 steps (mobile in Settings › Users; Inbox › Settings with the 3 mailboxes; Test should show "Sending ✓"; tick every 5 minutes). Try a reply and Settings › Presets › Edit › Save as a new preset.
- **Update 124, to do on Michael's side:** in C:\BPCProjects\booma-ops: `git pull`, `npm run db:migrate` (0069 – two empty demo tables), `npx wrangler versions upload`, `npx wrangler versions deploy` (no cron change). Then the demo: `node scripts/new-copy.mjs --demo --slug demo --email michael@boomapests.com.au --name "Michael Johnson" --dry-run`, then the same without `--dry-run` (creates Worker/database/files `pest-ops-demo`, loads the made-up data, prints the address and his first password – he keeps it). Sign in, add people in its Settings › Users. Optional: custom domain demo.boomapests.com (Cloudflare › Workers & Pages › pest-ops-demo › Settings › Domains & Routes › Add › Custom domain – Michael does it). Sign-in in the demo has no 6-digit code (add `DEMO_TWO_FACTOR = "1"` under [vars] in copies/demo/wrangler.toml and redeploy to turn it on).
- **Update 125, to do on Michael's side:** `git pull`, `npx wrangler versions upload`, `npx wrangler versions deploy` (no migration, no cron change). If the demo exists: `npx wrangler deploy --config copies/demo/wrangler.toml`, then Start the demo again (better dates in the made-up history). Then open a customer with a booked job: the Timeline shows "Coming up" above a green "Today" line.
- **Update 126, to do on Michael's side:** `git pull`, `npm run db:migrate` (0070 – work orders), `npx wrangler versions upload`, `npx wrangler versions deploy` (no cron change). Check Settings › Companies: Conquest's email must be an @conquestpests.com.au address (the Inbox matches the sender admin@conquestpests.com.au by its domain). Try it straight away with More › Work orders › Upload job sheets (the 18 Dec PDF). Demo: `npx wrangler d1 migrations apply pest-ops-demo --remote --config copies/demo/wrangler.toml`, `npx wrangler deploy --config copies/demo/wrangler.toml`.
- **Conquest job sheets (Michael, 18 Dec 2026):** Conquest emails "TECHNICIAN JOB SHEET" PDFs (ServicePRO/Temisoft) from admin@conquestpests.com.au to contact@; one email can hold several jobs plus Conquest's invoices, which Michael prints for the customer. Conquest sets the date/time. His answers ("1. Yes. 2. As suggested. 3. As suggested."): (1) company customers get NO reminder texts/emails from Booma at all (To do tasks still happen); (2) check first, one Create tap per job (automatic could come later); (3) reports suggested from the treatment type: Term → termite inspection, Redo/pest → pest service, Special → both. Michael's real sheet is customer data: it is NOT in the repo and tests use made-up sheets (`tests/fixtures/jobsheet-pdf.mjs`).
- **Customer future timeline (Michael, 17 Dec 2026):** asked for "a way to view a time line for each customers future notifications, services etc". Mock-ups (design canvas https://claude.ai/artifact/C5mYraqBcoiJ9QiTQL9GbX): 1 Coming up card, 2 one timeline past + future, 3 business-wide Upcoming messages; then on the real customer page (my pick B + "Next up" line, A). Michael: "Start option 2" → update 125 (one timeline, no "Next up" line). Option 3 (all customers' upcoming messages, pause all) and the "Next up" line are possible later.
- **Asked 17 Dec 2026 (Michael: "please build"):** an Inbox Manager card on the AI team with its own picture (Michael made the dragonfly in ChatGPT from Claude's prompt; cropped to `public/agents/inbox.webp`), "a way to respond in the same screen", and presets: "open the Standard general pest, make some changes … save as General Pest – German Cockroaches but the normal general pest is still there". Replies go out through the VentraIP mailbox itself (SMTP ventraip.email:465, same password) with a copy APPENDed to its Sent folder – chosen over HighLevel so replies show in Outlook and stay in the customer's thread. Still to come (agreed order): 124 = file marketing/notices into folders with undo (after the watch-only week), then drafted replies in his voice filling the reply box.
- **Inbox agent (Michael, 17 Dec 2026):** "monitor my email inboxes … I almost missed a lead … so many marketing requests. It needs to keep the mail box clean and draft and suggest replies." Mailboxes admin@, michael@, contact@boomapests.com.au (each its own mailbox, VentraIP Email Hosting, read in Outlook via IMAP – Microsoft Graph can't see them). Agreed plan: (122) watch only – sort, lead alerts, waiting list; (123) file marketing/notices into folders "Booma – Marketing"/"Booma – Filed" with undo, never delete, unsubscribe only with his OK; (124) drafts in his voice saved into each mailbox's Drafts folder, never sent by Booma, plus Barry's morning summary. His answers: check every 5 minutes but "only check if something has changed" (built: STATUS UIDNEXT per mailbox, fetch only new, rules before AI, daily AI cap); text him about leads (yes); a watch-only week first (yes). Lives under Customer Support (inbox) and Lead Agent (leads) on the AI team – no new agent picture. AI = Cloudflare Workers AI (the app's text model) only; email text is sent as data with a never-follow-instructions rule.
- **Company customers (Michael, 17 Dec 2026):** customers who belong to a company Booma subcontracts for (e.g. Conquest) – "they don't belong to
  Booma so I can't market to them. I still need to manage the job". Chosen: keep them as HighLevel contacts tagged `booma-subcontract` (needed
  for HighLevel calendar bookings). Navigation asked for: a Jobs list "with a filter for today, technician, week, month, not allocated etc" and
  "the back button on every screen".
- **Finance scope (Michael, 16 Dec 2026):** "only the income and expenses for Booma Pest Control and not Booma Strategic Holdings or Booma
  Environmental Services"; also "income to date for the FY and GST liabilities". Answers: businesses are split in Xero by a **tracking
  category**; **one ABN, one BAS**; BAS basis/period – read it from Xero. Note: Xero's March 2026 scope change may stop newer apps reading the
  P&L/Balance Sheet/BAS reports without the App Partner Program, so update 120 works from transactions instead of reports.
- **Xero Pay button (investigated 16 Dec 2026):** Stripe is healthy (payments/payouts active) and Xero's settings are right (Card on, all 4 themes);
  customers paid Xero invoices online until 5 Dec. Michael's tests looked broken because the test invoices go to his own email, which is a Xero
  login (Xero shows its "Outstanding bills" view), and because the email button goes through HighLevel's click tracker
  (`email.lc.boomapests.com`), after which Xero's page looped to a PDF download; the SMS's plain Xero link worked. Decision: update 118 sends
  Booma's own invoice page (`/p/<code>`, Stripe checkout – Michael tested a $1 payment, and emailing it through HighLevel works). Xero's change
  history shows Stripe's payment account changed 16 Dec 2:26pm and GoCardless (still "verification action required" since 16 Nov) edited 7:16pm.
  Three unfinished $269 Stripe checkouts on 7–8 Dec – possibly a customer to follow up.
- **Group Watcher paused (16 Dec 2026):** Michael's spec reviewed, plan doc https://claude.ai/artifact/EAB6m728KzWfRftybxGXUS (Meta removed the
  Groups API in April 2024 – human-assisted intake only). Paused by Michael in favour of invoice tracking; nothing built.
- **Subcontractors and invoice changes (Michael, 14 Dec 2026, "please build 112 and 113"):** subcontractors are essentially technicians –
  jobs, reports, take payments, sell add-on services. Technicians may change prices on invoices (including lower them) with a reason and
  an audit log; e.g. the office issues the invoice, the technician adds a service in the field. Built as update 113 (logins linked to the
  subcontractor's company; sign-in blocked while their licence/insurance has expired, switchable per person; warning when booking them).
- **Asked 13 Dec 2026 (Michael: "yes please" to 106, 107, 108):** use the wasted desktop space, add a dark mode, and an activity timeline on
  the dashboard (click a message to reply, submitted reports, reports and invoices being worked on). All three built.
- **Item codes – how it was decided (13 Dec 2026):** Michael asked (in another chat) to load his 27 Xero items into Booma and keep them
  consistent across Formitize, Stripe, Xero and Booma; that chat planned it and Michael said "yes, please build", but it had no current code.
  This session had the update 104 code and built it as update 105 with the defaults that chat listed (default account 200; deposits follow
  the accepted option's main item; sync flags missing accounts; BPC-TM-WIDT kept as written).
- Research note: AS 3660.2:2017 requires a Termite Management Plan document but sets no drawing symbols – plans use their own legend;
  worth buying the standard to check sections 4.3 and 5.8–5.10 against the certificate.

## Restoring a backup (update 79)

Nightly copies of the whole D1 database are in the R2 bucket `booma-ops-files` under `backups/daily/` (60 days), `backups/monthly/`
(kept) and `backups/manual/` (Back up now). Admin can download them in Settings › Business › Backups. To rebuild:
1. `node scripts/restore-backup.mjs booma-daily-YYYY-MM-DD.json.gz restore.sql`
2. `npx wrangler d1 create booma-ops-restore` then `npx wrangler d1 execute booma-ops-restore --remote --file restore.sql`
3. Check the restored database, then point wrangler.toml's `database_id` at it (or copy across what's needed). Never load a backup over
   the live database. Sign-in sessions aren't backed up, so everyone signs in again. Photos/PDFs are R2 files and aren't in the backup.

## Compliance review (5 Dec 2026)

Michael asked for a review against current Queensland law. Done: SOPs + sign-off (78), nightly backups for the 5-year record rule (79).
Michael said yes to the other suggestions too. All are now built:
- Licence register: each person's licence classes, numbers and expiry dates, with reminders – update 82.
- Hazardous chemicals register: SDS and label for each product, opened from the phone – update 100.
- Incident and near-miss report, with the 1-business-day Queensland Health notice and the WHSQ "immediately" rule – update 101.
- Activity risk management plan (ARMP) form for sensitive/high-risk places and fumigation – update 104.
- Office alert for reports still in draft 24 hours after the job (usage record deadline) – update 99.
- Monthly vehicle and storage check (signage, lock, spill kit) – update 104.
Michael chose **no per-job steps** for technicians (e.g. no roof-space tick on each job): the rules live in the signed SOPs instead.

## Social posts (update 80, Michael 5 Dec 2026)

Michael wants job photos/videos turned into posts for Facebook, Instagram, TikTok, YouTube and Google Business Profile, linked to the job,
never showing the address or customer (suburb is fine), AI-edited per platform, scheduled, several posts from one video, plus trend and
competitor research. Decided: admin-only approval; no X; faces blurred unless staff or the customer OK'd it (recorded on the job);
posting through HighLevel Social Planner (Michael's existing subscription); AI and video cutting on Cloudflare (Workers AI +
Media Transformations – Michael chose Cloudflare over his ChatGPT or Higgsfield accounts, which don't give Booma API access).
Part 2 (update 81, Michael "build it"): weekly research every Monday 5am Brisbane → post ideas, search phrases, hashtags and a
"worth filming" list for the team (shown on the job's Photos & videos page – a hint only, no extra step). Sources: Booma's own job counts
and suburbs (never names/addresses), Open-Meteo weather, competitors' public websites (robots.txt followed, ≤ 8 pages each, ≤ 5
competitors – under the 50-requests limit), Google search suggestions (unofficial feed, can be switched off). Facebook/Instagram/TikTok
pages of competitors are NOT read (they need a login and forbid scraping). One AI run a week; without AI, built-in seasonal ideas. Known limits: Booma
can't blur video (clips avoid flagged moments, admin watches them); crop is centre-weighted; video ≤ 95 MB / 10 min, clips ≤ 60 s;
since update 85 each clip can have its own story and AI rewrite ("What's this post about?").

## HR (update 82, Michael 5 Dec 2026)

Michael asked for an HR section for staff (none employed yet, hiring) plus subcontractors (contract, licence details, available dates).
Decided: admin only, plus each person sees their own file and can change their own contact/emergency details and add their own
licences (office can't see HR); records kept 7 years, nothing deleted, changes logged (Fair Work s 535 / regs 3.32–3.44).
Award: Pest Control Industry Award 2020 [MA000097]. Fair Work statements are given as links to the Ombudsman's current copy
(FWIS to all, CEIS to casuals and again at 12 months – small business, FTCIS fixed term) and the person confirms receipt.
**Michael wants payroll run in Booma and sent to Xero** (not Xero Me). It needs Xero Payroll AU scopes on the Xero connection and
TFN/bank details, which Booma holds only encrypted until sent to Xero. Michael said "Build it all" (5 Dec 2026) – parts 2–4 are update 83, part 5 (payroll) is update 84 (built; Booma's Xero access now
includes payroll once Michael turns it on and reconnects – his "Build it all" was taken as the OK to widen it):
(2) workplace policies signed once + training/toolbox talks;
(3) leave requests and availability on the schedule; (4) probation/annual reviews and written warnings (Small Business Fair Dismissal
Code steps); (5) payroll in Booma → Xero Payroll (employees, timesheets from the update 70 time records, leave, pay runs; Payday Super
from 1 July 2026 handled by Xero). Possible later: a link for subcontractors to set their own available dates.

## Service map and routes (Michael, 6 Dec 2026)

Michael asked to map service locations, optimise routes and show them on a map. Proposed (two updates): (1) a Map view on the
schedule (day/week, pins in technician colours numbered in visit order, route line, grey "not booked yet" pins for planned
visits/services due; free OpenStreetMap or Queensland Government basemap tiles) + "Who's nearby" in Book a job (days/technicians
already near the address); (2) "Best order for the day" per technician (fixed-time jobs stay put, shows minutes/km saved, Apply
updates HighLevel). Coordinates from the Queensland address service Booma already uses. **Michael chose option B: OpenRouteService**
for road distances/times (free key, daily limit; key entered in Settings › Integrations – never in chat). Google Route Optimization
(paid, traffic) can be swapped in later. Michael said yes (6 Dec 2026): part 1 is update 88, pins made to stand out in 89, phone
version + technicians' "My day" map + Navigate in 91 (all built). Part 2, "Best order for the day", is update 103 (built, 12 Dec 2026).

## AI team (Michael, 16 Dec 2026)

Michael is building AI agents to get ~20 hours a week back, starting with **Barry, Chief of Staff** (his brief: read-only v1, owner only, no
production rollout without his OK, no keys/subscriptions/cron/migrations, no fake "Ask Barry" box, no iframing his ChatGPT; a live-AI v2 is
outline only). Org chart (pictures from Michael's insect character set, `public/agents/*.webp`): You → Barry → Finance, Customer Support
(→ Lead Agent), Operations, Marketing (→ Google Ads, Website Content, Video Editor, Group Watcher). Design canvas "Booma AI team dashboard":
https://claude.ai/artifact/T9H4Lm5AGGkDJhYy9yUqGL. Michael said "build barry and the screen" and "link xero, read only at this stage", then
asked for "oversight of costs and income, and any areas I am bleeding money" – built as update 117 (Finance's leaks list is plain rules, no AI).
Status: Barry live (read-only); Finance, Operations, Marketing, Video Editor partly live; Customer Support, Inbox Manager (update 123, under Customer Support) and Lead Agent partly live (updates 122–123); Google Ads, Website
Content planned; Group Watcher on hold (Facebook doesn't let apps read groups). Each new agent needs its own go-ahead and update number.
Finance can't see bank/card lines not yet reconciled in Xero (the bank feed isn't in Xero's API for apps like Booma) or receipts not yet
entered in Xero. Possible next: a 6am morning summary from Barry (needs Michael's OK – the brief said no scheduled jobs for v1).

## Demo copy (update 124, Michael 17 Dec 2026)

A separate Worker `pest-ops-demo` (database `pest-ops-demo`, files `pest-ops-demo-files`, config `copies/demo/wrangler.toml` on
Michael's PC) made with `node scripts/new-copy.mjs --demo --slug demo --email <Michael> --name "Michael Johnson"`. Planned address
demo.boomapests.com (custom domain added by Michael in Cloudflare). Michael adds one login per person in its Settings › Users; data
people add stays until an admin taps "Start the demo again" (More › Demo outbox). Updating it with each release:
`npx wrangler d1 migrations apply pest-ops-demo --remote --config copies/demo/wrangler.toml` then
`npx wrangler deploy --config copies/demo/wrangler.toml`. When a release adds a migration, re-run `node scripts/demo/build-seed.mjs`
before committing, so "Start the demo again" loads data with the new columns.

## Ideas for next builds

1. Import Formitize history into the customer timeline (needs a Formitize export of submitted forms – CSV/Excel plus PDFs, and customers if available; show Michael a preview first).
2. Retire Formitize.
3. Formitize product file in Formitize's import layout (needs Michael's Formitize product export).
4. (Built as update 112 – customer names open the customer's page.) Customers report built as update 116.
5. Possible later (not proposed yet): subcontractor pay/commission for add-on sales; a limit above which a technician's discount needs the office's OK
   (Michael, 14 Dec 2026: technicians may lower prices as long as they give a reason – no approval step).

## What's in this archive

**Warning (28 Nov 2026):** the project file `booma-ops-project-2026-11-27.zip` holds code from about update 44
(migrations to 0024). Updates 45–54 are only on Michael's PC. (14 Dec 2026: the full code through update 116 exists only in the build
session that made updates 95–113 and on Michael's PC once installed – a new session needs Michael's fresh zip.) Before changing any file, ask Michael for his
current copy of it (from `C:\BPCProjects\booma-ops`) – never ship a file from the old archive. Michael should
upload a fresh zip of the whole project folder (without node_modules) when convenient.

- `booma-ops/`: the complete app (source, migrations, scripts, public files, wrangler.toml).
- `tools/`: the local test setup used to check every update without touching live systems.
  - `server.mjs` runs the app on http://localhost:8787 against built-in stand-ins for HighLevel and
    Xero (`shims.mjs`).
  - `*-test.mjs` files are API tests. Run them with `node --no-warnings NAME.mjs`.
  - `ui-*.mjs` files are browser tests. They need Playwright and the local server running.
  - Test sign-in: michael@boomapests.com.au / correct-horse-battery. This account exists only in the
    local test database.
  - Run each browser test against a freshly started server (many in a row on one server time out).
  - Out of date, not maintained (found 3 Dec 2026; they fail the same way on update 71's code): ui-dash and ui-weather
    (from before the Tools tab), ui-users (from before the settings categories), ui-company (needs `out/sample-logo.png`),
    ui-amend, ui-markup, ui-u49, ui-u69 (fails the same on update 76's code). ui-test prints a 422 and an offline error by design (same on 77). Bring them up to date or move them to `tools/retired/` when convenient.
  - Update 96 moved ui-cond and ui-u64 (the old category picker) to `tools/retired/`; ui-u96 covers the new picker. home-test's
    "forms this week" check used to fail on Monday mornings before 10am Brisbane – it was a real bug (fixed in update 113: "Reports this
    week" on Home now counts from Brisbane's Monday midnight).
  - `shims.mjs` reads `BOOMA_ROOT` (default /home/claude/booma-ops), so a test server can run an older snapshot.

## Update notes (latest)

Details of updates 27–58 are in the project doc `claude/HANDOVER-history.md`, 59–70 in `claude/HANDOVER-history-59-70.md`, 71–79 in `claude/HANDOVER-history-71-79.md`, 80–84 in `claude/HANDOVER-history-80-84.md`, 85–91 in `claude/HANDOVER-history-85-91.md`, 92–96 in `claude/HANDOVER-history-92-96.md`, 97–99 in `claude/HANDOVER-history-97-99.md`, 100–105 in `claude/HANDOVER-history-100-105.md`, 106–109 in `claude/HANDOVER-history-106-109.md`, 110–111 in `claude/HANDOVER-history-110-111.md`, 112–113 in `claude/HANDOVER-history-112-113.md`, 114–116 in `claude/HANDOVER-history-114-116.md`, and 117–118 in `claude/HANDOVER-history-117-118.md`. A combined copy of everything to update 109 was given to Michael on 13 Dec 2026 (`Booma-Operations-complete-handover-2026-12-13.md`).

| Update | What changed |
|---|---|
| 126 | **Work orders – company job sheets (Conquest)** (Michael, 18 Dec 2026). **Migration 0070**: `work_orders` (company, source email/upload, `inbox_message_id` unique, subject, status open/done), `work_order_files` (R2 `workorders/<id>/…`, kind jobsheet/invoice/other), `work_order_jobs` (job_number, file/page, data JSON, status new/created/skipped/duplicate/changed, customer/contact/appointment ids, invoice file + pages). New `src/lib/pdftext.js` – own PDF text reader (objects, object streams, Flate, ToUnicode, text positions; no AI). New `src/lib/jobsheets.js` – reads ServicePRO "TECHNICIAN JOB SHEET" pages by label positions: technician, date, time window, job number (26345/1), duration, contract, type, service, instructions, name (capitals tidied), contact, address (state from postcode), phones (8-digit → (07)), email, fee ex/GST/total, "job N of M", suggested reports, problems list. New `src/lib/workorders.js` – `importWorkOrder` (same company + job number already set up: same time → duplicate, new time → changed with the old time in the note; Conquest invoice pages matched by job number, else surname + street number, late invoices attach to earlier jobs), `createWorkOrderJob` (customer reused by phone or street+suburb among the company's customers, else `createCustomer` with `ownerCompanyId` – tag `booma-subcontract`, no lead source; a HighLevel duplicate is reused and made the company's if it has no Booma jobs; confirmed booking in GHL_CALENDAR_ID (else the first calendar), technician from the sheet's name (Settings › Users name → HighLevel user) or chosen; title "<service> – <name> (Conquest #<job>)", notes with company job/type/duration, service, instructions, other phone, the company's fee; `job_records` + job.booked event), `applyWorkOrderChange` (moves the booking), skip/restore, `workOrderForAppointment`, `workOrderFromEmail`. customers.js: `/api/customers/new` body moved into exported `createCustomer`. New `src/routes/workorders.js`: `GET /api/work-orders?status=open|done`, `POST /api/work-orders/upload` (multipart, ≤ 15 MB, 422 if no job sheet), `POST /api/work-orders/jobs/:id/create|skip|restore|apply-change`, `POST /api/work-orders/:id/create-all|done` (admin/office), `GET /api/work-orders/files/:id` (any signed-in user, PDF). Inbox: an email from a known company with a PDF → full message fetched (`BODY.PEEK[]`, ≤ 15 MB, stays unread; mime.js `attachmentsOf`, imap.js parses `BODY[]`) → work order; the email gets "N jobs read from the job sheets" and is marked done; message API adds `workOrder`. reminders.js `act` and upcoming.js: a company's customer gets no texts/emails from any rule (tasks still made). home.js `attention.workOrderJobs`; agents.js waiting `operations` += jobs, `workOrders`; jobs.js paperwork adds `workOrder`. App: More › Work orders (`#/work-orders`, `#/work-orders/done`): upload, one card per work order, each job with details, problems, View sheet / invoice, technician (from the sheet), Fix details, Create / Skip / Put back / Move booking, Create all, Finished with these; Home row "Jobs from a company's job sheets to set up"; Operations agent links/can-do; Inbox email links to Work orders; job window "Conquest job #…" card (instructions, report buttons, Print Conquest invoice, Job sheet) and no Booma agreement prompt on company jobs; `api()` sends FormData with `raw: true`. Demo seed rebuilt. Tests: u126-test (45 checks, made-up sheets), ui-u126 (server.mjs, uses `/__test/u122-seed` for Conquest); home-test and u125-test updated. 99/99 API files pass. |
| 125 | **Coming up on the customer Timeline** (Michael, 17 Dec 2026, "Start option 2"). No migration. New `src/routes/upcoming.js`: `upcomingFor(env, origin, customer)` – reminder rules via `candidates(..., {mode:"preview", days:400, contactId})` (reminders.js: `candidates`/`fillsFor` exported, new `contactId` filter), wording filled with `fillsFor` (`visit: null`, no confirm links made), left out when already in `reminder_log` (skipped ones kept, flagged), company customers get no after-job/service-due; services due (latest completed job per kind, `next_due`), quotes `sent` until `valid_until`, unpaid invoices until `due_date`, a pending Booma review request (`nurture.reviewsBy = booma`, delay, 9am–7pm), unsigned agreement reminder (evening before). `GET /api/customers/:id/upcoming` (any signed-in user; `remindersPaused`), `POST/DELETE /api/customers/:id/upcoming/skip {ruleId,key}` (admin/office; a `reminder_log` row status skipped, "Skipped by <name>"; 409 if already sent). App: customer page Timeline (`#tlCard`, `timelineHtml`, `tlItem`, `loadUp` after the page draws): "Coming up" section above a green "Today" line (future booked jobs/planned visits from the page plus the upcoming items, newest first; next 60 days or at least 3, "Show N more ahead"/"Show less"), dashed dots (`li.future`), message wording in `.up-preview`, "No mobile/email – it won't send", Skip this one (two taps) / Undo skip, paused-reminders notice; new "Coming up" filter chip (no history, no Today line); counts include upcoming. Demo builder: columns defaulting to now are re-dated to the moved clock after each step (`fixNowDefaults`), so history dates vary. Tests: u125-test (8 checks), ui-u125 (demo server). 98/98 API files pass. |
| 124 | **Demo copy** (Michael, 17 Dec 2026, "yes build 124"; asked for "a sandpit environment i can give to people and myself to work in", for both, data stays, one login per person he gives out). **Migration 0069**: `demo_state` (key → JSON: what the pretend services know: `ghl.contacts`, `ghl.calendar`, `ghl.messages`, `ghl.misc`, `xero`, `stripe`), `demo_outbox` (channel, via, to, subject, body). Empty and unused in the real app. **`src/demo/`**: `fakes.js` – one doorway for outside services in demo mode (`makeDemoFetch`): HighLevel (contacts, search, tags, tasks, notes, calendars/users/appointments, pipelines, conversations + messages, Social Planner, old invoices), Xero (identity, connections, invoices incl. Email/PDF/OnlineInvoice/void/line changes, payments, accounts, payroll) and Stripe (checkout sessions → `/demo/pay/:id`) answer from `demo_state`; texts/emails → `demo_outbox`; weather, Qld address data, Fair Work, search suggestions pass; everything else (Square, unknown hosts) refused with 503. `index.js` – `isDemo(env)` (`DEMO_MODE = "1"`), `demoEnv` (pretend keys, Square off, **two-step sign-in off** unless `DEMO_TWO_FACTOR = "1"`), `useDemoFetch`, `GET /api/demo/outbox` (admin/office), `POST /api/demo/reset` (admin), public `/demo/pay/:id` ("Pretend it was paid" → `recordStripeSession`, same as the webhook) and `/demo/xero/:id`. `seed.js` – `restoreStatements` (moves every date by today − build date, ms times in `demo_state` too; swaps `https://demo.invalid` for the demo's address; long values split into ≤30k-char UPDATEs so every statement < 100 KB), `restoreDemo` (one batch: wipes everything except users/sessions/sign-in tables/app_settings, puts the data back, `INSERT OR IGNORE` for users and app_settings; removes R2 files except `branding/` and `backups/`). `seed-data.js` (~2 MB, loaded only by `loadSeed()`, so the real app never evaluates it) is made by **`scripts/demo/build-seed.mjs`**: runs the app in Node with the pretend services and a moved clock, adds 42 customers (Brisbane north side; ACMA fiction mobiles 0491 57x and 07 5550 landlines; 5 businesses; 4 owned by the company "Bayside Termite Services"), 178 appointments (8 weeks back, 3 weeks ahead, techs Jake Morrison/Priya Shah), ~108 pest reports (most sent), invoices paid by card page / bank transfer / still owing (some overdue), 5 quotes, inbound texts, 13 Inbox emails (2 leads), payment settings, AI limit 100/month. Made-up staff (`demo_u_*`) can't sign in (dead password) – use View as. **Re-run the builder after any new migration** so the data's columns match. `inbox.js`: in demo no mailbox is logged in to (cron returns "demo", Test answers from the data, replies go to the Demo outbox). `brand.js` fix: a business name containing "Booma" (e.g. "Booma Pest Control (Demo)") is no longer changed twice. `/api/me` → `demo`. **App**: yellow "Demo – made-up data, nothing is sent" bar on every screen (Outbox button for admin/office), More › Demo outbox (texts/emails, search, newest 200), admin "Start the demo again" (two taps). **`scripts/new-copy.mjs --demo`** (`demoToml` adds `DEMO_MODE = "1"`; setup row `pack: booma, done`; after deploy loads the data with the workers.dev address). Tests: `u124-test` (API, 14 checks), `ui-u124` (start the server with `BOOMA_DEMO=1`). 97/97 API files pass. |
| 123 | **Reply from the Inbox, Inbox Manager agent, preset editor** (Michael, 17 Dec 2026, "please build"). Cumulative with 122. **Migration 0068**: `inbox_messages.reply_to`; `inbox_replies` (message_id, mailbox, to/cc, subject, body, rfc_id, saved_to_sent, note, sent_by, sent_at). New `src/lib/smtp.js` (implicit TLS on `cloudflare:sockets`, EHLO, AUTH PLAIN else LOGIN, MAIL/RCPT/DATA with dot-stuffing, `testSmtp`, `buildMessage` – multipart/alternative base64 text+HTML, RFC 2047 names/subject, Message-ID on the mailbox's domain, In-Reply-To/References). imap.js: `append(folder, raw)` with `(\Seen)` – its only write. inbox.js: `INBOX_DEFAULTS.smtpPort` 465 (setting), stores Reply-To when it differs from the sender, `testMailbox` also tests sending (`sending: {ok, error}`), `replyTarget` (lead email → Reply-To → sender, never no-reply/lead-service addresses), `sendReply` (from one of the saved mailboxes; ≤ 10 recipients; body ≤ 20k; user's email signature via lib/signature.js `signatureHtml`; SMTP send, then APPEND to the Sent folder from `inbox_state` or LIST – a failure there is only a note; logs `inbox_replies`; marks the email replied; closes its To do task); pause check now `paused.support || paused.inbox`. routes/inbox.js: `GET /api/inbox/messages/:id` adds `replies` and `replyDraft {from, fromChoices, to, subject}`; `POST /api/inbox/messages/:id/reply` (admin). agents.js: `AGENT_KEYS` + "inbox"; waiting `inbox`. App: **Inbox Manager** agent (`AGENTS.inbox`, reports to Customer Support, picture `public/agents/inbox.webp`, live links Inbox/Waiting/Settings, waitKey inbox); Customer Support is now team lead (links to Inbox Manager and Lead Agent); Barry and AI team waiting rows use inbox; Reply card on `#/inbox/m/<id>` (From/To/Cc/Subject/Message, unsent text kept in sessionStorage, Send needs a second tap, sent replies listed); Inbox settings sending port + Test shows "Sending ✓/✗". **Presets**: forms.js `POST /api/presets` also takes `templateKey` + `data` (no submission) and `asNew` (409 if the name exists); `GET/PUT /api/presets/:id/data` (admin/office; `presetData` filter, not empty); `POST /api/presets/:id/copy` ("<name> (copy)", "(copy 2)"…). App: `#/preset/<id>` and `#/preset/new/<template>` (`showPresetEdit`: the normal form via `renderPresetForm`, with `S.presetEdit`, `S.sub.status = "preset"` so nothing autosaves; skips prefill/noPreset/photos/signature/date/time fields, terms and weather sections, and the plan/program/recipient/AI tools; Save changes / Save as a new preset / Cancel; route() clears preset mode on leaving, showEdit too); Settings › Presets list has Edit, Copy, Try it, Rename, Delete and "+ <form> preset". Tests: u123-test (42 checks; fake SMTP `startSmtp` in tools/fake-imap.mjs (AUTH LOGIN only, `smtp.failRcpt`), fake IMAP APPEND, fake-sockets routes port 465/587 to the SMTP fake), ui-u123 (server.mjs fake SMTP on 2526, `/__test/smtp-sent`). |
| 122 | **Inbox agent – watch only** (Michael, 17 Dec 2026, "yes"). **Migration 0067**: `inbox_state` (per mailbox: uidvalidity, last_uid, inbox_next = UIDNEXT when caught up, sent folder + its uid/next, last check/ok/error), `inbox_messages` (msg_key = Message-ID unique – one row across mailboxes, `mailboxes` list; from, subject, snippet ≤ 4000 trimmed text, attachments names, category lead/customer/company/bills/marketing/notice/spam/internal/other, how rule/ai/manual/cap/ai_failed, summary, urgent, customer/company/contact ids, lead_* details, status open/replied/done/filed, task_id, alert_state pending/sent/failed/off), `inbox_usage` (per Brisbane day: checks, fetched, ai). New `src/lib/imap.js` (own small IMAP client on `cloudflare:sockets` connect, TLS 993: LOGIN (quoted, literal for non-ASCII), STATUS, LIST, EXAMINE (read-only), UID SEARCH, UID FETCH BODY.PEEK – never STORE/SELECT/MOVE/APPEND), `src/lib/mime.js` (headers, RFC 2047 words, addresses, multipart, base64/QP, charsets, HTML→text, quoted-history cut), `src/lib/inbox.js` (settings in `app_settings.inbox`, passwords sealed with `sealSecret`; `inboxCron`: off/paused (AI team › Customer Support pause)/lock checks, per mailbox STATUS INBOX → only if UIDNEXT changed EXAMINE + fetch new (≤ 25 a run, headers + first 24 KB); first look = last 2 days; Sent folder found by \\Sent/name, new sent mail marks emails replied by In-Reply-To/References or recipient address (first look also scans 2 days of Sent); `ruleSort` (lead services hipages/Oneflare/ServiceSeeking/Airtasker…, own team, bounces, known customer/company (email or company domain), supplier bills (Xero "Invoice … from", invoice words + PDF/no-reply), system senders, List-Unsubscribe → marketing, no-reply → notice; website-form subjects go to AI) then `aiSort` via `askJson` purpose "inbox" with new option `cloudflareOnly` (ai.js: a third-party "AI for writing" model is swapped for Cloudflare's default, so emails never go to OpenAI) (JSON category/urgent/summary/name/phone/email/suburb/service) with a daily cap (default 150 → "other"/cap); leads: HighLevel `/contacts/upsert` tagged `booma-email-lead` (setting), Booma customer via `customerForContact`, lead source auto only for lead services ('other' + "hipages (by email)"), To do task (closed when replied/done), SMS via `sendSms` to each chosen admin's staff contact (upserted with the mobile from Settings › Users), quiet hours 9pm–6am held till 6am; `inboxCounts`). New `src/routes/inbox.js` (admin only): `GET /api/inbox?view=needs|leads|waiting|filed|all&cat&mailbox&q`, `GET/POST /api/inbox/messages/:id` (done/open, change category → manual), `GET/PUT /api/inbox/settings`, `POST /api/inbox/test`, `POST /api/inbox/check-now`. index.js: `scheduled` with `event.cron === "*/5 * * * *"` runs only `inboxCron`. home.js `emailLeads`/`emailsWaiting` (admin only); agents.js waiting `support`/`lead`. App: side bar + More "Inbox", `#/inbox[/leads|waiting|filed|all]`, `#/inbox/m/<id>`, `#/inbox/settings` (mailboxes, passwords, server/port, Test, who to text, quiet hours, HighLevel contacts, every 5 minutes, waiting hours, AI cap); Home rows; Customer Support and Lead Agent now "Partly live" with live links and waiting lines; Barry's waiting list. Tests: u122-test (59 checks, in-process fake IMAP `tools/fake-imap.mjs`, `tools/fake-sockets.mjs` mapped by loader.mjs; 14 older tests now register loader.mjs; home-test expects the 2 new counts), ui-u122 (server.mjs starts the fake IMAP on 1993, `/__test/u122-seed`, `/__test/imap-add`, `/__test/imap-log`, `/__test/inbox-cron`). |
| 121 | **Company customers, No quote needed, Company work details, Jobs list, Back/Today** (Michael, 17 Dec 2026, "Yes, build it"). **Migration 0066**: `customers.owner_company_id/owner_set_at/owner_set_by`, `quote_waivers (submission_id PK, reason company|declined|quoted_elsewhere|other, note)`. New `src/lib/owned.js` (`SUBCONTRACT_TAG = "booma-subcontract"`, `ownerOf`). customers.js: `/api/customers/new` takes `ownerCompanyId` (adds the tag; no lead source then), `GET/PUT /api/customers/:id/owner` (admin/office; adds/removes the HighLevel tag). forms.js: a new report for an owned customer gets `company_id` = owner. jobs.js: complete-info returns review/nurture false + `owner`; complete forces review/nurture off. reminders.js `act`: owned customers skip after_job/service_due rules. contact.js `servicesDue`, nurture.js (review cron, reviews list, lapsed, winback send, sendReview), custreport.js text (refused; rows carry `owner`), leads.js report (all queries) exclude owned customers. schedule.js `attachCustomers` adds `ownerName`. home.js `REPORT_FILTERS.needsquote` excludes company reports and quote waivers. reportsend.js: `GET/POST/DELETE /api/submissions/:id/quote-waiver`. companybilling.js `reportRow` adds `technician`, `jobTitle`, `serviceDate`, `summary` (pests, treated areas, treatment recommended, comments/findings). App: "Whose customer?" on the new-customer form and customer page (`#ownerLine`), completion note, Customers report pill and text-dialog exclusion, report Treatment quote card (company / No quote needed / Undo), needs-quote list buttons, Company work table columns (phones keep customer+address; app.css), `#/jobs/all` Jobs list (`showJobsList`: periods today/week/next7/month/lastweek/custom ≤ 62 days, technician incl. "Not allocated", status incl. done-not-invoiced/planned/cancelled, search; localStorage `booma.jobslist`; rows open `#/schedule/day/<date>?job=<id>`), Home quick action "View jobs", `drawBackBar` (← Back on every screen but Home – history.back within Booma else Home; "Today" for technicians/View as, "Home" for others; hidden in print). Tests: u121-test (27 checks), ui-u121 (server.mjs `/__test/u121-seed`). |
| 120 | **Finance: Booma Pest Control only, FY to date, GST** (Michael, 16 Dec 2026, "yes"). No migration. New `src/lib/financebpc.js` (GET only via `xeroFetch(..., {method:"GET"})`): `readLedger` (Organisation, TrackingCategories, Accounts, ACCREC and ACCPAY invoices AUTHORISED/PAID with line items and payments, credit notes, SPEND/RECEIVE bank transactions, from the earlier of FY start and 3 months back; 100 a page, ≤ 20 pages each), `pickDivision` (saved `app_settings.finance_division`, else invoice tracking setting, else an option named like "pest"), `ledgerLines` (net ex GST by LineAmountTypes, GST = TaxAmount, account Class from /Accounts; biz = bpc / other / assumed (untagged sale with BPC- number or a price-list account whose division mentions "pest") / untagged; credit notes negative; cash-basis shares from Payments/Allocations), `financialYear` (Xero FY end, default 30 June), `basPeriod` (MONTHLY → due 21st next month; quarters Jul–Sep 28 Oct, Oct–Dec 28 Feb, Jan–Mar 28 Apr, Apr–Jun 28 Jul), `businessSummary` (FY months income/expenses/net for REVENUE/EXPENSE classes, assumed income, untagged lines and top 10, other businesses' totals, GST collected/paid/net for Pest Control and whole ABN – current period, previous period, FY – on Xero's SalesTaxBasis; Pest Control sales lines with no GST), `bpcBillsOwing` (AUTHORISED bills with a Pest Control line, or untagged – marked). agents.js: `/api/agents/finance` now builds months, expense accounts, spend, regular payments and bills from those lines (`deriveViews`), caches figures (not lines) 15 min in `app_settings.finance_bpc_cache` (`?refresh=1` re-reads), new flags "Put aside about $X for GST" and "N Xero lines have no division"; `PUT /api/agents/finance/division` (admin; clears the cache). The P&L report is no longer used (old financeProfitLoss etc. left in xero.js). App: Finance screen sections "Booma Pest Control only" (division line + Change + Check Xero again), "FY27 so far", "GST", "Not tagged in Xero"; Finance can/can't lists updated; reconnect prompt only needs bank transactions. Files: src/lib/financebpc.js (new), src/routes/agents.js, public/forms/app.js (zip also carries all 118/119 files). Tests: u120-test (23 checks; ledger checks run only in Dec 2026 dates), ui-u120 (server.mjs `/__test/u120-seed`, fixture `tools/u120-ledger.mjs`); shims: `xeroState.ledger` answers GET Organisation/Accounts/TrackingCategories/Invoices/CreditNotes/BankTransactions first. |
| 119 | **Revenue accounts, lead sources, invoice linking, "No need to send"** (Michael, 16 Dec 2026: "keep it in booma for now, and can you build update 119"). **Migration 0065**: `customers.lead_source/lead_source_detail/lead_source_how (picked|auto)/lead_source_at/lead_source_by`, `lead_spend (month, source, amount)`, `report_send_waivers (submission_id PK, reason company|other_way|not_wanted|other, company_id, note)`. **Revenue**: `applyLineAccounts` (lib/items.js) – item's sales account, else `accountCode` chosen on the line, a line below $0 follows the first account line; createInvoice and invoice change keep `accountCode` (also drafts); `requireAccounts: true` (sent by the invoice screen only) refuses a line without one once any price-list item has a sales account (`revenueAccountsSet`). New `src/routes/revenue.js`: `GET /api/revenue-accounts` (Xero REVENUE/SALES/OTHERINCOME accounts, read-only, cached 12 h in `app_settings.xero_revenue_accounts` and re-read when the price list uses an unknown code, plus price-list accounts), `GET /api/reports/revenue?months=3|6|12|24` (admin/office; from Booma's invoices by issued_on, per line account else default; default-account lines counted with examples). App: Revenue account select on lines without an item, `#/revenue` (Invoices › Revenue by account). **Lead sources**: new `src/routes/leads.js` – 9 default sources (`app_settings.lead_sources`, editable, hide not delete), `guessLeadSource` (gclid/gbraid/wbraid → google_ads; fbclid or paid facebook/instagram → meta_ads; Paid Search → google_ads; Paid Social → meta_ads; GMB/Business Profile → gbp; Organic Search → seo; never for source "Booma Operations"), filled only when empty from `refreshCustomerFromGhl` and the nightly contact sync; `PUT /api/customers/:id/lead-source`, `POST /api/customers/lead-source` (bulk ≤ 500), `/api/customers/new` takes leadSource; `GET /api/reports/lead-sources` (new leads = contacts first added in period, new customers = of those with a completed job, quotes (accepted), jobs, invoiced, avg invoice, spend, cost per lead/new customer, new-customer revenue per $1); `PUT /api/lead-spend` (admin). App: new-customer "How did they find us?", customer page line (`#leadLine`), Customers report filter/column/CSV/"Set how they found us…", `#/lead-sources` (spend entry, list editor). **Linking**: companybilling.js `candidates(..., {all})` ("Show all": billed work too, 3 years, `billed` flag; not already linked to this invoice), `GET /api/invoice-link-options?submissionId=` (customer's/company's live invoices, 2 years, not already covering it – fixed a NULL-compare bug while testing: COALESCE on submission_id/appointment_id); app: "Link an invoice" on the report's Invoice card, "Show all" tick in the invoice picker, invoices list "Job / report" column (`report_number`, `link_count`). Jobs keep update 93's "Link an existing invoice". **Not sent**: new `src/routes/reportsend.js` – `GET/POST/DELETE /api/submissions/:id/send-waiver` (admin/office; company reason needs a company, `billCompany` also sets the report's company_id; logs report.no_send); home.js `REPORT_FILTERS.unsent` excludes waived reports; forms.js `/api/submissions/:id/company` allowed on submitted reports for admin/office. App: "No need to send" card on the report and on Reports › Not sent rows, Undo. Files: migrations/0065 + everything from 118; src/lib/items.js, src/routes/{revenue,leads,reportsend}.js (new), invoices.js, invoicechanges.js, companybilling.js, customers.js, custreport.js, forms.js, home.js, src/index.js, public/forms/app.js. Tests: u119-test (67 checks), ui-u119 (server.mjs `/__test/u119-seed`; screenshots out/u119-*.png); shims unchanged (Xero revenue accounts via `xeroState.revenueAccounts`). |

**Own domain (27 Nov 2026):** `boomapests.com` (registered at VentraIP) now uses Cloudflare nameservers (benedict/nia.ns.cloudflare.com). The Worker has the custom domain `app.boomapests.com`. `PUBLIC_BASE_URL = "https://app.boomapests.com"` goes in wrangler.toml [vars]. The workers.dev address stays on so older links keep working. Worker-level Cloudflare Access is set to "Previews only" (Booma's own sign-in + 2FA protects the app). `boomapests.com.au` (email + website) stays at VentraIP.
