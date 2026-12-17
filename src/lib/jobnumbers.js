/*
 * Job numbers (update 45): BPC-J26001, BPC-J26002, …
 * Jobs live in HighLevel. Booma keeps a job_records row for each one it knows about, and every row gets the
 * next number. Jobs booked in Booma are numbered straight away; jobs made directly in HighLevel are numbered
 * the first time they show on Booma's schedule (or job sheets / Today's run).
 */
import { numberPrefix } from "./brand.js";
/** Update 65: the prefix comes from Settings › Business & branding (Booma: BPC). Numbers are shown from the sequence, so changing it relabels them. */
export const jobPrefix = () => numberPrefix() + "-J";
export const FIRST_JOB_SEQ = 26001;
export const jobNumber = (seq) => (seq ? jobPrefix() + seq : "");

/** Give every job record without a number the next number, oldest job first. Each update takes MAX+1 inside one transaction, so two at once can't clash. */
export async function numberJobs(env) {
  const { results } = await env.DB.prepare(
    "SELECT appointment_id FROM job_records WHERE job_seq IS NULL ORDER BY COALESCE(job_date, completed_on, substr(created_at, 1, 10)), created_at, appointment_id LIMIT 500"
  ).all();
  if (!results.length) return 0;
  await env.DB.batch(results.map((r) => env.DB.prepare(
    `UPDATE job_records SET job_seq = (SELECT COALESCE(MAX(job_seq), ${FIRST_JOB_SEQ - 1}) + 1 FROM job_records) WHERE appointment_id = ? AND job_seq IS NULL`
  ).bind(r.appointment_id)));
  return results.length;
}

/**
 * Make sure each HighLevel job has a record and a number, and keep its title current.
 * jobs: [{ id, contactId, date, title, cancelled }]. Returns Map(appointmentId → "BPC-J…").
 */
export async function ensureJobNumbers(env, jobs) {
  const out = new Map();
  const list = (jobs || []).filter((j) => j && j.id);
  if (!list.length) return out;
  const known = new Map();
  for (let k = 0; k < list.length; k += 90) {
    const chunk = list.slice(k, k + 90).map((j) => j.id);
    const { results } = await env.DB.prepare(`SELECT appointment_id, job_seq, title FROM job_records WHERE appointment_id IN (${chunk.map(() => "?").join(",")})`).bind(...chunk).all();
    results.forEach((r) => known.set(r.appointment_id, r));
  }
  const writes = [];
  for (const j of list) {
    const r = known.get(j.id), title = String(j.title || "").slice(0, 200) || null;
    if (!r) {
      if (j.cancelled) continue;            // a cancelled job nobody worked on doesn't use up a number
      writes.push(env.DB.prepare("INSERT OR IGNORE INTO job_records (appointment_id, contact_id, job_date, title) VALUES (?, ?, ?, ?)").bind(j.id, j.contactId || null, j.date || null, title));
    } else if (title && r.title !== title) {
      writes.push(env.DB.prepare("UPDATE job_records SET title = ? WHERE appointment_id = ?").bind(title, j.id));
    }
  }
  if (writes.length) await env.DB.batch(writes);
  if (writes.length || [...known.values()].some((r) => r.job_seq == null)) await numberJobs(env);
  for (let k = 0; k < list.length; k += 90) {
    const chunk = list.slice(k, k + 90).map((j) => j.id);
    const { results } = await env.DB.prepare(`SELECT appointment_id, job_seq FROM job_records WHERE appointment_id IN (${chunk.map(() => "?").join(",")})`).bind(...chunk).all();
    results.forEach((r) => { if (r.job_seq) out.set(r.appointment_id, jobNumber(r.job_seq)); });
  }
  return out;
}

/** The number of one job (numbering it if needed). */
export async function jobNumberFor(env, appointmentId) {
  if (!appointmentId) return "";
  let r = await env.DB.prepare("SELECT job_seq FROM job_records WHERE appointment_id = ?").bind(appointmentId).first();
  if (r && r.job_seq == null) { await numberJobs(env); r = await env.DB.prepare("SELECT job_seq FROM job_records WHERE appointment_id = ?").bind(appointmentId).first(); }
  return r ? jobNumber(r.job_seq) : "";
}
