# Setting up a new business (update 69)

How to give another pest business its own copy of the app, connected to its own HighLevel sub-account.
Each business gets a **separate copy**: its own Worker, database and file store. Nothing is shared with Booma.

## Before the first customer (once)

1. **Make the HighLevel snapshot** from Booma's sub-account: Agency View › Account Snapshots › Create New Snapshot,
   name it (e.g. "Pest Ops starter"), choose Booma's sub-account, then pick the assets.
   - Include what the app relies on: the **Quotes pipeline** and its stages (the app finds "Booked - Job Confirmed" and
     "Job Completed" by name), the **calendars** for jobs and inspections, **custom fields**, and the **tags** the app uses
     (`review-request-ready`, `service-completed-12-month-nurture`, `booma-accounts`, `booma-staff`, `booma-report-copy`).
   - Leave out, or tidy first: anything with Booma's name, logo, phone or website in it (emails, SMS, funnels, forms),
     and the old workflow that sent the HighLevel pre-service advice form (the app sends it now).
   - Snapshots copy settings only – not contacts, conversations or messages.
2. Check HighLevel's terms allow you to resell sub-accounts bundled with your own software, and the rules for each
   business's Australian SMS sender name/number.
3. Get your own advice on the customer agreement, liability and which company sells this.

## For each new business

1. **HighLevel:** Agency View › Account Snapshots › the snapshot › **Create New Account (+)**, fill in the business's
   details, Add Sub-Account. In the new sub-account: Settings › Private Integrations › Create, tick the scopes (contacts,
   calendars and appointments, conversations and messages, opportunities, users, tags), copy the token and note the
   Location ID (Settings › Business Profile). Add the business's staff as users in the sub-account.
2. **Make the app copy** – in `C:\BPCProjects\booma-ops` (signed in to Cloudflare: `npx wrangler login`):

   ```
   node scripts/new-copy.mjs --slug coastal --business "Coastal Termite Co" --email owner@coastal.com.au --name "Sam Owner" --dry-run
   node scripts/new-copy.mjs --slug coastal --business "Coastal Termite Co" --email owner@coastal.com.au --name "Sam Owner"
   ```

   The first line only shows what will happen. The second creates `pest-ops-coastal` (Worker, database, file store),
   sets up the database, deploys, gives it its own SESSION_SECRET and prints the address and the owner's first password.
   Optional: `--prefix CTC` (number prefix; default the initials), `--short "Coastal"` (name under the phone icon).
   Keep `copies\coastal\wrangler.toml` – it's how this copy is updated later.
3. **Give the owner** the address, their email and the first password – by phone or in person, not in one email.
4. **They sign in** (two-step sign-in is set up on first sign-in). Home shows "Setup steps left"; the checklist (`#/setup`)
   takes them through: business details and logo; Integrations (paste the HighLevel token and Location ID, Check connection;
   Xero, Stripe and Square if they use them); **their own terms and conditions** (pre-inspection agreement, inspection report,
   pest report, both certificates – these start blank and print "not set up yet" until entered, and agreements can't be sent
   before then); reading the starter wording (pre-service advice, message templates, active termite wording – these start
   as Booma's with the business's own name, phone and website); products, prices and lists; their team. Then Finish setup.

## Updating every copy

After installing an update for Booma (`npm run db:migrate`, `npm run deploy`), for each copy:

```
npx wrangler d1 migrations apply pest-ops-coastal --remote --config copies/coastal/wrangler.toml
npx wrangler deploy --config copies/coastal/wrangler.toml
```

## What a new copy starts with

| | Booma's copy | A new business's copy |
|---|---|---|
| Name, colours, number prefix | Booma's | Theirs (name and prefix from the script; the rest in Settings › Business & branding) |
| Logo and app icon | Booma's emblem | Their name as a text logo and a neutral icon until they upload their own |
| Terms and conditions (agreement, inspection report, pest report, certificates) | Booma's | Blank – they enter their own |
| Pre-service advice, active termite wording, message templates, reminders | Booma's | Booma's wording with their name, phone and website |
| Products, lists, saved comments, termite observations | Starter lists | The same starter lists (no prices) |
| Price list, customers, jobs, reports | Booma's own | Empty |
| HighLevel, Xero, Stripe, Square | Set in Cloudflare | Entered in Settings › Business › Integrations |
