/*
 * Booma Operations Dashboard — Worker entry point.
 *
 *   public:    /login, /logout, /r/<code> (reports), /q/<code> (quotes), /p/<code> (pay now), /a/<code> (agreements), /s/<code> (pre-service advice), /v/<code> (planned visit: does the date suit?), /cal/<token>.ics (calendar links), /stripe/webhook, /sq/return (Square app)
 *   logged in: new routes (src/routes/forms.js), existing routes (src/routes/legacy.js),
 *              then static files in /public (dashboard UI at /, forms app at /forms/)
 */

import { registerInboxRoutes } from "./routes/inbox.js";
import { inboxCron } from "./lib/inbox.js";
import { Router, HttpError, json, html } from "./lib/http.js";
import { getSessionUser, handleLogin, handleLogout, loginPageHtml, twoFactorPage, handleTwoFactor } from "./lib/auth.js";
import { registerFormRoutes, registerPublicFormRoutes } from "./routes/forms.js";
import { registerInvoiceRoutes, checkXeroPayments } from "./routes/invoices.js";
import { registerScheduleRoutes } from "./routes/schedule.js";
import { registerHomeRoutes } from "./routes/home.js";
import { registerQuoteRoutes, registerPublicQuoteRoutes } from "./routes/quotes.js";
import { registerCustomerRoutes } from "./routes/customers.js";
import { registerBillingRoutes } from "./routes/billing.js";
import { registerUserRoutes } from "./routes/users.js";
import { registerJobRoutes } from "./routes/jobs.js";
import { registerContactRoutes } from "./routes/contact.js";
import { registerArchiveRoutes } from "./routes/archive.js";
import { registerPaymentRoutes, registerPublicPaymentRoutes } from "./routes/payments.js";
import { registerSquareRoutes, registerPublicSquareRoutes } from "./routes/square.js";
import { registerJobSheetRoutes, registerPublicJobSheetRoutes, sendEveningSheets } from "./routes/jobsheets.js";
import { registerConditionRoutes } from "./routes/conditions.js";
import { registerCompanyRoutes } from "./routes/companies.js";
import { registerSiteRoutes } from "./routes/sites.js";
import { registerAgreementRoutes, registerPublicAgreementRoutes, sendAgreementReminders } from "./routes/agreements.js";
import { registerAdviceRoutes, registerPublicAdviceRoutes } from "./routes/advice.js";
import { registerConversationRoutes } from "./routes/conversations.js";
import { registerPlannedRoutes, registerPublicPlannedRoutes } from "./routes/planned.js";
import { registerReminderRoutes, runReminders } from "./routes/reminders.js";
import { registerAllocateRoutes } from "./routes/allocate.js";
import { registerDashboardRoutes } from "./routes/dashboard.js";
import { registerAgentRoutes } from "./routes/agents.js"; // update 117
import { checkSendStatuses } from "./lib/invoicetrack.js"; // update 118
import { registerSignatureRoutes, registerPublicSignatureRoutes } from "./routes/signature.js";
import { registerPlanRoutes, registerPublicPlanRoutes } from "./routes/plans.js";
import { registerCertificateRoutes } from "./routes/certificate.js";
import { registerProgramRoutes } from "./routes/programs.js";
import { registerTermiteJobRoutes } from "./routes/termitejobs.js";
import { registerForm43Routes, registerPublicForm43Routes } from "./routes/form43.js";
import { registerCalendarRoutes, registerPublicCalendarRoutes } from "./routes/calendarfeed.js";
import { registerMessageTemplateRoutes } from "./routes/messagetemplates.js";
import { withIntegrations, registerIntegrationRoutes } from "./lib/integrations.js";
import { registerSetupRoutes } from "./routes/setup.js";
import { registerWorkdayRoutes } from "./routes/workday.js";
import { registerSopRoutes } from "./routes/sops.js";
import { registerBackupRoutes } from "./routes/backups.js";
import { registerSocialRoutes, socialMediaPublic, socialCron, socialResearchCron } from "./routes/social.js";
import { registerHrRoutes, hrDaily } from "./routes/hr.js";
import { registerHr2Routes } from "./routes/hr2.js";
import { registerPayrollRoutes } from "./routes/payroll.js";
import { registerGeoRoutes } from "./routes/geo.js";
import { registerThirdPartyRoutes } from "./routes/thirdparty.js";
import { registerAlertRoutes, draftAlerts } from "./routes/alerts.js";
import { registerHazchemRoutes } from "./routes/hazchem.js";
import { registerIncidentRoutes } from "./routes/incidents.js";
import { registerNurtureRoutes, reviewCron } from "./routes/nurture.js";
import { registerUpcomingRoutes } from "./routes/upcoming.js"; // update 125
import { registerWorkOrderRoutes } from "./routes/workorders.js"; // update 126
import { registerReviewRoutes, registerPublicReviewRoutes } from "./routes/reviews.js"; // update 115
import { registerCustomerReportRoutes, customerSyncCron } from "./routes/custreport.js"; // update 116
import { registerRoutePlanRoutes } from "./routes/routeplan.js";
import { registerCheckRoutes, registerPublicCheckRoutes, monthlyChecks } from "./routes/checks.js";
import { registerItemRoutes } from "./routes/items.js";
import { registerRevenueRoutes } from "./routes/revenue.js";
import { registerLeadRoutes } from "./routes/leads.js";
import { registerReportSendRoutes } from "./routes/reportsend.js";
import { registerActivityRoutes } from "./routes/activity.js";
import { registerComposeRoutes, registerPublicComposeRoutes } from "./routes/compose.js";
import { registerCompanyBillingRoutes } from "./routes/companybilling.js";
import { runBackup, backupDue } from "./lib/backup.js";
import { loadBrand, registerBrandRoutes, brandText, manifestJson, brandIcon, brandLogo, brandResponse } from "./lib/brand.js";
import { getTemplate } from "./forms/engine.js";
import { requestContext } from "./lib/requestContext.js";
import { handleLegacyApi } from "./routes/legacy.js";
import { isDemo, demoEnv, useDemoFetch, registerDemoRoutes, registerPublicDemoRoutes } from "./demo/index.js"; // update 124

const publicRouter = new Router();
registerPublicFormRoutes(publicRouter);
registerPublicForm43Routes(publicRouter);
registerPublicQuoteRoutes(publicRouter);
registerPublicAgreementRoutes(publicRouter);
registerPublicAdviceRoutes(publicRouter);
registerPublicPlannedRoutes(publicRouter);
registerPublicCheckRoutes(publicRouter);   // update 104: /sa/<secret> – subcontractors set their available days
registerPublicPaymentRoutes(publicRouter);
registerPublicSquareRoutes(publicRouter);
registerPublicJobSheetRoutes(publicRouter);
registerPublicDemoRoutes(publicRouter);   // update 124: pretend payment / invoice pages (demo copy only)
registerPublicCalendarRoutes(publicRouter);   // update 61: /cal/<token>.ics for phone calendars
publicRouter.get("/sm/:token/:name", ({ request, env }) => socialMediaPublic(request, env)); // update 80: signed post files for HighLevel

const appRouter = new Router();
registerFormRoutes(appRouter);
registerDemoRoutes(appRouter); // update 124
registerInvoiceRoutes(appRouter);
registerScheduleRoutes(appRouter);
registerHomeRoutes(appRouter);
registerQuoteRoutes(appRouter);
registerCustomerRoutes(appRouter);
registerBillingRoutes(appRouter);
registerUserRoutes(appRouter);
registerJobRoutes(appRouter);
registerContactRoutes(appRouter);
registerArchiveRoutes(appRouter);
registerPaymentRoutes(appRouter);
registerSquareRoutes(appRouter);
registerJobSheetRoutes(appRouter);
registerConditionRoutes(appRouter);
registerCompanyRoutes(appRouter);
registerSiteRoutes(appRouter);
registerAgreementRoutes(appRouter);
registerAdviceRoutes(appRouter);
registerConversationRoutes(appRouter);
registerPlannedRoutes(appRouter);
registerReminderRoutes(appRouter);
registerAllocateRoutes(appRouter);
registerDashboardRoutes(appRouter);
registerAgentRoutes(appRouter); // update 117: AI team, Barry, Finance (read-only)
registerSignatureRoutes(appRouter);
registerPublicSignatureRoutes(publicRouter);
registerPublicComposeRoutes(publicRouter);  // update 109: /e/img/<name> – pictures in customer emails
registerPlanRoutes(appRouter);
registerCertificateRoutes(appRouter, { templateFor: (setting) => getTemplate({ certificate: "termite-installation-certificate", activetermite: "active-termite-service-report", newconstruction: "termite-preconstruction-certificate", inspection: "termite-inspection-report", pestservice: "pest-service-report" }[setting] || "") });
registerProgramRoutes(appRouter);
registerTermiteJobRoutes(appRouter);
registerForm43Routes(appRouter);
registerMessageTemplateRoutes(appRouter);   // update 63: Settings › Message templates
registerBrandRoutes(appRouter);             // update 65: Settings › Business & branding
registerIntegrationRoutes(appRouter);       // update 68: Settings › Integrations
registerSetupRoutes(appRouter);             // update 69: first-run setup
registerWorkdayRoutes(appRouter);           // update 70: work day, vehicles, timesheets, logbook
registerSopRoutes(appRouter);               // update 78: SOPs read and signed by the team
registerBackupRoutes(appRouter);            // update 79: nightly backups
registerSocialRoutes(appRouter);            // update 80: social posts from job photos/videos
registerHrRoutes(appRouter);                // update 82: HR – staff files, licences, subcontractors
registerHr2Routes(appRouter);               // update 83: training, toolbox talks, leave, reviews and warnings
registerPayrollRoutes(appRouter);           // update 84: payroll in Booma → Xero Payroll (and approved leave → Xero)
registerThirdPartyRoutes(appRouter);       // update 97: third party reports (recipients, links, quote, AI write-up)
registerAlertRoutes(appRouter);            // update 99: More tiles numbers
registerHazchemRoutes(appRouter);          // update 100: hazardous chemicals register (SDS + labels)
registerIncidentRoutes(appRouter);         // update 101: incident and near-miss reports
registerWorkOrderRoutes(appRouter);        // update 126: job sheets from a company
registerUpcomingRoutes(appRouter);         // update 125: what's coming up for a customer
registerNurtureRoutes(appRouter);          // update 102: customer nurture (reviews, lapsed customers)
registerRoutePlanRoutes(appRouter);        // update 103: best order for the day
registerCheckRoutes(appRouter);            // update 104: subcontractor availability link (staff side)
registerItemRoutes(appRouter);             // update 105: Price list ↔ Xero items, item links
registerRevenueRoutes(appRouter);          // update 119: revenue account on every line, revenue by account
registerLeadRoutes(appRouter);             // update 119: lead sources, ad spend, lead sources report
registerReportSendRoutes(appRouter);       // update 119: "No need to send" reports, company set after submitting
registerActivityRoutes(appRouter);         // update 108: activity timeline on the home page
registerComposeRoutes(appRouter);          // update 109: message previews and pictures in emails
registerCompanyBillingRoutes(appRouter);   // update 110: company work, several jobs on one invoice, No invoice needed
registerInboxRoutes(appRouter);             // update 122: Inbox agent (watch only)
registerCustomerReportRoutes(appRouter);    // update 116: Customers › Report
registerReviewRoutes(appRouter);            // update 115: who left a review (HighLevel webhook, Home, buttons)
registerPublicReviewRoutes(publicRouter);   // update 115: /hooks/review/<key>
registerGeoRoutes(appRouter);               // update 88: service map, routes and "who's nearby"
registerCalendarRoutes(appRouter);
registerPublicPlanRoutes(publicRouter);

function errorResponse(err, url) {
  // A missing table/column means the code is newer than the database.
  if (!(err instanceof HttpError) && /no such table|no such column|D1_TYPE_ERROR/i.test(String(err?.message))) {
    console.error("Database out of date", url.pathname, err);
    err = new HttpError(500, "The database may need updating. On your computer, in the booma-ops folder, run: npm run db:migrate");
  }
  const status = err instanceof HttpError ? err.status : 500;
  if (!(err instanceof HttpError)) console.error("Unhandled error", url.pathname, err);
  const message = err instanceof HttpError ? err.message : "Something went wrong. Please try again.";
  if (url.pathname.startsWith("/api/")) {
    return json({ success: false, error: message, ...(err?.details ? { details: err.details } : {}) }, status);
  }
  return html(`<p style="font-family:Arial;padding:24px">${message.replace(/</g, "&lt;")}</p>`, status);
}

// Update 66: old (classic dashboard) API routes the app still uses; every other one is retired.
const LEGACY_KEPT = ["/api/customers/search", "/api/address-search", "/api/weather"];

export default {
  // Cron trigger. Update 48: runs every hour (wrangler.toml: crons = ["0 * * * *"]) for reminders; the 6pm Brisbane
  // run (08:00 UTC) also emails tomorrow's job sheets and agreement reminders. Still works with the old daily ["0 8 * * *"].
  async scheduled(event, env, ctx) {
    await loadBrand(env); // update 65: business name, prefix and colours for everything sent from this run
    env = await withIntegrations(env); // update 68: keys saved in Settings › Integrations
    if (isDemo(env)) { env = demoEnv(env); useDemoFetch(env); } // update 124
    // Update 122: the Inbox agent has its own 5-minute schedule ("*/5 * * * *"); that run does nothing else.
    if (event?.cron === "*/5 * * * *") {
      ctx.waitUntil(inboxCron(env, new Date(event?.scheduledTime || Date.now())).then((r) => r.ran && (r.newEmails || r.mailboxes.some((m) => m.error)) && console.log("Inbox", JSON.stringify(r))).catch((err) => console.error("Inbox failed", err)));
      return;
    }
    // Update 79: 2am Brisbane – copy the database to R2 (before anything that needs the app's address).
    if (await backupDue(env, new Date(event?.scheduledTime || Date.now()))) ctx.waitUntil(runBackup(env, { now: new Date(event?.scheduledTime || Date.now()) }).then((r) => console.log("Backup", JSON.stringify(r))).catch((err) => console.error("Backup failed", err)));
    // Update 81: Monday 5am Brisbane – weekly trend, competitor and search research for social posts.
    // Update 82: 7am Brisbane – HR reminders (licences expiring, probation, casual statement at 12 months, fixed term ending) as To do tasks.
    ctx.waitUntil(hrDaily(env, new Date(event?.scheduledTime || Date.now())).then((r) => r.ran && console.log("HR", JSON.stringify(r))).catch((err) => console.error("HR reminders failed", err)));
    // Update 102: every hour 9am–7pm – review request texts, when Booma sends them (Settings › Customer nurture).
    ctx.waitUntil(reviewCron(env, new Date(event?.scheduledTime || Date.now())).then((r) => r.ran && console.log("Review requests", JSON.stringify(r))).catch((err) => console.error("Review requests failed", err)));
    // Update 104: 1st of the month from 7am – a vehicle & storage check task for each vehicle not checked in 30 days.
    ctx.waitUntil(monthlyChecks(env, new Date(event?.scheduledTime || Date.now())).then((r) => r.ran && console.log("Monthly checks", JSON.stringify(r))).catch((err) => console.error("Monthly checks failed", err)));
    // Update 116: 3am Brisbane – copy customer types, tags and new contacts from HighLevel for the Customers report.
    ctx.waitUntil(customerSyncCron(env, new Date(event?.scheduledTime || Date.now())).then((r) => r.ran && console.log("Customer sync", JSON.stringify(r))).catch((err) => console.error("Customer sync failed", err)));
    // Update 99: every hour – reports still in draft 24 hours after they were started become To do tasks (closed when submitted).
    ctx.waitUntil(draftAlerts(env, new Date(event?.scheduledTime || Date.now())).then((r) => (r.made || r.closed) && console.log("Draft alerts", JSON.stringify(r))).catch((err) => console.error("Draft alerts failed", err)));
    ctx.waitUntil(socialResearchCron(env, new Date(event?.scheduledTime || Date.now())).then((r) => r.ran && console.log("Social research", JSON.stringify(r))).catch((err) => console.error("Social research failed", err)));
    // Update 118: every hour – ask HighLevel whether recent invoice texts and emails were delivered.
    ctx.waitUntil(checkSendStatuses(env, { limit: 40 }).then((r) => r.changed && console.log("Invoice message status", JSON.stringify(r))).catch((err) => console.error("Invoice message status failed", err)));
    const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'app_origin'").first().catch(() => null);
    const origin = env.PUBLIC_BASE_URL || row?.value;
    if (!origin) { console.error("Job sheets: no app address known yet (sign in once, or set PUBLIC_BASE_URL)."); return; }
    // Update 73: every run (hourly), pick up invoices paid in Xero – e.g. bank transfers matched there – so Booma shows them as paid.
    // Update 80: check new social photos/videos and ask HighLevel how scheduled posts went.
    ctx.waitUntil(socialCron(env).then((r) => console.log("Social", JSON.stringify(r))).catch((err) => console.error("Social failed", err)));
    ctx.waitUntil(checkXeroPayments(env).then((r) => console.log("Xero payment check", JSON.stringify(r))).catch((err) => console.error("Xero payment check failed", err)));
    ctx.waitUntil(runReminders(Object.create(env, { REQUEST_ORIGIN: { value: origin } }), origin).then((r) => console.log("Reminders", JSON.stringify(r))).catch((err) => console.error("Reminders failed", err)));
    if (new Date(event?.scheduledTime || Date.now()).getUTCHours() !== 8) return;
    ctx.waitUntil(sendEveningSheets(Object.create(env, { REQUEST_ORIGIN: { value: origin } }), origin).then((r) => console.log("Job sheets", JSON.stringify(r))).catch((err) => console.error("Job sheets failed", err)));
    // Same 6pm run: remind customers who haven't signed the agreement for tomorrow's inspection (update 42).
    ctx.waitUntil(sendAgreementReminders(Object.create(env, { REQUEST_ORIGIN: { value: origin } }), origin).then((r) => console.log("Agreement reminders", JSON.stringify(r))).catch((err) => console.error("Agreement reminders failed", err)));
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    env = Object.create(env, { REQUEST_ORIGIN: { value: url.origin } }); // this request's address, for links in receipts
    const waitUntil = (p) => ctx.waitUntil(p);

    try {
      if (!env.DB) {
        return new Response("Database binding (DB) is missing. Check wrangler.toml and redeploy.", { status: 500 });
      }
      const brand = await loadBrand(env); // update 65: this business's name, colours, logo and number prefix
      // Update 68: keys saved in Settings › Integrations are laid over the Cloudflare ones (the screen still sees which is which).
      { const base = env; env = Object.create(await withIntegrations(env), { __baseEnv: { value: base } }); }
      // Update 124: the demo copy – pretend HighLevel/Xero/Stripe, nothing sent anywhere.
      if (isDemo(env)) { env = demoEnv(env); useDemoFetch(env); }

      // ----- Public -----
      if (url.pathname === "/login") {
        if (request.method === "POST") {
          // Remember the app's address for the 6pm job sheet emails (they run without a web request).
          waitUntil(env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('app_origin', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(url.origin).run().catch(() => {}));
          return await handleLogin(request, env);
        }
        return html(loginPageHtml("", "", url.searchParams.get("next") || ""));
      }
      if (url.pathname === "/login/2fa") return request.method === "POST" ? await handleTwoFactor(request, env) : await twoFactorPage(request, env);
      if (url.pathname === "/logout") return await handleLogout(request, env);

      const publicMatch = publicRouter.match(request.method, url.pathname);
      if (publicMatch) {
        return await brandResponse(await publicMatch.handler({ request, env, url, params: publicMatch.params, waitUntil }));
      }

      // App icons and the web app manifest load without signing in (phones fetch them on their own) – update 59 (512 added in update 60).
      // Update 65: the uploaded app icon (Settings › Business & branding) is served for every icon address, and the manifest
      // carries the business's app name and colour.
      if (request.method === "GET" && ["/apple-touch-icon.png", "/apple-touch-icon-precomposed.png", "/icon-192.png", "/icon-512.png", "/favicon-32.png", "/favicon.ico", "/forms/manifest.webmanifest"].includes(url.pathname)) {
        if (url.pathname.endsWith(".webmanifest")) {
          return new Response(manifestJson(brand), { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=3600" } });
        }
        const own = await brandIcon(env);
        if (own) return new Response(own, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=3600" } });
        const path = url.pathname === "/favicon.ico" ? "/favicon-32.png" : url.pathname === "/apple-touch-icon-precomposed.png" ? "/apple-touch-icon.png" : url.pathname;
        // Update 69: a new business without its own icon yet gets the neutral one, not Booma's emblem.
        const asset = await env.ASSETS.fetch(new Request(url.origin + (brand.pack === "generic" ? "/generic" : "") + path));
        const headers = new Headers(asset.headers);
        headers.set("Cache-Control", "public, max-age=86400");
        return new Response(asset.body, { status: asset.status, headers });
      }

      // ----- Login gate -----
      let user = await getSessionUser(request, env);
      // Update 70: "View as" – an admin sees (and can act in) the app as another user, without signing in as them.
      // The app sends X-View-As; everything then runs as that user, with the admin kept in user.realUser for the records.
      if (user && user.role === "admin") {
        const viewAs = request.headers.get("X-View-As");
        if (viewAs && viewAs !== user.id) {
          const t = await env.DB.prepare("SELECT id, email, name, phone, role, licence_numbers FROM users WHERE id = ? AND active = 1").bind(viewAs).first();
          if (!t) return json({ success: false, error: "That user can't be viewed (turned off or not found).", viewAsGone: true }, 409);
          user = { ...t, viewAs: true, realUser: { id: user.id, name: user.name, role: user.role } };
        }
      }
      if (!user) {
        if (url.pathname.startsWith("/api/")) return json({ success: false, error: "Not authenticated." }, 401);
        if (request.method !== "GET") return new Response("Not authenticated.", { status: 401 });
        const next = url.pathname + url.search;
        return html(loginPageHtml("", "", next === "/" ? "" : next));
      }

      // ----- New routes -----
      const match = appRouter.match(request.method, url.pathname);
      if (match) {
        // update 50: remember who is signed in, so emails sent during this request carry their signature
        return await brandResponse(await requestContext.run({ user }, () => match.handler({ request, env, url, params: match.params, user, waitUntil })));
      }

      // ----- Existing routes (moved unchanged) -----
      // Update 66: the classic dashboard is retired. Only the three old routes the app still uses stay open.
      if (url.pathname.startsWith("/api/") && !LEGACY_KEPT.includes(url.pathname)) return json({ success: false, error: "Not found." }, 404);
      if (url.pathname.startsWith("/api/")) {
        const legacy = await requestContext.run({ user }, () => handleLegacyApi(request, env, url));
        return legacy || json({ success: false, error: "Not found." }, 404);
      }

      // The home address opens the Booma Operations app (update 44). Update 66: the classic dashboard is retired, so
      // "/", "/?classic=1" and "/index.html" all open the app.
      if ((url.pathname === "/" || url.pathname === "/index.html") && request.method === "GET") {
        return new Response(null, { status: 302, headers: { Location: "/forms/" } });
      }

      // Update 65: the uploaded logo replaces public/brand/logo.png.
      if (request.method === "GET" && url.pathname === "/brand/logo.png") {
        const logo = await brandLogo(env, url.origin);
        if (!logo) return new Response("Not found", { status: 404 });
        return new Response(logo.body, { headers: { "Content-Type": logo.type, "Cache-Control": "private, no-cache" } });
      }

      // ----- Static files: dashboard UI (/) and forms app (/forms/) -----
      const asset = await env.ASSETS.fetch(request);
      const headers = new Headers(asset.headers);
      headers.set("Cache-Control", "no-store");
      headers.set("X-Frame-Options", "DENY");
      // Update 65: the app page, script and stylesheet carry this business's name and colour.
      const branded = { "/forms/": "/forms/index.html", "/forms/index.html": "/forms/index.html", "/forms/app.js": "/forms/app.js", "/forms/app.css": "/forms/app.css" }[url.pathname];
      if (branded && asset.ok && request.method === "GET") {
        const text = brandText(branded, await asset.text(), brand);
        headers.delete("Content-Length"); headers.delete("ETag");
        return new Response(text, { status: asset.status, headers });
      }
      return new Response(asset.body, { status: asset.status, headers });
    } catch (err) {
      return errorResponse(err, url);
    }
  }
};
