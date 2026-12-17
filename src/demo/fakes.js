/*
 * Update 124: pretend outside services for the demo copy.
 *
 * In demo mode every outgoing web request goes through demoFetch(). HighLevel, Xero and Stripe are answered here,
 * from what the demo has "told" them before (kept in the demo_state table), so screens behave as they do for real.
 * Texts and emails land in demo_outbox instead of reaching anyone. Public look-ups (weather, Queensland address
 * data, Fair Work pages, search suggestions) still go out as normal. Anything else is refused, so nothing can leak.
 */

const PASS_HOSTS = new Set([
  "api.open-meteo.com", "geocoding-api.open-meteo.com", "spatial-gis.information.qld.gov.au", "www.data.qld.gov.au",
  "suggestqueries.google.com", "www.fairwork.gov.au", "www.epa.nsw.gov.au", "api.openrouteservice.org"
]);

const now = () => new Date().toISOString();
const rid = (p) => p + "_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const lower = (v) => String(v || "").toLowerCase();

// ---------- state, one JSON value per part (read fresh each time, so every screen sees the same thing) ----------
export async function loadState(db, key, fallback) {
  const row = await db.prepare("SELECT value FROM demo_state WHERE key = ?").bind(key).first().catch(() => null);
  if (!row) return structuredClone(fallback);
  try { return { ...structuredClone(fallback), ...JSON.parse(row.value) }; } catch { return structuredClone(fallback); }
}
export async function saveState(db, key, value) {
  await db.prepare("INSERT INTO demo_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(key, JSON.stringify(value), now()).run();
}
async function change(db, key, fallback, fn) {
  const s = await loadState(db, key, fallback);
  const out = await fn(s);
  await saveState(db, key, s);
  return out;
}

export async function addToOutbox(db, { channel, via, toName, toAddress, subject, body, contactId }) {
  await db.prepare("INSERT INTO demo_outbox (channel, via, to_name, to_address, subject, body, contact_id, created_at) VALUES (?,?,?,?,?,?,?,?)")
    .bind(channel, via, toName || null, toAddress || null, subject || null, String(body || "").slice(0, 20000), contactId || null, now()).run();
}

// ---------- HighLevel ----------
export const GHL_EMPTY = { contacts: [], seq: 0 };
export const GHL_CAL_EMPTY = {
  calendars: [{ id: "cal_pest", name: "Pest jobs", isActive: true }, { id: "cal_termite", name: "Termite inspections", isActive: true }],
  users: [], events: []
};
export const GHL_MSG_EMPTY = { convs: [] };
export const GHL_MISC_EMPTY = {
  pipelines: [
    { id: "pl_sales", name: "Sales", stages: [{ id: "st_lead", name: "New lead", position: 0 }, { id: "st_contacted", name: "Contacted", position: 1 }] },
    { id: "pl_quotes", name: "Quotes", stages: [{ id: "st_new", name: "New enquiry", position: 0 }, { id: "st_sent", name: "Quote sent", position: 1 }, { id: "st_booked", name: "Booked - Job Confirmed", position: 2 }, { id: "st_done", name: "Job Completed", position: 3 }] }
  ],
  opps: [], tasks: [], notes: [], posts: [],
  social: [{ id: "acc_fb", name: "Demo Pest Co", platform: "facebook" }, { id: "acc_ig", name: "demopestco", platform: "instagram" }]
};

const fullName = (c) => c.name || [c.firstName, c.lastName].filter(Boolean).join(" ") || c.companyName || c.email || c.phone || "Customer";
function readFields(list, into = []) {
  const out = [...into];
  for (const f of list || []) {
    const id = f.id || f.key; if (!id) continue;
    const value = f.field_value ?? f.fieldValue ?? f.value ?? "";
    const i = out.findIndex((x) => x.id === id);
    if (i >= 0) out[i] = { id, value }; else out.push({ id, value });
  }
  return out;
}
function contactFrom(body, id) {
  const c = { id, dateAdded: now(), tags: [], customFields: [], source: body.source || "Booma" };
  for (const k of ["firstName", "lastName", "name", "email", "phone", "address1", "city", "state", "postalCode", "companyName", "country", "source", "type", "dnd"]) if (body[k] !== undefined) c[k] = body[k];
  if (body.tags) c.tags = [...new Set(body.tags)];
  if (body.customFields) c.customFields = readFields(body.customFields);
  if (!c.name) c.name = [c.firstName, c.lastName].filter(Boolean).join(" ") || undefined;
  return c;
}
const contactOut = (c) => ({ ...c, contactName: fullName(c), address: c.address1 });

async function ghl(env, url, method, body) {
  const db = env.DB, p = url.pathname, q = url.searchParams;
  let m;

  // --- contacts ---
  if (p === "/contacts/search" || (p === "/contacts/" && method === "GET")) {
    const s = await loadState(db, "ghl.contacts", GHL_EMPTY);
    const text = lower(body?.query ?? q.get("query"));
    const digits = text.replace(/\D/g, "");
    let list = s.contacts.filter((c) => !c.deleted);
    if (text) list = list.filter((c) => lower([fullName(c), c.email, c.phone, c.address1, c.city, c.companyName].join(" ")).includes(text) || (digits.length >= 4 && String(c.phone || "").replace(/\D/g, "").includes(digits)));
    for (const f of body?.filters || []) if (f.field === "email" && f.value) list = list.filter((c) => lower(c.email) === lower(f.value));
    list = list.slice().sort((a, b) => String(b.dateAdded).localeCompare(String(a.dateAdded)));
    const lim = Number(body?.pageLimit || q.get("limit") || 20), pg = Number(body?.page || 1);
    return json({ contacts: list.slice((pg - 1) * lim, pg * lim).map(contactOut), total: list.length, meta: { total: list.length } });
  }
  if (p === "/contacts/upsert" && method === "POST") {
    return change(db, "ghl.contacts", GHL_EMPTY, (s) => {
      let c = s.contacts.find((x) => (body.email && lower(x.email) === lower(body.email)) || (body.phone && x.phone && String(x.phone).replace(/\D/g, "").slice(-9) === String(body.phone).replace(/\D/g, "").slice(-9)));
      if (c) { const nc = contactFrom(body, c.id); Object.assign(c, { ...nc, dateAdded: c.dateAdded, tags: [...new Set([...(c.tags || []), ...(body.tags || [])])], customFields: readFields(body.customFields, c.customFields) }); return json({ new: false, contact: contactOut(c) }); }
      c = contactFrom(body, "c_" + (++s.seq) + "d"); s.contacts.push(c);
      return json({ new: true, contact: contactOut(c) });
    });
  }
  if (p === "/contacts/" && method === "POST") {
    return change(db, "ghl.contacts", GHL_EMPTY, (s) => { const c = contactFrom(body, "c_" + (++s.seq) + "d"); s.contacts.push(c); return json({ contact: contactOut(c) }, 201); });
  }
  if ((m = p.match(/^\/contacts\/([^/]+)\/tags$/))) {
    return change(db, "ghl.contacts", GHL_EMPTY, (s) => {
      const c = s.contacts.find((x) => x.id === m[1]); if (!c) return json({ message: "Contact not found" }, 404);
      const tags = body?.tags || [];
      c.tags = method === "DELETE" ? (c.tags || []).filter((t) => !tags.includes(t)) : [...new Set([...(c.tags || []), ...tags])];
      return json({ tags: c.tags });
    });
  }
  if ((m = p.match(/^\/contacts\/([^/]+)\/appointments$/))) {
    const s = await loadState(db, "ghl.calendar", GHL_CAL_EMPTY);
    return json({ events: s.events.filter((e) => e.contactId === m[1] && !e.deleted) });
  }
  if ((m = p.match(/^\/contacts\/([^/]+)\/tasks(?:\/([^/]+)(\/completed)?)?$/))) {
    return change(db, "ghl.misc", GHL_MISC_EMPTY, (s) => {
      if (!m[2]) { if (method === "GET") return json({ tasks: s.tasks.filter((t) => t.contactId === m[1]) }); const t = { id: rid("task"), contactId: m[1], ...body }; s.tasks.push(t); return json({ task: t }, 201); }
      const t = s.tasks.find((x) => x.id === m[2]); if (t) t.completed = m[3] ? Boolean(body?.completed ?? true) : t.completed;
      return json({ task: t || { id: m[2], completed: true } });
    });
  }
  if ((m = p.match(/^\/contacts\/([^/]+)\/notes(?:\/[^/]+)?$/))) {
    return change(db, "ghl.misc", GHL_MISC_EMPTY, (s) => {
      if (method === "GET") return json({ notes: s.notes.filter((n) => n.contactId === m[1]) });
      const n = { id: rid("note"), contactId: m[1], body: body?.body || "", dateAdded: now() }; s.notes.push(n); return json({ note: n }, 201);
    });
  }
  if ((m = p.match(/^\/contacts\/([^/]+)$/))) {
    if (method === "GET") {
      const s = await loadState(db, "ghl.contacts", GHL_EMPTY);
      const c = s.contacts.find((x) => x.id === m[1] && !x.deleted);
      return c ? json({ contact: contactOut(c) }) : json({ message: "Contact not found" }, 400);
    }
    return change(db, "ghl.contacts", GHL_EMPTY, (s) => {
      const c = s.contacts.find((x) => x.id === m[1]); if (!c) return json({ message: "Contact not found" }, 400);
      if (method === "DELETE") { c.deleted = true; return json({ succeded: true }); }
      for (const [k, v] of Object.entries(body || {})) if (!["customFields", "tags", "locationId", "id"].includes(k)) c[k] = v;
      if (body?.firstName !== undefined || body?.lastName !== undefined) c.name = [c.firstName, c.lastName].filter(Boolean).join(" ") || c.name;
      if (body?.tags) c.tags = [...new Set(body.tags)];
      if (body?.customFields) c.customFields = readFields(body.customFields, c.customFields);
      return json({ contact: contactOut(c), succeded: true });
    });
  }

  // --- calendars, team, appointments ---
  if (p === "/calendars/" || p === "/calendars") return json({ calendars: (await loadState(db, "ghl.calendar", GHL_CAL_EMPTY)).calendars });
  if (p === "/users/" || p === "/users" || p === "/users/search") return json({ users: (await loadState(db, "ghl.calendar", GHL_CAL_EMPTY)).users });
  if ((m = p.match(/^\/users\/([^/]+)$/))) { const u = (await loadState(db, "ghl.calendar", GHL_CAL_EMPTY)).users.find((x) => x.id === m[1]); return u ? json(u) : json({ message: "User not found" }, 404); }
  if (p === "/calendars/events" && method === "GET") {
    const s = await loadState(db, "ghl.calendar", GHL_CAL_EMPTY);
    const a = Number(q.get("startTime") || 0), b = Number(q.get("endTime") || 9e15), cal = q.get("calendarId"), user = q.get("userId");
    return json({ events: s.events.filter((e) => !e.deleted && (!cal || e.calendarId === cal) && (!user || e.assignedUserId === user) && Date.parse(e.startTime) >= a && Date.parse(e.startTime) <= b) });
  }
  if (p === "/calendars/events/appointments" && method === "POST") {
    if (!body?.contactId || !body?.calendarId) return json({ message: "contactId and calendarId are required" }, 422);
    return change(db, "ghl.calendar", GHL_CAL_EMPTY, (s) => {
      const ev = { id: rid("ap"), dateAdded: now() };
      for (const k of ["calendarId", "title", "startTime", "endTime", "appointmentStatus", "assignedUserId", "contactId", "address", "notes", "meetingLocationType"]) if (body[k] !== undefined) ev[k] = body[k];
      ev.appointmentStatus = ev.appointmentStatus || "confirmed";
      s.events.push(ev); return json(ev, 201);
    });
  }
  if ((m = p.match(/^\/calendars\/events\/(?:appointments\/)?([^/]+)$/))) {
    if (method === "GET") { const e = (await loadState(db, "ghl.calendar", GHL_CAL_EMPTY)).events.find((x) => x.id === m[1] && !x.deleted); return e ? json({ appointment: e, event: e }) : json({ message: "Appointment not found" }, 404); }
    return change(db, "ghl.calendar", GHL_CAL_EMPTY, (s) => {
      const e = s.events.find((x) => x.id === m[1]); if (!e) return json({ message: "Appointment not found" }, 404);
      if (method === "DELETE") { e.deleted = true; return json({ succeeded: true }); }
      for (const k of ["startTime", "endTime", "title", "address", "assignedUserId", "appointmentStatus", "notes", "calendarId"]) if (body?.[k] !== undefined) e[k] = body[k];
      return json(e);
    });
  }

  // --- pipelines ---
  if (p === "/opportunities/pipelines") return json({ pipelines: (await loadState(db, "ghl.misc", GHL_MISC_EMPTY)).pipelines });
  if (p === "/opportunities/search") {
    const s = await loadState(db, "ghl.misc", GHL_MISC_EMPTY), cid = q.get("contact_id"), pl = q.get("pipeline_id");
    return json({ opportunities: s.opps.filter((o) => (!cid || o.contactId === cid) && (!pl || o.pipelineId === pl)), meta: { total: s.opps.length } });
  }
  if (p === "/opportunities/" && method === "POST") return change(db, "ghl.misc", GHL_MISC_EMPTY, (s) => { const o = { ...body, id: rid("op"), createdAt: now() }; s.opps.push(o); return json({ opportunity: o }, 201); });
  if ((m = p.match(/^\/opportunities\/([^/]+)$/))) return change(db, "ghl.misc", GHL_MISC_EMPTY, (s) => { const o = s.opps.find((x) => x.id === m[1]); if (!o) return json({ message: "Opportunity not found" }, 404); if (method !== "GET") Object.assign(o, body); return json({ opportunity: o }); });

  // --- location ---
  if ((m = p.match(/^\/locations\/([^/]+)\/tags$/))) {
    const s = await loadState(db, "ghl.contacts", GHL_EMPTY);
    const names = [...new Set(s.contacts.flatMap((c) => c.tags || []))].sort();
    return json({ tags: names.map((name, i) => ({ id: "tag" + i, name })) });
  }
  if ((m = p.match(/^\/locations\/([^/]+)(\/customFields)?$/))) return m[2] ? json({ customFields: [] }) : json({ location: { id: m[1], name: "Demo business", timezone: "Australia/Brisbane" } });

  // --- conversations (texts and emails) ---
  if (p === "/conversations/messages" && method === "POST") return sendMessage(env, body);
  if (p === "/conversations/search") {
    const s = await loadState(db, "ghl.messages", GHL_MSG_EMPTY), cid = q.get("contactId"), lim = Number(q.get("limit") || 20);
    const list = s.convs.filter((c) => !cid || c.contactId === cid).sort((a, b) => (b.lastMessageDate || 0) - (a.lastMessageDate || 0));
    return json({ conversations: list.slice(0, lim).map(({ messages, ...c }) => c), total: list.length });
  }
  if ((m = p.match(/^\/conversations\/([^/]+)\/messages$/))) {
    const s = await loadState(db, "ghl.messages", GHL_MSG_EMPTY), conv = s.convs.find((c) => c.id === m[1]);
    const all = conv ? conv.messages : [], before = q.get("lastMessageId"), lim = Number(q.get("limit") || 20);
    const start = before ? all.findIndex((x) => x.id === before) + 1 : 0, page = all.slice(start, start + lim);
    return json({ messages: { lastMessageId: page.length ? page[page.length - 1].id : null, nextPage: start + lim < all.length, messages: page } });
  }
  if ((m = p.match(/^\/conversations\/messages\/email\/([^/]+)$/))) {
    const s = await loadState(db, "ghl.messages", GHL_MSG_EMPTY);
    for (const c of s.convs) for (const x of c.messages) if (x.meta?.email?.messageIds?.includes(m[1])) return json({ emailMessage: { id: m[1], contactId: c.contactId, subject: x.meta.email.subject, body: x.body, from: "office@demo.invalid", to: [x.to || ""], dateAdded: x.dateAdded } });
    return json({ message: "Not found" }, 404);
  }
  if ((m = p.match(/^\/conversations\/messages\/([^/]+)$/))) return json({ message: { id: m[1], status: "delivered" } });

  // --- Social Planner (posts are kept, never published anywhere) ---
  if ((m = p.match(/^\/social-media-posting\/[^/]+\/(accounts|posts)(?:\/([^/]+))?$/))) {
    if (m[1] === "accounts") return json({ success: true, results: { accounts: (await loadState(db, "ghl.misc", GHL_MISC_EMPTY)).social } });
    return change(db, "ghl.misc", GHL_MISC_EMPTY, (s) => {
      if (!m[2] && method === "POST") { const post = { _id: rid("post"), ...body, status: "scheduled" }; s.posts.push(post); return json({ success: true, results: { post: { _id: post._id, status: "scheduled" } } }, 201); }
      const post = s.posts.find((x) => x._id === m[2]);
      if (method === "DELETE") { s.posts = s.posts.filter((x) => x._id !== m[2]); return json({ success: true }); }
      const status = post && Date.parse(post.scheduleDate) < Date.now() ? "published" : "scheduled";
      return json({ success: true, results: { post: { _id: m[2], status } } });
    });
  }

  // --- the old HighLevel invoices (classic screens) ---
  if (p.startsWith("/invoices")) return json(method === "POST" ? { _id: rid("ghlinv"), success: true } : { invoices: [], total: 0 });

  return json(method === "GET" ? {} : { success: true });
}

/** A text or email "sent" through HighLevel: kept in the contact's conversation and the Demo outbox. */
async function sendMessage(env, body) {
  const db = env.DB, type = String(body?.type || "SMS"), isEmail = /email/i.test(type);
  const cs = await loadState(db, "ghl.contacts", GHL_EMPTY);
  const c = cs.contacts.find((x) => x.id === body?.contactId);
  if (!c) return json({ message: "Contact not found" }, 400);
  const to = isEmail ? (body.emailTo || c.email) : c.phone;
  if (!to) return json({ message: isEmail ? "Contact has no email address" : "Contact has no phone number" }, 422);
  const id = rid("msg"), emailId = isEmail ? rid("em") : null, text = isEmail ? (body.html || body.message || "") : (body.message || "");
  await change(db, "ghl.messages", GHL_MSG_EMPTY, (s) => {
    let conv = s.convs.find((x) => x.contactId === c.id);
    if (!conv) { conv = { id: rid("conv"), contactId: c.id, fullName: fullName(c), messages: [] }; s.convs.push(conv); }
    conv.messages.unshift({ id, messageType: isEmail ? "TYPE_EMAIL" : "TYPE_SMS", direction: "outbound", body: text, to, dateAdded: now(), status: "delivered", attachments: body.attachments || [], ...(isEmail ? { meta: { email: { messageIds: [emailId], subject: body.subject || "" } } } : {}) });
    Object.assign(conv, { lastMessageBody: isEmail ? (body.subject || "Email") : text, lastMessageType: isEmail ? "TYPE_EMAIL" : "TYPE_SMS", lastMessageDirection: "outbound", lastMessageDate: Date.now(), unreadCount: 0 });
  });
  const att = (body.attachments || []).length ? "\n\nAttachments: " + body.attachments.join(", ") : "";
  await addToOutbox(db, { channel: isEmail ? "email" : "sms", via: "HighLevel", toName: fullName(c), toAddress: to, subject: isEmail ? body.subject || "" : null, body: text + att, contactId: c.id });
  return json({ messageId: id, conversationId: "conv", ...(isEmail ? { emailMessageId: emailId } : {}), msg: "Message queued" });
}

// ---------- Xero ----------
export const XERO_EMPTY = { invoices: [], payments: [], contacts: [], seq: 0, payroll: { employees: [], timesheets: [], payruns: [], leave: [], funds: [] } };
const TENANT = { tenantId: "demo-tenant", tenantName: "Demo business (pretend Xero)" };

function xeroContact(s, c = {}) {
  let found = c.ContactID ? s.contacts.find((x) => x.ContactID === c.ContactID) : s.contacts.find((x) => x.Name === c.Name);
  if (!found) { found = { ContactID: c.ContactID || rid("xc"), Name: c.Name || "Customer", EmailAddress: c.EmailAddress || "" }; s.contacts.push(found); }
  if (c.EmailAddress && !found.EmailAddress) found.EmailAddress = c.EmailAddress;
  return found;
}
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);

/** A small, valid one-page PDF with a few lines of text (the pretend Xero's invoice PDF). */
export function tinyPdf(lines) {
  const esc = (s) => String(s).replace(/[\\()]/g, (c) => "\\" + c).replace(/[^\x20-\x7e]/g, "-");
  const stream = "BT /F1 12 Tf 60 780 Td 16 TL " + lines.map((l) => "(" + esc(l) + ") Tj T*").join(" ") + " ET";
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n"; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += (i + 1) + " 0 obj\n" + o + "\nendobj\n"; });
  const x = out.length;
  out += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n" + offs.map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("") + "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\nstartxref\n" + x + "\n%%EOF";
  return new TextEncoder().encode(out);
}

async function xero(env, url, method, body, headers) {
  const db = env.DB, p = url.pathname, q = url.searchParams;
  let m;
  if (url.hostname === "identity.xero.com") return json({ access_token: "demo-access", refresh_token: "demo-refresh", expires_in: 1800, scope: "offline_access accounting.transactions accounting.settings" });
  if (p === "/connections") return json([TENANT]);
  if (p.startsWith("/payroll.xro/1.0/")) return xeroPayroll(env, p.slice("/payroll.xro/1.0".length), method, body);
  const A = "/api.xro/2.0";
  if (p === A + "/Organisation") return json({ Organisations: [{ Name: TENANT.tenantName, BaseCurrency: "AUD", CountryCode: "AU", FinancialYearEndDay: 30, FinancialYearEndMonth: 6 }] });
  if (p === A + "/Accounts") return json({ Accounts: [
    { AccountID: "acc090", Code: "090", Name: "Business Bank Account", Type: "BANK", Status: "ACTIVE" }, { AccountID: "acc091", Code: "091", Name: "Stripe Clearing", Type: "BANK", Status: "ACTIVE" },
    { AccountID: "acc200", Code: "200", Name: "Sales", Type: "REVENUE", Status: "ACTIVE" }, { AccountID: "acc201", Code: "201", Name: "Sales – Termite", Type: "REVENUE", Status: "ACTIVE" }] });
  if (p === A + "/Items") return json({ Items: [] });
  if (p === A + "/TrackingCategories") return json({ TrackingCategories: [] });
  if (p === A + "/BrandingThemes") return json({ BrandingThemes: [{ BrandingThemeID: "11111111-1111-4111-8111-111111111111", Name: "Standard" }] });
  if (p === A + "/CreditNotes" || p === A + "/BankTransactions") return json({ [p.split("/").pop()]: [] });
  if (p === A + "/Contacts") return json({ Contacts: (await loadState(db, "xero", XERO_EMPTY)).contacts });

  if (p === A + "/Invoices" && (method === "POST" || method === "PUT")) {
    return change(db, "xero", XERO_EMPTY, (s) => {
      const out = [];
      for (const inv of body?.Invoices || [body]) {
        if (inv.InvoiceNumber && s.invoices.some((i) => i.InvoiceNumber === inv.InvoiceNumber && i.Status !== "VOIDED")) return json({ Elements: [{ ValidationErrors: [{ Message: "Invoice # must be unique" }] }] }, 400);
        const total = Math.round((inv.LineItems || []).reduce((t, l) => t + Number(l.Quantity || 1) * Number(l.UnitAmount || 0), 0) * 100) / 100;
        const date = inv.Date || now().slice(0, 10);
        const rec = { InvoiceID: rid("xinv"), InvoiceNumber: inv.InvoiceNumber || "INV-" + String(++s.seq).padStart(4, "0"), Type: inv.Type || "ACCREC", Status: inv.Status || "AUTHORISED",
          Date: date, DueDate: inv.DueDate || addDays(date, 14), Reference: inv.Reference || "", LineItems: inv.LineItems || [], Total: total, SubTotal: total, AmountDue: total, AmountPaid: 0, Contact: xeroContact(s, inv.Contact), UpdatedDateUTC: now() };
        s.invoices.push(rec); out.push(rec);
      }
      return json({ Invoices: out });
    });
  }
  if ((m = p.match(new RegExp("^" + A + "/Invoices/([^/]+)/(Email|OnlineInvoice|History)$")))) {
    const s = await loadState(db, "xero", XERO_EMPTY), rec = s.invoices.find((i) => i.InvoiceID === m[1] || i.InvoiceNumber === m[1]);
    if (!rec) return json({ Message: "Invoice not found" }, 404);
    if (m[2] === "OnlineInvoice") return json({ OnlineInvoices: [{ OnlineInvoiceUrl: (env.REQUEST_ORIGIN || env.PUBLIC_BASE_URL || "") + "/demo/xero/" + rec.InvoiceID }] });
    if (m[2] === "History") return json({ HistoryRecords: [] });
    await addToOutbox(db, { channel: "email", via: "Xero", toName: rec.Contact?.Name, toAddress: rec.Contact?.EmailAddress || "(the customer's email in Xero)", subject: "Invoice " + rec.InvoiceNumber, body: `Invoice ${rec.InvoiceNumber} for $${rec.Total.toFixed(2)}, due ${rec.DueDate}. Amount still owing: $${rec.AmountDue.toFixed(2)}.` });
    await change(db, "xero", XERO_EMPTY, (st) => { const r = st.invoices.find((i) => i.InvoiceID === rec.InvoiceID); if (r) r.SentToContact = true; });
    return new Response(null, { status: 204 });
  }
  if ((m = p.match(new RegExp("^" + A + "/Invoices/([^/]+)$")))) {
    if (method === "GET") {
      const s = await loadState(db, "xero", XERO_EMPTY), rec = s.invoices.find((i) => i.InvoiceID === m[1] || i.InvoiceNumber === m[1]);
      if (!rec) return json({ Message: "Invoice not found" }, 404);
      if (/pdf/i.test(headers.Accept || headers.accept || "")) return new Response(tinyPdf([`Tax invoice ${rec.InvoiceNumber}  (pretend Xero - demo only)`, rec.Contact?.Name || "", ...rec.LineItems.map((l) => `${l.Quantity || 1} x ${l.Description || "Item"}  $${Number(l.UnitAmount || 0).toFixed(2)}`), `Total $${rec.Total.toFixed(2)}`, `Amount due $${rec.AmountDue.toFixed(2)} by ${rec.DueDate}`]), { headers: { "Content-Type": "application/pdf" } });
      return json({ Invoices: [rec] });
    }
    return change(db, "xero", XERO_EMPTY, (s) => {
      const rec = s.invoices.find((i) => i.InvoiceID === m[1]); if (!rec) return json({ Message: "Invoice not found" }, 404);
      const upd = body?.Invoices ? body.Invoices[0] : body || {};
      if (upd.Status === "VOIDED" || upd.Status === "DELETED") {
        if (rec.AmountPaid > 0) return json({ Elements: [{ ValidationErrors: [{ Message: "Invoice not of valid status for modification" }] }] }, 400);
        rec.Status = "VOIDED"; return json({ Invoices: [rec] });
      }
      if (upd.SentToContact) rec.SentToContact = true;
      if (upd.LineItems) { const total = Math.round(upd.LineItems.reduce((t, l) => t + Number(l.Quantity || 1) * Number(l.UnitAmount || 0), 0) * 100) / 100; Object.assign(rec, { LineItems: upd.LineItems, Total: total, SubTotal: total, AmountDue: Math.round((total - rec.AmountPaid) * 100) / 100 }); }
      if (upd.DueDate) rec.DueDate = upd.DueDate;
      if (upd.Reference !== undefined) rec.Reference = upd.Reference;
      rec.UpdatedDateUTC = now();
      return json({ Invoices: [rec] });
    });
  }
  if (p === A + "/Invoices") {
    const s = await loadState(db, "xero", XERO_EMPTY);
    const ids = (q.get("IDs") || "").split(",").filter(Boolean), where = q.get("where") || "", page = Number(q.get("page") || 1);
    let list = ids.length ? s.invoices.filter((i) => ids.includes(i.InvoiceID)) : s.invoices;
    if (/ACCPAY/.test(where)) list = [];
    if (!ids.length && page > 1) list = [];
    return json({ Invoices: list });
  }
  if (p === A + "/Payments") {
    if (method === "GET") return json({ Payments: (await loadState(db, "xero", XERO_EMPTY)).payments.map((x) => x.out) });
    return change(db, "xero", XERO_EMPTY, (s) => {
      const key = headers["Idempotency-Key"] || headers["idempotency-key"];
      const dup = key && s.payments.find((x) => x.key === key); if (dup) return json({ Payments: [dup.out] });
      const pay = (body?.Payments || [body])[0], rec = s.invoices.find((i) => i.InvoiceID === pay?.Invoice?.InvoiceID);
      if (!rec) return json({ Elements: [{ ValidationErrors: [{ Message: "Invoice could not be found" }] }] }, 400);
      const amt = Number(pay.Amount || 0);
      if (amt > rec.AmountDue + 0.001) return json({ Elements: [{ ValidationErrors: [{ Message: "Payment amount exceeds the amount outstanding on this document" }] }] }, 400);
      rec.AmountDue = Math.round((rec.AmountDue - amt) * 100) / 100; rec.AmountPaid = Math.round((rec.AmountPaid + amt) * 100) / 100;
      if (rec.AmountDue <= 0) { rec.Status = "PAID"; rec.FullyPaidOnDate = pay.Date || now().slice(0, 10); }
      const out = { PaymentID: rid("xpay"), Amount: amt, Date: pay.Date || now().slice(0, 10), Invoice: { InvoiceID: rec.InvoiceID, InvoiceNumber: rec.InvoiceNumber }, Reference: pay.Reference || "" };
      s.payments.push({ key, out }); return json({ Payments: [out] });
    });
  }
  return json(method === "GET" ? {} : { Message: "Not in the pretend Xero" }, method === "GET" ? 200 : 404);
}

async function xeroPayroll(env, path, method, body) {
  const db = env.DB;
  if (path === "/PayrollCalendars") return json({ PayrollCalendars: [{ PayrollCalendarID: "cal-weekly", Name: "Weekly", CalendarType: "WEEKLY", StartDate: "/Date(" + Date.parse("2026-01-05T00:00:00Z") + "+0000)/" }] });
  if (path === "/PayItems") return json({ PayItems: { EarningsRates: [{ EarningsRateID: "er-ord", Name: "Ordinary Hours" }, { EarningsRateID: "er-ot", Name: "Overtime Hours (exempt from super)" }, { EarningsRateID: "er-sat", Name: "Saturday" }],
    LeaveTypes: [{ LeaveTypeID: "lt-annual", Name: "Annual Leave" }, { LeaveTypeID: "lt-personal", Name: "Personal/Carer's Leave" }] } });
  const lists = { "/Employees": ["employees", "EmployeeID", "Employees"], "/Timesheets": ["timesheets", "TimesheetID", "Timesheets"], "/PayRuns": ["payruns", "PayRunID", "PayRuns"], "/LeaveApplications": ["leave", "LeaveApplicationID", "LeaveApplications"], "/Superfunds": ["funds", "SuperFundID", "SuperFunds"] };
  const base = Object.keys(lists).find((k) => path === k || path.startsWith(k + "/"));
  if (!base) return json({ Message: "Not in the pretend Xero" }, 404);
  const [key, idName, outName] = lists[base], id = path.slice(base.length + 1);
  if (method === "GET") { const s = await loadState(db, "xero", XERO_EMPTY); const all = s.payroll[key] || []; return json({ [outName]: id ? all.filter((x) => x[idName] === id) : all }); }
  return change(db, "xero", XERO_EMPTY, (s) => {
    const all = (s.payroll[key] = s.payroll[key] || []), item = (Array.isArray(body) ? body[0] : body) || {};
    if (id) { const i = all.findIndex((x) => x[idName] === id); if (i >= 0) all[i] = { ...all[i], ...item, [idName]: id }; return json({ [outName]: [all[i]] }); }
    const rec = { ...item, [idName]: rid(key), ...(key === "payruns" ? { PayRunStatus: "DRAFT" } : {}) }; all.push(rec); return json({ [outName]: [rec] });
  });
}

// ---------- Stripe (card payments: a pretend checkout page in the demo itself) ----------
export const STRIPE_EMPTY = { sessions: [] };
async function stripe(env, url, method, form) {
  const db = env.DB, p = url.pathname;
  let m;
  if (p === "/v1/checkout/sessions" && method === "POST") {
    return change(db, "stripe", STRIPE_EMPTY, (s) => {
      const id = rid("cs_demo");
      const origin = env.REQUEST_ORIGIN || env.PUBLIC_BASE_URL || "";
      const sess = { id, object: "checkout.session", status: "open", payment_status: "unpaid", url: origin + "/demo/pay/" + id,
        amount_total: Number(form["line_items[0][price_data][unit_amount]"] || 0), currency: form["line_items[0][price_data][currency]"] || "aud",
        description: form["line_items[0][price_data][product_data][name]"] || "Payment", client_reference_id: form.client_reference_id || null,
        metadata: Object.fromEntries(Object.entries(form).filter(([k]) => k.startsWith("metadata[")).map(([k, v]) => [k.slice(9, -1), v])),
        expires_at: Number(form.expires_at || Math.floor(Date.now() / 1000) + 86400), success_url: form.success_url || "", cancel_url: form.cancel_url || "", customer_email: form.customer_email || null, payment_intent: null, created: Math.floor(Date.now() / 1000) };
      s.sessions.push(sess); return json(sess);
    });
  }
  if ((m = p.match(/^\/v1\/checkout\/sessions\/([^/]+)(\/expire)?$/))) {
    if (!m[2]) { const sess = (await loadState(db, "stripe", STRIPE_EMPTY)).sessions.find((x) => x.id === m[1]); return sess ? json(sess) : json({ error: { message: "No such checkout.session" } }, 404); }
    return change(db, "stripe", STRIPE_EMPTY, (s) => { const sess = s.sessions.find((x) => x.id === m[1]); if (!sess) return json({ error: { message: "No such checkout.session" } }, 404); if (sess.status === "open") sess.status = "expired"; return json(sess); });
  }
  return json({ error: { message: "Not in the pretend Stripe" } }, 404);
}

/** Marks a pretend checkout as paid (the demo's "Pretend it was paid" button). Returns the session, or null. */
export async function pretendPaid(env, id) {
  return change(env.DB, "stripe", STRIPE_EMPTY, (s) => {
    const sess = s.sessions.find((x) => x.id === id);
    if (!sess || sess.status !== "open") return sess || null;
    Object.assign(sess, { status: "complete", payment_status: "paid", payment_intent: "pi_demo_" + id.slice(-10) });
    return sess;
  });
}
export async function getSession(env, id) {
  return (await loadState(env.DB, "stripe", STRIPE_EMPTY)).sessions.find((x) => x.id === id) || null;
}

// ---------- the doorway ----------
/** fetch() for the demo copy: pretend services answer, public data passes, anything else is refused. */
export function makeDemoFetch(getEnv, realFetch) {
  return async function demoFetch(input, init = {}) {
    const req = input instanceof Request ? input : null;
    const url = new URL(req ? req.url : String(input));
    const method = String(init.method || req?.method || "GET").toUpperCase();
    if (PASS_HOSTS.has(url.hostname)) return realFetch(input, init);
    const env = getEnv();
    if (!env?.DB) return new Response("Demo: no database", { status: 503 });
    const headers = Object.fromEntries(new Headers(init.headers || req?.headers || {}).entries());
    let raw = init.body ?? (req && method !== "GET" ? await req.text() : undefined);
    if (raw instanceof URLSearchParams) raw = raw.toString();
    const text = typeof raw === "string" ? raw : raw ? await new Response(raw).text() : "";
    const asJson = () => { try { return text ? JSON.parse(text) : {}; } catch { return {}; } };
    try {
      if (url.hostname === "services.leadconnectorhq.com") return await ghl(env, url, method, asJson());
      if (url.hostname === "api.xero.com" || url.hostname === "identity.xero.com") return await xero(env, url, method, asJson(), headers);
      if (url.hostname === "api.stripe.com") return await stripe(env, url, method, Object.fromEntries(new URLSearchParams(text)));
    } catch (err) {
      console.error("Demo pretend service failed", url.hostname, url.pathname, err);
      return json({ message: "The demo's pretend service had a problem: " + (err?.message || err) }, 500);
    }
    // Square, other mail and anything not listed above: refused, so the demo can never reach a real account.
    return json({ message: "Not available in the demo (" + url.hostname + ")" }, 503);
  };
}
