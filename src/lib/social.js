/* Update 80: helpers for social posts – suburb only, privacy guard on captions, platform rules. */

const STATES = "QLD|NSW|VIC|SA|WA|TAS|NT|ACT|Queensland|New South Wales|Victoria";

/** "259 Brighton Road, Sandgate QLD 4017" → "Sandgate". Never returns a street or number. */
export function suburbFrom(address) {
  const a = String(address || "").replace(/\s+/g, " ").trim();
  if (!a) return "";
  const parts = a.split(",").map((p) => p.trim()).filter(Boolean);
  const re = new RegExp(`^(.*?)\\s*\\b(?:${STATES})\\b\\.?\\s*(\\d{4})?\\s*$`, "i");
  for (let i = parts.length - 1; i >= 0; i--) {
    let p = parts[i].replace(/\b\d{4}\b\s*$/, "").trim();
    const m = re.exec(p);
    if (m) p = m[1].trim();
    if (!p || /^(australia|qld|nsw|vic)$/i.test(p)) continue;
    if (/\d/.test(p)) {
      // "12 Board Street Deagon" – take the words after the street type
      const s = /\b(?:street|st|road|rd|avenue|ave|drive|dr|court|ct|place|pl|crescent|cres|parade|pde|terrace|tce|lane|ln|close|cl|way|boulevard|blvd|highway|hwy|esplanade|esp|circuit|cct)\b\.?\s+(.+)$/i.exec(p);
      if (!s) continue;
      p = s[1];
    }
    return p.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }
  return "";
}

/** Words that must never appear in a post: the customer's name, the street, the house number, contact details. */
export function privateTerms(info) {
  const out = [];
  for (const w of String(info.customerName || "").split(/[\s,&/]+/)) if (w.replace(/[^A-Za-z']/g, "").length >= 3 && !/^(the|and|pty|ltd|mrs?|ms|dr)$/i.test(w)) out.push(w.replace(/[^A-Za-z'-]/g, ""));
  const addr = String(info.address || "");
  const street = /(\d+[A-Za-z]?(?:\/\d+)?)\s+([A-Za-z' ]+?)\s+(street|st|road|rd|avenue|ave|drive|dr|court|ct|place|pl|crescent|cres|parade|pde|terrace|tce|lane|ln|close|cl|way|boulevard|blvd|highway|hwy|esplanade|esp|circuit|cct)\b/i.exec(addr);
  if (street) { out.push(street[2].trim() + " " + street[3]); out.push(street[1]); }
  return [...new Set(out.filter(Boolean))];
}

/** Problems with a caption/title: private words, phone numbers, emails, street addresses. */
export function captionProblems(text, info, businessPhone = "") {
  const t = String(text || ""), probs = [];
  for (const w of privateTerms(info)) {
    const re = /^\d/.test(w) ? new RegExp(`(^|[^\\d])${w.replace(/[/]/g, "\\/")}\\s+[A-Za-z]`) : new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    if (re.test(t)) probs.push(`mentions "${w}" from the customer's name or address`);
  }
  const bizDigits = String(businessPhone).replace(/\D/g, "");
  for (const m of t.match(/(?<![\d+])(?:\+?61|0|1[38]00|13)[\d\s-]{6,12}\d(?!\d)/g) || []) if (m.replace(/\D/g, "") !== bizDigits) probs.push(`has a phone number (${m.trim()})`);
  if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(t)) probs.push("has an email address");
  if (/\b\d+[A-Za-z]?\s+[A-Z][a-z]+\s+(Street|St|Road|Rd|Avenue|Ave|Drive|Dr|Court|Ct|Place|Pl|Crescent|Parade|Terrace|Lane|Close)\b/.test(t)) probs.push("looks like it has a street address");
  return [...new Set(probs)];
}

export const PLATFORMS = {
  facebook: { name: "Facebook", captionMax: 2000 },
  instagram: { name: "Instagram", captionMax: 2200, hashtagMax: 30 },
  tiktok: { name: "TikTok", captionMax: 2200 },
  youtube: { name: "YouTube Shorts", captionMax: 5000, titleMax: 100 },
  gbp: { name: "Google Business Profile", captionMax: 1500 }
};
export const PHOTO_PLATFORMS = ["facebook", "instagram", "gbp"];
export const VIDEO_PLATFORMS = ["facebook", "instagram", "tiktok", "youtube", "gbp"]; // gbp gets a still from the clip

/** What each platform post is made of for a photo or a video clip. */
export function postShape(kind, platform) {
  if (kind === "photo") return { format: "post", aspect: platform === "instagram" ? "4:5" : "original" };
  if (platform === "gbp") return { format: "post", aspect: "4:3 still" };
  if (platform === "youtube") return { format: "short", aspect: "9:16" };
  return { format: "reel", aspect: "9:16" };
}

export function hashtagCount(t) { return (String(t || "").match(/#[\p{L}\p{N}_]+/gu) || []).length; }

/** A job title → the kind of service (update 81: shared with the weekly research). */
export function serviceFromTitle(t) {
  const s = String(t || "").toLowerCase();
  if (/termite|timber pest/.test(s)) return /inspect/.test(s) ? "Termite inspection" : "Termite treatment";
  if (/rodent|rat|mice|mouse/.test(s)) return "Rodent control";
  if (/cockroach/.test(s)) return "Cockroach treatment";
  if (/spider/.test(s)) return "Spider treatment";
  if (/ant\b|ants\b/.test(s)) return "Ant treatment";
  if (/pest/.test(s)) return "General pest control";
  return "Pest control";
}
