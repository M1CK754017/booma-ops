/*
 * Activity Risk Management Plan (update 104)
 *
 * Medicines and Poisons (Pest Management Activities) Regulation 2021: a licensed technician must carry out a pest control
 * activity at a high-risk or sensitive place (s 18) – and a fumigation activity (s 23) – in accordance with an activity risk
 * management plan. s 19(1)(a)–(q) / s 24(1)(a)–(u) list what the plan must state; s 19(2) / 24(2): the preparer states the matters
 * were considered and signs it. Kept 5 years (s 62). Field hints give the paragraph each answer covers.
 * Products here are PLANNED – the key is plannedProducts (not products), so nothing goes into the chemical use register.
 */
import { TARGET_PESTS } from "../units.js";

const FUM = { field: "placeType", equals: "Fumigation" };

export default {
  key: "activity-risk-plan",
  version: 1,
  title: "Activity Risk Management Plan (sensitive / high-risk place, fumigation)",
  shortTitle: "Activity Risk Management Plan",
  reportTitle: "Activity Risk Management Plan",
  reportSubtitle: "Medicines and Poisons (Pest Management Activities) Regulation 2021",
  reportNumberPrefix: "ARMP",
  termsVersion: "2026-12-v1",
  coverDateLabel: "Activity date",

  sections: [
    {
      id: "activity",
      title: "The activity",
      fields: [
        { key: "placeType", type: "select", label: "Plan for", required: true, options: ["Sensitive place", "High-risk place", "Fumigation"],
          hint: "Sensitive: e.g. schools, child care, hospitals, aged care. High-risk: e.g. food premises. Check the Regulation's definitions." },
        { key: "serviceDate", type: "date", label: "Day of the activity (f)", required: true, prefill: "today" },
        { key: "activityTime", type: "time", label: "Start time (f)", required: true },
        { key: "estimatedDuration", type: "text", label: "Estimated time to complete (i / n)", required: true, hint: "e.g. 3 hours" },
        { key: "siteAddress", type: "text", label: "Address of the place (g)", required: true, prefill: "customer.address" },
        { key: "partOfPlace", type: "textarea", label: "Part of the place where it's carried out (h)", required: true, grow: true },
        { key: "pestsTargeted", type: "multiselect", label: "Pests to be controlled (j / p)", required: true, options: TARGET_PESTS },
        { key: "reason", type: "textarea", label: "Reason for the activity (k / o)", required: true, grow: true }
      ]
    },
    {
      id: "people",
      title: "People and access",
      fields: [
        { key: "technicianName", type: "text", label: "Technician carrying it out (a)", required: true, prefill: "user.name" },
        { key: "technicianLicence", type: "text", label: "Their licence number (a)", required: true, prefill: "user.licence" },
        { key: "preparerDifferent", type: "select", label: "Was the plan prepared by someone else? (b)", options: ["No", "Yes"] },
        { key: "preparerName", type: "text", label: "Preparer's name", required: true, showIf: { field: "preparerDifferent", equals: "Yes" } },
        { key: "preparerContact", type: "text", label: "Preparer's phone / email", required: true, showIf: { field: "preparerDifferent", equals: "Yes" } },
        { key: "preparerLicence", type: "text", label: "Preparer's licence number", required: true, showIf: { field: "preparerDifferent", equals: "Yes" } },
        { key: "clientName", type: "text", label: "Customer (c)", required: true, prefill: "customer.name" },
        { key: "customerContact", type: "text", label: "Customer's phone / email (c)", required: true, prefill: "customer.phone" },
        { key: "accessPerson", type: "text", label: "Person controlling access, if not the customer (d)", hint: "Name and phone – e.g. the centre director or site manager" },
        { key: "accessProcedure", type: "textarea", label: "How we get access (e)", required: true, grow: true, hint: "Keys, sign-in, escort, times the place is empty" }
      ]
    },
    {
      id: "pesticides",
      title: "Pesticides / fumigant",
      fields: [
        {
          key: "plannedProducts", type: "repeater", label: "Products to be used (l / q)", minRows: 1, addLabel: "Add a product",
          fields: [
            { key: "productId", type: "product", label: "Product (active constituent)", required: true },
            { key: "concentration", type: "text", label: "Concentration / mix rate", required: true },
            { key: "howUsed", type: "textarea", label: "How it will be used (m)", required: true, grow: true, hint: "e.g. crack and crevice gel in kitchen only; no spraying in play areas" }
          ]
        },
        { key: "exposureArea", type: "textarea", label: "Exposure area (h)", required: true, grow: true, showIf: FUM },
        { key: "waterPower", type: "text", label: "Water and power available (i)", required: true, showIf: FUM },
        { key: "introduction", type: "textarea", label: "How the fumigant is introduced (j)", required: true, grow: true, showIf: FUM },
        { key: "ventilation", type: "textarea", label: "How the space is ventilated (k)", required: true, grow: true, showIf: FUM },
        { key: "securing", type: "textarea", label: "How access to the exposure area is secured (l)", required: true, grow: true, showIf: FUM },
        { key: "safeToEnter", type: "textarea", label: "How we confirm it's safe to re-enter (m)", required: true, grow: true, showIf: FUM },
        { key: "emergency", type: "textarea", label: "Emergency procedures (u)", required: true, grow: true, showIf: FUM }
      ]
    },
    {
      id: "risks",
      title: "Risks and controls",
      fields: [
        { key: "specialConsiderations", type: "textarea", label: "Special considerations from the nature of the place (n / r)", required: true, grow: true, hint: "Children, food, patients, animals, allergies, air-conditioning, waterways" },
        { key: "hazards", type: "textarea", label: "Hazards and risks (o / s)", required: true, grow: true },
        { key: "controls", type: "textarea", label: "How each hazard and risk is controlled (p / s)", required: true, grow: true },
        { key: "roles", type: "textarea", label: "Roles and responsibilities of everyone involved (q / t)", required: true, grow: true, hint: "Technician, site contact, staff, occupants" }
      ]
    },
    {
      id: "statement",
      title: "Preparer's statement",
      fields: [
        { key: "statement", type: "select", label: "I have considered each of the matters above in preparing this plan (s 19(2) / 24(2))", required: true, options: ["Yes"] },
        { key: "preparerSignature", type: "signature", label: "Preparer's signature", required: true }
      ]
    }
  ]
};
