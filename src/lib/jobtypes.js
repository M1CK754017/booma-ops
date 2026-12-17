/* Job types (update 48), worked out from a job's title and calendar, the same way everywhere. */
export const JOB_TYPES = [
  ["all", "All jobs"], ["general-pest", "General pest"], ["rodent", "Rodent"], ["termite-inspection", "Termite inspection"],
  ["termite-management", "Termite management"], ["commercial", "Commercial"]
];

/** Every type a job counts as (a commercial rodent job is both "rodent" and "commercial"). */
export function jobTypesOf(text) {
  const t = String(text || "").toLowerCase(), out = [];
  if (/termite|timber pest/.test(t)) out.push(/treat|manag|barrier|bait|monitor|chemical|reticul|system|install|top.?up|station/.test(t) && !/inspect/.test(t) ? "termite-management" : "termite-inspection");
  else if (/rodent|\brats?\b|\bmice\b|\bmouse\b|baiting/.test(t)) out.push("rodent");
  else out.push("general-pest");
  if (/commercial|body corp|strata|caf[eé]|restaurant|warehouse|office|shop|school|childcare/.test(t)) out.push("commercial");
  return out;
}

export const matchesJobType = (ruleType, text) => ruleType === "all" || jobTypesOf(text).includes(ruleType);
