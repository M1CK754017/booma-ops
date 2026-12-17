/*
 * Update 110: when a report or a completed job needs no (more) invoice. Shared SQL so Home, the lists and the new
 * Company work screen agree. A live invoice = not voided, not still being made, not archived.
 */
const LIVE = "i.status NOT IN ('voided','pending') AND i.archived_at IS NULL";
const LINK_LIVE = `EXISTS (SELECT 1 FROM invoice_links l JOIN invoices i ON i.id = l.invoice_id WHERE ${LIVE} AND (%))`;
const link = (cond) => LINK_LIVE.replace("%", cond);

/** Report `s` is invoiced (on its own, through its job, or linked to an invoice) or marked "No invoice needed". */
export const REPORT_BILLED = `(
  EXISTS (SELECT 1 FROM invoices i WHERE ${LIVE} AND (i.submission_id = s.id OR (s.appointment_id IS NOT NULL AND i.appointment_id = s.appointment_id)))
  OR ${link("l.submission_id = s.id OR (s.appointment_id IS NOT NULL AND l.appointment_id = s.appointment_id)")}
  OR EXISTS (SELECT 1 FROM invoice_waivers w WHERE w.submission_id = s.id OR (s.appointment_id IS NOT NULL AND w.appointment_id = s.appointment_id)))`;

/** Completed job `r` is linked to an invoice, marked "No invoice needed", or was done for a subcontract company (billed in Company work). */
export const JOB_SETTLED = `(
  ${link("l.appointment_id = r.appointment_id OR (r.submission_id IS NOT NULL AND l.submission_id = r.submission_id)")}
  OR EXISTS (SELECT 1 FROM invoice_waivers w WHERE w.appointment_id = r.appointment_id OR (r.submission_id IS NOT NULL AND w.submission_id = r.submission_id))
  OR EXISTS (SELECT 1 FROM form_submissions cs WHERE cs.company_id IS NOT NULL AND cs.status = 'submitted' AND cs.archived_at IS NULL
             AND (cs.id = r.submission_id OR cs.appointment_id = r.appointment_id)))`;

export const WAIVER_REASONS = { warranty: "Warranty or callback", followup: "Free follow-up", included: "Included in another invoice", billed_elsewhere: "Billed by someone else", other: "Other" };
