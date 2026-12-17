/*
 * Update 119: where customers come from (Michael, 16 Dec 2026: "track how the leads were generated – word of mouth, local
 * advertising, Google ads, Meta ads, SEO etc"; kept in Booma only, not sent to Xero).
 *  - Each customer has a lead source from an editable list (Settings › Lead sources). New customers are asked; existing ones are set
 *    on their page or in bulk from Customers › Report.
 *  - Where HighLevel knows (website forms and ads carry its attribution: Paid Search, a Google click id, a Facebook click id…), Booma
 *    fills the source in itself and marks it "from HighLevel". It never overwrites a source someone picked.
 *  - Lead sources report: new leads, quotes, jobs, revenue and average job by source, and – if ad spend is typed in – cost per lead
 *    and per new customer.
 */
import { HttpError, json, readJson, nowIso } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";

export const DEFAULT_LEAD_SOURCES = [
  { id: "referral", label: "Word of mouth / referral" },
  { id: "google_ads", label: "Google Ads" },
  { id: "meta_ads", label: "Facebook / Instagram ads" },
  { id: "seo", label: "Google search / website (SEO)" },
  { id: "gbp", label: "Google Business Profile" },
  { id: "local", label: "Local advertising (signs, letterbox, vehicle)" },
  { id: "repeat", label: "Repeat customer" },
  { id: "agent", label: "Real estate agent / property manager" },
  { id: "other", label: "Other" }
];
const text = (v, n) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
const money = (n) => Math.round(Number(n) * 100) / 100;
const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30);

/** The list, as saved in Settings (hidden ones kept so old customers still show their source). */
export async function getLeadSources(env) {
  const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'lead_sources'").first().catch(() => null);
  if (r) { try { const v = JSON.parse(r.value); if (Array.isArray(v) && v.length) return v; } catch { /* fall back */ } }
  return DEFAULT_LEAD_SOURCES.map((s) => ({ ...s, active: true }));
}

/**
 * A lead source from HighLevel's contact record, or null when it isn't clear. Conservative on purpose: only ad clicks, HighLevel's
 * session source and Google Business Profile are trusted. Contacts Booma itself added ("Booma Operations") are never guessed.
 */
export function guessLeadSource(contact) {
  if (!contact || typeof contact !== "object") return null;
  const src = String(contact.source || "");
  if (/booma operations/i.test(src)) return null;
  const atts = [];
  if (contact.attributionSource && typeof contact.attributionSource === "object") atts.push(contact.attributionSource);
  if (Array.isArray(contact.attributions)) {
    const first = contact.attributions.find((a) => a && a.isFirst) || contact.attributions[0];
    if (first) atts.unshift(first);
  }
  for (const a of atts) {
    const s = (k) => String(a[k] || "").toLowerCase();
    const session = s("sessionSource"), utmSource = s("utmSource"), medium = s("utmMedium") || s("medium"), url = s("url") + " " + s("referrer");
    const why = (label) => ("HighLevel: " + [a.sessionSource, a.utmSource, a.utmMedium || a.medium, label].filter(Boolean).join(" · ")).slice(0, 200);
    if (a.gclid || a.gbraid || a.wbraid || /gclid=/.test(url)) return { source: "google_ads", detail: why("Google Ads click") };
    if (a.fbclid || /fbclid=/.test(url)) return /cpc|paid|ads?$/.test(medium) || /paid/.test(session) ? { source: "meta_ads", detail: why("Facebook click") } : { source: "meta_ads", detail: why("Facebook / Instagram click") };
    if (/paid search/.test(session) || (/google/.test(utmSource) && /cpc|ppc|paid/.test(medium))) return { source: "google_ads", detail: why("") };
    if (/paid social/.test(session) || (/facebook|instagram|^fb$|^ig$|meta/.test(utmSource) && /cpc|ppc|paid|ads?/.test(medium))) return { source: "meta_ads", detail: why("") };
    if (/gmb|google business|google my business|business profile|maps\.google|google\.com\/maps/.test(utmSource + " " + url + " " + src.toLowerCase())) return { source: "gbp", detail: why("Google Business Profile") };
    if (/organic search/.test(session) || (/google|bing/.test(utmSource) && /organic/.test(medium))) return { source: "seo", detail: why("") };
  }
  if (/gmb|google business|google my business/i.test(src)) return { source: "gbp", detail: ("HighLevel: " + src).slice(0, 200) };
  return null;
}

/** Statement that fills in an empty lead source from HighLevel (never overwrites). Returns null when there's nothing to fill. */
export function autoLeadSourceStmt(env, customerId, contact) {
  const g = guessLeadSource(contact);
  if (!g || !customerId) return null;
  return env.DB.prepare("UPDATE customers SET lead_source = ?, lead_source_detail = ?, lead_source_how = 'auto', lead_source_at = ? WHERE id = ? AND (lead_source IS NULL OR lead_source = '')")
    .bind(g.source, g.detail, nowIso(), customerId);
}

/** Same, keyed by HighLevel contact id (for the nightly contact sync, where Booma's own id isn't at hand). */
export function autoLeadSourceByContactStmt(env, contactId, contact) {
  const g = guessLeadSource(contact);
  if (!g || !contactId) return null;
  return env.DB.prepare("UPDATE customers SET lead_source = ?, lead_source_detail = ?, lead_source_how = 'auto', lead_source_at = ? WHERE ghl_contact_id = ? AND (lead_source IS NULL OR lead_source = '')")
    .bind(g.source, g.detail, nowIso(), contactId);
}

async function validSource(env, id) {
  if (id === null || id === "") return null;
  const list = await getLeadSources(env);
  const s = list.find((x) => x.id === id);
  if (!s) throw new HttpError(400, "Choose one of the lead sources in Settings › Lead sources.");
  return s.id;
}

/** Sets a customer's lead source (someone picked it). Used by the customer page, the new-customer form and the bulk action. */
export async function setLeadSource(env, customerIds, source, detail, user) {
  const id = await validSource(env, source);
  const at = nowIso();
  const stmts = customerIds.map((cid) => env.DB.prepare("UPDATE customers SET lead_source = ?, lead_source_detail = ?, lead_source_how = ?, lead_source_at = ?, lead_source_by = ? WHERE id = ?")
    .bind(id, id ? text(detail, 200) || null : null, id ? "picked" : null, id ? at : null, id ? user.id : null, cid));
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  return id;
}

const monthsBack = (n) => {
  const d = new Date(Date.now() + 10 * 3600e3);
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  return out;
};

export async function leadSourceReport(env, { months = 12 } = {}) {
  const ms = monthsBack(months), from = ms[0] + "-01";
  const sources = await getLeadSources(env);
  const q = async (sql, ...args) => (await env.DB.prepare(sql).bind(...args).all()).results;
  const key = "COALESCE(NULLIF(c.lead_source, ''), '')";
  const [leads, won, quotes, jobs, revenue, revenueNew, spend, recorded] = await Promise.all([
    // New leads: customers first added in the period (HighLevel's date added, else when Booma first saw them).
    q(`SELECT ${key} AS s, COUNT(*) AS n FROM customers c WHERE COALESCE(c.ghl_added_at, c.created_at) >= ? AND c.owner_company_id IS NULL GROUP BY s`, from),
    // ...of whom have had a job done
    q(`SELECT ${key} AS s, COUNT(DISTINCT c.id) AS n FROM customers c JOIN job_records r ON r.contact_id = c.ghl_contact_id AND r.completed_at IS NOT NULL AND r.kind = 'job'
       WHERE COALESCE(c.ghl_added_at, c.created_at) >= ? AND c.owner_company_id IS NULL GROUP BY s`, from),
    q(`SELECT ${key} AS s, COUNT(*) AS n, SUM(CASE WHEN q.status IN ('accepted','invoiced') THEN 1 ELSE 0 END) AS accepted FROM quotes q JOIN customers c ON c.id = q.customer_id
       WHERE q.created_at >= ? AND q.status != 'draft' AND c.owner_company_id IS NULL GROUP BY s`, from),
    q(`SELECT ${key} AS s, COUNT(*) AS n FROM job_records r JOIN customers c ON c.ghl_contact_id = r.contact_id
       WHERE r.completed_at IS NOT NULL AND r.kind = 'job' AND COALESCE(r.completed_on, substr(r.completed_at, 1, 10)) >= ? AND c.owner_company_id IS NULL GROUP BY s`, from),
    q(`SELECT ${key} AS s, SUM(i.total) AS t, COUNT(*) AS n FROM invoices i JOIN customers c ON c.id = i.customer_id
       WHERE i.status NOT IN ('voided','pending') AND i.archived_at IS NULL AND i.issued_on >= ? AND c.owner_company_id IS NULL GROUP BY s`, from),
    q(`SELECT ${key} AS s, SUM(i.total) AS t FROM invoices i JOIN customers c ON c.id = i.customer_id
       WHERE i.status NOT IN ('voided','pending') AND i.archived_at IS NULL AND i.issued_on >= ? AND COALESCE(c.ghl_added_at, c.created_at) >= ? AND c.owner_company_id IS NULL GROUP BY s`, from, from),
    q("SELECT source AS s, month, amount FROM lead_spend WHERE month >= ?", ms[0]),
    q(`SELECT COUNT(*) AS n, SUM(CASE WHEN lead_source IS NOT NULL AND lead_source != '' THEN 1 ELSE 0 END) AS set_n,
       SUM(CASE WHEN lead_source_how = 'auto' THEN 1 ELSE 0 END) AS auto_n FROM customers c WHERE COALESCE(c.ghl_added_at, c.created_at) >= ? AND c.owner_company_id IS NULL`, from)
  ]);
  const by = (rows, f = "n") => new Map(rows.map((r) => [r.s, Number(r[f]) || 0]));
  const L = by(leads), W = by(won), Q = by(quotes), QA = by(quotes, "accepted"), J = by(jobs), R = by(revenue, "t"), RN = by(revenueNew, "t"), RI = by(revenue);
  const spendBy = new Map(), spendMonths = {};
  for (const r of spend) {
    spendBy.set(r.s, money((spendBy.get(r.s) || 0) + Number(r.amount)));
    (spendMonths[r.s] = spendMonths[r.s] || {})[r.month] = Number(r.amount);
  }
  const ids = [...sources.map((s) => s.id), ""];
  for (const m of [L, Q, J, R]) for (const k of m.keys()) if (!ids.includes(k)) ids.push(k); // a source removed from the list
  const rows = ids.map((id) => {
    const s = sources.find((x) => x.id === id);
    const r = { id, label: id === "" ? "Not recorded" : s ? s.label : id, active: id === "" || !s || s.active !== false,
      leads: L.get(id) || 0, newCustomers: W.get(id) || 0, quotes: Q.get(id) || 0, quotesAccepted: QA.get(id) || 0, jobs: J.get(id) || 0,
      revenue: money(R.get(id) || 0), invoices: RI.get(id) || 0, revenueNew: money(RN.get(id) || 0), spend: spendBy.get(id) || 0, spendMonths: spendMonths[id] || {} };
    r.avgInvoice = r.invoices ? money(r.revenue / r.invoices) : null;
    r.costPerLead = r.spend && r.leads ? money(r.spend / r.leads) : null;
    r.costPerCustomer = r.spend && r.newCustomers ? money(r.spend / r.newCustomers) : null;
    r.returnOnSpend = r.spend ? money(r.revenueNew / r.spend) : null;
    return r;
  }).filter((r) => r.active || r.leads || r.jobs || r.revenue || r.spend);
  const rec = recorded[0] || {};
  return { months: ms, from, rows, sources, recorded: { leads: Number(rec.n) || 0, withSource: Number(rec.set_n) || 0, auto: Number(rec.auto_n) || 0 } };
}

export function registerLeadRoutes(router) {
  router.get("/api/lead-sources", async ({ env }) => json({ success: true, sources: await getLeadSources(env) }));

  router.put("/api/settings/lead-sources", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request);
    if (!Array.isArray(b.sources) || !b.sources.length) throw new HttpError(400, "Keep at least one lead source.");
    if (b.sources.length > 40) throw new HttpError(400, "That's more than 40 lead sources.");
    const seen = new Set(), out = [];
    for (const s of b.sources) {
      const label = text(s.label, 60);
      if (!label) throw new HttpError(400, "Every lead source needs a name.");
      let id = text(s.id, 30) || slug(label);
      if (!id) throw new HttpError(400, `“${label}” needs letters or numbers in its name.`);
      while (seen.has(id)) id = (id + "_2").slice(0, 30);
      seen.add(id);
      out.push({ id, label, active: s.active !== false });
    }
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('lead_sources', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(out)).run();
    return json({ success: true, sources: out });
  });

  router.get("/api/customers/:id/lead-source", async ({ env, params }) => {
    const c = await env.DB.prepare(`SELECT c.lead_source, c.lead_source_detail, c.lead_source_how, c.lead_source_at, u.name AS by_name FROM customers c
      LEFT JOIN users u ON u.id = c.lead_source_by WHERE c.id = ?`).bind(params.id).first();
    if (!c) throw new HttpError(404, "Customer not found.");
    return json({ success: true, source: c.lead_source || null, detail: c.lead_source_detail || "", how: c.lead_source_how || null, at: c.lead_source_at || null,
      by: c.by_name || null, sources: await getLeadSources(env) });
  });
  router.put("/api/customers/:id/lead-source", async ({ env, params, request, user }) => {
    requireRole(user, "admin", "office");
    const c = await env.DB.prepare("SELECT id FROM customers WHERE id = ?").bind(params.id).first();
    if (!c) throw new HttpError(404, "Customer not found.");
    const b = await readJson(request);
    const source = await setLeadSource(env, [c.id], b.source || null, b.detail, user);
    return json({ success: true, source });
  });
  router.post("/api/customers/lead-source", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    const b = await readJson(request);
    const ids = Array.isArray(b.customerIds) ? [...new Set(b.customerIds.map(String))].slice(0, 501) : [];
    if (!ids.length) throw new HttpError(400, "Choose the customers first.");
    if (ids.length > 500) throw new HttpError(400, "Set up to 500 customers at a time.");
    const source = await setLeadSource(env, ids, b.source || null, b.detail, user);
    return json({ success: true, source, updated: ids.length });
  });

  router.get("/api/reports/lead-sources", async ({ env, user, url }) => {
    requireRole(user, "admin", "office");
    const months = Number(url.searchParams.get("months")) || 12;
    if (![3, 6, 12, 24].includes(months)) throw new HttpError(400, "Choose 3, 6, 12 or 24 months.");
    return json({ success: true, ...(await leadSourceReport(env, { months })) });
  });
  router.put("/api/lead-spend", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request);
    const month = String(b.month || "");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, "Choose the month.");
    const source = await validSource(env, String(b.source || ""));
    if (!source) throw new HttpError(400, "Choose the lead source.");
    if (b.amount === "" || b.amount == null) {
      await env.DB.prepare("DELETE FROM lead_spend WHERE month = ? AND source = ?").bind(month, source).run();
      return json({ success: true, cleared: true });
    }
    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount < 0 || amount > 1000000) throw new HttpError(400, "Enter the amount spent, e.g. 450.");
    await env.DB.prepare("INSERT INTO lead_spend (month, source, amount, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(month, source) DO UPDATE SET amount = excluded.amount, updated_by = excluded.updated_by, updated_at = excluded.updated_at")
      .bind(month, source, money(amount), user.id, nowIso()).run();
    return json({ success: true, amount: money(amount) });
  });
}
