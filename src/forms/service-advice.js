/*
 * Pre-service advice (update 46): sent before pest control jobs, as a link and an emailed PDF.
 * General pest wording is Booma's HighLevel form. The rodent wording is a draft for Michael to check.
 * Both are editable in Settings › Pre-service advice; each advice keeps a copy of the wording that was sent.
 *
 * Format: one paragraph per line.
 *   "# Heading"   section heading           "- text"   bullet point
 *   "Q: text"     FAQ question (bold)       "[[preparations]]", "[[sensitive]]", "[[roof]]"  where the optional questions go
 */
import { currentBrand } from "../lib/brand.js";

const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const ADVICE_KINDS = {
  "general-pest": { label: "General pest", title: "Pre-Service Advice – General Pest" },
  rodent: { label: "Rodent", title: "Pre-Service Advice – Rodent Control" }
};

/** Which advice suits a job, from its title and calendar. Termite jobs get the inspection agreement instead. */
export function adviceKindFor(text) {
  const t = String(text || "").toLowerCase();
  if (/termite|timber pest/.test(t)) return null;
  if (/rodent|\brats?\b|\bmice\b|\bmouse\b|baiting/.test(t)) return "rodent";
  return "general-pest";
}

const COMMON_TAIL = `# Health, Safety and Emergency Information
Keep people and animals away from treatment areas during application and for the period advised by your technician.
Do not touch treated surfaces while they are wet. Re-entry may occur only after the product-label requirements and the technician’s instructions have been satisfied.
Ventilate the property only as directed. Wash your hands after accidental contact with treated surfaces and clean exposed food-contact items before use.
If exposure or an adverse reaction is suspected, move away from the treatment area and follow the product label or Safety Data Sheet instructions.
Contact Booma Pest Control on 1300 004 017 and call the Poisons Information Centre on 13 11 26 for advice. Call 000 for a medical emergency.
Contact Booma Pest Control if you notice a spill, unusual symptoms or an unexpected treatment effect.
# Payment Terms
We keep payments simple and flexible so you can settle your invoice in a way that suits you. Invoices are due within 3 days, unless otherwise agreed in writing.
For jobs over $500 we take a 50% deposit to lock in your booking. The remaining balance is due immediately upon completion of the work and before the final report is released.
You can pay using:
- Credit or debit card
- Bank transfer
- Secure online payment link
- Cash
We release all reports, certificates and warranties once the account is finalised. If anything needs to be rescheduled or clarified, we’re always happy to help.
Cancellations within 24 hours of a scheduled appointment may attract a $75 cancellation fee, especially where chemicals, equipment, or labour has already been allocated.
Late or unpaid accounts may attract additional fees.
Travel or re-inspection fees may apply where relevant (not including work carried out under warranty).
Please visit our website www.boomapests.com.au for full payment terms and conditions.`;

const ROOF = `# Roof Space Access
From 1 January 2025, persons conducting a business or undertaking (PCBUs) and workers are required to de-energise relevant electrical installations or otherwise comply with additional safety measures to carry out work in or when entering the roof space of a domestic building.
The new requirements apply to PCBUs and workers across all industries, including pest management services. The requirements apply to domestic buildings, including houses, apartments, townhouses, sheds, guest houses, small hostels, and boarding houses.
‘De-energising’ the roof space is commonly achieved by simply flicking the main power switch in the meter/fuse box to ‘off’. This has a similar effect on electricals in the building as having a black-out – all power and lighting are turned off. The reason for turning power off is to protect workers from the potential of electrocution while in the roof space. If the roof space is not de-energised, the technician may not enter the roof space. Also, the technician may not enter the roof space if there is foil insulation.
The time taken to inspect a roof space varies depending on accessibility, insulation, conducive conditions for pests, and any evidence of activity elsewhere. Once the inspection/treatment is completed, the power can be restored.
[[roof]]`;

export const DEFAULT_ADVICE = {
  "general-pest": `Please review this pre-service advice before your scheduled pest-control service.
This notice contains important preparation, treatment and safety information for your upcoming service.
You are not required to complete or submit this form. However, providing the optional information below helps your technician prepare for the property and identify any people, animals or sensitive areas that may require additional precautions.
# Before We Arrive
Where applicable, please complete the following preparations before your technician arrives:
- Secure pets away from treatment areas.
- Remove or cover exposed food, dishes, utensils, toothbrushes, baby items and pet bowls.
- Remove or bag children’s toys and pet toys.
- Clear floors and skirting boards so treatment areas can be accessed and treated correctly.
- Empty cupboards only if Booma Pest Control has specifically asked you to do so.
- Tell us if the property has fish, aquariums, birds, aviaries, beehives or livestock.
- Ensure the technician can access the agreed internal and external areas.
- Turn off automatic sprinklers only if requested by Booma Pest Control.
- Do not remove or wash bed linen unless specifically instructed.
[[preparations]]
# People, Pets and Sensitive Areas
If you wish, please tell us whether any of the following are present at the property or may require additional precautions. Providing this information helps your technician plan an appropriate treatment method and safety instructions.
[[sensitive]]
${ROOF}
# Treatment and Re-Entry Information
Your technician will inspect the accessible areas, confirm the target pests and explain the proposed treatment before starting.
The products and application methods may vary depending on the pests, property conditions and treatment areas. All pesticides will be used for an APVMA-approved purpose and according to the product label.
Your technician will confirm the applicable re-entry time or condition. Keep people and animals away from wet treatments and do not touch treated surfaces until they are dry or until the longer product-specific period has passed.
Only ventilate the property when directed. A slight odour or visible dry residue may remain, depending on the product and treated surface.
If fogging or another specialised treatment is required, you will receive separate instructions before treatment.
# Service Scope and Limitations
This service covers the pests and treatment areas listed in your booking, quote or service agreement.
Any service warranty applies only to the pests, areas and period stated in your booking or service agreement. Warranty service may require the customer to follow the preparation and aftercare instructions and allow reasonable access for inspection or re-treatment.
Treatment results can be affected by pest pressure, sanitation, moisture, weather, neighbouring properties, building defects, inaccessible areas and customer aftercare.
Furniture, stored goods, concealed areas and unsafe or inaccessible spaces may not be inspected or treated.
General pest control does not include a termite inspection or termite treatment unless this is specifically listed in your booking.
# Products and Treatment Information
Your technician will select the product and treatment method after confirming the target pests, treatment areas and property conditions.
Booma Pest Control will only use pesticide products that are registered or otherwise authorised by the Australian Pesticides and Veterinary Medicines Authority for the intended use. Products will be applied according to the approved product label.
Before treatment begins, the technician will explain the proposed treatment, precautions and applicable re-entry instructions.
The actual product trade name, active ingredient, treatment areas and technician licence details will be recorded in your post-treatment advice.
You may request copies of the product label and Safety Data Sheet from Booma Pest Control.
${COMMON_TAIL}
# FAQs
Q: Do I need to leave the property during treatment?
Not always. This depends on the treatment method, products being used and site conditions. Your technician will confirm any exclusion or re-entry requirements. People and animals should stay away from wet treatment areas until dry, or for any longer period directed by the technician or product label.
Q: What should I do with pets, fish and birds?
Secure pets away from treatment areas. Tell us about fish, reptiles, birds, beehives or livestock before treatment. Aquariums may need to be removed or securely covered, with filtration and aeration managed according to the technician's instructions.
Q: How long will the treatment take?
Treatment time varies depending on the size of the property, pest activity and areas being treated. Your technician will confirm the expected duration for your service.
Q: Will you treat inside and outside?
The areas treated will depend on the pests present, your booking and the technician's site assessment. The technician will confirm the proposed treatment areas before work begins.
Q: What should I do with food and kitchen items?
Seal or remove exposed food, utensils, dishes, toothbrushes, baby feeding items, medicines and pet food from treatment areas.
Q: What happens if it rains?
Some services can still proceed in wet weather, while others may need to be delayed or completed when conditions improve. The technician will assess rain, wind and surface conditions before applying an exterior treatment.
Q: Can I clean after the treatment?
Your technician will explain any cleaning restrictions after the service. Avoid cleaning treated surfaces until you have received the specific aftercare instructions, as cleaning too soon may reduce the effectiveness of some treatments.
Q: Does general pest control treat termites?
No. General pest treatment does not constitute termite treatment. Termite inspection and management are separate services.`,

  rodent: `Please review this pre-service advice before your scheduled rodent control service.
This notice contains important preparation, treatment and safety information for your upcoming service.
You are not required to complete or submit this form. However, providing the optional information below helps your technician place baits, traps and bait stations safely, away from children, pets and other animals.
# Before We Arrive
Where applicable, please complete the following preparations before your technician arrives:
- Tell us where you have seen or heard rats or mice, or found droppings, gnaw marks or damage.
- Secure pets away from the areas being treated, including the yard, garage and under the house.
- Store food, pet food, bird seed and stock feed in sealed containers, and clean up spills.
- Clear access to the roof manhole, subfloor, garage, sheds and the areas under sinks and appliances.
- Remove or bag children’s toys and pet toys from the areas being treated.
- Tell us if the property has birds, aviaries, poultry, reptiles, beehives or livestock.
- Do not set your own baits or traps before the service unless we have discussed it with you.
[[preparations]]
# People, Pets and Sensitive Areas
If you wish, please tell us whether any of the following are present at the property. Rodent baits are dangerous to children, pets and wildlife if eaten, so this helps your technician choose the right method and where to place it.
[[sensitive]]
${ROOF}
# How Rodent Control Works
Your technician will inspect the accessible areas, look for signs of activity and entry points, and explain the proposed treatment before starting.
Treatment may include tamper-resistant lockable bait stations, traps, monitoring devices and tracking dust in roof voids or wall cavities. The method will depend on the rodents present, where they are active and who else uses the property.
Bait stations are secured and placed out of reach of children and pets where possible. Their locations will be recorded in your service report.
Rodents usually need to feed on bait over several days, so activity often continues for a week or more after the first visit.
Depending on the product used, a follow-up visit is usually needed about four weeks after the first treatment to check and remove bait. We will book this with you.
# While Treatment Is in Place
- Do not open, move or remove bait stations or traps. Tell us if one has been disturbed or damaged.
- Keep children and pets away from bait stations and treated areas.
- Keep food and pet food sealed and remove fallen fruit and other food sources from the yard.
- If you find a dead rodent, wear gloves, place it in a sealed plastic bag and put it in the rubbish bin. Wash your hands afterwards.
- A dead rodent in a wall or roof space may cause an odour for a week or two. Let us know if this happens.
- If you think a pet has eaten bait or a poisoned rodent, contact your vet straight away and tell them the product name on your service report.
# Service Scope and Limitations
This service covers the rodent control and treatment areas listed in your booking, quote or service agreement.
Any service warranty applies only to the pests, areas and period stated in your booking or service agreement. Warranty service may require the customer to follow the preparation and aftercare instructions and allow reasonable access for inspection or re-treatment.
Results can be affected by food sources, rubbish, overgrown vegetation, neighbouring properties, building defects and gaps where rodents can get in. Your technician may recommend proofing or other repairs; these are not included unless listed in your booking.
Furniture, stored goods, concealed areas and unsafe or inaccessible spaces may not be inspected or treated.
Rodent control does not include a termite inspection or general pest treatment unless this is specifically listed in your booking.
# Products and Treatment Information
Booma Pest Control will only use rodenticides and other products that are registered or otherwise authorised by the Australian Pesticides and Veterinary Medicines Authority for the intended use. Products will be applied according to the approved product label.
The actual product trade name, active ingredient, bait station locations and technician licence details will be recorded in your service report.
You may request copies of the product label and Safety Data Sheet from Booma Pest Control.
${COMMON_TAIL}
# FAQs
Q: Do I need to leave the property during treatment?
No. Rodent baiting and trapping does not usually require you to leave. If tracking dust or another treatment needs a re-entry period, your technician will tell you.
Q: Is the bait safe around my children and pets?
Rodent baits are poisonous if eaten. We use lockable bait stations and place them out of reach where possible, but please keep children and pets away from them and tell us about any pets before the service.
Q: How long until the rodents are gone?
Most activity reduces within one to three weeks, depending on the number of rodents and other food available. The follow-up visit lets us check progress and remove any bait.
Q: Why can I still hear them after the treatment?
Rodents keep moving until they have eaten enough bait. Noise may continue for a few days. Contact us if activity has not reduced after two weeks.
Q: What can I do to stop them coming back?
Keep food and rubbish sealed, cut back vegetation touching the house, and seal gaps around pipes, vents and eaves. Your technician will point out entry points they find.`
};

export const QUESTIONS = {
  preparations: { label: "Will these preparations be completed before your appointment?", get options() { return ["Yes", "I need to discuss this with " + currentBrand().name, "No"]; } }, // update 69
  sensitive: {
    label: "Pre-service sensitive areas",
    options: ["Infants or young children", "Pregnant person", "Elderly or medically vulnerable person", "Asthma, COPD or respiratory sensitivity", "Allergies or chemical sensitivity",
      "Dogs, cats or other pets", "Fish or aquarium", "Birds or aviary", "Bees or beehives", "Livestock or other farm animals", "None of the above"]
  },
  roof: { label: "Is the roof-space access point available and unobstructed?", options: ["Yes", "No", "Not sure", "The property does not have an accessible roof space"] }
};

/** The wording as HTML. form: null for a read-only copy (answers shown), or { answers } to draw the questions as inputs. */
export function adviceHtml(text, { answers = null, form = false } = {}) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out = [], used = new Set();
  let list = null;
  const flush = () => { if (list) { out.push("<ul>" + list.join("") + "</ul>"); list = null; } };
  for (const l of lines) {
    const q = /^\[\[(preparations|sensitive|roof)\]\]$/.exec(l);
    if (l.startsWith("- ")) { (list = list || []).push(`<li>${e(l.slice(2))}</li>`); continue; }
    flush();
    if (q) { used.add(q[1]); out.push(questionHtml(q[1], answers, form)); continue; }
    if (l.startsWith("# ")) out.push(`<h3>${e(l.slice(2))}</h3>`);
    else if (/^Q:\s*/.test(l)) out.push(`<p class="faq-q">${e(l.replace(/^Q:\s*/, ""))}</p>`);
    else out.push(`<p>${e(l)}</p>`);
  }
  flush();
  // A question whose marker was removed from the wording still appears at the end.
  for (const k of Object.keys(QUESTIONS)) if (!used.has(k)) out.push(questionHtml(k, answers, form));
  return out.join("\n");
}

function questionHtml(key, answers, form) {
  const q = QUESTIONS[key], a = (answers || {})[key];
  if (form) {
    if (key === "sensitive") {
      const on = Array.isArray(a) ? a : [];
      return `<div class="q"><div class="ql">${e(q.label)} <span class="opt">(optional)</span></div>` +
        q.options.map((o) => `<label class="ck"><input type="checkbox" name="sensitive" value="${e(o)}"${on.includes(o) ? " checked" : ""}> ${e(o)}</label>`).join("") +
        `<label class="fld">Other<input type="text" name="sensitiveOther" maxlength="200" placeholder="Please type another option here" value="${e((answers || {}).sensitiveOther || "")}"></label>` +
        `<label class="fld">Please provide any details or special instructions we should know before attending.<textarea name="details" rows="3" maxlength="2000" placeholder="For example: pet locations, aquarium location, respiratory concerns, access instructions or other relevant information.">${e((answers || {}).details || "")}</textarea></label></div>`;
    }
    return `<div class="q"><div class="ql">${e(q.label)} <span class="opt">(optional)</span></div>` +
      q.options.map((o) => `<label class="ck"><input type="radio" name="${key}" value="${e(o)}"${a === o ? " checked" : ""}> ${e(o)}</label>`).join("") + "</div>";
  }
  if (!answers) return "";   // a blank copy (PDF before anyone answers) leaves the questions out
  if (key === "sensitive") {
    const list = [...(Array.isArray(a) ? a : []), answers.sensitiveOther].filter(Boolean);
    return `<div class="ans"><span class="ql">${e(q.label)}</span> ${list.length ? e(list.join(", ")) : "<em>Not answered</em>"}` +
      (answers.details ? `<br><span class="ql">Details</span> ${e(answers.details)}` : "") + "</div>";
  }
  return `<div class="ans"><span class="ql">${e(q.label)}</span> ${a ? e(a) : "<em>Not answered</em>"}</div>`;
}

/** One line for the job window, job sheets and the HighLevel note: what the technician should know. */
export function adviceSummary(answers) {
  if (!answers) return "";
  const s = [...(Array.isArray(answers.sensitive) ? answers.sensitive : []).filter((x) => x !== "None of the above"), answers.sensitiveOther].filter(Boolean);
  return [
    s.length ? "Sensitive: " + s.join(", ") : answers.sensitive && answers.sensitive.includes("None of the above") ? "No sensitive areas" : "",
    answers.preparations && answers.preparations !== "Yes" ? "Preparations: " + answers.preparations : "",
    answers.roof && answers.roof !== "Yes" ? "Roof access: " + answers.roof : "",
    answers.details ? "Details: " + answers.details : "",
    answers.comments ? "Comments: " + answers.comments : ""
  ].filter(Boolean).join(" · ");
}
