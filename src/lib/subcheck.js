// Update 113: subcontractors sign in as technicians. While a licence or insurance on file (their company's, or their own) has
// expired, they can't sign in – unless that's switched off for them in Settings › Users.
import { brisbaneToday } from "./http.js";

const KIND_NAMES = { pest: "pest management licence", fumigation: "fumigation licence", qbcc: "QBCC licence", driver: "driver licence", first_aid: "first aid",
  white_card: "white card", heights: "working at heights", confined: "confined spaces", ewp: "EWP licence", public_liability: "public liability insurance",
  workers_comp: "workers' compensation insurance", other: "document" };

/** Expired (and soon expiring) licences and insurance for a subcontractor's company and the person. */
export async function subProblems(env, { subcontractorId, userId }) {
  if (!subcontractorId) return { expired: [], soon: [] };
  const today = brisbaneToday(), soonDay = new Date(Date.parse(today + "T00:00:00Z") + 30 * 864e5).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(
    `SELECT kind, label, expires_on FROM hr_licences WHERE archived_at IS NULL AND expires_on IS NOT NULL AND expires_on != '' AND expires_on <= ?
       AND ((owner_kind = 'sub' AND owner_id = ?) OR (owner_kind = 'staff' AND owner_id = ?)) ORDER BY expires_on`
  ).bind(soonDay, subcontractorId, userId || "").all();
  const name = (r) => (r.kind === "other" && r.label ? r.label : KIND_NAMES[r.kind] || r.kind);
  return {
    expired: results.filter((r) => r.expires_on < today).map((r) => ({ name: name(r), expires: r.expires_on })),
    soon: results.filter((r) => r.expires_on >= today).map((r) => ({ name: name(r), expires: r.expires_on }))
  };
}

/** The reason a subcontractor can't sign in, or "" when they can. */
export async function subBlockReason(env, userId) {
  const u = await env.DB.prepare("SELECT id, subcontractor_id, sub_block_expired FROM users WHERE id = ?").bind(userId).first().catch(() => null);
  if (!u || !u.subcontractor_id || !Number(u.sub_block_expired)) return "";
  const p = await subProblems(env, { subcontractorId: u.subcontractor_id, userId: u.id });
  if (!p.expired.length) return "";
  return "Your " + p.expired.map((x) => x.name).join(", ") + " on file with us has expired. Send the office your renewal and they'll update it so you can sign in.";
}
