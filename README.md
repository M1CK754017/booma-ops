# Booma Operations Dashboard

Cloudflare Worker + D1 (database) + R2 (files) + Browser Rendering (PDFs).

```
src/
  index.js                  entry: login gate, routing, static files
  lib/auth.js               per-user logins, sessions, rate limiting
  lib/ghl.js                every HighLevel call goes through ghlFetch()
  lib/pdf.js                HTML -> PDF (Browser Rendering)
  lib/http.js               router + helpers
  routes/legacy.js          your existing API routes, moved unchanged (+ weather accepts lat/lon)
  routes/forms.js           forms API, reports, PDFs, customer links, sending
  forms/engine.js           template registry, validation, prefill
  forms/report.js           report HTML (web + PDF)
  forms/templates/pest-service-report.js   the Pest Service Report definition
public/
  index.html                your existing dashboard UI (extracted from the old Worker)
  forms/                    the technician reports app (/forms/)
  brand/logo.png            ← add your logo here (PNG, ~600px wide)
migrations/                 database tables + starter product/comment libraries
scripts/create-user.mjs     add users / reset passwords
```

## Setup (one time)

You need Node.js 20+ installed. In this folder:

```bash
npm install
npx wrangler login
```

**1. Worker name (already set).** `wrangler.toml` is set to `operations-interface-dev`, your existing
Worker, so deploying replaces its code at https://operations-interface-dev.polished-wind-cf27.workers.dev/.
Your secrets (GHL_API_TOKEN etc.) are kept, and `keep_vars = true` keeps any plain-text variables
you set in the dashboard (e.g. GHL_LOCATION_ID, GHL_CALENDAR_ID, GHL_USER_ID).

**2. Create the database and file storage.**

```bash
npx wrangler d1 create booma-ops          # copy the database_id into wrangler.toml
npx wrangler r2 bucket create booma-ops-files
npm run db:migrate                        # creates the tables + starter libraries
```

**3. Add the new secret** (used to sign customer report links). Paste a long random string, e.g. from
`openssl rand -hex 32`:

```bash
npx wrangler secret put SESSION_SECRET
```

If you're creating a brand-new Worker instead, also set the HighLevel secrets:
`GHL_API_TOKEN`, `GHL_LOCATION_ID`, `GHL_CALENDAR_ID`, `GHL_USER_ID`.

**4. Create your login** (you'll be asked for a password, 10+ characters):

```bash
node scripts/create-user.mjs --email admin@boomapests.com.au --name "Michael Johnson" \
  --role admin --licence "PMT…, QBCC…" --phone "0490 813 677" --apply
```

Check the licence number carefully: your two current reports print it differently
(`PMT014286925` vs `PMT14286925`). Whatever you enter here is printed on every report.
Add technicians the same way with `--role technician`.

**5. Add your logo** as `public/brand/logo.png`.

**6. Deploy.**

```bash
npm run deploy
```

Sign in at your Worker URL with your email and password. The old shared `APP_PASSWORD` is no
longer used; delete it in the Cloudflare dashboard once you're happy.

## Try it locally first (optional)

```bash
npm run db:migrate:local
node scripts/create-user.mjs --email you@test.com --name "Test" --role admin --apply --local
echo 'SESSION_SECRET="local-dev-secret-at-least-32-characters-long"' > .dev.vars
echo 'GHL_API_TOKEN="…"' >> .dev.vars   # plus GHL_LOCATION_ID etc. to test HighLevel calls
npm run dev
```

Note: local dev uses `http://` but the login cookie is marked `Secure`. Use Chrome for local testing;
it accepts this on `localhost`.

## Using it

- Technicians open **/forms/** on their phone (add it to the home screen).
- **+ Pest Service Report** → search the HighLevel customer → the form is prefilled.
- **Fill from weather service** pulls wind, temperature and rain for the service date and start time.
- Choosing a product fills in its label rate, unit and usual area.
- Answers autosave every couple of seconds. With no signal they're kept on the phone and sync
  when the signal returns.
- **Submit report** checks every required field, numbers the report (`PSR-000001`…), saves the
  chemical records, makes the PDF and adds a note with the report link to the HighLevel contact.
- From the finished screen: **View report**, **Download PDF**, **Send by email / SMS**. Customers
  get a secure link valid for 180 days (no login needed), with a Download PDF button.
- To start a report straight from a job in the dashboard, link to
  `/forms/#/new/pest-service-report?contact=<HighLevel contact id>`.

## Before going live: please check

1. **Licence number** (see step 4).
2. **Payment terms**: the report's terms say invoices are due within **3 days**, but the existing
   invoice code sets due dates **14 days** out. Pick one; the terms text is in
   `src/forms/templates/pest-service-report.js` (change `termsVersion` when you edit it).
3. **Product library**: the Goliath Gel rate was copied as written ("0.6 g per kg"). Check it against
   the label, and add APVMA numbers:
   `npx wrangler d1 execute booma-ops --remote --command "UPDATE products SET apvma_number='12345' WHERE id='prd_temprid_75'"`
4. **Terms wording** was copied from your report with typos fixed. Have whoever drafted it
   take a quick look.

## Adding or changing a product or saved comment

Until there's a settings screen (next phase), use SQL:

```bash
npx wrangler d1 execute booma-ops --remote --command "INSERT INTO products (id,name,active_constituent,label_rate,default_unit,default_area,sort_order) VALUES ('prd_new','Name','Active ingredient','Rate text','L','External',50)"
npx wrangler d1 execute booma-ops --remote --command "INSERT INTO comment_library (id,template_key,field_key,title,body) VALUES ('cmt_x','pest-service-report','technicianComments','Short title','Comment text')"
```

## Limits worth knowing

- PDFs use Cloudflare Browser Rendering. The free Workers plan includes 10 browser-minutes a day
  (one PDF takes a few seconds). Each PDF is generated once and then stored in R2.
- Photos are shrunk on the phone to 1600px before upload (≈200–400 KB each).

## Invoicing (Xero)

- One-off setup: create a "Web app" at developer.xero.com with redirect URI
  `https://<your-worker-url>/xero/callback`, then run
  `npx wrangler secret put XERO_CLIENT_ID` and `npx wrangler secret put XERO_CLIENT_SECRET`,
  `npm run db:migrate`, `npm run deploy`. Then in the app: Settings > Invoicing & Xero > Connect to Xero.
- Booma asks Xero for the invoices permission only, creates sales invoices, and only ever
  reads back the invoices it created. No bank transactions, bills or reports.
- Invoices are created from a submitted report. Default terms are in Settings; the due date can be changed per invoice.
- "Paid on the spot" is a note in Booma only. The invoice shows Paid once the payment is reconciled in Xero.
