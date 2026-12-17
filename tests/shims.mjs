// Test shims: D1 (node:sqlite), R2 (memory), ASSETS (public dir), stubbed outbound fetch.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const ROOT = process.env.BOOMA_ROOT || new URL("..", import.meta.url).pathname.replace(/\/$/, "");

export function makeD1() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(join(ROOT, "migrations")).sort()) db.exec(readFileSync(join(ROOT, "migrations", f), "utf8"));
  class Stmt {
    constructor(sql, args = []) { this.sql = sql; this.args = args; }
    bind(...a) { return new Stmt(this.sql, a.map((v) => (v === undefined ? null : v))); }
    first() { const r = db.prepare(this.sql).get(...this.args); return Promise.resolve(r ? { ...r } : null); }
    all() { return Promise.resolve({ results: db.prepare(this.sql).all(...this.args).map((r) => ({ ...r })) }); }
    run() { const r = db.prepare(this.sql).run(...this.args); return Promise.resolve({ success: true, meta: r }); }
    _runSync() { return db.prepare(this.sql).run(...this.args); }
  }
  return {
    raw: db,
    prepare: (sql) => new Stmt(sql),
    async batch(stmts) {
      db.exec("BEGIN");
      try { const out = stmts.map((s) => s._runSync()); db.exec("COMMIT"); return out; }
      catch (e) { db.exec("ROLLBACK"); throw e; }
    }
  };
}

export function makeR2() {
  const m = new Map();
  return {
    store: m,
    async put(key, data, opts) {
      const buf = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(await new Response(data).arrayBuffer());
      m.set(key, { buf, opts, uploaded: new Date() });
    },
    // update 79: listing (backups)
    async list({ prefix = "", limit = 1000 } = {}) {
      const objects = [...m.entries()].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b)).slice(0, limit)
        .map(([key, v]) => ({ key, size: v.buf.length, uploaded: v.uploaded || new Date() }));
      return { objects, truncated: false };
    },
    async get(key) {
      const v = m.get(key);
      if (!v) return null;
      return { size: v.buf.length, body: new Response(v.buf).body, arrayBuffer: async () => v.buf.buffer.slice(v.buf.byteOffset, v.buf.byteOffset + v.buf.byteLength) };
    },
    async delete(keys) { [].concat(keys).forEach((k) => m.delete(k)); }
  };
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml" };
export function makeAssets() {
  return {
    async fetch(req) {
      let p = new URL(req.url).pathname;
      if (p.endsWith("/")) p += "index.html";
      const file = join(ROOT, "public", p);
      if (!file.startsWith(join(ROOT, "public")) || !existsSync(file) || statSync(file).isDirectory()) return new Response("Not found", { status: 404 });
      return new Response(readFileSync(file), { headers: { "Content-Type": TYPES[extname(file)] || "application/octet-stream" } });
    }
  };
}

export const outbound = [];
const bris = (offsetDays, hm) => new Date(Date.now() + 36e6 + offsetDays * 864e5).toISOString().slice(0, 10) + "T" + hm + ":00+10:00";
export const ghlState = { social: { accounts: [{ id: "acc_fb", name: "Booma Pest Control", platform: "facebook" }, { id: "acc_ig", name: "boomapests", platform: "instagram" }, { id: "acc_tt", name: "@boomapests", platform: "tiktok" }, { id: "acc_yt", name: "Booma", platform: "youtube" }, { id: "acc_gbp", name: "Booma Pest Control", platform: "google" }], posts: [], deleted: [], status: {}, postFail: "", accountsFail: false }, oppsFail: false, opps: [], tagsAdded: [], contactUpdates: [], calendarsFail: false, usersFail: false, tagsFail: false, dupeReject: false, created: [], events: [
  { id: "e1", calendarId: "cal_a", title: "General pest – Jasmin Spletter", startTime: bris(0, "08:00"), endTime: bris(0, "09:00"), appointmentStatus: "confirmed", assignedUserId: "u_mj", contactId: "c_jasmin", address: "259 Brighton Road, Sandgate QLD 4017", notes: "Dog in yard" },
  { id: "e2", calendarId: "cal_a", title: "Cockroach treatment – K. Patel", startTime: bris(0, "10:30"), endTime: bris(0, "11:30"), appointmentStatus: "confirmed", assignedUserId: "u_sam", contactId: "c2", address: "12 Board St, Deagon QLD 4017" },
  { id: "e3", calendarId: "cal_b", title: "Termite inspection – L. Brown", startTime: bris(0, "13:00"), endTime: bris(0, "15:00"), appoinmentStatus: "confirmed", assignedUserId: "u_mj", contactId: "c3", address: "4 Rainbow St, Sandgate QLD 4017" },
  { id: "e4", calendarId: "cal_a", title: "Rodent baiting – Shorncliffe Cafe", startTime: bris(1, "07:30"), endTime: bris(1, "08:30"), appointmentStatus: "confirmed", assignedUserId: "u_sam", contactId: "c4", address: "1 Pier Ave, Shorncliffe" },
  { id: "e5", calendarId: "cal_a", title: "Ant treatment – D. Wong", startTime: bris(2, "09:00"), endTime: bris(2, "10:00"), appointmentStatus: "cancelled", assignedUserId: "u_mj", contactId: "c5" },
  { id: "e6", calendarId: "cal_b", title: "Termite inspection – R. Singh", startTime: bris(3, "11:00"), endTime: bris(3, "13:00"), appointmentStatus: "new", contactId: "c6", address: "88 Lascelles St, Brighton" },
  { id: "e7", calendarId: "cal_a", title: "General pest – M. O'Brien", startTime: bris(9, "14:00"), endTime: bris(9, "15:00"), appointmentStatus: "confirmed", assignedUserId: "u_sam", contactId: "c7" }
] };
// Like Xero: an invoice's contact is the one with that ContactID, else an existing contact with exactly that name, else a new one.
function xeroContactFor(c) {
  let found = c.ContactID ? xeroState.contacts.find((x) => x.ContactID === c.ContactID) : xeroState.contacts.find((x) => x.Name === c.Name);
  if (!found && c.ContactID) { found = { ContactID: c.ContactID, Name: c.Name || "(existing contact)" }; xeroState.contacts.push(found); }
  if (!found) { found = { ContactID: "xcontact-" + (xeroState.contacts.length + 1), Name: c.Name }; xeroState.contacts.push(found); }
  return { ...found };
}
export const xeroState = { n: 0, refresh: null, tokenCalls: [], invoices: [], failNext: false, payments: [], paymentFails: false, contacts: [],
  payroll: { calls: [], employees: [], timesheets: [], payruns: [], leave: [], funds: [], fail: null, calendarStart: "2026-01-05" } }; // update 84
export const stripeState = { sessions: [], expired: [], keys: [] };
export const squareState = { payments: [], tokens: [], listCalls: 0 };
const realFetch = globalThis.fetch;
export function stubFetch() {
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    const body = init.body ? (() => { try { return JSON.parse(init.body); } catch { return init.body; } })() : undefined;
    outbound.push({ url, method: init.method || "GET", headers: init.headers, body });
    const u = new URL(url);
    if (u.hostname === "connect.squareup.com") {
      if (u.pathname === "/oauth2/token") {
        const b = JSON.parse(init.body); squareState.tokens.push(b);
        if (b.client_secret !== "sq0csp-secret") return Response.json({ errors: [{ detail: "Not Authorized" }] }, { status: 401 });
        return Response.json({ access_token: "EAAA-" + squareState.tokens.length, refresh_token: "r-sq", expires_at: new Date(Date.now() + 30 * 864e5).toISOString(), merchant_id: "MLBOOMA" });
      }
      if (u.pathname === "/v2/payments") {
        squareState.listCalls++;
        if (!String(init.headers?.Authorization || "").startsWith("Bearer EAAA-")) return Response.json({ errors: [{ detail: "Unauthorized" }] }, { status: 401 });
        const since = u.searchParams.get("begin_time");
        return Response.json({ payments: squareState.payments.filter((p) => p.created_at >= since).slice().reverse() });
      }
      return Response.json({ errors: [{ detail: "not stubbed" }] }, { status: 404 });
    }
    if (u.hostname === "api.stripe.com") {
      outbound.push({ url: u.href, method: init.method || "GET", body: init.body ? Object.fromEntries(new URLSearchParams(init.body)) : null });
      if (init.headers?.Authorization !== "Bearer rk_test_booma") return Response.json({ error: { message: "Invalid API Key provided" } }, { status: 401 });
      if (u.pathname === "/v1/checkout/sessions" && init.method === "POST") {
        const f = Object.fromEntries(new URLSearchParams(init.body)); stripeState.keys.push(init.headers["Idempotency-Key"]);
        const id = "cs_test_" + (stripeState.sessions.length + 1) + "abc";
        const sess = { id, object: "checkout.session", status: "open", payment_status: "unpaid", url: "https://checkout.stripe.com/c/pay/" + id, amount_total: Number(f["line_items[0][price_data][unit_amount]"]), currency: f["line_items[0][price_data][currency]"],
          client_reference_id: f.client_reference_id, metadata: { invoice_id: f["metadata[invoice_id]"], pay_code: f["metadata[pay_code]"] }, expires_at: Number(f.expires_at), success_url: f.success_url, cancel_url: f.cancel_url, form: f, payment_intent: null };
        stripeState.sessions.push(sess); return Response.json(sess);
      }
      const m = u.pathname.match(/^\/v1\/checkout\/sessions\/([^/]+)(\/expire)?$/);
      if (m) { const sess = stripeState.sessions.find((x) => x.id === m[1]); if (!sess) return Response.json({ error: { message: "No such checkout.session" } }, { status: 404 });
        if (m[2]) { sess.status = "expired"; stripeState.expired.push(sess.id); } return Response.json(sess); }
      return Response.json({ error: { message: "not stubbed" } }, { status: 404 });
    }
    if (u.host === "spatial-gis.information.qld.gov.au") {
      // update 88: exact look-ups by street/locality/number return coordinates (a few known suburbs north of Brisbane)
      const where = u.searchParams.get("where") || ""; geoState.queries.push(where);
      // update 114: like the real list – stored in Title Case ("Brighton Road", "Sandgate") and matched case-sensitively, so a
      // look-up only works when it compares UPPER(...) (or sends Title Case). Numbers: street_number / street_no_1; units 1–3.
      const tc = (v) => String(v).toLowerCase().replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
      const upLoc = (/UPPER\(locality\) = '([^']+)'/.exec(where) || [])[1], rawLoc = (/(?<!UPPER\()\blocality = '([^']+)'/.exec(where) || [])[1];
      const loc = upLoc || (rawLoc && rawLoc === tc(rawLoc) ? rawLoc.toUpperCase() : null);
      if (upLoc || rawLoc) {
        const c = loc && geoState.suburbs[loc]; if (!c) return Response.json({ features: [] });
        const upSt = (/UPPER\(street_full\) = '([^']+)'/.exec(where) || [])[1], rawSt = (/(?<!UPPER\()\bstreet_full = '([^']+)'/.exec(where) || [])[1];
        const street = upSt || (rawSt && rawSt === tc(rawSt) ? rawSt.toUpperCase() : "");
        if (!street) return Response.json({ features: [] });
        const num = (/street_number = '([^']+)'/.exec(where) || [])[1] || (/street_no_1 = '([^']+)'/.exec(where) || [])[1];
        if (geoState.unknownStreets.includes(street)) return Response.json({ features: [] });
        const n = Number(num || 1), h = [...street].reduce((t, ch) => t + ch.charCodeAt(0), 0) % 50;
        const at = (u) => ({ address: (u ? "U" + u + "/" : "") + (num || "") + " " + tc(street) + " " + tc(loc) + " QLD", unit_number: u || null, street_number: num || "", street_no_1: num || "", street_full: tc(street), locality: tc(loc),
          latitude: c[0] + (h - 25) * 0.0002 + n * 0.00001 + (u ? Number(u) * 0.000001 : 0), longitude: c[1] + (h - 25) * 0.0002 });
        return Response.json({ features: (num ? ["2", null, "1", "3"] : [null]).map((u) => ({ attributes: at(u) })) });
      }
      const unitQ = (/unit_number = '([^']+)'/.exec(where) || [])[1];
      const rows = [null, "1", "2", "9"].map((u) => ({ address: (u ? "U" + u + "/" : "") + "86 Brighton Road Sandgate QLD", unit_number: u, street_number: "86", street_full: "Brighton Road", locality: "Sandgate", state: "QLD" }))
        .concat([{ address: "12 Board Street Deagon QLD", unit_number: null, street_number: "12", street_full: "Board Street", locality: "Deagon", state: "QLD" }]);
      const groups = where.split(" AND ").map((cl) => [...cl.matchAll(/LIKE '%([^%]+)%'/g)].map((m) => m[1].replace(/''/g, "'"))).filter((g) => g.length);
      const words = rows.filter((r) => groups.every((g) => g.some((w) => r.address.toUpperCase().includes(w))));
      return Response.json({ features: words.filter((r) => !unitQ || r.unit_number === unitQ).map((r) => ({ attributes: r })) });
    }
    if (u.host === "api.openrouteservice.org") { // update 88
      geoState.ors.push({ path: u.pathname, body: JSON.parse(init.body || "{}"), auth: (init.headers || {}).Authorization });
      if (geoState.orsFail) return Response.json({ error: { message: "Daily quota reached" } }, { status: 429 });
      const b = JSON.parse(init.body || "{}");
      if (u.pathname.startsWith("/v2/directions/")) { const c = b.coordinates; return Response.json({ type: "FeatureCollection", features: [{ geometry: { type: "LineString", coordinates: c.flatMap((p, i) => i ? [[(c[i - 1][0] + p[0]) / 2, (c[i - 1][1] + p[1]) / 2 + 0.001], p] : [p]) }, properties: { summary: { distance: 12345, duration: 1500 } } }] }); }
      if (u.pathname.startsWith("/v2/matrix/")) return Response.json({ durations: [b.destinations.map((d, i) => 300 + i * 120)], distances: [b.destinations.map((d, i) => 2.5 + i)] });
      return Response.json({ error: "not stubbed" }, { status: 404 });
    }
    if (u.host === "services.leadconnectorhq.com") {
      // update 80: one appointment, and the Social Planner
      { const am = /^\/calendars\/events\/appointments\/([^/]+)$/.exec(u.pathname);
        if (am && (init.method || "GET") === "GET") { const ev = ghlState.events.find((e) => e.id === am[1]); return ev ? Response.json({ appointment: ev }) : Response.json({ message: "not found" }, { status: 404 }); } }
      if (u.pathname.startsWith("/social-media-posting/")) {
        const sp = ghlState.social;
        if (u.pathname.endsWith("/accounts")) return sp.accountsFail ? Response.json({ message: "The token does not have access to this scope" }, { status: 401 }) : Response.json({ success: true, results: { accounts: sp.accounts } });
        const pm = /\/posts\/([^/]+)$/.exec(u.pathname);
        if (pm && init.method === "DELETE") { sp.deleted.push(pm[1]); return Response.json({ success: true }); }
        if (pm) return Response.json({ success: true, results: { post: { _id: pm[1], status: sp.status[pm[1]] || "scheduled", error: sp.status[pm[1]] === "failed" ? "Media could not be downloaded" : undefined } } });
        if (u.pathname.endsWith("/posts") && init.method === "POST") {
          const b = JSON.parse(init.body);
          if (sp.postFail) return Response.json({ message: sp.postFail }, { status: 422 });
          if (!Array.isArray(b.accountIds) || !b.accountIds.length || !b.type || !b.scheduleDate || Date.parse(b.scheduleDate) < Date.now() + 60e3) return Response.json({ message: "invalid post" }, { status: 422 });
          const id = "gp_" + (sp.posts.length + 1); sp.posts.push({ id, ...b }); return Response.json({ success: true, statusCode: 201, results: { post: { _id: id, status: "scheduled" } } }, { status: 201 });
        }
      }
      if (u.pathname === "/calendars/") return ghlState.calendarsFail ? Response.json({ message: "forbidden" }, { status: 403 }) : Response.json({ calendars: [{ id: "cal_a", name: "Pest jobs", isActive: true }, { id: "cal_b", name: "Termite inspections", isActive: true, calendarType: "round_robin", teamMembers: [{ userId: "u_mj", priority: 0.5 }, { userId: "u_agency", priority: 0.5 }] }, { id: "cal_old", name: "Old", isActive: false }] });
      if (u.pathname === "/users/u_agency") return Response.json({ id: "u_agency", firstName: "Jarrod", lastName: "Booma" });
      if (u.pathname === "/users/") return ghlState.usersFail ? Response.json({ message: "forbidden" }, { status: 403 }) : Response.json({ users: [{ id: "u_mj", name: "Michael Johnson", email: "michael@boomapests.com.au" }, { id: "u_sam", firstName: "Sam", lastName: "Nguyen", email: "Sam@BoomaPests.com.au" }] });
      if (u.pathname === "/calendars/events") {
        const a = Number(u.searchParams.get("startTime")), b = Number(u.searchParams.get("endTime")), cal = u.searchParams.get("calendarId");
        return Response.json({ events: ghlState.events.filter((e) => e.calendarId === cal && Date.parse(e.startTime) >= a && Date.parse(e.startTime) <= b) });
      }
      if (u.pathname === "/calendars/events/appointments" && init.method === "POST") {
        if (!body.contactId || !body.calendarId) return Response.json({ message: "contactId and calendarId are required" }, { status: 422 });
        if (body.calendarId === "cal_b" && !body.assignedUserId) return Response.json({ message: "A team member needs to be selected. assignedUserId is missing" }, { status: 400 });
        const ev = { id: "e_new" + (ghlState.events.length + 1), calendarId: body.calendarId, title: body.title, startTime: body.startTime, endTime: body.endTime, appointmentStatus: body.appointmentStatus, assignedUserId: body.assignedUserId, contactId: body.contactId, address: body.address, notes: body.notes };
        ghlState.events.push(ev); return Response.json(ev, { status: 201 });
      }
      const ap = u.pathname.match(/^\/calendars\/events\/appointments\/([^/]+)$/);
      if (ap && (init.method || "GET") === "GET") {   // update 48
        const e = ghlState.events.find((x) => x.id === ap[1]);
        return e ? Response.json({ appointment: e }) : Response.json({ message: "Appointment not found" }, { status: 404 });
      }
      if (ap && init.method === "PUT") {
        const e = ghlState.events.find((x) => x.id === ap[1]);
        if (!e) return Response.json({ message: "Appointment not found" }, { status: 404 });
        for (const k of ["startTime", "endTime", "title", "address", "assignedUserId", "appointmentStatus"]) if (body[k] !== undefined) e[k] = body[k];
        return Response.json(e);
      }
      if (u.pathname === "/opportunities/pipelines") return ghlState.oppsFail ? Response.json({ message: "The token is not authorized for this scope." }, { status: 401 })
        : Response.json({ pipelines: [{ id: "pl_sales", name: "Sales", stages: [{ id: "s1", name: "New", position: 0 }] },
          { id: "pl_q", name: "Quotes", stages: [{ id: "st_new", name: "New enquiry", position: 0 }, { id: "st_sent", name: "Quote sent", position: 1 }, { id: "st_booked", name: "Booked - Job Confirmed", position: 2 }, { id: "st_done", name: "Job Completed", position: 3 }] }] });
      if (u.pathname === "/opportunities/search") {
        if (ghlState.oppsFail) return Response.json({ message: "The token is not authorized for this scope." }, { status: 401 });
        return Response.json({ opportunities: ghlState.opps.filter((o) => o.contactId === u.searchParams.get("contact_id") && o.pipelineId === u.searchParams.get("pipeline_id")) });
      }
      if (u.pathname === "/opportunities/" && init.method === "POST") { const o = { ...body, id: "op" + (ghlState.opps.length + 1) }; ghlState.opps.push(o); return Response.json({ opportunity: o }, { status: 201 }); }
      const op = u.pathname.match(/^\/opportunities\/([^/]+)$/);
      if (op && init.method === "PUT") { const o = ghlState.opps.find((x) => x.id === op[1]); Object.assign(o, body); return Response.json({ opportunity: o }); }
      const tg = u.pathname.match(/^\/contacts\/([^/]+)\/tags$/);
      if (tg && init.method === "POST") { ghlState.tagsAdded.push({ contactId: tg[1], tags: body.tags }); return Response.json({ tags: body.tags }); }
      if (tg && init.method === "DELETE") { (ghlState.tagsRemoved = ghlState.tagsRemoved || []).push({ contactId: tg[1], tags: body.tags }); const e = (ghlState.edits = ghlState.edits || {})[tg[1]] = (ghlState.edits || {})[tg[1]] || {}; e.removedTags = (e.removedTags || []).concat(body.tags); return Response.json({ tags: [] }); }
      if (/^\/contacts\/[^/]+$/.test(u.pathname) && init.method === "PUT") { ghlState.contactUpdates.push({ path: u.pathname, body }); const cid = u.pathname.split("/")[2]; if (body.firstName !== undefined || body.address1 !== undefined) { ghlState.edits = ghlState.edits || {}; ghlState.edits[cid] = { ...(ghlState.edits[cid] || {}), ...body }; } return Response.json({ contact: { id: cid } }); }
      if (u.pathname === "/locations/l/tags") return ghlState.tagsFail ? Response.json({ message: "The token is not authorized for this scope." }, { status: 401 }) : Response.json({ tags: [{ id: "t1", name: "vip" }, { id: "t2", name: "real estate" }, { id: "t3", name: "nurture-active" }] });
      if (u.pathname === "/contacts/upsert" && init.method === "POST") { const b = JSON.parse(init.body); ghlState.upserts = (ghlState.upserts || []).concat(b); return Response.json({ new: true, contact: { id: "c_staff_" + String(b.email).split("@")[0].toLowerCase(), ...b } }); }
      if (u.pathname === "/contacts/" && init.method === "POST") {
        const b = JSON.parse(init.body);
        if (ghlState.dupeReject && ghlState.created.some((c) => c.phone && c.phone === b.phone)) return Response.json({ message: "This location does not allow duplicated contacts.", meta: { contactId: ghlState.created.find((c) => c.phone === b.phone).id } }, { status: 400 });
        const c = { ...b, id: "c_new" + (ghlState.created.length + 1) };
        ghlState.created.push(c); return Response.json({ contact: c }, { status: 201 });
      }
      if (u.pathname === "/contacts/search") {
        const sb = JSON.parse(init.body || "{}"), qq = String(sb.query || "").toLowerCase();
        if (!qq && ghlState.allContacts) { // update 116: paged list of every contact
          const lim = sb.pageLimit || 20, pg = sb.page || 1;
          return Response.json({ contacts: ghlState.allContacts.slice((pg - 1) * lim, pg * lim), total: ghlState.allContacts.length });
        }
        const extra = qq ? ghlState.created.filter((c) => [c.firstName, c.lastName, c.email, c.phone].join(" ").toLowerCase().includes(qq)) : ghlState.created;
        if (extra.length) return Response.json({ contacts: extra });
        return Response.json({ contacts: [{ id: "c_jasmin", firstName: "Jasmin", lastName: "Spletter", email: "jasmin@example.com", phone: "+61447895616", address: "259 Brighton Road", city: "Sandgate", state: "QLD", postalCode: "4017" }] });
      }
      const ca = u.pathname.match(/^\/contacts\/([^/]+)\/appointments$/);
      if (ca) return ghlState.calendarsFail ? Response.json({ message: "forbidden" }, { status: 403 }) : Response.json({ events: ghlState.events.filter((e) => e.contactId === ca[1]) });
      const made = ghlState.created.find((c) => u.pathname === "/contacts/" + c.id);
      if (made) return Response.json({ contact: made });
      if (/^\/contacts\/[^/]+$/.test(u.pathname) && ghlState.edits && ghlState.edits[u.pathname.split("/")[2]] && ghlState.edits[u.pathname.split("/")[2]].firstName !== undefined) {
        const cid = u.pathname.split("/")[2], ed = ghlState.edits[cid], tagsNow = ["nurture-active"].concat((ghlState.tagsAdded || []).filter((t) => t.contactId === cid).flatMap((t) => t.tags)).filter((t) => !(ed.removedTags || []).includes(t));
        const cf = (ed.customFields || []).map((f) => ({ id: f.id, value: f.fieldValue }));
        return Response.json({ contact: { id: cid, ...ed, tags: [...new Set(tagsNow)], customFields: cf } });
      }
      if (/^\/contacts\/[^/]+$/.test(u.pathname)) {
        return Response.json({ contact: { id: "c_jasmin", firstName: "Jasmin", lastName: "Spletter", email: "jasmin@example.com", phone: "+61447895616", address1: "259 Brighton Road", city: "Sandgate", state: "QLD", postalCode: "4017", tags: ["nurture-active"],
          customFields: [{ id: "kHYgRkCTUJmNcduIbwR1", value: "General Pest" }, { id: "enpyAG9cK55PA0WzVosu", value: "2026-05-12" }, { id: "nm6RmCPWs95RxwULddZB", value: "2027-05-12" }] } });
      }
      if (/^\/contacts\/[^/]+\/tasks$/.test(u.pathname) && init.method === "POST") { (ghlState.tasks = ghlState.tasks || []).push(body); return Response.json({ task: { id: "ghtask" + ghlState.tasks.length } }); }
      if (/^\/contacts\/[^/]+\/tasks\/[^/]+\/completed$/.test(u.pathname)) { (ghlState.tasksDone = ghlState.tasksDone || []).push(u.pathname); return Response.json({ task: { completed: true } }); }
      if (u.pathname.endsWith("/notes")) return Response.json({ note: { id: "n1" } });
      if (u.pathname === "/conversations/messages") { ghlState.msgSeq = (ghlState.msgSeq || 0) + 1; if (ghlState.sendFail) return Response.json({ message: "Contact has no phone number" }, { status: 422 }); return Response.json({ messageId: ghlState.msgSeq === 1 ? "m1" : "m" + ghlState.msgSeq, conversationId: "conv1" }); }
      const msgGet = u.pathname.match(/^\/conversations\/messages\/([^/]+)$/); // update 118: a message's delivery status
      if (msgGet && (init.method || "GET") === "GET") return Response.json({ message: { id: msgGet[1], status: (ghlState.msgStatus || {})[msgGet[1]] || "delivered" } });
      // Update 47: conversation history (read-only stand-ins)
      if (u.pathname === "/conversations/search") {
        if (ghlState.convFail) return Response.json({ statusCode: 401, message: "The token is not authorized for this scope." }, { status: 401 });
        const cid = u.searchParams.get("contactId");
        // Update 108: no contact = the latest conversations across the business (home activity timeline)
        if (!cid) return Response.json({ conversations: ghlState.recentConvs || [
          { id: "conv_j", contactId: "c_jasmin", fullName: "Jasmin Spletter", lastMessageBody: "Great, see you then. The dog will be inside.", lastMessageType: "TYPE_SMS", lastMessageDirection: "inbound", lastMessageDate: Date.now() - 25 * 60000, unreadCount: 1 },
          { id: "conv_x", contactId: "c_newlead", fullName: "Priya Natarajan", lastMessageBody: "<p>Hi, do you treat for <b>termites</b> in Wynnum?</p>", lastMessageType: "TYPE_EMAIL", lastMessageDirection: "inbound", lastMessageDate: Date.now() - 3 * 3600000, unreadCount: 0 },
          { id: "conv_f", contactId: "c_fb", fullName: "Dan Ho", lastMessageBody: "Thanks!", lastMessageType: "TYPE_FACEBOOK", lastMessageDirection: "outbound", lastMessageDate: Date.now() - 30 * 3600000, unreadCount: 0 },
          { id: "conv_a", contactId: "c_jasmin", lastMessageType: "TYPE_ACTIVITY_APPOINTMENT", lastMessageDirection: "outbound", lastMessageDate: Date.now() - 60000 }
        ] });
        return Response.json({ conversations: cid === "c_jasmin" ? [{ id: "conv_j", contactId: "c_jasmin" }] : [] });
      }
      const cm = u.pathname.match(/^\/conversations\/([^/]+)\/messages$/);
      if (cm && cm[1] === "conv_j") {
        const all = ghlState.convMessages || [
          { id: "m5", messageType: "TYPE_SMS", direction: "inbound", body: "Great, see you then. The dog will be inside.", dateAdded: "2026-11-26T22:10:00.000Z", status: "delivered", attachments: [] },
          { id: "m4", messageType: "TYPE_EMAIL", direction: "outbound", body: "<p>Hi Jasmin,</p><p>Your <b>quote</b> is attached.</p>", dateAdded: "2026-11-26T03:00:00.000Z", meta: { email: { messageIds: ["em_1"], subject: "Your quote Q-0012" } }, attachments: ["https://files.example.com/q.pdf"] },
          { id: "m3", messageType: "TYPE_ACTIVITY_OPPORTUNITY", direction: "outbound", body: "Opportunity moved", dateAdded: "2026-11-25T03:00:00.000Z" },
          { id: "m2", messageType: "TYPE_CALL", direction: "inbound", body: "", dateAdded: "2026-11-24T23:00:00.000Z", meta: { callDuration: "125", callStatus: "completed" } },
          { id: "m1", messageType: "TYPE_SMS", direction: "outbound", body: "Hi Jasmin, it's Michael from Booma Pest Control.", dateAdded: "2026-11-20T01:00:00.000Z", status: "failed" }
        ];
        const before = u.searchParams.get("lastMessageId"), lim = Number(u.searchParams.get("limit") || 20);
        const start = before ? all.findIndex((m) => m.id === before) + 1 : 0, page = all.slice(start, start + lim);
        return Response.json({ messages: { lastMessageId: page.length ? page[page.length - 1].id : null, nextPage: start + lim < all.length, messages: page } });
      }
      const ce = u.pathname.match(/^\/conversations\/messages\/email\/([^/]+)$/);
      if (ce) return ce[1] === "em_1" ? Response.json({ emailMessage: { id: "em_1", contactId: "c_jasmin", subject: "Your quote Q-0012", from: "admin@boomapests.com.au", to: ["jasmin@example.com"], body: "<p>Hi Jasmin,</p><p>Your <b>quote</b> is attached.</p><p>Kind regards,<br>Michael</p>", dateAdded: "2026-11-26T03:00:00.000Z" } })
        : Response.json({ message: "Not found" }, { status: 404 });
    }
    if (u.host === "identity.xero.com" && u.pathname === "/connect/token") {
      const params = new URLSearchParams(init.body);
      xeroState.tokenCalls.push(params.get("grant_type"));
      if (params.get("grant_type") === "refresh_token" && params.get("refresh_token") !== xeroState.refresh) return Response.json({ error: "invalid_grant" }, { status: 400 });
      xeroState.n++; xeroState.refresh = "refresh-" + xeroState.n;
      return Response.json({ access_token: "access-" + xeroState.n, refresh_token: xeroState.refresh, expires_in: 1800, scope: "offline_access accounting.invoices accounting.settings.read" });
    }
    if (u.host === "api.xero.com" && u.pathname.startsWith("/payroll.xro/1.0/")) { // update 84: Xero Payroll AU
      const P = xeroState.payroll, path = u.pathname.slice("/payroll.xro/1.0".length), method = init.method || "GET", body = init.body ? JSON.parse(init.body) : null;
      P.calls.push({ method, path, body, key: init.headers?.["Idempotency-Key"] });
      if (P.fail && P.fail.test(path)) return Response.json({ [path.split("/")[1]]: [{ ValidationErrors: [{ Message: "The pretend Xero refused " + path }] }] }, { status: 400 });
      if (path === "/PayrollCalendars") return Response.json({ PayrollCalendars: [{ PayrollCalendarID: "cal-1", Name: "Weekly", CalendarType: "WEEKLY", StartDate: "/Date(" + Date.parse(P.calendarStart + "T00:00:00Z") + "+0000)/" }] });
      if (path === "/PayItems") return Response.json({ PayItems: { EarningsRates: [{ EarningsRateID: "er-ord", Name: "Ordinary Hours" }, { EarningsRateID: "er-ot", Name: "Overtime Hours (exempt from super)" }, { EarningsRateID: "er-sat", Name: "Saturday" }, { EarningsRateID: "er-old", Name: "Old", CurrentRecord: false }],
        LeaveTypes: [{ LeaveTypeID: "lt-annual", Name: "Annual Leave" }, { LeaveTypeID: "lt-personal", Name: "Personal/Carer's Leave" }] } });
      if (path === "/Superfunds" && method === "GET") return Response.json({ SuperFunds: P.funds });
      if (path === "/Superfunds" && method === "POST") { const f = { SuperFundID: "sf-" + (P.funds.length + 1), USI: body[0].USI }; P.funds.push(f); return Response.json({ SuperFunds: [f] }); }
      if (path === "/Employees" && method === "POST") { const e = { ...body[0], EmployeeID: "emp-" + (P.employees.length + 1) }; P.employees.push(e); return Response.json({ Employees: [e] }); }
      const em = path.match(/^\/Employees\/(.+)$/);
      if (em && method === "POST") { const i = P.employees.findIndex((x) => x.EmployeeID === em[1]); P.employees[i] = { ...P.employees[i], ...body[0] }; return Response.json({ Employees: [P.employees[i]] }); }
      if (path === "/Timesheets" && method === "POST") { const t = { ...body[0], TimesheetID: "ts-" + (P.timesheets.length + 1) }; P.timesheets.push(t); return Response.json({ Timesheets: [t] }); }
      const tm = path.match(/^\/Timesheets\/(.+)$/);
      if (tm && method === "POST") { const i = P.timesheets.findIndex((x) => x.TimesheetID === tm[1]); P.timesheets[i] = { ...body[0] }; return Response.json({ Timesheets: [P.timesheets[i]] }); }
      if (path === "/PayRuns" && method === "POST") { const r = { PayRunID: "pr-" + (P.payruns.length + 1), PayRunStatus: "DRAFT", PayrollCalendarID: body[0].PayrollCalendarID }; P.payruns.push(r); return Response.json({ PayRuns: [r] }); }
      if (path === "/LeaveApplications" && method === "POST") { const l = { ...body[0], LeaveApplicationID: "la-" + (P.leave.length + 1) }; P.leave.push(l); return Response.json({ LeaveApplications: [l] }); }
      return Response.json({ Message: "not in the pretend Xero" }, { status: 404 });
    }
    if (u.host === "api.xero.com") {
      if (xeroState.ledger && (init.method || "GET") === "GET") { // update 120: a whole year of Xero transactions for Finance
        const L = xeroState.ledger, w = u.searchParams.get("where") || "", pg = Number(u.searchParams.get("page") || 1);
        (xeroState.ledgerCalls = xeroState.ledgerCalls || []).push((init.method || "GET") + " " + u.pathname);
        const page = (list) => (pg === 1 ? list : []);
        if (u.pathname === "/api.xro/2.0/Organisation") return Response.json({ Organisations: [L.org] });
        if (u.pathname === "/api.xro/2.0/Accounts") return Response.json({ Accounts: L.accounts });
        if (u.pathname === "/api.xro/2.0/TrackingCategories") return Response.json({ TrackingCategories: L.categories });
        if (u.pathname === "/api.xro/2.0/Invoices" && /ACCREC/.test(w)) return Response.json({ Invoices: page(L.sales) });
        if (u.pathname === "/api.xro/2.0/Invoices" && /ACCPAY/.test(w)) return Response.json({ Invoices: page(L.bills) });
        if (u.pathname === "/api.xro/2.0/CreditNotes") return Response.json({ CreditNotes: page(L.credits || []) });
        if (u.pathname === "/api.xro/2.0/BankTransactions") return Response.json({ BankTransactions: page(L.bank) });
      }
      if (u.pathname === "/api.xro/2.0/Accounts") return Response.json({ Accounts: [{ AccountID: "a1", Code: "090", Name: "Business Bank Account", Type: "BANK" }, { AccountID: "a2", Code: "091", Name: "Stripe Clearing", Type: "BANK" }, { AccountID: "a3", Code: "092", Name: "Square Clearing", Type: "CURRLIAB" },
        ...(xeroState.revenueAccounts || []).map((c) => ({ AccountID: "r" + c, Code: c, Name: "Sales " + c, Type: "REVENUE", Status: "ACTIVE" }))] }); // update 105
      if (u.pathname === "/api.xro/2.0/Items") return Response.json({ Items: xeroState.items || [] }); // update 105
      if (u.pathname === "/api.xro/2.0/Payments" && init.method === "PUT") {
        const body = JSON.parse(init.body).Payments[0];
        if (xeroState.paymentFails) return Response.json({ Elements: [{ ValidationErrors: [{ Message: "Payment amount exceeds the amount outstanding on this document" }] }] }, { status: 400 });
        const rec = xeroState.invoices.find((i) => i.InvoiceID === body.Invoice.InvoiceID);
        const key = init.headers["Idempotency-Key"]; const dup = xeroState.payments.find((p) => p.key === key);
        if (dup) return Response.json({ Payments: [dup.out] });
        rec.AmountDue = Math.round((rec.AmountDue - body.Amount) * 100) / 100; rec.AmountPaid = (rec.AmountPaid || 0) + body.Amount; if (rec.AmountDue <= 0) rec.Status = "PAID";
        const out = { PaymentID: "xpay-" + (xeroState.payments.length + 1), Amount: body.Amount };
        xeroState.payments.push({ key, body, out }); return Response.json({ Payments: [out] });
      }
      if (u.pathname === "/api.xro/2.0/BrandingThemes") return Response.json({ BrandingThemes: [{ BrandingThemeID: "11111111-1111-1111-1111-111111111111", Name: "Standard" }, { BrandingThemeID: "22222222-2222-2222-2222-222222222222", Name: "Booma Pest Control" }] });
      if (u.pathname === "/api.xro/2.0/TrackingCategories") return Response.json({ TrackingCategories: [{ Name: "Business", Status: "ACTIVE", Options: [{ Name: "Booma Pest Control", Status: "ACTIVE" }, { Name: "Booma Environmental Services", Status: "ACTIVE" }, { Name: "Old", Status: "ARCHIVED" }] }] });
      if (u.pathname === "/connections") return Response.json([{ tenantId: "tenant-1", tenantName: "Booma Pest Control" }]);
      if (u.pathname === "/api.xro/2.0/Invoices" && (init.method || "GET") === "POST") {
        if (xeroState.failNext) { xeroState.failNext = false; return Response.json({ Elements: [{ ValidationErrors: [{ Message: "Account code '999' is not a valid code" }] }] }, { status: 400 }); }
        const inv = body.Invoices[0];
        if (inv.InvoiceNumber && xeroState.invoices.some((i) => i.InvoiceNumber === inv.InvoiceNumber)) return Response.json({ Elements: [{ ValidationErrors: [{ Message: "Invoice # must be unique" }] }] }, { status: 400 });
        const total = inv.LineItems.reduce((t, l) => t + l.Quantity * l.UnitAmount, 0);
        const rec = { InvoiceID: "xinv-" + (xeroState.invoices.length + 1), InvoiceNumber: inv.InvoiceNumber || "BES-INV" + String(83 + xeroState.invoices.length).padStart(4, "0"), Type: "ACCREC", Status: "AUTHORISED", Total: total, AmountDue: total, Contact: xeroContactFor(inv.Contact), sent: inv };
        xeroState.invoices.push(rec);
        return Response.json({ Invoices: [rec] });
      }
      const vm = u.pathname.match(/^\/api\.xro\/2\.0\/Invoices\/([^/]+)$/);
      if (vm && init.method === "POST") {
        const rec = xeroState.invoices.find((i) => i.InvoiceID === vm[1]);
        if (!rec) return Response.json({ Message: "Not found" }, { status: 404 });
        if (rec.AmountPaid > 0 || xeroState.voidFails) return Response.json({ Elements: [{ ValidationErrors: [{ Message: "Invoice not of valid status for modification" }] }] }, { status: 400 });
        const upd = body.Invoices ? body.Invoices[0] : body;
        if (upd.SentToContact && !upd.LineItems && !upd.Status) { rec.SentToContact = true; xeroState.markedSent = (xeroState.markedSent || []).concat(vm[1]); return Response.json({ Invoices: [rec] }); } // update 118
        if (upd.LineItems) { // update 113: changing an issued invoice's lines (Xero replaces them all)
          const total = upd.LineItems.reduce((t, l) => t + l.Quantity * l.UnitAmount, 0);
          Object.assign(rec, { Total: total, AmountDue: total - (rec.AmountPaid || 0), sent: { ...(rec.sent || {}), LineItems: upd.LineItems } });
          xeroState.lineUpdates = (xeroState.lineUpdates || []).concat({ id: vm[1], lines: upd.LineItems });
          return Response.json({ Invoices: [rec] });
        }
        rec.Status = "VOIDED"; xeroState.voided = (xeroState.voided || []).concat(vm[1]);
        return Response.json({ Invoices: [rec] });
      }
      const pm = u.pathname.match(/^\/api\.xro\/2\.0\/Invoices\/([^/]+)$/);
      if (pm && (init.method || "GET") === "GET" && init.headers?.Accept === "application/pdf") { const rec = xeroState.invoices.find((i) => i.InvoiceID === pm[1]); return new Response("%PDF-1.4 fake " + pm[1] + " due " + (rec ? rec.AmountDue : "?"), { headers: { "Content-Type": "application/pdf" } }); }
      const m = u.pathname.match(/^\/api\.xro\/2\.0\/Invoices\/([^/]+)\/OnlineInvoice$/);
      if (m) return Response.json({ OnlineInvoices: [{ OnlineInvoiceUrl: "https://in.xero.com/" + m[1] }] });
      if (u.pathname === "/api.xro/2.0/Invoices") {
        const ids = (u.searchParams.get("IDs") || "").split(",");
        return Response.json({ Invoices: xeroState.invoices.filter((i) => ids.includes(i.InvoiceID)) });
      }
    }
    if (u.host === "geocoding-api.open-meteo.com") {
      return Response.json({ results: [{ name: "Sandgate", admin1: "Queensland", latitude: -27.32, longitude: 153.07 }] });
    }
    if (u.host === "api.open-meteo.com" && u.searchParams.get("daily")) {   // update 49: dashboard weather
      const today = new Date(Date.now() + 36e6).toISOString().slice(0, 10), plus = (n) => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
      return Response.json({ current: { temperature_2m: 27.4, weather_code: 2, wind_speed_10m: 11 }, daily: { time: [today, plus(1), plus(2)], weather_code: [2, 3, 63],
        temperature_2m_max: [29.1, 28.6, 25], temperature_2m_min: [21.2, 20.4, 19], precipitation_probability_max: [10, 45, 85], precipitation_sum: [0, 1.2, 12], wind_speed_10m_max: [14, 18, 32] } });
    }
    if (u.host === "api.open-meteo.com") {
      const times = [], t = [], p = [], ws = [], wd = [];
      for (let h = 0; h < 24; h++) { times.push(`2026-11-11T${String(h).padStart(2, "0")}:00`); t.push(20 + h * 0.3); p.push(0); ws.push(19); wd.push(45); }
      return Response.json({ hourly: { time: times, temperature_2m: t, precipitation: p, windspeed_10m: ws, winddirection_10m: wd } });
    }
    // update 81: weekly research – competitor websites and Google search suggestions
    if (u.host === "suggestqueries.google.com") {
      researchState.fetches.push(url);
      if (researchState.suggestFail) return new Response("no", { status: 503 });
      const q = u.searchParams.get("q");
      return new Response(JSON.stringify([q, [q, q + " cost", q + " near me", q + " brisbane northside"]]), { headers: { "Content-Type": "text/javascript; charset=UTF-8" } });
    }
    if (researchState.sites[u.host]) {
      researchState.fetches.push(url);
      researchState.uas.push(init.headers?.["User-Agent"] || "");
      const site = researchState.sites[u.host];
      const body = u.pathname === "/robots.txt" ? site.robots : site.pages[u.pathname];
      if (body == null) return new Response("not found", { status: 404 });
      return new Response(body, { headers: { "Content-Type": u.pathname.endsWith(".xml") ? "application/xml" : "text/html; charset=utf-8" } });
    }
    return new Response("blocked in test: " + url, { status: 599 });
  };
  return realFetch;
}

// ---- update 80: Cloudflare AI (env.AI) and Media Transformations (env.MEDIA) stand-ins ----
// update 81: two competitor websites for the weekly research
const sm = (urls) => '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + urls.map(([l, m]) => `<url><loc>${l}</loc>${m ? `<lastmod>${m}</lastmod>` : ""}</url>`).join("") + "</urlset>";
const recent = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
export const researchState = { fetches: [], uas: [], suggestFail: false, aiAnswer: null, sm, recent, sites: {
  "www.rivalpest.com.au": {
    robots: "User-agent: *\nDisallow: /private/\nSitemap: https://www.rivalpest.com.au/sitemap_index.xml\n",
    pages: {
      "/": '<html><head><title>Rival Pest Control | Brisbane</title><meta name="description" content="Family owned pest control across Brisbane &amp; Moreton Bay."></head><body><h1>Brisbane&#8217;s termite specialists</h1><h2>Cockroach treatments</h2></body></html>',
      "/sitemap_index.xml": '<?xml version="1.0"?><sitemapindex><sitemap><loc>https://www.rivalpest.com.au/page-sitemap.xml</loc><lastmod>2026-01-01</lastmod></sitemap><sitemap><loc>https://www.rivalpest.com.au/post-sitemap.xml</loc><lastmod>' + recent(1) + '</lastmod></sitemap></sitemapindex>',
      "/post-sitemap.xml": sm([["https://www.rivalpest.com.au/blog/termite-swarm-season/", recent(3)], ["https://www.rivalpest.com.au/blog/old-post/", "2025-02-01"], ["https://www.rivalpest.com.au/private/secret/", recent(2)]]),
      "/page-sitemap.xml": sm([["https://www.rivalpest.com.au/", recent(1)]]),
      "/blog/termite-swarm-season/": "<html><head><title>Termite swarm season is here | Rival</title></head><body><h1>Termites are flying</h1></body></html>",
      "/private/secret/": "<html><title>Secret</title></html>"
    }
  },
  "bugbusters.example.au": {
    robots: "User-agent: *\nDisallow: /\n",
    pages: { "/": "<title>Bug Busters</title>" }
  }
} };
export const geoState = { queries: [], ors: [], orsFail: false, unknownStreets: ["NOWHERE STREET"], suburbs: { SANDGATE: [-27.32, 153.07], DEAGON: [-27.33, 153.06], BRIGHTON: [-27.30, 153.06], SHORNCLIFFE: [-27.33, 153.08], BRACKEN_RIDGE: [-27.32, 153.03], "BRACKEN RIDGE": [-27.317, 153.034], CHERMSIDE: [-27.385, 153.03] } };
export const aiState = { calls: [], fail: false, captions: null, privateCaption: false, frameFinds: {} };
export function makeAI() {
  return {
    async run(model, input, opts) {
      aiState.calls.push({ model, task: input.task || "chat", target: input.target, question: input.question, keys: Object.keys(input), gateway: opts && opts.gateway && opts.gateway.id });
      if (aiState.fail) throw new Error("AI is down");
      // update 98: third-party models need a gateway; tests can make the gateway fail or refuse a temperature
      if (!/^@(cf|hf)\//.test(model)) {
        if (!(opts && opts.gateway && opts.gateway.id)) throw new Error("Third-party models require an AI Gateway");
        if (aiState.gatewayFail) throw new Error(aiState.gatewayFail);
        if (aiState.rejectTemperature && "temperature" in input) throw new Error("Unsupported parameter: 'temperature' is not supported with this model.");
      }
      if ((aiState.retired || []).includes(model)) throw new Error(`5028: ${model} was deprecated on 2026-11-20. See the model catalog for alternatives: https://developers.cloudflare.com/workers-ai/models/`); // update 90
      if (aiState.rejectKey && input[aiState.rejectKey] != null) throw new Error(`5006: Error: required properties at '/' are 'prompt'; additional properties at '/' are not allowed: ${aiState.rejectKey}`);
      if (Array.isArray(input.messages) && Array.isArray(input.messages[0]?.content)) return { response: "Termite damage around a timber window frame" }; // chat-style photo question
      if (input.task === "detect") {
        if (/house number/.test(input.target)) return { objects: [{ x_min: 0.62, y_min: 0.2, x_max: 0.7, y_max: 0.26 }] };
        if (/face/.test(input.target)) return { objects: [{ x_min: 100, y_min: 50, x_max: 300, y_max: 250 }] }; // pixels
        return { objects: [] };
      }
      if (input.task === "query") {
        if (/JSON only/.test(input.question)) { const n = aiState.calls.filter((c) => c.task === "query" && /JSON only/.test(c.question)).length - 1;
          return { answer: JSON.stringify({ scene: n === 0 ? "Technician walks up the driveway" : "Cockroach gel being applied under the sink", found: aiState.frameFinds[n] || [] }) }; }
        return { answer: "German cockroaches and droppings behind a kitchen cupboard." };
      }
      const user = input.messages?.[1]?.content || "";
      if (/local search adviser/.test(input.messages?.[0]?.content || "")) { // update 81: weekly research
        researchState.prompt = user;
        if (researchState.aiAnswer === "garbage") return { choices: [{ message: { content: "Sorry, I can't help with that." } }] };
        return { choices: [{ message: { content: JSON.stringify(researchState.aiAnswer || {
          summary: "Storm season: termites are flying after storms and cockroach jobs are up. Rival Pest is pushing termites.",
          trends: [{ topic: "Termite swarms", why: "Storms with warm nights" }, "Cockroaches"],
          competitors: [{ name: "Rival Pest", noticed: "New blog post on termite swarms", opportunity: "Show a real swarm from a job" }, { name: "", noticed: "x" }],
          keywords: ["Termite Inspection Brisbane", "termite inspection brisbane", "cockroach control sandgate", "<b>pest control near me</b>"],
          hashtags: ["termites", "#Brisbane Pest", "#a", "#cockroaches"],
          ideas: [{ title: "What a termite swarm looks like", platforms: ["Instagram Reels", "TikTok", "Google Business"], hook: "Seen these flying around your lights?", film: "Termite alates near a light or window sill", caption: "Termites are flying on warm, humid nights.\n\nSpot them? Call Booma Pest Control.", keywords: ["termite swarm brisbane"] },
            { title: "Cockroach gel under the sink", platforms: ["facebook", "youtube"], hook: "Where roaches hide", film: "Gel going in under the sink", caption: "Roach season in Sandgate.", keywords: [] },
            { title: "", platforms: [] }],
          film: ["Termite mud leads on a slab edge", "Cockroach droppings behind the fridge"]
        }) } }] };
      }
      if (/You sort incoming email/.test(input.messages?.[0]?.content || "")) { // update 122: Inbox sorting
        aiState.inboxPrompts = (aiState.inboxPrompts || []).concat(user);
        const b = user.toLowerCase();
        const out = /seo|rank on google|marketing agency/.test(b) ? { category: "marketing", summary: "SEO agency offering services.", reason: "sales pitch" }
          : /verify your account|password expires/.test(b) ? { category: "spam", summary: "Phishing attempt.", reason: "phishing" }
          : /termite|cockroach|quote|inspection|rats/.test(b) ? { category: "lead", urgent: /today|asap/.test(b), summary: "Wants a termite inspection before buying in Sandgate.", name: "Jane Buyer", phone: "0412 345 678", email: /jane@/.test(b) ? "jane@example.com" : "", suburb: "Sandgate", service: "Termite inspection", reason: "asks for a quote" }
          : { category: "other", summary: "Something for a person to read.", reason: "unclear" };
        return { response: JSON.stringify(out) };
      }
      if (/choose short social media clips/.test(input.messages?.[0]?.content || "")) return { choices: [{ message: { content: '```json\n{"clips":[{"start":0,"length":10,"why":"driveway"},{"start":12,"length":14,"why":"gel"}]}\n```' } }] };
      if (/pest control report that a licensed pest technician/.test(input.messages?.[0]?.content || "")) { // update 97: third party report write-up
        aiState.lastReportPrompt = input.messages?.[1]?.content || "";
        return { choices: [{ message: { content: JSON.stringify(aiState.reportDraft || { background: "The tenant reported bites in the main bedroom over the past two weeks.",
          findings: "Bird mites were found on the main bedroom window sill and under the eaves. An Indian myna nest was found in the roof void above the bedroom.",
          likelyCause: "The myna nest in the roof void above the bedroom.", workCompleted: "We removed the nest and treated the roof void and the main bedroom.",
          recommendations: "Seal the gap at the eave so birds can't return.\nArrange a follow-up inspection in 14 days." }) } }] };
      }
      const c = aiState.captions || {
        facebook: { caption: "German cockroaches sorted in Sandgate today. Keep benches crumb-free. Call Booma Pest Control." },
        instagram: { caption: "Cockroach control in Sandgate. #brisbanepestcontrol #sandgate #cockroaches" },
        tiktok: { caption: "Roaches out in Sandgate #pestcontrol" },
        youtube: { title: "Cockroach treatment in Sandgate", caption: "Gel bait under the sink. #Shorts" },
        gbp: { caption: "Cockroach treatment in Sandgate today. #nohashtags please" }
      };
      if (aiState.privateCaption) c.facebook = { caption: "Thanks Jasmin, all done at 259 Brighton Road!" };
      const sys85 = (input.messages || []).find((x) => x.role === "system")?.content || "";
      if (/owner's outline is the story/.test(sys85)) { // update 85: rewrite from the outline
        aiState.lastRewriteSystem = sys85; aiState.lastRewritePrompt = user;
        const rw = aiState.rewriteCaptions || {
          facebook: { caption: "West Indian drywood termites found in Sandgate. We took the frass to confirm and recommended treatment options. Call Booma Pest Control on 1300 004 017." },
          instagram: { caption: "Tiny pellets = big clue. West Indian drywood termites confirmed from the frass in Sandgate. #termites #brisbanepest" },
          tiktok: { caption: "Spot the frass? Drywood termites in Sandgate #termites" },
          youtube: { title: "West Indian drywood termites in Sandgate", caption: "Frass confirmed it. #Shorts" },
          gbp: { caption: "West Indian drywood termites found in Sandgate – treatment options recommended." }
        };
        return { choices: [{ message: { content: JSON.stringify(rw) } }] };
      }
      aiState.lastCaptionPrompt = user; // update 81
      return { choices: [{ message: { content: JSON.stringify(c) } }], prompt: user };
    }
  };
}
export const mediaState = { calls: [], fail: false };
export function makeMedia() {
  return {
    input(stream) {
      const job = { t: null, o: null };
      return {
        transform(o) { job.t = o; return this; },
        output(o) { job.o = o; return this; },
        async response() {
          mediaState.calls.push(job);
          if (mediaState.fail) return new Response("Input video must be H.264", { status: 415 });
          const isFrame = job.o.mode === "frame";
          // a real tiny JPEG for frames, so the browser can draw it
          const jpg = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64");
          return new Response(isFrame ? jpg : Buffer.alloc(4096, 7), { headers: { "Content-Type": isFrame ? "image/jpeg" : "video/mp4" } });
        }
      };
    }
  };
}
