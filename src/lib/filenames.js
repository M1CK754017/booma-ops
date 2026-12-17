/**
 * Update 95: report PDF file names.
 *   "{Customer} - {Address} - {Report type} {Report number}[ rev N].pdf"
 *   e.g. "Jasmin Spletter - 259 Brighton Road Sandgate - Termite Inspection TIR-000123.pdf"
 * The state, postcode and "Australia" are dropped from the address to keep names short.
 * Email attachments use the dashed form (reportFileSlug) because some email apps break links with spaces.
 */

const STATES = "qld|queensland|nsw|new south wales|vic|victoria|tas|tasmania|sa|south australia|wa|western australia|nt|northern territory|act";

/** "259 Brighton Road, Sandgate QLD 4017, Australia" -> "259 Brighton Road Sandgate" */
export function shortAddress(address) {
  let s = String(address || "").replace(/\s+/g, " ").trim();
  for (let i = 0; i < 3; i++) {
    s = s.replace(/[,\s]+australia$/i, "")
      .replace(/[,\s]+\d{4}$/, "")
      .replace(new RegExp(`[,\\s]+(${STATES})$`, "i"), "");
  }
  return s.replace(/\s*,\s*/g, " ").replace(/\s+/g, " ").trim();
}

/** Keep letters (any language), digits, spaces and a few safe marks; nothing a file system or email app chokes on. */
function clean(part, max) {
  const s = String(part || "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[^\p{L}\p{N} .,'()&-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s-]+|[.\s-]+$/g, "");
  return s.length > max ? s.slice(0, max).replace(/[\s,.-]+$/, "") : s;
}

/** The name without ".pdf". `kind` is the report type (e.g. template.shortTitle, or "Form 43"). */
export function reportFileBase(sub, kind) {
  const d = (sub && sub.data) || {};
  const customer = clean(d.recipientCompany || d.clientName || d.builderName || "Customer", 60) || "Customer"; // update 97: a third party report is named after its recipient
  const address = clean(shortAddress(d.siteAddress), 80);
  const number = clean(sub?.report_number || "Draft", 30);
  const type = clean(kind || "Report", 40);
  const rev = sub?.revision ? ` rev ${Number(sub.revision)}` : "";
  return [customer, address, `${type} ${number}${rev}`].filter(Boolean).join(" - ");
}

export const reportFileName = (sub, kind) => reportFileBase(sub, kind) + ".pdf";

/** Dashed, plain-ASCII form for links: "Jasmin-Spletter-259-Brighton-Road-Sandgate-Termite-Inspection-TIR-000123.pdf" */
export function reportFileSlug(sub, kind) {
  const ascii = reportFileBase(sub, kind).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/['&]/g, "");
  return (ascii.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "report") + ".pdf";
}

/** Content-Disposition with a plain fallback and the full (UTF-8) name for browsers that support it. */
export function contentDisposition(name, download) {
  const fallback = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "").replace(/["\\]/g, "");
  const encoded = encodeURIComponent(name).replace(/['()]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return `${download ? "attachment" : "inline"}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
