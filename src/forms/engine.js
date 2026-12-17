/* Form engine: template registry, visibility rules, prefill and validation. */

import pestServiceReport from "./templates/pest-service-report.js";
import termiteInspectionReport from "./templates/termite-inspection-report.js";
import commercialPestServiceReport from "./templates/commercial-pest-service-report.js";
import termiteInstallationCertificate from "./templates/termite-installation-certificate.js";
import activeTermiteServiceReport from "./templates/active-termite-service-report.js";
import termitePreconstructionCertificate from "./templates/termite-preconstruction-certificate.js";
import thirdPartyReport from "./templates/third-party-report.js"; // update 97
import activityRiskPlan from "./templates/activity-risk-plan.js"; // update 104
import vehicleStorageCheck from "./templates/vehicle-storage-check.js"; // update 104

const TEMPLATES = [pestServiceReport, commercialPestServiceReport, activeTermiteServiceReport, termiteInspectionReport, termiteInstallationCertificate, termitePreconstructionCertificate, thirdPartyReport, activityRiskPlan, vehicleStorageCheck];

export function getTemplate(key) {
  return TEMPLATES.find((t) => t.key === key) || null;
}

export function listTemplates() {
  return TEMPLATES.map((t) => ({ key: t.key, version: t.version, title: t.title, shortTitle: t.shortTitle }));
}

function isPresent(value) {
  if (value === undefined || value === null || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

/** Same rule as the phone app: hidden fields are not required and are cleared on submit. */
export function isVisible(field, data) {
  const rule = field.showIf;
  if (!rule) return true;
  const value = data[rule.field];
  if ("equals" in rule) return value === rule.equals;
  if ("notEquals" in rule) return isPresent(value) && value !== rule.notEquals;
  if ("in" in rule) return rule.in.includes(value);
  if ("includes" in rule) return Array.isArray(value) && value.includes(rule.includes);
  if ("includesAny" in rule) return Array.isArray(value) && value.some((v) => rule.includesAny.includes(v));
  if ("present" in rule) return isPresent(value) === rule.present;
  return true;
}

export function allFields(template) {
  return template.sections.flatMap((s) => s.fields || []);
}

/** Every list key a template uses (including inside repeaters). */
export function listKeys(template) {
  const keys = new Set();
  const walk = (fields) => fields.forEach((f) => { if (f.list) keys.add(f.list); if (f.fields) walk(f.fields); });
  walk(allFields(template));
  return [...keys];
}

/** Finds a field by dotted key without indexes, e.g. "areas.photos". */
export function fieldByDottedKey(template, dotted) {
  const [top, ...rest] = String(dotted).split(".");
  let f = allFields(template).find((x) => x.key === top);
  for (const key of rest) {
    if (!f || !["repeater", "conditionitems"].includes(f.type)) return null;
    f = (f.fields || []).find((x) => x.key === key);
  }
  return f || null;
}

/** Copy of the template with list-backed options filled in from Settings > Lists. */
export function resolveTemplate(template, lists) {
  const copy = JSON.parse(JSON.stringify(template));
  const fill = (fields) => fields.forEach((f) => {
    if (f.list) {
      const items = (lists[f.list] || []).filter((i) => i.active !== 0);
      f.options = items.map((i) => i.value);
      if (items.some((i) => i.group_name)) f.optionGroups = items.map((i) => ({ value: i.value, group: i.group_name || "Other", ...(i.obs_group ? { obsGroup: i.obs_group } : {}) }));
      const ticked = items.filter((i) => i.ticked_default).map((i) => i.value);
      if (ticked.length && f.type === "multiselect") f.defaultTicked = ticked;
      // Update 96: reasons that start ticked for an observation group (e.g. Roof void → Insulation), from Settings › Lists.
      const forGroups = {};
      items.forEach((i) => { let g = []; try { g = JSON.parse(i.default_for || "[]"); } catch { g = []; } (Array.isArray(g) ? g : []).forEach((x) => (forGroups[x] = forGroups[x] || []).push(i.value)); });
      if (Object.keys(forGroups).length && f.type === "multiselect") f.defaultTickedFor = forGroups;
    }
    if (f.fields) fill(f.fields);
  });
  copy.sections.forEach((s) => fill(s.fields || []));
  return copy;
}

export function buildPrefill(template, { customer, business, user }) {
  const now = new Date();
  const today = now.toLocaleDateString("en-CA", { timeZone: "Australia/Brisbane" });
  const time = now.toLocaleTimeString("en-GB", { timeZone: "Australia/Brisbane", hour: "2-digit", minute: "2-digit" });
  const sources = {
    today,
    now: time,
    "customer.name": customer?.name,
    "customer.address": customer?.address,
    "customer.phone": customer?.phone,
    "customer.email": customer?.email,
    "business.name": business?.name, "business.phone": business?.phone, "business.email": business?.email,
    "user.name": user?.name,
    "user.licence": user?.licence_numbers || user?.licenceNumbers // update 104
  };
  const data = {};
  for (const f of allFields(template)) {
    if (f.prefill && isPresent(sources[f.prefill])) data[f.key] = sources[f.prefill];
  }
  // Helper value for the weather lookup; not a form field, so it's dropped on submit.
  if (customer?.suburb) data._suburb = customer.suburb;
  return data;
}

function checkValue(field, value, path, errors, ctx) {
  const label = field.label || field.key;
  if (!isPresent(value)) {
    if (field.required) errors.push({ path, message: `${label} is required.` });
    return;
  }
  switch (field.type) {
    case "number": {
      const n = Number(value);
      if (!Number.isFinite(n)) errors.push({ path, message: `${label} must be a number.` });
      else if (field.min !== undefined && n < field.min) errors.push({ path, message: `${label} must be at least ${field.min}.` });
      else if (field.max !== undefined && n > field.max) errors.push({ path, message: `${label} must be at most ${field.max}.` });
      break;
    }
    case "combo":
      if (typeof value !== "string" || value.length > 120) errors.push({ path, message: `${label} is invalid.` });
      break;
    case "select":
    case "yesno":
      // Options from editable lists can change over time, so only their shape is checked.
      if (field.list ? (typeof value !== "string" || value.length > 200) : !field.options.includes(value))
        errors.push({ path, message: `${label}: choose one of the options.` });
      break;
    case "multiselect":
      if (!Array.isArray(value) || value.some((v) => (field.list ? typeof v !== "string" || v.length > 200 : !field.options.includes(v))))
        errors.push({ path, message: `${label}: invalid choice.` });
      break;
    case "date":
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) errors.push({ path, message: `${label} must be a date.` });
      break;
    case "time":
      if (!/^\d{2}:\d{2}$/.test(value)) errors.push({ path, message: `${label} must be a time (HH:MM).` });
      break;
    case "email":
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) errors.push({ path, message: `${label} doesn't look like an email address.` });
      break;
    case "product":
      if (!ctx.productIds.has(value)) errors.push({ path, message: `${label}: choose a product from the list.` });
      break;
    case "photos":
      if (!Array.isArray(value) || value.some((p) => !p || !ctx.attachmentIds.has(p.id)))
        errors.push({ path, message: `${label}: a photo is missing; try removing and re-adding it.` });
      else if (field.max && value.length > field.max) errors.push({ path, message: `${label}: at most ${field.max} photo${field.max > 1 ? "s" : ""}.` });
      else if (value.some((p) => p.caption !== undefined && (typeof p.caption !== "string" || p.caption.length > 1500)))
        errors.push({ path, message: `${label}: a photo comment is too long.` });
      else if (value.some((p) => p.markedId !== undefined && p.markedId !== null && !ctx.attachmentIds.has(p.markedId)))
        errors.push({ path, message: `${label}: a marked-up photo didn't save; open the markup again and tap Save.` });
      else if (value.some((p) => p.markup !== undefined && p.markup !== null && !validMarkup(p.markup)))
        errors.push({ path, message: `${label}: a photo's markup couldn't be read; clear it and mark it up again.` });
      break;
    case "signature":
      if (!value.id || !ctx.attachmentIds.has(value.id)) errors.push({ path, message: `${label}: signature didn't upload; please sign again.` });
      break;
    case "repeater": {
      if (!Array.isArray(value)) { errors.push({ path, message: `${label} is invalid.` }); break; }
      if (field.minRows && value.length < field.minRows)
        errors.push({ path, message: `Add at least ${field.minRows} ${label.toLowerCase()}.` });
      value.forEach((row, i) => {
        for (const sub of field.fields) {
          if (!isVisible(sub, row || {})) continue;
          checkValue(sub, row?.[sub.key], `${path}.${i}.${sub.key}`, errors, ctx);
        }
      });
      break;
    }
    case "conditionitems": {
      // Conditions picked from the condition library: finding + recommendation (editable), priority, optional photos.
      if (!Array.isArray(value) || value.length > 40) { errors.push({ path, message: `${label} is invalid.` }); break; }
      const photosField = (field.fields || []).find((f) => f.key === "photos") || { key: "photos", type: "photos", label: "Photos", max: 4 };
      value.forEach((it, i) => {
        const p = `${path}.${i}`;
        if (!it || typeof it !== "object") { errors.push({ path: p, message: `${label}: an item is invalid.` }); return; }
        for (const [k, max] of [["id", 20], ["category", 80], ["condition", 120], ["finding", 1500], ["recommendation", 1500]]) {
          if (typeof it[k] !== "string" || it[k].length > max) errors.push({ path: `${p}.${k}`, message: `${label}: "${k}" is invalid.` });
        }
        if (typeof it.finding === "string" && !it.finding.trim()) errors.push({ path: `${p}.finding`, message: `${it.condition || "Condition"}: the finding is empty.` });
        for (const k of ["finding", "recommendation"]) {
          if (typeof it[k] === "string" && /\[LOCATION\]/i.test(it[k])) errors.push({ path: `${p}.${k}`, message: `${it.condition || "Condition"}: replace [LOCATION] with where you saw it.` });
          if (typeof it[k] === "string" && /\[tap what caused it\]/i.test(it[k])) errors.push({ path: `${p}.${k}`, message: `${it.condition || "Condition"}: tap what caused it, or edit the wording.` });
        }
        if (!["Monitor", "Action required"].includes(it.priority)) errors.push({ path: `${p}.priority`, message: `${it.condition || "Condition"}: choose Monitor or Action required.` });
        if (!["conducive", "limitation", "deterioration"].includes(it.kind)) errors.push({ path: `${p}.kind`, message: `${label}: an item is invalid.` });
        // Update 96: the "caused by" choices ticked for this observation.
        if (it.choices !== undefined && !(Array.isArray(it.choices) && it.choices.length <= 20 && it.choices.every((c) => typeof c === "string" && c.length <= 100)))
          errors.push({ path: `${p}.choices`, message: `${it.condition || "Condition"}: the "caused by" choices are invalid.` });
        if (it.photos !== undefined && it.photos !== null && !(Array.isArray(it.photos) && !it.photos.length)) checkValue(photosField, it.photos, `${p}.photos`, errors, ctx);
      });
      break;
    }
    default:
      if (typeof value !== "string") errors.push({ path, message: `${label} is invalid.` });
      else if (value.length > 5000) errors.push({ path, message: `${label} is too long.` });
  }
}

/** Older answers saved as a single choice become a list when a field changes to multiple choice. */
export function normalizeData(template, data) {
  const out = { ...data };
  const fix = (field, obj) => {
    const v = obj[field.key];
    if (field.type === "multiselect" && typeof v === "string") obj[field.key] = v ? [v] : [];
    // hidden choices the form doesn't offer (e.g. a product's usual area from another report type) can't be unticked
    if (field.type === "multiselect" && !field.list && Array.isArray(field.options) && Array.isArray(obj[field.key]))
      obj[field.key] = obj[field.key].filter((x) => field.options.includes(x));
    if (field.type === "repeater" && Array.isArray(v)) {
      obj[field.key] = v.map((row) => {
        const r = { ...(row || {}) };
        field.fields.forEach((sf) => fix(sf, r));
        return r;
      });
    }
  };
  allFields(template).forEach((f) => fix(f, out));
  return out;
}

/** Answers worth saving as a preset: everything except customer details, dates/times, weather and photos. */
export function presetData(template, data) {
  const out = {};
  for (const section of template.sections) {
    if (section.action === "weather") continue;
    for (const f of section.fields || []) {
      if (f.prefill || f.noPreset || ["photos", "signature", "date", "time"].includes(f.type)) continue;
      if (!isPresent(data[f.key])) continue;
      if (f.type === "repeater" && Array.isArray(data[f.key])) {
        const drop = (f.fields || []).filter((sf) => ["photos", "signature"].includes(sf.type)).map((sf) => sf.key);
        out[f.key] = data[f.key].map((row) => {
          const r = { ...(row || {}) };
          drop.forEach((k) => delete r[k]);
          return r;
        });
      } else {
        out[f.key] = data[f.key];
      }
    }
  }
  return out;
}

/**
 * Validates answers against the template. Returns { errors, clean } where `clean`
 * only contains known, visible fields (so nothing unexpected is stored on the report).
 */
export function validateSubmission(template, rawData, ctx) {
  const data = normalizeData(template, rawData);
  const errors = [];
  const clean = {};
  for (const field of allFields(template)) {
    if (!isVisible(field, data)) continue;
    checkValue(field, data[field.key], field.key, errors, ctx);
    if (isPresent(data[field.key])) clean[field.key] = data[field.key];
  }
  return { errors, clean };
}

/** Attachment IDs referenced by the answers (photos + signatures). */
// Photo markup: shapes drawn over a photo. Positions are fractions of the photo's width/height (0–1).
const MARKUP_TYPES = ["arrow", "circle", "pen", "text", "number"], MARKUP_COLOURS = ["red", "yellow", "white"];
const frac = (n) => typeof n === "number" && Number.isFinite(n) && n >= -0.05 && n <= 1.05;
export function validMarkup(m) {
  if (!m || typeof m !== "object" || !Array.isArray(m.shapes) || m.shapes.length > 80) return false;
  if (JSON.stringify(m).length > 60000) return false;
  return m.shapes.every((sh) => sh && MARKUP_TYPES.includes(sh.type) && MARKUP_COLOURS.includes(sh.colour) &&
    Array.isArray(sh.points) && sh.points.length >= 1 && sh.points.length <= 500 && sh.points.every((pt) => Array.isArray(pt) && pt.length === 2 && frac(pt[0]) && frac(pt[1])) &&
    (sh.text === undefined || (typeof sh.text === "string" && sh.text.length <= 60)) &&
    (sh.n === undefined || (Number.isInteger(sh.n) && sh.n >= 1 && sh.n <= 99)));
}

/** Original photo id → marked-up copy, for every marked-up photo in the answers. Reports show the marked-up copy. */
export function markedPhotoMap(template, data) {
  const map = {};
  const take = (list) => (Array.isArray(list) ? list : []).forEach((p) => { if (p?.id && p.markedId) map[p.id] = p.markedId; });
  const scan = (fields, obj) => {
    for (const f of fields) {
      const v = obj?.[f.key];
      if (f.type === "photos") take(v);
      if (f.type === "repeater" && Array.isArray(v)) v.forEach((row) => scan(f.fields || [], row));
      if (f.type === "conditionitems" && Array.isArray(v)) v.forEach((it) => take(it?.photos));
    }
  };
  scan(allFields(template), data);
  return map;
}

export function referencedAttachmentIds(template, data) {
  const ids = [];
  const scan = (fields, obj) => {
    for (const f of fields) {
      const v = obj?.[f.key];
      if (f.type === "photos" && Array.isArray(v)) v.forEach((p) => { if (p?.id) ids.push(p.id); if (p?.markedId) ids.push(p.markedId); });
      if (f.type === "signature" && v?.id) ids.push(v.id);
      if (f.type === "repeater" && Array.isArray(v)) v.forEach((row) => scan(f.fields || [], row));
      if (f.type === "conditionitems" && Array.isArray(v)) v.forEach((it) => (it?.photos || []).forEach((p) => { if (p?.id) ids.push(p.id); if (p?.markedId) ids.push(p.markedId); }));
    }
  };
  scan(allFields(template), data);
  return ids;
}
