/*
 * Update 70: technicians' work day – time, travel, job steps and kilometres – plus vehicles, timesheets (payroll and
 * job costing), the vehicle logbook and "Team today".
 *
 * A day: Start day (vehicle + odometer) → for each job On my way → Arrived → Start job → Finish job (Break / Back from
 * break any time) → End day (odometer). Each tap stores the time and, if the phone allows it, its location. Kilometres for
 * tax come from the odometer readings (a phone web app can't follow the car while the screen is off): the ATO lets several
 * journeys in a row on one day be recorded as one journey, so each work day is one logbook journey; kilometres between one
 * day's end and the vehicle's next start are shown as private / not recorded.
 */
import { HttpError, json, readJson, newId, nowIso, brisbaneToday } from "../lib/http.js";
import { requireRole } from "../lib/auth.js";

const KINDS = ["travel", "arrive", "job_start", "job_finish", "break_start", "break_end"];
const JOB_KINDS = ["travel", "arrive", "job_start", "job_finish"];
const LABEL = { day_start: "Started day", travel: "On my way", arrive: "Arrived", job_start: "Started job", job_finish: "Finished job", break_start: "Break", break_end: "Back from break", day_end: "Ended day" };
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ""));
const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));
const clip = (v, n) => String(v ?? "").trim().slice(0, n);
const manager = (u) => u.role === "admin" || u.role === "office";
const actor = (u) => (u.realUser ? u.realUser.id : u.id); // who actually tapped (an admin viewing as a technician)

/** Brisbane HH:MM on a date → ISO (Queensland has no daylight saving). */
const localIso = (date, hhmm) => new Date(`${date}T${hhmm}:00+10:00`).toISOString();
export const hhmm = (iso) => new Date(Date.parse(iso) + 36e6).toISOString().slice(11, 16);

function loc(b) {
  const lat = num(b.lat), lng = num(b.lng), acc = num(b.accuracy);
  if (!(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return { lat: null, lng: null, accuracy: null };
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, accuracy: Number.isFinite(acc) ? Math.round(acc) : null };
}

/**
 * Minutes in each kind of time, and per job, from a day's taps.
 * travel: On my way → Arrived; on site: Arrived → Finished (job work: Started → Finished); break; other: the rest of the day.
 */
export function summarise(day, events, now = Date.now()) {
  const evs = events.filter((e) => !e.deleted).sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.kind === "day_start" ? -1 : 0));
  const m = { travel: 0, job: 0, break: 0, other: 0 }, jobs = new Map();
  const jobOf = (e) => {
    if (!e.appointment_id) return null;
    if (!jobs.has(e.appointment_id)) jobs.set(e.appointment_id, { appointmentId: e.appointment_id, label: e.job_label || "", travel: 0, onsite: 0, work: 0, steps: {} });
    const j = jobs.get(e.appointment_id); if (e.job_label) j.label = e.job_label; return j;
  };
  let state = "off", prev = "other", cur = null, last = null, since = null;
  const add = (to) => {
    if (last === null || state === "off") return;
    const mins = Math.max(0, (to - last) / 60000);
    if (state === "travel") { m.travel += mins; if (cur) cur.travel += mins; }
    else if (state === "onsite" || state === "work") { m.job += mins; if (cur) { cur.onsite += mins; if (state === "work") cur.work += mins; } }
    else if (state === "break") m.break += mins;
    else m.other += mins;
  };
  for (const e of evs) {
    const t = Date.parse(e.at);
    add(t); last = t;
    const j = JOB_KINDS.includes(e.kind) ? jobOf(e) : null;
    if (j) j.steps[e.kind] = e.at;
    switch (e.kind) {
      case "day_start": state = "other"; break;
      case "travel": state = "travel"; cur = j; break;
      case "arrive": state = "onsite"; cur = j || cur; break;
      case "job_start": state = "work"; cur = j || cur; break;
      case "job_finish": state = "other"; cur = null; break;
      case "break_start": if (state !== "break") prev = state; state = "break"; break;
      case "break_end": state = state === "break" ? prev : state; break;
      case "day_end": state = "off"; cur = null; break;
    }
    since = e.at;
  }
  const open = day && !day.ended_at;
  if (open && day.date === brisbaneToday()) add(now);
  const r = (x) => Math.round(x);
  const total = r(m.travel + m.job + m.break + m.other);
  return {
    state: open ? state : "off", since, currentJob: cur ? { appointmentId: cur.appointmentId, label: cur.label } : null,
    minutes: { travel: r(m.travel), job: r(m.job), break: r(m.break), other: r(m.other), total, paid: total - r(m.break) },
    jobs: [...jobs.values()].map((j) => ({ ...j, travel: r(j.travel), onsite: r(j.onsite), work: r(j.work) })),
    km: day && day.odo_end !== null && day.odo_end !== undefined && day.odo_start !== null && day.odo_start !== undefined ? day.odo_end - day.odo_start : null
  };
}

async function dayFor(env, userId, date) {
  return env.DB.prepare("SELECT * FROM work_days WHERE user_id = ? AND date = ?").bind(userId, date).first();
}
async function eventsFor(env, dayId) {
  return (await env.DB.prepare("SELECT * FROM time_events WHERE day_id = ? ORDER BY at").bind(dayId).all()).results;
}
const shapeEvent = (e) => ({ id: e.id, kind: e.kind, label: LABEL[e.kind] || e.kind, at: e.at, time: hhmm(e.at), appointmentId: e.appointment_id, job: e.job_label || "",
  lat: e.lat, lng: e.lng, byOther: Boolean(e.created_by && e.created_by !== e.user_id), edited: Boolean(e.original_at), added: e.original_at === "added", originalTime: e.original_at && e.original_at !== "added" ? hhmm(e.original_at) : "",
  reason: e.edit_reason || "", deleted: Boolean(e.deleted) });
function shapeVehicle(v, full) {
  const base = { id: v.id, name: v.name, rego: v.rego, ownership: v.ownership, assignedUserId: v.assigned_user_id, odometer: v.odometer };
  return full ? { ...base, make: v.make || "", model: v.model || "", year: v.year || null, engine: v.engine || "", ownerUserId: v.owner_user_id, active: Boolean(v.active) } : base;
}

// Update 112: each step's job carries the Booma customer (from the job's HighLevel contact) so the name opens their page.
async function withEventCustomers(env, events) {
  const ids = [...new Set(events.map((e) => e.appointmentId).filter(Boolean))];
  if (!ids.length) return events;
  try {
    const { results } = await env.DB.prepare(`SELECT jr.appointment_id, c.id, c.name FROM job_records jr JOIN customers c ON c.ghl_contact_id = jr.contact_id
      WHERE jr.appointment_id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all();
    const m = new Map(results.map((r) => [r.appointment_id, r]));
    return events.map((e) => { const c = m.get(e.appointmentId); return c ? { ...e, customerId: c.id, customerName: c.name } : e; });
  } catch (err) { console.error("Customer names not added to the day", String(err?.message || err)); return events; }
}

async function dayView(env, userId, date) {
  const day = await dayFor(env, userId, date);
  const events = day ? await eventsFor(env, day.id) : [];
  const vehicles = (await env.DB.prepare("SELECT * FROM vehicles WHERE active = 1 ORDER BY CASE WHEN assigned_user_id = ? THEN 0 ELSE 1 END, name").bind(userId).all()).results.map((v) => shapeVehicle(v));
  const vehicle = day?.vehicle_id ? await env.DB.prepare("SELECT * FROM vehicles WHERE id = ?").bind(day.vehicle_id).first() : null;
  const s = summarise(day, events);
  return {
    date, day: day ? { id: day.id, startedAt: day.started_at, endedAt: day.ended_at, start: hhmm(day.started_at), end: day.ended_at ? hhmm(day.ended_at) : "", odoStart: day.odo_start, odoEnd: day.odo_end,
      vehicle: vehicle ? shapeVehicle(vehicle) : null, open: !day.ended_at } : null,
    events: await withEventCustomers(env, events.map(shapeEvent)), summary: s, vehicles,
    jobSteps: Object.fromEntries(s.jobs.map((j) => [j.appointmentId, Object.fromEntries(Object.entries(j.steps).map(([k, v]) => [k, hhmm(v)]))]))
  };
}

async function addEvent(env, { day, user, kind, at, appointmentId, jobLabel, b }) {
  const l = loc(b || {});
  await env.DB.prepare("INSERT INTO time_events (id, day_id, user_id, kind, at, appointment_id, job_label, lat, lng, accuracy, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
    .bind(newId("tev"), day.id, user.id, kind, at, appointmentId || null, jobLabel || null, l.lat, l.lng, l.accuracy, actor(user)).run();
}

/** A changed or added step has to sit inside the day (after Start day, before End day). */
async function withinDay(env, dayId, kind, at) {
  const row = await env.DB.prepare("SELECT started_at, ended_at FROM work_days WHERE id = ?").bind(dayId).first();
  // to the minute (times are entered as HH:MM; the taps themselves have seconds)
  const minute = (iso, up) => iso ? new Date(Math.floor(Date.parse(iso) / 60000) * 60000 + (up ? 59999 : 0)).toISOString() : iso;
  const d = { started_at: minute(row.started_at), ended_at: minute(row.ended_at, true) };
  if (kind !== "day_start" && Date.parse(at) < Date.parse(d.started_at)) throw new HttpError(400, `That's before the day started (${hhmm(d.started_at)}). Change the start of the day first.`);
  if (kind !== "day_end" && d.ended_at && Date.parse(at) > Date.parse(d.ended_at)) throw new HttpError(400, `That's after the day ended (${hhmm(d.ended_at)}). Change the end of the day first.`);
  if (kind === "day_end" && Date.parse(at) < Date.parse(d.started_at)) throw new HttpError(400, "The day can't end before it started.");
  if (kind === "day_start" && d.ended_at && Date.parse(at) > Date.parse(d.ended_at)) throw new HttpError(400, "The day can't start after it ended.");
}

function odoValue(v, label) {
  const n = num(v);
  if (!Number.isInteger(n) || n < 0 || n > 2000000) throw new HttpError(400, `Enter the ${label} odometer reading in whole kilometres.`);
  return n;
}

/** The target user for a manager looking at someone else's day (?user=); everyone else sees their own. */
function whose(user, url) {
  const u = url.searchParams.get("user");
  if (u && u !== user.id) { if (!manager(user)) throw new HttpError(403, "You can only see your own day."); return u; }
  return user.id;
}

// ---------- reports ----------
async function daysBetween(env, from, to, userId) {
  const q = "SELECT d.*, u.name AS user_name, v.name AS vehicle_name, v.rego AS vehicle_rego FROM work_days d JOIN users u ON u.id = d.user_id LEFT JOIN vehicles v ON v.id = d.vehicle_id WHERE d.date BETWEEN ? AND ?" + (userId ? " AND d.user_id = ?" : "") + " ORDER BY u.name, d.date";
  const days = (await env.DB.prepare(q).bind(...(userId ? [from, to, userId] : [from, to])).all()).results;
  const out = [];
  for (const d of days) out.push({ d, s: summarise(d, await eventsFor(env, d.id)), events: await eventsFor(env, d.id) });
  return out;
}

export async function timesheets(env, from, to, userId) {
  const rows = await daysBetween(env, from, to, userId);
  const people = new Map();
  for (const { d, s, events } of rows) {
    if (!people.has(d.user_id)) people.set(d.user_id, { userId: d.user_id, name: d.user_name, days: [], totals: { travel: 0, job: 0, break: 0, other: 0, total: 0, paid: 0, km: 0 } });
    const p = people.get(d.user_id);
    p.days.push({ date: d.date, start: hhmm(d.started_at), end: d.ended_at ? hhmm(d.ended_at) : "", open: !d.ended_at, minutes: s.minutes, km: s.km, vehicle: d.vehicle_name ? `${d.vehicle_name} (${d.vehicle_rego})` : "",
      jobs: s.jobs.length, edits: events.filter((e) => e.original_at || e.deleted).length, dayId: d.id });
    for (const k of Object.keys(s.minutes)) p.totals[k] += s.minutes[k];
    p.totals.km += s.km || 0;
  }
  const jobs = rows.flatMap(({ d, s }) => s.jobs.map((j) => ({ date: d.date, technician: d.user_name, appointmentId: j.appointmentId, job: j.label, travel: j.travel, onsite: j.onsite, work: j.work,
    arrived: j.steps.arrive ? hhmm(j.steps.arrive) : "", finished: j.steps.job_finish ? hhmm(j.steps.job_finish) : "" })));
  return { from, to, people: [...people.values()], jobs };
}

export async function logbook(env, vehicleId, from, to) {
  const v = await env.DB.prepare("SELECT v.*, a.name AS assigned_name, o.name AS owner_name FROM vehicles v LEFT JOIN users a ON a.id = v.assigned_user_id LEFT JOIN users o ON o.id = v.owner_user_id WHERE v.id = ?").bind(vehicleId).first();
  if (!v) throw new HttpError(404, "Vehicle not found.");
  const days = (await env.DB.prepare("SELECT d.*, u.name AS user_name FROM work_days d JOIN users u ON u.id = d.user_id WHERE d.vehicle_id = ? AND d.date BETWEEN ? AND ? ORDER BY d.date, d.started_at").bind(vehicleId, from, to).all()).results;
  const rows = [];
  let prevEnd = null, business = 0, missing = 0;
  for (const d of days) {
    const evs = (await eventsFor(env, d.id)).filter((e) => !e.deleted);
    const places = [...new Set(evs.filter((e) => e.kind === "arrive" || e.kind === "travel").map((e) => e.job_label).filter(Boolean))];
    if (prevEnd !== null && d.odo_start !== null && d.odo_start > prevEnd) rows.push({ type: "private", date: d.date, odoStart: prevEnd, odoEnd: d.odo_start, km: d.odo_start - prevEnd, purpose: "Private use / not recorded (between work days)", driver: "" });
    const km = d.odo_start !== null && d.odo_end !== null ? d.odo_end - d.odo_start : null;
    if (km === null) missing++;
    else business += km;
    rows.push({ type: "business", date: d.date, start: hhmm(d.started_at), end: d.ended_at ? hhmm(d.ended_at) : "", odoStart: d.odo_start, odoEnd: d.odo_end, km,
      purpose: "Pest control work: " + (places.length ? places.join("; ") : "no jobs recorded"), driver: d.user_name,
      note: "Includes the drive from where the day started to the first job and back from the last – mark these as your accountant advises." });
    if (d.odo_end !== null) prevEnd = d.odo_end;
  }
  const firstOdo = days.find((d) => d.odo_start !== null)?.odo_start ?? null, lastOdo = [...days].reverse().find((d) => d.odo_end !== null)?.odo_end ?? null;
  const totalKm = firstOdo !== null && lastOdo !== null ? lastOdo - firstOdo : null;
  return {
    vehicle: { id: v.id, name: v.name, rego: v.rego, make: v.make || "", model: v.model || "", year: v.year || null, engine: v.engine || "", ownership: v.ownership, assignedTo: v.assigned_name || "", owner: v.owner_name || "" },
    from, to, odoStart: firstOdo, odoEnd: lastOdo, totalKm, businessKm: business, privateKm: totalKm !== null ? Math.max(0, totalKm - business) : null,
    businessPercent: totalKm ? Math.round((business / totalKm) * 1000) / 10 : null, daysMissingOdometer: missing,
    weeks: Math.round(((Date.parse(to) - Date.parse(from)) / 864e5 + 1) / 7 * 10) / 10, rows
  };
}

const csvCell = (v) => { const s = v === null || v === undefined ? "" : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const csv = (rows) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
const hrs = (mins) => (Math.round((mins / 60) * 100) / 100).toFixed(2);
const csvResponse = (name, body) => new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });

function range(url) {
  const to = url.searchParams.get("to") || brisbaneToday(), from = url.searchParams.get("from") || new Date(Date.parse(to) - 6 * 864e5).toISOString().slice(0, 10);
  if (!isDate(from) || !isDate(to) || from > to) throw new HttpError(400, "Choose a date range.");
  if (Date.parse(to) - Date.parse(from) > 400 * 864e5) throw new HttpError(400, "Choose a range of 400 days or less.");
  return { from, to };
}

export function registerWorkdayRoutes(router) {
  // ----- the technician's day -----
  router.get("/api/workday", async ({ env, url, user }) => {
    const date = url.searchParams.get("date") || brisbaneToday();
    if (!isDate(date)) throw new HttpError(400, "Bad date.");
    return json({ success: true, ...(await dayView(env, whose(user, url), date)) });
  });

  router.post("/api/workday/start", async ({ env, request, user }) => {
    const b = await readJson(request), date = brisbaneToday();
    if (await dayFor(env, user.id, date)) throw new HttpError(409, "Your day has already started.");
    let vehicle = null, odo = null;
    if (b.vehicleId) {
      vehicle = await env.DB.prepare("SELECT * FROM vehicles WHERE id = ? AND active = 1").bind(String(b.vehicleId)).first();
      if (!vehicle) throw new HttpError(400, "That vehicle isn't available.");
      odo = odoValue(b.odometer, "starting");
      if (vehicle.odometer !== null && odo < vehicle.odometer && !b.confirmLower)
        return json({ success: false, code: "odo_lower", last: vehicle.odometer, error: `That's lower than the last reading for ${vehicle.name} (${vehicle.odometer} km). Check it, then tap Start again to confirm.` }, 409);
      if (vehicle.odometer !== null && odo > vehicle.odometer + 5000 && !b.confirmLower)
        return json({ success: false, code: "odo_jump", last: vehicle.odometer, error: `That's ${odo - vehicle.odometer} km more than the last reading for ${vehicle.name}. Check it, then tap Start again to confirm.` }, 409);
    }
    const id = newId("wd"), at = nowIso();
    await env.DB.prepare("INSERT INTO work_days (id, user_id, date, vehicle_id, odo_start, started_at, created_by) VALUES (?,?,?,?,?,?,?)").bind(id, user.id, date, vehicle?.id || null, odo, at, actor(user)).run();
    await addEvent(env, { day: { id }, user, kind: "day_start", at, b });
    if (vehicle && (vehicle.odometer === null || odo > vehicle.odometer)) await env.DB.prepare("UPDATE vehicles SET odometer = ?, updated_at = ? WHERE id = ?").bind(odo, at, vehicle.id).run();
    return json({ success: true, ...(await dayView(env, user.id, date)) });
  });

  router.post("/api/workday/event", async ({ env, request, user }) => {
    const b = await readJson(request), date = brisbaneToday(), kind = String(b.kind || "");
    if (!KINDS.includes(kind)) throw new HttpError(400, "Unknown step.");
    const day = await dayFor(env, user.id, date);
    if (!day) throw new HttpError(409, "Start your day first.");
    if (day.ended_at) throw new HttpError(409, "Your day has ended. Change the end time on My day if you're still working.");
    const evs = (await eventsFor(env, day.id)).filter((e) => !e.deleted), s = summarise(day, evs);
    const appt = JOB_KINDS.includes(kind) ? clip(b.appointmentId, 100) : "";
    if (JOB_KINDS.includes(kind) && !appt) throw new HttpError(400, "Which job is this for?");
    const dup = appt && evs.find((e) => e.kind === kind && e.appointment_id === appt);
    if (dup) throw new HttpError(409, `Already recorded at ${hhmm(dup.at)}. Change it on My day if it's wrong.`);
    if (kind === "break_start" && s.state === "break") throw new HttpError(409, "You're already on a break.");
    if (kind === "break_end" && s.state !== "break") throw new HttpError(409, "You're not on a break.");
    await addEvent(env, { day, user, kind, at: nowIso(), appointmentId: appt, jobLabel: clip(b.jobLabel, 120), b });
    return json({ success: true, ...(await dayView(env, user.id, date)) });
  });

  router.post("/api/workday/end", async ({ env, request, user }) => {
    const b = await readJson(request), date = isDate(b.date) ? b.date : brisbaneToday();
    const day = await dayFor(env, user.id, date);
    if (!day) throw new HttpError(409, "Your day hasn't started.");
    if (day.ended_at) throw new HttpError(409, "Your day has already ended.");
    let odo = null;
    if (day.vehicle_id) {
      odo = odoValue(b.odometer, "finishing");
      if (odo < day.odo_start) throw new HttpError(400, `That's lower than this morning's reading (${day.odo_start} km).`);
      if (odo - day.odo_start > 2000) throw new HttpError(400, `That's ${odo - day.odo_start} km in one day – check the reading.`);
    }
    const at = date === brisbaneToday() ? nowIso() : localIso(date, /^\d{2}:\d{2}$/.test(b.time || "") ? b.time : "17:00");
    await env.DB.prepare("UPDATE work_days SET ended_at = ?, odo_end = ?, updated_at = ? WHERE id = ?").bind(at, odo, nowIso(), day.id).run();
    await addEvent(env, { day, user, kind: "day_end", at, b });
    if (day.vehicle_id && odo !== null) await env.DB.prepare("UPDATE vehicles SET odometer = MAX(COALESCE(odometer, 0), ?), updated_at = ? WHERE id = ?").bind(odo, nowIso(), day.vehicle_id).run();
    return json({ success: true, ...(await dayView(env, user.id, date)) });
  });

  // Fixing a time (or removing a wrong tap) – always with a reason; the original time is kept.
  router.patch("/api/workday/events/:id", async ({ env, params, request, user }) => {
    const b = await readJson(request), e = await env.DB.prepare("SELECT e.*, d.date, d.started_at, d.id AS did FROM time_events e JOIN work_days d ON d.id = e.day_id WHERE e.id = ?").bind(params.id).first();
    if (!e) throw new HttpError(404, "Not found.");
    if (e.user_id !== user.id && !manager(user)) throw new HttpError(403, "You can only change your own times.");
    if (!manager(user) && Date.parse(brisbaneToday()) - Date.parse(e.date) > 14 * 864e5) throw new HttpError(403, "Times older than two weeks can only be changed by the office.");
    const reason = clip(b.reason, 200);
    if (reason.length < 3) throw new HttpError(400, "Say why it's changing (e.g. \"forgot to tap Arrived\").");
    if (b.remove) {
      if (e.kind === "day_start" || e.kind === "day_end") throw new HttpError(400, "The start and end of the day can't be removed – change the time instead.");
      await env.DB.prepare("UPDATE time_events SET deleted = 1, edit_reason = ?, edited_by = ?, edited_at = ? WHERE id = ?").bind(reason, actor(user), nowIso(), e.id).run();
    } else {
      if (!/^\d{2}:\d{2}$/.test(b.time || "")) throw new HttpError(400, "Enter the time as HH:MM.");
      const at = localIso(e.date, b.time);
      if (Date.parse(at) > Date.now() + 5 * 60000) throw new HttpError(400, "That time hasn't happened yet.");
      await withinDay(env, e.did, e.kind, at);
      await env.DB.prepare("UPDATE time_events SET at = ?, original_at = COALESCE(original_at, at), edit_reason = ?, edited_by = ?, edited_at = ? WHERE id = ?").bind(at, reason, actor(user), nowIso(), e.id).run();
      if (e.kind === "day_start") await env.DB.prepare("UPDATE work_days SET started_at = ?, updated_at = ? WHERE id = ?").bind(at, nowIso(), e.did).run();
      if (e.kind === "day_end") await env.DB.prepare("UPDATE work_days SET ended_at = ?, updated_at = ? WHERE id = ?").bind(at, nowIso(), e.did).run();
    }
    return json({ success: true, ...(await dayView(env, e.user_id, e.date)) });
  });

  // Add a step that was missed altogether (e.g. never tapped Arrived).
  router.post("/api/workday/:dayId/missed", async ({ env, params, request, user }) => {
    const b = await readJson(request), d = await env.DB.prepare("SELECT * FROM work_days WHERE id = ?").bind(params.dayId).first();
    if (!d) throw new HttpError(404, "Not found.");
    if (d.user_id !== user.id && !manager(user)) throw new HttpError(403, "You can only change your own day.");
    if (!KINDS.includes(b.kind)) throw new HttpError(400, "Unknown step.");
    if (!/^\d{2}:\d{2}$/.test(b.time || "")) throw new HttpError(400, "Enter the time as HH:MM.");
    const reason = clip(b.reason, 200);
    if (reason.length < 3) throw new HttpError(400, "Say why it's being added.");
    const at = localIso(d.date, b.time);
    if (Date.parse(at) > Date.now() + 5 * 60000) throw new HttpError(400, "That time hasn't happened yet.");
    await withinDay(env, d.id, b.kind, at);
    await env.DB.prepare("INSERT INTO time_events (id, day_id, user_id, kind, at, appointment_id, job_label, created_by, original_at, edit_reason, edited_by, edited_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(newId("tev"), d.id, d.user_id, b.kind, at, JOB_KINDS.includes(b.kind) ? clip(b.appointmentId, 100) || null : null, clip(b.jobLabel, 120) || null, actor(user), "added", reason, actor(user), nowIso()).run();
    return json({ success: true, ...(await dayView(env, d.user_id, d.date)) });
  });

  // Odometer or vehicle fixed afterwards (with a reason, kept in the day's notes).
  router.patch("/api/workday/:dayId", async ({ env, params, request, user }) => {
    const b = await readJson(request), d = await env.DB.prepare("SELECT * FROM work_days WHERE id = ?").bind(params.dayId).first();
    if (!d) throw new HttpError(404, "Not found.");
    if (d.user_id !== user.id && !manager(user)) throw new HttpError(403, "You can only change your own day.");
    const reason = clip(b.reason, 200);
    if (reason.length < 3) throw new HttpError(400, "Say why it's changing.");
    const odoStart = b.odoStart !== undefined ? odoValue(b.odoStart, "starting") : d.odo_start, odoEnd = b.odoEnd !== undefined && b.odoEnd !== "" ? odoValue(b.odoEnd, "finishing") : d.odo_end;
    if (odoStart !== null && odoEnd !== null && odoEnd < odoStart) throw new HttpError(400, "The finishing reading is lower than the starting one.");
    const note = `${new Date().toISOString().slice(0, 10)} ${user.realUser ? user.realUser.name + " (for " + user.name + ")" : user.name}: odometer ${d.odo_start ?? "–"}/${d.odo_end ?? "–"} → ${odoStart ?? "–"}/${odoEnd ?? "–"} – ${reason}`;
    await env.DB.prepare("UPDATE work_days SET odo_start = ?, odo_end = ?, notes = TRIM(COALESCE(notes, '') || char(10) || ?), updated_at = ? WHERE id = ?").bind(odoStart, odoEnd, note, nowIso(), d.id).run();
    return json({ success: true, ...(await dayView(env, d.user_id, d.date)) });
  });

  // People to allocate vehicles to (admin/office).
  router.get("/api/staff", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const { results } = await env.DB.prepare("SELECT id, name, role FROM users WHERE active = 1 ORDER BY name").all();
    return json({ success: true, staff: results });
  });

  // ----- vehicles -----
  router.get("/api/vehicles", async ({ env, user }) => {
    const { results } = await env.DB.prepare("SELECT v.*, a.name AS assigned_name, o.name AS owner_name FROM vehicles v LEFT JOIN users a ON a.id = v.assigned_user_id LEFT JOIN users o ON o.id = v.owner_user_id ORDER BY v.active DESC, v.name").all();
    return json({ success: true, vehicles: results.filter((v) => manager(user) || v.active).map((v) => ({ ...shapeVehicle(v, manager(user)), assignedName: v.assigned_name || "", ownerName: v.owner_name || "" })) });
  });
  const saveVehicle = async (env, user, id, b) => {
    requireRole(user, "admin", "office");
    const name = clip(b.name, 40), rego = clip(b.rego, 12).toUpperCase();
    if (!name) throw new HttpError(400, "Give the vehicle a name (e.g. Ute 1).");
    if (!/^[A-Z0-9 -]{2,12}$/.test(rego)) throw new HttpError(400, "Enter the registration.");
    const ownership = b.ownership === "personal" ? "personal" : "company";
    const user1 = async (uid) => (uid ? (await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(String(uid)).first())?.id || null : null);
    const ownerId = ownership === "personal" ? await user1(b.ownerUserId) : null;
    if (ownership === "personal" && !ownerId) throw new HttpError(400, "Choose whose car it is.");
    const year = b.year ? parseInt(b.year, 10) : null;
    if (year !== null && !(year >= 1970 && year <= 2100)) throw new HttpError(400, "Check the year.");
    const odo = b.odometer === "" || b.odometer === undefined || b.odometer === null ? null : odoValue(b.odometer, "current");
    const vals = [name, rego, clip(b.make, 30) || null, clip(b.model, 40) || null, year, clip(b.engine, 20) || null, ownership, ownerId, await user1(b.assignedUserId), b.active === false ? 0 : 1, nowIso()];
    if (id) {
      const r = await env.DB.prepare("UPDATE vehicles SET name=?, rego=?, make=?, model=?, year=?, engine=?, ownership=?, owner_user_id=?, assigned_user_id=?, active=?, updated_at=?" + (odo !== null ? ", odometer = ?" : "") + " WHERE id = ?")
        .bind(...vals, ...(odo !== null ? [odo] : []), id).run();
      if (!r.meta.changes) throw new HttpError(404, "Vehicle not found.");
      return id;
    }
    const nid = newId("veh");
    await env.DB.prepare("INSERT INTO vehicles (name, rego, make, model, year, engine, ownership, owner_user_id, assigned_user_id, active, updated_at, odometer, id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(...vals, odo, nid).run();
    return nid;
  };
  router.post("/api/vehicles", async ({ env, request, user }) => json({ success: true, id: await saveVehicle(env, user, null, await readJson(request)) }));
  router.put("/api/vehicles/:id", async ({ env, params, request, user }) => json({ success: true, id: await saveVehicle(env, user, params.id, await readJson(request)) }));

  // ----- reports (admin/office) -----
  router.get("/api/timesheets", async ({ env, url, user }) => {
    requireRole(user, "admin", "office");
    const { from, to } = range(url);
    return json({ success: true, ...(await timesheets(env, from, to, url.searchParams.get("user") || null)) });
  });
  router.get("/api/timesheets.csv", async ({ env, url, user }) => {
    requireRole(user, "admin", "office");
    const { from, to } = range(url), t = await timesheets(env, from, to, url.searchParams.get("user") || null);
    if (url.searchParams.get("kind") === "jobs") {
      return csvResponse(`job-times-${from}-to-${to}.csv`, csv([["Date", "Technician", "Job", "Travel to it (min)", "On site (min)", "Working (min)", "Arrived", "Finished"],
        ...t.jobs.map((j) => [j.date, j.technician, j.job, j.travel, j.onsite, j.work, j.arrived, j.finished])]));
    }
    return csvResponse(`timesheets-${from}-to-${to}.csv`, csv([["Technician", "Date", "Start", "Finish", "Paid hours", "Travel hours", "Job hours", "Other work hours", "Break hours", "Vehicle", "Km", "Jobs", "Times changed"],
      ...t.people.flatMap((p) => p.days.map((d) => [p.name, d.date, d.start, d.end || "(not ended)", hrs(d.minutes.paid), hrs(d.minutes.travel), hrs(d.minutes.job), hrs(d.minutes.other), hrs(d.minutes.break), d.vehicle, d.km ?? "", d.jobs, d.edits]))]));
  });
  router.get("/api/logbook", async ({ env, url, user }) => {
    requireRole(user, "admin", "office");
    const { from, to } = range(url);
    return json({ success: true, ...(await logbook(env, String(url.searchParams.get("vehicle") || ""), from, to)) });
  });
  router.get("/api/logbook.csv", async ({ env, url, user }) => {
    requireRole(user, "admin", "office");
    const { from, to } = range(url), l = await logbook(env, String(url.searchParams.get("vehicle") || ""), from, to), v = l.vehicle;
    return csvResponse(`logbook-${v.rego}-${from}-to-${to}.csv`, csv([
      ["Vehicle logbook"], ["Vehicle", `${v.name} – ${[v.year, v.make, v.model].filter(Boolean).join(" ")}`], ["Registration", v.rego], ["Engine capacity", v.engine], ["Owned by", v.ownership === "company" ? "The business" : v.owner],
      ["Logbook period", `${from} to ${to} (${l.weeks} weeks)`], ["Odometer at start of period", l.odoStart ?? ""], ["Odometer at end of period", l.odoEnd ?? ""],
      ["Total km", l.totalKm ?? ""], ["Business km", l.businessKm], ["Business use %", l.businessPercent ?? ""], [],
      ["Date", "Start time", "End time", "Odometer start", "Odometer end", "Km", "Purpose", "Driver"],
      ...l.rows.map((r) => [r.date, r.start || "", r.end || "", r.odoStart ?? "", r.odoEnd ?? "", r.km ?? "", r.purpose, r.driver])]));
  });

  // Who's doing what right now.
  router.get("/api/team-today", async ({ env, user }) => {
    requireRole(user, "admin", "office");
    const date = brisbaneToday();
    const people = (await env.DB.prepare("SELECT u.id, u.name, u.role, d.id AS day_id FROM users u LEFT JOIN work_days d ON d.user_id = u.id AND d.date = ? WHERE u.active = 1 AND (u.role = 'technician' OR d.id IS NOT NULL) ORDER BY u.name").bind(date).all()).results;
    const out = [];
    for (const p of people) {
      if (!p.day_id) { out.push({ userId: p.id, name: p.name, state: "not_started" }); continue; }
      const d = await env.DB.prepare("SELECT * FROM work_days WHERE id = ?").bind(p.day_id).first(), evs = await eventsFor(env, d.id), s = summarise(d, evs);
      const lastLoc = [...evs].reverse().find((e) => !e.deleted && e.lat !== null);
      out.push({ userId: p.id, name: p.name, state: d.ended_at ? "ended" : s.state, since: s.since ? hhmm(s.since) : "", job: s.currentJob?.label || "", minutes: s.minutes, jobsDone: s.jobs.filter((j) => j.steps.job_finish).length,
        start: hhmm(d.started_at), end: d.ended_at ? hhmm(d.ended_at) : "", lastLocation: lastLoc ? { lat: lastLoc.lat, lng: lastLoc.lng, time: hhmm(lastLoc.at), what: LABEL[lastLoc.kind] } : null });
    }
    return json({ success: true, date, people: out });
  });
}
