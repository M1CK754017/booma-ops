/*
 * Calendar links (update 61): each person's booked jobs as a private calendar their phone subscribes to
 * (iPhone Calendar, Google Calendar, Outlook). Read only – jobs are still changed in Booma.
 *
 *   /cal/<token>.ics       that person's own jobs (the HighLevel team member they're linked to)
 *   /cal/<token>-all.ics   every technician's jobs (admin and office only)
 *
 * Booked jobs only: planned visits and cancelled jobs are left out. A month back to three months ahead.
 * Staff-only site notes are never included. The link carries a long random token (users.calendar_token);
 * resetting it, or turning the user off, stops the old link working.
 */
import { brandText, currentBrand } from "../lib/brand.js";
import { HttpError, json, brisbaneToday } from "../lib/http.js";
import { scheduleRange } from "./schedule.js";
import { siteForJob } from "./sites.js";
import { linkStaff } from "./jobsheets.js";
import { addDays } from "./jobs.js";
import { publicOrigin } from "../lib/links.js";

const DAYS_BACK = 30, DAYS_AHEAD = 90, CHUNK = 44;   // the schedule reads at most ~6 weeks at a time
const CACHE_KEY = "calendar-cache/jobs.json", CACHE_MS = 10 * 60 * 1000;   // HighLevel is read at most every 10 minutes
const TOKEN_RE = /^[a-f0-9]{48}$/;

const newToken = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Brisbane has no daylight saving: local time = UTC + 10. */
const brisbaneMs = (date, time) => {
  const [y, m, d] = date.split("-").map(Number), [hh, mm] = String(time || "00:00").split(":").map(Number);
  return Date.UTC(y, m - 1, d, hh || 0, mm || 0) - 10 * 3600 * 1000;
};

/** Every booked job in the window, with what the calendar shows, from Booma's own records (no HighLevel contact lookups). */
async function loadJobs(env) {
  const today = brisbaneToday(), end = addDays(today, DAYS_AHEAD);
  const jobs = [], staff = [];
  for (let from = addDays(today, -DAYS_BACK); from <= end; from = addDays(from, CHUNK + 1)) {
    const to = addDays(from, CHUNK) < end ? addDays(from, CHUNK) : end;
    const sr = await scheduleRange(env, from, to);
    jobs.push(...sr.jobs.filter((j) => !j.cancelled && j.status !== "planned"));
    if (!staff.length) staff.push(...(sr.staff || []));
  }
  await linkStaff(env, staff).catch(() => {});
  const out = [];
  for (const j of jobs) {
    const c = j.contactId ? await env.DB.prepare("SELECT name, phone, address FROM customers WHERE ghl_contact_id = ?").bind(j.contactId).first() : null;
    const site = await siteForJob(env, j.id).catch(() => null);
    out.push({
      id: j.id, jobNumber: j.jobNumber || "", title: j.title, date: j.date, start: j.start, end: j.end, startMs: j.startMs,
      unconfirmed: j.status === "new", techId: j.technicianId, tech: j.technician, service: j.calendar || "",
      address: j.address || site?.address || c?.address || "", notes: j.notes || "",
      customer: c?.name || "", phone: c?.phone || "",
      siteName: site && !site.is_primary ? site.name : "",
      siteContact: site && site.contact_name ? [site.contact_name, site.contact_role].filter(Boolean).join(", ") : "",
      siteContactPhone: (site && site.contact_phone) || ""
    });
  }
  return out;
}

/** The jobs list, cached in R2 for 10 minutes. If HighLevel can't be reached, the last copy is used. */
export async function feedJobs(env, { fresh = false } = {}) {
  const obj = env.FILES ? await env.FILES.get(CACHE_KEY).catch(() => null) : null;
  const cached = obj ? await obj.arrayBuffer().then((b) => JSON.parse(new TextDecoder().decode(b))).catch(() => null) : null;
  if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.jobs;
  try {
    const jobs = await loadJobs(env);
    if (env.FILES) await env.FILES.put(CACHE_KEY, JSON.stringify({ at: Date.now(), jobs }), { httpMetadata: { contentType: "application/json" } }).catch(() => {});
    return jobs;
  } catch (err) {
    console.error("Calendar link: couldn't read the schedule", String(err?.message || err));
    if (cached) return cached.jobs;
    throw new HttpError(503, "The schedule couldn't be read just now. Your calendar will try again shortly.");
  }
}

// ----- iCalendar text (RFC 5545) -----
const icsText = (v) => String(v == null ? "" : v).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
/** Lines longer than 75 bytes are folded (continuation lines start with a space), never splitting a character. */
function fold(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts = []; let cur = "", size = 0, limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > limit) { parts.push(cur); cur = ""; size = 0; limit = 74; }
    cur += ch; size += n;
  }
  parts.push(cur);
  return parts.join("\r\n ");
}

export function buildIcs({ jobs, calName, everyone, base, now = Date.now() }) {
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Booma Pest Control//Booma Operations//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "X-WR-CALNAME:" + icsText(calName), "X-WR-TIMEZONE:Australia/Brisbane", "REFRESH-INTERVAL;VALUE=DURATION:PT15M", "X-PUBLISHED-TTL:PT15M"];
  for (const j of jobs) {
    const start = Number.isFinite(j.startMs) ? j.startMs : brisbaneMs(j.date, j.start);
    let end = j.end ? brisbaneMs(j.date, j.end) : 0;
    if (!(end > start)) end = start + 3600 * 1000;
    const first = String(j.tech || "").split(/\s+/)[0];
    const summary = (everyone ? (first || "Unassigned") + " · " : "") + [j.jobNumber, j.title].filter(Boolean).join(" · ") + (j.unconfirmed ? " (not confirmed)" : "");
    const link = `${base}/forms/#/schedule/day/${j.date}?job=${encodeURIComponent(j.id)}`;
    const desc = [
      j.customer && "Customer: " + j.customer, j.phone && "Phone: " + j.phone,
      j.siteName && "Site: " + j.siteName, j.siteContact && "Site contact: " + j.siteContact + (j.siteContactPhone ? " · " + j.siteContactPhone : ""),
      j.service && "Calendar: " + j.service, everyone && "Technician: " + (j.tech || "Unassigned"),
      j.unconfirmed && "Not confirmed yet.", j.notes && "Notes: " + j.notes,
      "Open in Booma: " + link
    ].filter(Boolean).join("\n");
    L.push("BEGIN:VEVENT", "UID:" + icsText(j.id) + "@booma-operations", "DTSTAMP:" + stamp(now), "DTSTART:" + stamp(start), "DTEND:" + stamp(end),
      "SUMMARY:" + icsText(summary), "STATUS:" + (j.unconfirmed ? "TENTATIVE" : "CONFIRMED"), "TRANSP:OPAQUE");
    if (j.address) L.push("LOCATION:" + icsText(j.address));
    L.push("DESCRIPTION:" + icsText(desc), "URL:" + link, "END:VEVENT");
  }
  L.push("END:VCALENDAR");
  return brandText("feed.ics", L.map(fold).join("\r\n") + "\r\n"); // update 65: the business's own app name
}

// ----- links -----
async function tokenFor(env, userId) {
  const u = await env.DB.prepare("SELECT calendar_token FROM users WHERE id = ?").bind(userId).first();
  if (u?.calendar_token) return u.calendar_token;
  const t = newToken();
  await env.DB.prepare("UPDATE users SET calendar_token = ? WHERE id = ? AND calendar_token IS NULL").bind(t, userId).run();
  return (await env.DB.prepare("SELECT calendar_token FROM users WHERE id = ?").bind(userId).first()).calendar_token;
}

async function linkInfo(env, url, user) {
  const me = await env.DB.prepare("SELECT ghl_user_id, role FROM users WHERE id = ?").bind(user.id).first();
  const token = await tokenFor(env, user.id), base = publicOrigin(env, url.origin);
  const mk = (file) => ({ url: `${base}/cal/${file}`, webcal: `${base.replace(/^https?:/, "webcal:")}/cal/${file}` });
  const manager = ["admin", "office"].includes(me?.role || user.role);
  return { success: true, linked: Boolean(me?.ghl_user_id), own: mk(token + ".ics"), everyone: manager ? mk(token + "-all.ics") : null,
    daysBack: DAYS_BACK, daysAhead: DAYS_AHEAD };
}

export function registerPublicCalendarRoutes(router) {
  // Phone calendars fetch this on their own (they can't sign in), so the long random token is the key.
  router.get("/cal/:file", async ({ env, url, params }) => {
    const m = /^([a-f0-9]+)(-all)?\.ics$/.exec(params.file || "");
    if (!m || !TOKEN_RE.test(m[1])) throw new HttpError(404, "This calendar link isn't valid.");
    const u = await env.DB.prepare("SELECT id, name, role, active, ghl_user_id FROM users WHERE calendar_token = ?").bind(m[1]).first();
    if (!u || !u.active) throw new HttpError(404, "This calendar link has been turned off. Get a new link in Booma Operations › More › My calendar link.");
    const everyone = Boolean(m[2]);
    if (everyone && !["admin", "office"].includes(u.role)) throw new HttpError(404, "This calendar link isn't valid.");
    const all = await feedJobs(env);
    const jobs = everyone ? all : u.ghl_user_id ? all.filter((j) => j.techId === u.ghl_user_id) : [];
    const first = String(u.name || "").split(/\s+/)[0];
    const body = buildIcs({ jobs, everyone, base: publicOrigin(env, url.origin), calName: everyone ? currentBrand().shortName + " – all jobs" : `${currentBrand().shortName} – ${first ? first + "'s" : "my"} jobs` });
    return new Response(body, { headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `inline; filename="booma-jobs.ics"`,
      "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" } });
  });
}

export function registerCalendarRoutes(router) {
  router.get("/api/calendar-link", async ({ env, url, user }) => json(await linkInfo(env, url, user)));
  // A new link: the old one stops working straight away (each phone has to subscribe again).
  router.post("/api/calendar-link/reset", async ({ env, url, user }) => {
    await env.DB.prepare("UPDATE users SET calendar_token = ? WHERE id = ?").bind(newToken(), user.id).run();
    return json(await linkInfo(env, url, user));
  });
}
