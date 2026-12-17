/*
 * Update 105: Price list ↔ Xero items. Xero is the master list (Michael, 13 Dec 2026).
 *  - Sync from Xero: preview first (new / changed / same, and any sales account Xero doesn't have), then apply. Matches Booma items by
 *    code, or by exact name for items added before codes existed. Pricing basis and division aren't in Xero – they stay as set in Booma.
 *    Xero item prices are treated as excluding GST unless Settings says otherwise; Booma's price list is incl GST.
 *  - Paste from a spreadsheet: a table with a header row (Item code, Item name, Sales description, Sales account, Pricing basis,
 *    Business division, Price incl GST …) – for the columns Xero doesn't hold.
 *  - Item links: which item an automatic line uses.
 */
import { HttpError, json, readJson, newId, nowIso } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { getItems, getAccounts, connectionStatus } from "../lib/xero.js";
import { PRICING_BASES, ITEM_LINK_DEFAULTS, ITEM_LINK_LABELS, cleanCode, cleanAccount, cleanBasis, itemLinks } from "../lib/items.js";

const money = (n) => Math.round(Number(n) * 100) / 100;
const text = (v, n) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
const normName = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

async function syncSettings(env) {
  try { const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'item_sync'").first(); return { xeroPricesIncludeGst: false, ...(r ? JSON.parse(r.value) : {}) }; }
  catch { return { xeroPricesIncludeGst: false }; }
}
const putSetting = (env, key, v) => env.DB.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, JSON.stringify(v)).run();

/** What a sync would do. */
async function syncPlan(env) {
  const [items, accounts, cfg] = await Promise.all([getItems(env), getAccounts(env), syncSettings(env)]);
  const acc = new Map(accounts.map((a) => [a.code, a]));
  const { results: mine } = await env.DB.prepare("SELECT * FROM services").all();
  const byCode = new Map(mine.filter((s) => s.item_code).map((s) => [s.item_code, s])), byName = new Map(mine.filter((s) => !s.item_code).map((s) => [normName(s.name), s]));
  const gst = (i) => (i.unitPrice == null ? null : cfg.xeroPricesIncludeGst || !/OUTPUT/i.test(i.taxType || "OUTPUT") ? money(i.unitPrice) : money(i.unitPrice * 1.1));
  const rows = items.filter((i) => i.isSold && cleanCode(i.code)).map((i) => {
    const code = cleanCode(i.code), cur = byCode.get(code) || byName.get(normName(i.name)) || null;
    const want = { item_code: code, name: text(i.name, 120), description: text(i.description, 300) || null, unit_price: gst(i), sales_account: cleanAccount(i.account) || null, xero_item_id: i.id };
    const a = want.sales_account ? acc.get(want.sales_account) : null;
    const accountProblem = !want.sales_account ? "No sales account on this item in Xero" : !a ? `Account ${want.sales_account} isn't in Xero's chart of accounts` : a.status && a.status !== "ACTIVE" ? `Account ${want.sales_account} is archived in Xero` : "";
    const changes = cur ? ["name", "description", "unit_price", "sales_account", "item_code"].filter((k) => String(cur[k] ?? "") !== String(want[k] ?? "")) : [];
    return { ...want, accountName: a ? a.name : "", accountProblem, action: !cur ? "new" : changes.length ? "update" : cur.xero_item_id !== i.id ? "link" : "same",
      bymName: !!(cur && !cur.item_code), serviceId: cur ? cur.id : null, changes, before: cur ? { name: cur.name, unit_price: cur.unit_price, sales_account: cur.sales_account } : null };
  });
  const inXero = new Set(rows.map((r) => r.item_code));
  const onlyInBooma = mine.filter((s) => s.active && s.item_code && !inXero.has(s.item_code)).map((s) => ({ id: s.id, item_code: s.item_code, name: s.name }));
  return { rows, onlyInBooma, xeroPricesIncludeGst: cfg.xeroPricesIncludeGst };
}

async function upsert(env, w, existingId) {
  if (existingId) {
    await env.DB.prepare("UPDATE services SET item_code = ?, name = ?, description = ?, unit_price = ?, sales_account = ?, xero_item_id = COALESCE(?, xero_item_id), synced_at = ?, active = 1 WHERE id = ?")
      .bind(w.item_code, w.name, w.description, w.unit_price, w.sales_account, w.xero_item_id || null, w.xero_item_id ? nowIso() : null, existingId).run();
    if (w.pricing_basis !== undefined || w.division !== undefined)
      await env.DB.prepare("UPDATE services SET pricing_basis = COALESCE(?, pricing_basis), division = COALESCE(?, division) WHERE id = ?").bind(w.pricing_basis || null, w.division || null, existingId).run();
    return existingId;
  }
  const id = newId("svc");
  const n = (await env.DB.prepare("SELECT COALESCE(MAX(sort_order), 0) AS m FROM services").first()).m;
  await env.DB.prepare("INSERT INTO services (id, name, description, unit_price, active, sort_order, item_code, sales_account, pricing_basis, division, xero_item_id, synced_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, w.name, w.description, w.unit_price, Number(n) + 10, w.item_code, w.sales_account, w.pricing_basis || null, w.division || null, w.xero_item_id || null, w.xero_item_id ? nowIso() : null).run();
  return id;
}

/** Parse a pasted table (tabs or commas) with a header row. */
export function parsePaste(textIn) {
  const lines = String(textIn || "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) throw new HttpError(400, "Paste the whole table, including its header row.");
  const sep = lines[0].includes("\t") ? "\t" : ",";
  const split = (l) => (sep === "\t" ? l.split("\t") : l.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"'))).map((c) => c.trim());
  const head = split(lines[0]).map((h) => h.toLowerCase());
  const col = (...names) => head.findIndex((h) => names.some((n) => h === n || h.startsWith(n)));
  const ix = { code: col("item code", "code"), name: col("item name", "name"), desc: col("sales description", "description"), account: col("sales account", "account"),
    basis: col("pricing basis", "basis"), division: col("business division", "division"), inc: col("price incl gst", "price inc", "price (inc"), ex: col("price excl gst", "price ex", "price (ex") };
  if (ix.code < 0 || ix.name < 0) throw new HttpError(400, "The header row needs at least \"Item code\" and \"Item name\" columns.");
  const num = (v) => { const n = Number(String(v || "").replace(/[$,\s]/g, "")); return String(v || "").trim() && Number.isFinite(n) ? n : null; };
  return lines.slice(1).map((l, i) => {
    const c = split(l), get = (k) => (ix[k] >= 0 ? c[ix[k]] || "" : "");
    const code = cleanCode(get("code")), inc = num(get("inc")), ex = num(get("ex"));
    return { row: i + 2, item_code: code, name: text(get("name"), 120), description: text(get("desc"), 300) || null, sales_account: cleanAccount(get("account")) || null,
      pricing_basis: cleanBasis(get("basis")) || null, division: text(get("division"), 80) || null,
      unit_price: inc != null ? money(inc) : ex != null ? money(ex * 1.1) : null, problem: !code ? "No usable item code" : !text(get("name"), 120) ? "No item name" : "" };
  });
}

export function registerItemRoutes(router) {
  router.get("/api/settings/item-links", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    return json({ success: true, links: await itemLinks(env), labels: ITEM_LINK_LABELS, defaults: ITEM_LINK_DEFAULTS, bases: PRICING_BASES, sync: await syncSettings(env) });
  });
  router.put("/api/settings/item-links", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request), cur = await itemLinks(env);
    for (const k of Object.keys(ITEM_LINK_DEFAULTS)) if (typeof b[k] === "string") cur[k] = cleanCode(b[k]);
    await putSetting(env, "item_links", cur);
    if (typeof b.xeroPricesIncludeGst === "boolean") await putSetting(env, "item_sync", { ...(await syncSettings(env)), xeroPricesIncludeGst: b.xeroPricesIncludeGst });
    return json({ success: true, links: cur });
  });

  router.post("/api/settings/services/xero-preview", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    if (!(await connectionStatus(env)).connected) throw new HttpError(409, "Connect Xero first (Settings › Money › Invoicing & Xero).");
    return json({ success: true, ...(await syncPlan(env)) });
  });
  router.post("/api/settings/services/xero-sync", async ({ env, user }) => {
    requireRole(user, "admin");
    if (!(await connectionStatus(env)).connected) throw new HttpError(409, "Connect Xero first (Settings › Money › Invoicing & Xero).");
    const plan = await syncPlan(env);
    let added = 0, updated = 0;
    for (const r of plan.rows) {
      if (r.action === "same") continue;
      const clash = await env.DB.prepare("SELECT id FROM services WHERE item_code = ? AND id != ?").bind(r.item_code, r.serviceId || "").first();
      if (clash && !r.serviceId) { await upsert(env, r, clash.id); updated++; continue; }
      await upsert(env, r, r.serviceId); r.serviceId ? updated++ : added++;
    }
    await putSetting(env, "item_sync", { ...(await syncSettings(env)), lastSyncAt: nowIso(), lastSyncBy: user.name || user.email });
    return json({ success: true, added, updated, accountProblems: plan.rows.filter((r) => r.accountProblem).map((r) => ({ code: r.item_code, problem: r.accountProblem })) });
  });

  router.post("/api/settings/services/import", async ({ env, request, user }) => {
    requireRole(user, "admin");
    const b = await readJson(request), rows = parsePaste(b.text);
    if (rows.length > 300) throw new HttpError(400, "That's more than 300 rows.");
    const { results: mine } = await env.DB.prepare("SELECT id, item_code, name FROM services").all();
    const byCode = new Map(mine.filter((s) => s.item_code).map((s) => [s.item_code, s.id])), byName = new Map(mine.filter((s) => !s.item_code).map((s) => [normName(s.name), s.id]));
    const out = rows.map((r) => ({ ...r, action: r.problem ? "skip" : byCode.has(r.item_code) || byName.has(normName(r.name)) ? "update" : "new" }));
    if (!b.apply) return json({ success: true, rows: out });
    let added = 0, updated = 0;
    for (const r of out) {
      if (r.action === "skip") continue;
      const id = byCode.get(r.item_code) || byName.get(normName(r.name)) || null;
      await upsert(env, r, id); id ? updated++ : added++;
      byCode.set(r.item_code, id || "x");
    }
    return json({ success: true, added, updated, skipped: out.filter((r) => r.action === "skip").length });
  });
}
