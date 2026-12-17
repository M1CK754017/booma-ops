/*
 * Update 121: customers who belong to a company Booma subcontracts for (Michael, 17 Dec 2026: "customers that belong to Conquest Pest
 * Control … they don't belong to Booma so I can't market to them. I still need to manage the job").
 * Such a customer has customers.owner_company_id set. Job messages still go (on my way, running late, pre-service advice, confirmations),
 * but nothing that markets: no review requests or review tags, no 12-month nurture tag, no after-job or service-due reminders, no win-back,
 * no "services due" texts, no bulk texts, and they're left out of the lead-source numbers. In HighLevel the contact carries the tag
 * `booma-subcontract`, so HighLevel workflows can leave it out too. Their reports default to "for <company>" (billed to the company).
 */
export const SUBCONTRACT_TAG = "booma-subcontract";

/** SQL condition: customer alias `c` is Booma's own (not a company's). */
export const OWN_CUSTOMER = "c.owner_company_id IS NULL";

/** The company a customer belongs to, or null. By Booma id or HighLevel contact id. */
export async function ownerOf(env, { customerId, contactId } = {}) {
  if (!customerId && !contactId) return null;
  const row = await env.DB.prepare(`SELECT c.owner_company_id AS id, co.name FROM customers c LEFT JOIN companies co ON co.id = c.owner_company_id
      WHERE ${customerId ? "c.id = ?" : "c.ghl_contact_id = ?"} AND c.owner_company_id IS NOT NULL LIMIT 1`).bind(customerId || contactId).first().catch(() => null);
  return row && row.id ? { companyId: row.id, companyName: row.name || "the company" } : null;
}
