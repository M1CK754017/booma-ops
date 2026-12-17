/*
 * HighLevel pipeline and tags for jobs.
 * Booking a confirmed job moves the customer's opportunity to "Booked - Job Confirmed";
 * completing a job moves it to "Job Completed". If the customer has no opportunity in the
 * pipeline, one is created. Settings are in Settings → Jobs & pipeline; until they're saved,
 * Booma matches the pipeline and stages by name ("Quotes", "Booked", "Completed").
 */
import { ghlFetch } from "./ghl.js";

export const DEFAULT_REVIEW_TAG = "review-request-ready";
export const DEFAULT_NURTURE_TAG = "service-completed-12-month-nurture";
const VERSION = "2021-07-28";

export async function listPipelines(env) {
  const d = await ghlFetch(env, "/opportunities/pipelines?locationId=" + encodeURIComponent(env.GHL_LOCATION_ID), { version: VERSION });
  return (d.pipelines || []).map((p) => ({
    id: p.id, name: String(p.name || "Pipeline"),
    stages: (p.stages || []).slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map((s) => ({ id: s.id, name: String(s.name || "Stage") }))
  }));
}

async function readSettings(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM app_settings WHERE key LIKE 'job_%'").all();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}

/** The saved settings, with the pipeline and stages matched by name when nothing has been saved yet. */
export async function jobSettings(env, { withPipelines = false } = {}) {
  const s = await readSettings(env);
  const out = {
    pipelineId: s.job_pipeline_id || "", bookedStageId: s.job_stage_booked || "", completedStageId: s.job_stage_completed || "",
    reviewTag: s.job_review_tag || DEFAULT_REVIEW_TAG, nurtureTag: s.job_nurture_tag || DEFAULT_NURTURE_TAG,
    pipelineName: "", bookedStageName: "", completedStageName: "", pipelines: [], pipelinesError: null
  };
  const needLookup = withPipelines || !out.pipelineId || !out.bookedStageId || !out.completedStageId;
  if (!needLookup) return out;
  try { out.pipelines = await listPipelines(env); }
  catch (err) { out.pipelinesError = String(err?.message || err); return out; }
  const p = out.pipelines.find((x) => x.id === out.pipelineId) || out.pipelines.find((x) => /quote/i.test(x.name));
  if (p) {
    out.pipelineId = p.id; out.pipelineName = p.name;
    const booked = p.stages.find((x) => x.id === out.bookedStageId) || p.stages.find((x) => /booked|confirmed/i.test(x.name));
    const done = p.stages.find((x) => x.id === out.completedStageId) || p.stages.find((x) => /complet/i.test(x.name));
    out.bookedStageId = booked ? booked.id : ""; out.bookedStageName = booked ? booked.name : "";
    out.completedStageId = done ? done.id : ""; out.completedStageName = done ? done.name : "";
  }
  return out;
}

/**
 * Move the contact's opportunity in the jobs pipeline to the booked or completed stage,
 * creating the opportunity if they don't have one. Returns { action, stage } or throws.
 */
export async function moveOpportunity(env, { contactId, stage, name, value }) {
  const s = await jobSettings(env);
  const stageId = stage === "completed" ? s.completedStageId : s.bookedStageId;
  if (!s.pipelineId || !stageId) {
    throw new Error(s.pipelinesError
      ? "Booma can't read your HighLevel pipelines. Add the View and Edit Opportunities permissions to the HighLevel integration."
      : "Choose the pipeline and stages in Settings → Jobs & pipeline.");
  }
  const q = "/opportunities/search?location_id=" + encodeURIComponent(env.GHL_LOCATION_ID) + "&pipeline_id=" + encodeURIComponent(s.pipelineId) +
    "&contact_id=" + encodeURIComponent(contactId) + "&limit=20";
  const found = ((await ghlFetch(env, q, { version: VERSION })).opportunities || []).filter((o) => !o.contactId || o.contactId === contactId || o.contact?.id === contactId);
  const open = found.find((o) => !o.status || o.status === "open") || found[0];
  if (open) {
    if (open.pipelineStageId === stageId && (open.status || "open") === "open") return { action: "already", opportunityId: open.id };
    await ghlFetch(env, "/opportunities/" + encodeURIComponent(open.id), { method: "PUT", version: VERSION, body: { pipelineId: s.pipelineId, pipelineStageId: stageId, status: "open" } });
    return { action: "moved", opportunityId: open.id };
  }
  const body = { pipelineId: s.pipelineId, locationId: env.GHL_LOCATION_ID, name: String(name || "Pest control job").slice(0, 150), pipelineStageId: stageId, status: "open", contactId };
  if (Number(value) > 0) body.monetaryValue = Number(value);
  const created = await ghlFetch(env, "/opportunities/", { method: "POST", version: VERSION, body });
  return { action: "created", opportunityId: created.opportunity?.id || created.id || null };
}

/**
 * Update 94: put a job's value (incl. GST) on the customer's open opportunity in the jobs pipeline, creating one in the
 * booked stage if they have none. HighLevel keeps one open opportunity per customer here, so it carries the latest job's value.
 */
export async function setOpportunityValue(env, { contactId, value, name }) {
  const s = await jobSettings(env);
  if (!s.pipelineId) return { action: "skipped", message: "No jobs pipeline is chosen in Settings › Jobs & pipeline, so HighLevel wasn't updated." };
  const q = "/opportunities/search?location_id=" + encodeURIComponent(env.GHL_LOCATION_ID) + "&pipeline_id=" + encodeURIComponent(s.pipelineId) +
    "&contact_id=" + encodeURIComponent(contactId) + "&limit=20";
  const found = ((await ghlFetch(env, q, { version: VERSION })).opportunities || []).filter((o) => !o.contactId || o.contactId === contactId || o.contact?.id === contactId);
  const open = found.find((o) => !o.status || o.status === "open");
  const amount = Math.round(Number(value || 0) * 100) / 100;
  if (open) {
    if (Number(open.monetaryValue || 0) === amount) return { action: "already", opportunityId: open.id };
    await ghlFetch(env, "/opportunities/" + encodeURIComponent(open.id), { method: "PUT", version: VERSION, body: { monetaryValue: amount } });
    return { action: "updated", opportunityId: open.id };
  }
  if (!amount || !s.bookedStageId) return { action: "skipped", message: "The customer has no open opportunity in HighLevel." };
  const created = await ghlFetch(env, "/opportunities/", { method: "POST", version: VERSION, body: { pipelineId: s.pipelineId, locationId: env.GHL_LOCATION_ID,
    name: String(name || "Pest control job").slice(0, 150), pipelineStageId: s.bookedStageId, status: "open", contactId, monetaryValue: amount } });
  return { action: "created", opportunityId: created.opportunity?.id || created.id || null };
}

export async function addTags(env, contactId, tags) {
  const list = tags.filter(Boolean);
  if (!list.length) return;
  await ghlFetch(env, "/contacts/" + encodeURIComponent(contactId) + "/tags", { method: "POST", body: { tags: list } });
}
