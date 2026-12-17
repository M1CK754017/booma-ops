/*
 * Third Party Report (update 97)
 *
 * A report written to someone other than the customer – a real estate agent, property manager, strata manager,
 * insurer or builder – about one property: background, findings, work completed, proposals with costs (GST
 * included), recommendations and limitations. It can start with or without a customer or job and be linked or
 * unlinked at any time (PUT /api/submissions/:id/links). Sending emails the PDF to the recipient through a
 * HighLevel contact tagged booma-third-party; the proposals can become a quote with one tap.
 */

import { PRODUCT_UNITS, SITUATIONS, TREATMENTS, TARGET_PESTS } from "../units.js";

export const TPR_PESTS = ["Bird mites", "Rodent mites (tropical rat mite)", "Dust mites", "Clover mites", "Other mites", "Bed bugs", "Fleas",
  "Cockroaches", "Rodents", "Ants", "Spiders", "Silverfish", "Wasps / bees", "Termites", "No pest found", "Other"];

export default {
  key: "third-party-report",
  version: 1,
  title: "Third Party Report (agent, property manager, strata, insurer)",
  shortTitle: "Third Party Report",
  reportTitle: "Pest Report",
  reportSubtitle: "Third party report",
  reportSubtitleField: "subject",      // the subject (e.g. "Mite infestation") replaces the subtitle on the cover
  reportNumberPrefix: "TPR",
  termsVersion: "2026-12-v1",
  thirdParty: true,                    // recipient on the cover, sent to the recipient, links any time, proposals → quote
  coverDateLabel: "Report date",

  sections: [
    {
      id: "recipient",
      title: "Report to",
      action: "recipient",             // the app shows "Pick a past recipient" here
      fields: [
        { key: "recipientCompany", type: "text", label: "Company (e.g. real estate agency)", required: true, noReport: true },
        { key: "recipientContact", type: "text", label: "Contact person", noReport: true },
        { key: "recipientRole", type: "text", label: "Their role (e.g. Property Manager)", noReport: true },
        { key: "recipientEmail", type: "email", label: "Email (the report is sent here)", noReport: true },
        { key: "recipientPhone", type: "tel", label: "Phone", noReport: true },
        { key: "recipientRef", type: "text", label: "Their reference (e.g. tenancy or job number)", noReport: true }
      ]
    },
    {
      id: "property",
      title: "Property",
      fields: [
        { key: "subject", type: "text", label: "Subject (printed on the cover)", required: true, noReport: true, hint: "e.g. Mite infestation, Rodent activity, Bed bug inspection" },
        { key: "serviceDate", type: "date", label: "Report date", required: true, prefill: "today", noReport: true },
        { key: "siteAddress", type: "text", label: "Property address", required: true, prefill: "customer.address", noReport: true },
        { key: "clientName", type: "text", label: "Owner / tenant (if it should be on the report)", reportLabel: "Owner / tenant", prefill: "customer.name" },
        { key: "attendedDates", type: "text", label: "Date(s) attended", hint: "e.g. 3 and 10 December 2026" },
        { key: "requestedBy", type: "text", label: "Requested by" }
      ]
    },
    {
      id: "background",
      title: "Background",
      action: "aiDraft",               // "Write it up from my notes"
      fields: [
        { key: "background", type: "textarea", label: "Background", required: true, grow: true, reportProse: true, hint: "Why we attended and what was reported" }
      ]
    },
    {
      id: "findings",
      title: "Findings",
      fields: [
        { key: "pestsFound", type: "multiselect", label: "Pest(s) identified", required: true, options: TPR_PESTS },
        { key: "pestsOther", type: "text", label: "Other pest", required: true, showIf: { field: "pestsFound", includes: "Other" } },
        { key: "severity", type: "select", label: "Level of activity", options: ["None found", "Light", "Moderate", "Heavy"] },
        { key: "findings", type: "textarea", label: "What we found", required: true, grow: true, reportProse: true, hint: "Where, how much, what it was confirmed by" },
        { key: "likelyCause", type: "textarea", label: "Likely cause or source", grow: true, reportProse: true, reportLabel: "Likely cause or source" },
        { key: "findingPhotos", type: "photos", label: "Photos", max: 12, comments: true }
      ]
    },
    {
      id: "work",
      title: "Work completed",
      fields: [
        { key: "workCompleted", type: "textarea", label: "What we did", grow: true, reportProse: true },
        {
          key: "products", type: "repeater", label: "Products applied", minRows: 0, addLabel: "Add product",
          fields: [
            { key: "productId", type: "product", label: "Product (active ingredient)", required: true },
            { key: "area", type: "multiselect", label: "Area applied to", required: true, options: ["Internal", "External", "Roof void", "Subfloor", "Perimeter", "Garden beds", "Other"] },
            { key: "situation", type: "combo", label: "Surface / situation", options: SITUATIONS, otherPlaceholder: "Type the surface or situation" },
            { key: "treatment", type: "select", label: "Treatment", options: TREATMENTS },
            { key: "pests", type: "multiselect", label: "Target pest(s)", options: TARGET_PESTS },
            { key: "rate", type: "textarea", label: "Quantity of concentrate used / rate", required: true, wide: true, grow: true, noMic: true, rateHint: true },
            { key: "whereTreated", type: "textarea", label: "Where treated", wide: true, grow: true },
            { key: "totalApplied", type: "number", label: "Total mix applied", required: true, min: 0, step: 0.01 },
            { key: "unit", type: "combo", label: "Unit", required: true, options: PRODUCT_UNITS, otherPlaceholder: "Type the unit" }
          ]
        }
      ]
    },
    {
      id: "proposals",
      title: "Proposals and costs",
      action: "quote",
      fields: [
        {
          key: "proposals", type: "repeater", label: "Proposals", minRows: 0, addLabel: "Add a proposal", reportLayout: "proposals",
          fields: [
            { key: "option", type: "text", label: "Proposal", required: true, hint: "e.g. Follow-up treatment" },
            { key: "description", type: "textarea", label: "What it includes", grow: true },
            { key: "frequency", type: "text", label: "When / how often", hint: "e.g. One visit, or 3 visits 14 days apart" },
            { key: "priceIncGst", type: "number", label: "Price (incl GST)", required: true, min: 0, step: 0.01 }
          ]
        },
        { key: "proposalsNote", type: "textarea", label: "Note under the prices", grow: true, reportProse: "small", hint: "e.g. Prices include GST and are valid for 30 days." }
      ]
    },
    {
      id: "recommendations",
      title: "Recommendations",
      fields: [
        { key: "recommendations", type: "textarea", label: "Recommendations for the owner, tenant or manager", grow: true, reportProse: "list", hint: "One recommendation per line – each prints as a point" }
      ]
    },
    {
      id: "limitations",
      title: "Limitations",
      fields: [
        { key: "limitations", type: "textarea", label: "Limitations of this report", grow: true, reportProse: "small" }
      ]
    }
  ]
};
