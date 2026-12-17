/*
 * Update 126: Work orders – job sheets from a company (e.g. Conquest), checked by the office, then set up in one tap.
 *
 * GET  /api/work-orders?status=open|done        (admin/office)
 * POST /api/work-orders/upload                  (admin/office) multipart: files (PDF), companyId
 * POST /api/work-orders/jobs/:id/create         (admin/office) { technicianId?, edits? }
 * POST /api/work-orders/:id/create-all          (admin/office) { technicianId? }
 * POST /api/work-orders/jobs/:id/skip | /restore | /apply-change   (admin/office)
 * POST /api/work-orders/:id/done                (admin/office) close it without setting the rest up
 * GET  /api/work-orders/files/:id               any signed-in user (technicians print the company's invoice)
 */
import { HttpError, json } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";
import { importWorkOrder, createWorkOrderJob, applyWorkOrderChange, setWorkOrderJobStatus } from "../lib/workorders.js";

const parse = (s) => { try { return JSON.parse(s); } catch { return {}; } };
const MAX_UPLOAD = 15 * 1024 * 1024;

export function registerWorkOrderRoutes(router) {
  router.get("/api/work-orders", async ({ env, user, url }) => {
    requireRole(user, "admin", "office");
    const status = url.searchParams.get("status") === "done" ? "done" : "open";
    const { results: wos } = await env.DB.prepare(`SELECT w.*, c.name AS company_name FROM work_orders w LEFT JOIN companies c ON c.id = w.company_id
      WHERE w.status = ? ORDER BY w.created_at DESC LIMIT ?`).bind(status, status === "open" ? 50 : 30).all();
    const ids = wos.map((w) => w.id);
    let jobs = [], files = [];
    if (ids.length) {
      const q = ids.map(() => "?").join(",");
      jobs = (await env.DB.prepare(`SELECT j.*, cu.name AS customer_name FROM work_order_jobs j LEFT JOIN customers cu ON cu.id = j.customer_id WHERE j.work_order_id IN (${q}) ORDER BY j.page`).bind(...ids).all()).results;
      files = (await env.DB.prepare(`SELECT id, work_order_id, name, kind, pages, readable FROM work_order_files WHERE work_order_id IN (${q})`).bind(...ids).all()).results;
    }
    const { listUsers } = await import("./schedule.js");
    const techs = ((await listUsers(env).catch(() => null)) || []).map((u) => ({ id: u.id, name: u.name }));
    const { results: companies } = await env.DB.prepare("SELECT id, name FROM companies WHERE active = 1 ORDER BY name").all();
    return json({ success: true, status, technicians: techs, companies,
      workOrders: wos.map((w) => ({ id: w.id, companyId: w.company_id, companyName: w.company_name || "", source: w.source, subject: w.subject, receivedAt: w.received_at, status: w.status, note: w.note,
        inboxMessageId: w.inbox_message_id, files: files.filter((f) => f.work_order_id === w.id),
        jobs: jobs.filter((j) => j.work_order_id === w.id).map((j) => ({ id: j.id, status: j.status, jobNumber: j.job_number, page: j.page, fileId: j.file_id, note: j.note,
          appointmentId: j.appointment_id, customerId: j.customer_id, customerName: j.customer_name, invoice: j.invoice_file_id ? { fileId: j.invoice_file_id, pages: String(j.invoice_pages || "").split(",").filter(Boolean).map(Number) } : null,
          data: parse(j.data) })) })) });
  });

  router.post("/api/work-orders/upload", async ({ env, request, user }) => {
    requireRole(user, "admin", "office");
    let form;
    try { form = await request.formData(); } catch { throw new HttpError(400, "Choose the PDF job sheets to upload."); }
    const companyId = String(form.get("companyId") || "");
    const company = companyId ? await env.DB.prepare("SELECT id FROM companies WHERE id = ? AND active = 1").bind(companyId).first() : null;
    if (!company) throw new HttpError(400, "Choose which company sent these job sheets.");
    const files = [];
    let total = 0;
    for (const f of form.getAll("files")) {
      if (!f || typeof f === "string") continue;
      total += f.size || 0;
      if (total > MAX_UPLOAD) throw new HttpError(413, "That's too much at once – 15 MB at most.");
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (!/%PDF/.test(new TextDecoder("latin1").decode(bytes.subarray(0, 1024)))) throw new HttpError(400, (f.name || "A file") + " isn't a PDF.");
      files.push({ name: f.name || "job-sheets.pdf", bytes });
    }
    if (!files.length) throw new HttpError(400, "Choose the PDF job sheets to upload.");
    const r = await importWorkOrder(env, { companyId: company.id, source: "upload", subject: files.map((f) => f.name).join(", "), files, userId: user.id });
    if (!r) throw new HttpError(422, "No job sheets or matching invoices were found in that PDF. Booma reads ServicePRO “Technician job sheet” pages; a scanned page has no text to read.");
    return json({ success: true, ...r }, 201);
  });

  router.post("/api/work-orders/jobs/:id/create", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const b = await request.json().catch(() => ({}));
    return json({ success: true, ...(await createWorkOrderJob(env, user, params.id, { technicianId: b.technicianId, edits: b.edits })) });
  });

  router.post("/api/work-orders/:id/create-all", async ({ env, request, params, user }) => {
    requireRole(user, "admin", "office");
    const b = await request.json().catch(() => ({}));
    const { results } = await env.DB.prepare("SELECT id FROM work_order_jobs WHERE work_order_id = ? AND status = 'new' ORDER BY page").bind(params.id).all();
    const out = [];
    for (const j of results) {
      try { out.push({ id: j.id, ok: true, ...(await createWorkOrderJob(env, user, j.id, { technicianId: b.technicianId })) }); }
      catch (err) { out.push({ id: j.id, ok: false, error: err.message || String(err) }); }
    }
    return json({ success: true, results: out, created: out.filter((x) => x.ok).length, failed: out.filter((x) => !x.ok).length });
  });

  for (const [path, to] of [["skip", "skipped"], ["restore", "new"]]) {
    router.post("/api/work-orders/jobs/:id/" + path, async ({ env, params, user }) => {
      requireRole(user, "admin", "office");
      await setWorkOrderJobStatus(env, user, params.id, to);
      return json({ success: true });
    });
  }
  router.post("/api/work-orders/jobs/:id/apply-change", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    return json({ success: true, ...(await applyWorkOrderChange(env, user, params.id)) });
  });
  router.post("/api/work-orders/:id/done", async ({ env, params, user }) => {
    requireRole(user, "admin", "office");
    await env.DB.prepare("UPDATE work_order_jobs SET status = 'skipped', done_by = ?, done_at = datetime('now') WHERE work_order_id = ? AND status IN ('new','changed')").bind(user.id, params.id).run();
    await env.DB.prepare("UPDATE work_orders SET status = 'done' WHERE id = ?").bind(params.id).run();
    return json({ success: true });
  });

  router.get("/api/work-orders/files/:id", async ({ env, params }) => {
    const f = await env.DB.prepare("SELECT name, r2_key FROM work_order_files WHERE id = ?").bind(params.id).first();
    if (!f || !env.FILES) throw new HttpError(404, "File not found.");
    const obj = await env.FILES.get(f.r2_key);
    if (!obj) throw new HttpError(404, "File not found.");
    return new Response(obj.body, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${String(f.name || "file.pdf").replace(/[^\w.\- ]+/g, "_")}"`, "Cache-Control": "private, max-age=300" } });
  });
}
