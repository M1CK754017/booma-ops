/*
 * Update 105: item codes. Every quote/invoice line may carry itemCode (a Price list item's code). On the Xero invoice that line
 * then gets the item's own sales account (falling back to Settings › Invoicing's default) and, if the item exists in Xero, its
 * ItemCode. Item links say which item an automatic line uses (pre-inspection agreement, termite plan lines).
 */
export const PRICING_BASES = { fixed: "Fixed", from: "From", indicative: "Indicative", quoted: "Quoted", per_unit: "Per unit" };
export const ITEM_LINK_DEFAULTS = { agreement: "BPC-TI", termiteBarrier: "BPC-TM-CHEM", termiteBait: "BPC-TM-BAIT" };
export const ITEM_LINK_LABELS = { agreement: "Pre-inspection agreement (pay now)", termiteBarrier: "Termite plan – barrier, reticulation and collar lines", termiteBait: "Termite plan – bait station lines" };

export const cleanCode = (v) => { const s = String(v == null ? "" : v).trim().toUpperCase().replace(/\s+/g, "-"); return /^[A-Z0-9][A-Z0-9._\-/]{0,29}$/.test(s) ? s : ""; };
export const cleanAccount = (v) => { const s = String(v == null ? "" : v).trim(); return /^[A-Za-z0-9.\-]{1,10}$/.test(s) ? s : ""; };
export function cleanBasis(v) {
  const s = String(v == null ? "" : v).trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (PRICING_BASES[s]) return s;
  const hit = Object.entries(PRICING_BASES).find(([, label]) => label.toLowerCase() === String(v || "").trim().toLowerCase());
  return hit ? hit[0] : "";
}

export async function itemLinks(env) {
  try { const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'item_links'").first(); return { ...ITEM_LINK_DEFAULTS, ...(r ? JSON.parse(r.value) : {}) }; }
  catch { return { ...ITEM_LINK_DEFAULTS }; }
}
/** The code for an automatic line – only if that item is in the Price list (otherwise no code). */
export async function linkedCode(env, key) {
  const code = cleanCode((await itemLinks(env))[key]);
  if (!code) return null;
  const r = await env.DB.prepare("SELECT item_code FROM services WHERE item_code = ?").bind(code).first().catch(() => null);
  return r ? r.item_code : null;
}
/** Map of code → {item_code, sales_account, xero_item_id, name} for the codes used on these lines. */
export async function itemsFor(env, lines) {
  const codes = [...new Set((lines || []).map((l) => cleanCode(l.itemCode)).filter(Boolean))];
  if (!codes.length) return new Map();
  const { results } = await env.DB.prepare(`SELECT item_code, sales_account, xero_item_id, name, unit_price, pricing_basis FROM services WHERE item_code IN (${codes.map(() => "?").join(",")})`).bind(...codes).all();
  return new Map(results.map((r) => [r.item_code, r]));
}
/** The item a whole option/invoice is "about": the code with the largest value (used for deposits). */
export function mainCode(lines) {
  const by = {};
  for (const l of lines || []) { const c = cleanCode(l.itemCode); if (c) by[c] = (by[c] || 0) + Math.abs((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0)); }
  const best = Object.entries(by).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : null;
}
/**
 * Update 119: the revenue account on each line – its item's sales account, otherwise the account chosen on the line. A line below
 * $0 (e.g. "Less deposit") with neither follows the first line that has one, so the deposit comes off the same revenue.
 * Returns the positions (0-based) of lines still without an account (they'd go to the default account).
 */
export function applyLineAccounts(lineItems, items) {
  for (const l of lineItems) {
    const it = l.itemCode ? items.get(l.itemCode) : null;
    if (l.itemCode && !it) delete l.itemCode;
    const chosen = cleanAccount(l.accountCode);
    if (it && it.sales_account) l.accountCode = it.sales_account; else if (chosen) l.accountCode = chosen; else delete l.accountCode;
  }
  const first = lineItems.find((l) => l.accountCode && Number(l.unitPrice) > 0);
  for (const l of lineItems) if (!l.accountCode && Number(l.unitPrice) < 0 && first) l.accountCode = first.accountCode;
  return lineItems.map((l, i) => (l.accountCode ? -1 : i)).filter((i) => i >= 0);
}

export const codesOn = (lines) => [...new Set((lines || []).map((l) => cleanCode(l.itemCode)).filter(Boolean))];
