/*
 * Update 126: reading a company's job sheet (ServicePRO "TECHNICIAN JOB SHEET", as Conquest sends) from the PDF's text
 * positions (lib/pdftext.js). Plain rules, no AI: each field is found by its printed label.
 */

const LABEL = /^(T'MT TIME|JOB NUMBER|DURATION|CONTRACT|CHEQUE|MAP REF|T'MT TYPE|SITE ADDRESS|AREA|CREDIT CARD #|EXPIRY DATE|CONTACT|AUTH NO\.|HOME PHONE|WORK PHONE|MOBILE PHONE|MOBILE|Route|FAX|PROPERTY|DESCRIPTION|SERVICE|INSTRUCTIONS|A\/C ADDRESS|EMAIL ADDRESS|RECEIPTING DETAILS|Start|Finish)\s*:?\s*$/i;
const isLabel = (t) => LABEL.test(String(t).trim()) || /:\s*$/.test(String(t).trim());
const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
const DAYS = "MON|TUE|WED|THU|FRI|SAT|SUN";

export const isJobSheetPage = (page) => page.lines.some((l) => /TECHNICIAN JOB SHEET/i.test(l.text));

function labelItem(page, name, { below = Infinity, above = -Infinity, minX = -Infinity, maxX = Infinity } = {}) {
  const re = new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*:?\\s*$", "i");
  return page.items.filter((i) => re.test(i.text.trim()) && i.y < below && i.y > above && i.x >= minX && i.x <= maxX).sort((a, b) => b.y - a.y)[0] || null;
}
/** Text to the right of a label on the same line, up to the next label. */
function sameLine(page, lab) {
  if (!lab) return "";
  const line = page.items.filter((i) => Math.abs(i.y - lab.y) <= 3 && i.x > lab.x + 1).sort((a, b) => a.x - b.x);
  const out = [];
  for (const i of line) { if (isLabel(i.text)) break; out.push(i.text.trim()); }
  return clean(out.join(" "));
}
/** A block of text in a column under/next to a label, down to the next label in the label's column. */
function block(page, lab, { fromX, toX, stopAt = [] }) {
  if (!lab) return [];
  const stops = page.items.filter((i) => i.y < lab.y - 3 && Math.abs(i.x - lab.x) < 12 && isLabel(i.text)).map((i) => i.y);
  for (const s of stopAt) if (s != null && s < lab.y - 3) stops.push(s);
  const bottom = stops.length ? Math.max(...stops) + 3 : -Infinity;
  const its = page.items.filter((i) => i.x >= fromX && i.x < toX && i.y <= lab.y + 3 && i.y > bottom && !isLabel(i.text));
  const lines = [];
  for (const it of its.sort((a, b) => b.y - a.y || a.x - b.x)) {
    const l = lines.find((x) => Math.abs(x.y - it.y) <= 3);
    if (l) l.text += " " + it.text.trim(); else lines.push({ y: it.y, text: it.text.trim() });
  }
  return lines.map((l) => clean(l.text)).filter(Boolean);
}

const titleCase = (s) => clean(s).toLowerCase().replace(/(^|[\s'\-/(])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/\bMc([a-z])/g, (m, a) => "Mc" + a.toUpperCase());
// words written all in capitals become Title Case ("Michael JOHNSON" → "Michael Johnson"); mixed-case words stay as written
const fixCase = (s) => clean(s).split(" ").map((w) => (/[a-z]/.test(w) ? w : titleCase(w))).join(" ");

export function phoneOf(raw) {
  const d = String(raw || "").replace(/\D/g, "");
  if (/^04\d{8}$/.test(d)) return { number: d.replace(/^(\d{4})(\d{3})(\d{3})$/, "$1 $2 $3"), mobile: true };
  if (/^614\d{8}$/.test(d)) return phoneOf("0" + d.slice(2));
  if (/^0[2378]\d{8}$/.test(d)) return { number: d.replace(/^(\d{2})(\d{4})(\d{4})$/, "($1) $2 $3"), mobile: false };
  if (/^\d{8}$/.test(d)) return { number: "(07) " + d.slice(0, 4) + " " + d.slice(4), mobile: false }; // Brisbane numbers written without the area code
  if (/^1[38]00\d{6}$/.test(d)) return { number: d.replace(/^(\d{4})(\d{3})(\d{3})$/, "$1 $2 $3"), mobile: false };
  return null;
}

export function splitName(raw) {
  const s = clean(raw);
  if (!s) return { firstName: "", lastName: "", business: "" };
  if (/\b(pty|ltd|limited|trust|body corporate|council|school|church|club|realty|real estate|group|services)\b/i.test(s) || !/[a-z]/.test(s.split(" ")[0])) {
    // all capitals throughout, or a company: kept whole (shown in title case)
    if (/\b(pty|ltd|limited|trust|body corporate|council|school|church|club|realty|real estate|group|services)\b/i.test(s)) return { firstName: "", lastName: "", business: fixCase(s) };
  }
  const parts = s.split(" ");
  return { firstName: fixCase(parts[0]), lastName: fixCase(parts.slice(1).join(" ")), business: "" };
}

export function splitAddress(raw) {
  const s = clean(raw).replace(/\s*,\s*/g, ", ");
  const m = s.match(/^(.*?),\s*([^,]+?),?\s*(?:(QLD|NSW|VIC|SA|WA|TAS|NT|ACT)\s*)?(\d{4})$/i);
  if (!m) return { street: fixCase(s), suburb: "", state: "QLD", postcode: "", full: fixCase(s) };
  const street = fixCase(m[1]), suburb = fixCase(m[2]), postcode = m[4], state = (m[3] || (/^4/.test(postcode) ? "QLD" : /^2/.test(postcode) ? "NSW" : "")).toUpperCase();
  return { street, suburb, state, postcode, full: `${street}, ${suburb} ${state} ${postcode}`.replace(/\s+/g, " ").trim() };
}

/** Which Booma report(s) a job needs, from its treatment type and wording. */
export function reportsFor(type, service) {
  const t = String(type || ""), s = String(service || "");
  const termite = /^term/i.test(t) || /termite\s+inspection/i.test(s);
  const pest = /\b(ants?|cockroach\w*|spiders?|rodents?|rats?|mice|silverfish|wasps?|fleas?|bed ?bugs?|pest service|general pest)\b/i.test(s) || /^redo/i.test(t) && !termite;
  if (termite && pest) return ["termite-inspection-report", "pest-service-report"];
  if (termite) return ["termite-inspection-report"];
  return ["pest-service-report"];
}
export function shortService(type, service, reports) {
  if (/^redo/i.test(type || "")) { const p = (String(service).match(/\bfor\s+([a-z ,]+)/i) || [])[1]; return "Redo" + (p ? " – " + clean(p).replace(/\.$/, "").toLowerCase() : ""); }
  if (reports.length === 2) return "Termite inspection + pest service";
  return reports[0] === "termite-inspection-report" ? "Termite inspection" : "Pest service";
}

const money = (s) => { const n = Number(String(s || "").replace(/[^\d.]/g, "")); return Number.isFinite(n) ? Math.round(n * 100) / 100 : null; };

/** One page → one job (or null if the page isn't a job sheet). */
export function readJobSheetPage(page, pageNo = 1) {
  if (!isJobSheetPage(page)) return null;
  const head = page.lines.find((l) => new RegExp("\\bFOR\\s+(" + DAYS + ")\\w*\\s+\\d{1,2}/\\d{1,2}/\\d{2,4}", "i").test(l.text));
  let date = "", technician = "";
  if (head) {
    const m = head.text.match(new RegExp("^(.*?)\\s+FOR\\s+(?:" + DAYS + ")\\w*\\s+(\\d{1,2})/(\\d{1,2})/(\\d{2,4})", "i"));
    if (m) { technician = fixCase(m[1]); const y = m[4].length === 2 ? "20" + m[4] : m[4]; date = `${y}-${m[3].padStart(2, "0")}-${m[2].padStart(2, "0")}`; }
  }
  const company = clean((page.lines.find((l) => l.items.some((i) => i.size >= 11 && !/JOB SHEET/i.test(i.text))) || {}).text || "");
  const timeTxt = sameLine(page, labelItem(page, "T'MT TIME"));
  const tm = timeTxt.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  const start = tm ? tm[1].padStart(2, "0") + ":" + tm[2] : "", end = tm ? tm[3].padStart(2, "0") + ":" + tm[4] : "";
  const jobNumber = sameLine(page, labelItem(page, "JOB NUMBER")).replace(/\s*\/\s*/g, "/");
  const duration = sameLine(page, labelItem(page, "DURATION"));
  const contract = sameLine(page, labelItem(page, "CONTRACT"));
  const type = sameLine(page, labelItem(page, "T'MT TYPE"));
  const ac = labelItem(page, "A/C ADDRESS");
  const acY = ac ? ac.y : -Infinity;
  const siteLab = labelItem(page, "SITE ADDRESS");
  const site = block(page, siteLab, { fromX: (siteLab?.x || 0) + 60, toX: 300 });
  const contact = sameLine(page, labelItem(page, "CONTACT", { above: acY }));
  const serviceLab = labelItem(page, "SERVICE", { above: acY });
  const service = block(page, serviceLab, { fromX: (serviceLab?.x || 0) + 60, toX: 300, stopAt: [acY] }).join(" ");
  const insLab = labelItem(page, "INSTRUCTIONS", { above: acY });
  const instructions = insLab ? block(page, insLab, { fromX: insLab.x + 60, toX: 9999, stopAt: [acY] }).join(" ") : "";
  // phones from the site part and the account part, mobiles first
  const phoneTexts = [];
  for (const l of ["HOME PHONE", "WORK PHONE", "MOBILE PHONE", "MOBILE"]) {
    for (const it of page.items.filter((i) => new RegExp("^" + l + "\\s*:?\\s*$", "i").test(i.text.trim()))) phoneTexts.push(sameLine(page, it));
  }
  const contactLab = labelItem(page, "CONTACT", { above: acY });
  if (contactLab) phoneTexts.push(...block(page, contactLab, { fromX: contactLab.x + 60, toX: 300 }));
  const phones = [];
  for (const t of phoneTexts) for (const part of String(t).split(/[,/;]| {2,}/)) { const p = phoneOf(part); if (p && !phones.some((x) => x.number === p.number)) phones.push(p); }
  phones.sort((a, b) => Number(b.mobile) - Number(a.mobile));
  const email = (sameLine(page, labelItem(page, "EMAIL ADDRESS")).match(/[^\s@]+@[^\s@]+\.[^\s@]+/) || [""])[0].toLowerCase();
  const feeLine = page.lines.find((l, i) => i > 0 && /T'MT FEE/i.test(page.lines[i - 1].text) && /\d+\.\d{2}/.test(l.text));
  const nums = feeLine ? (feeLine.text.match(/\d[\d,]*\.\d{2}/g) || []).map(money) : [];
  const jobOf = (page.lines.find((l) => /JOB\s+\d+\s+OF\s+\d+/i.test(l.text))?.text.match(/JOB\s+(\d+)\s+OF\s+(\d+)/i)) || null;
  const nameRaw = site[0] || "";
  const name = splitName(nameRaw);
  const address = splitAddress(site.slice(1).join(", "));
  const reports = reportsFor(type, service);
  const problems = [];
  if (!date) problems.push("No date found");
  if (!start) problems.push("No time found");
  if (!jobNumber) problems.push("No job number found");
  if (!nameRaw) problems.push("No customer name found");
  if (!address.postcode) problems.push("Address may be incomplete");
  if (!phones.length && !email) problems.push("No phone or email found");
  return {
    page: pageNo, company, technician, date, start, end, jobNumber, duration, contract, type, service: clean(service), instructions: clean(instructions),
    name: name.business || clean([name.firstName, name.lastName].join(" ")), firstName: name.firstName, lastName: name.lastName, business: name.business,
    contactName: fixCase(contact), address, phones: phones.map((p) => p.number), email,
    fee: nums.length >= 3 ? { ex: nums[0], gst: nums[1], total: nums[2] } : null, jobOf: jobOf ? { n: Number(jobOf[1]), of: Number(jobOf[2]) } : null,
    reports, title: shortService(type, service, reports), problems
  };
}

export function readJobSheets(pages) {
  return pages.map((p, i) => readJobSheetPage(p, i + 1)).filter(Boolean);
}
