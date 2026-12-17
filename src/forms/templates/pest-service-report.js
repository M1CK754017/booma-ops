/*
 * General Pest Treatment & Service Report
 *
 * A template is plain data: the phone app renders it, the server validates against it,
 * and the report renderer prints it. To change the form, edit this file and bump `version`
 * (old reports keep the version they were submitted with).
 *
 * Field types: text, textarea, email, tel, date, time, number, select, multiselect, yesno, combo (list + type your own),
 *              repeater (with sub-fields), product, photos, signature
 * photos:      cover: true  -> single photo shown on the report cover only
 *              comments: true -> each photo has a comment; report shows photo left, comment right
 * prefill:     "today" | "now" | "customer.name" | "customer.address" | "customer.phone" | "customer.email"
 * showIf:      { field: "otherKey", equals: "value" }  (or includes: "value" for multiselect)
 */

import { baitStationSection } from "./bait-stations.js";
import { PRODUCT_UNITS, SITUATIONS, TREATMENTS, TARGET_PESTS } from "../units.js";

const YES_NO = ["Yes", "No"];

export default {
  key: "pest-service-report",
  version: 4,
  title: "General Pest Treatment & Service Report",
  shortTitle: "Pest Service Report",
  reportTitle: "Service Report",
  reportSubtitle: "General Pest",
  reportNumberPrefix: "PSR",
  termsVersion: "2026-11-v1",
  termsSetting: "pestservice",        // update 69: editable in Settings › Reports & forms › Pest report terms (also used by the commercial report)

  sections: [
    {
      id: "job",
      title: "Job details",
      fields: [
        { key: "serviceDate", type: "date", label: "Date", required: true, prefill: "today" },
        { key: "clientName", type: "text", label: "Client name", required: true, prefill: "customer.name" },
        { key: "siteAddress", type: "text", label: "Site address", required: true, prefill: "customer.address" },
        { key: "siteContact", type: "text", label: "Site contact (if not the client)" },
        { key: "siteContactRole", type: "text", label: "Their role (e.g. Site manager, Tenant)" },
        { key: "siteContactPhone", type: "tel", label: "Site contact phone" },
        { key: "clientPhone", type: "tel", label: "Client phone", prefill: "customer.phone" },
        { key: "clientEmail", type: "email", label: "Client email", prefill: "customer.email" },
        { key: "startTime", type: "time", label: "Start time", required: true, prefill: "now" },
        { key: "finishTime", type: "time", label: "Finish time", required: true },
        {
          key: "serviceInterval", type: "select", label: "Service interval", required: true,
          options: ["Monthly", "Quarterly", "6 Monthly", "12 Monthly", "One-off", "Other"]
        },
        {
          key: "serviceType", type: "multiselect", label: "Service type", required: true,
          options: ["Initial", "Routine", "Follow-up", "Warranty / callback", "End of lease"]
        },
        {
          key: "propertyType", type: "multiselect", label: "Property type", required: true,
          options: ["Domestic", "Commercial", "Strata / unit", "Rural"]
        },
        {
          key: "buildingType", type: "multiselect", label: "Building type", required: true,
          options: ["Single storey", "Double storey", "Highset", "Lowset", "Split level", "Unit / apartment", "Townhouse"]
        },
        {
          key: "targetPests", type: "multiselect", label: "Target pests", required: true,
          options: ["Cockroaches", "Silverfish", "Spiders", "Fleas", "Ants", "Rodents", "Bed bugs", "Wasps / bees", "Ticks", "Other"]
        },
        {
          key: "targetPestsOther", type: "text", label: "Other pests", required: true,
          showIf: { field: "targetPests", includes: "Other" }
        }
      ]
    },

    {
      id: "reportPhoto",
      title: "Report photo",
      fields: [
        {
          key: "reportPhoto", type: "photos", label: "Report photo (usually the front of the house)",
          max: 1, cover: true, buttonLabel: "Take or choose report photo",
          hint: "Shown on the cover of the report."
        }
      ]
    },

    {
      id: "weather",
      title: "Weather details",
      action: "weather", // shows a "Fill from weather service" button
      fields: [
        {
          key: "windDirection", type: "select", label: "Wind direction", required: true,
          options: ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW", "Calm"]
        },
        { key: "windSpeed", type: "number", label: "Wind speed (km/h)", required: true, min: 0, max: 150, step: 0.1 },
        { key: "temperature", type: "number", label: "Temperature (°C)", required: true, min: -10, max: 55, step: 0.1 },
        { key: "rainfall", type: "number", label: "Rainfall at time of service (mm)", min: 0, max: 300, step: 0.1 }
      ]
    },

    {
      id: "products",
      title: "Product(s) applied",
      fields: [
        {
          key: "products", type: "repeater", label: "Products", required: true, minRows: 1,
          addLabel: "Add product",
          fields: [
            { key: "productId", type: "product", label: "Product (active ingredient)", required: true },
            {
              key: "area", type: "multiselect", label: "Area applied to", required: true,
              options: ["Internal", "External", "Roof void", "Subfloor", "Perimeter", "Garden beds", "Other"]
            },
            // update 92: how it was applied – one product can be added twice at different rates (e.g. porous and non-porous)
            { key: "situation", type: "combo", label: "Surface / situation", options: SITUATIONS, otherPlaceholder: "Type the surface or situation" },
            { key: "treatment", type: "select", label: "Treatment", options: TREATMENTS },
            { key: "pests", type: "multiselect", label: "Target pest(s)", options: TARGET_PESTS },
            { key: "rate", type: "textarea", label: "Quantity of concentrate used / rate", required: true, wide: true, grow: true, noMic: true, rateHint: true },
            { key: "whereTreated", type: "textarea", label: "Where treated", wide: true, grow: true, hint: "e.g. skirting in kitchen and laundry, external weep holes, garage door frame" },
            { key: "totalApplied", type: "number", label: "Total mix applied", required: true, min: 0, step: 0.01 },
            { key: "unit", type: "combo", label: "Unit", required: true, options: PRODUCT_UNITS, otherPlaceholder: "Type the unit" }
          ]
        }
      ]
    },

    baitStationSection,

    {
      id: "risk",
      title: "Risk assessment",
      fields: [
        { key: "spillKit", type: "yesno", label: "Spill kit available", required: true, options: YES_NO },
        { key: "msds", type: "yesno", label: "SDS (MSDS) on site", required: true, options: YES_NO },
        { key: "ppeAvailable", type: "yesno", label: "PPE (for technicians)", required: true, options: YES_NO },
        {
          key: "ppeUsed", type: "multiselect", label: "Personal protective equipment used", required: true,
          options: ["Overalls", "Gloves", "Respirator", "Enclosed footwear", "Glasses", "Hat"]
        },
        { key: "firstAid", type: "yesno", label: "First aid kit on site", required: true, options: YES_NO },
        { key: "safeToCommence", type: "yesno", label: "Is it safe to commence work?", required: true, options: YES_NO },
        {
          key: "safetyNotes", type: "textarea", label: "Why not, and what was done?", required: true,
          showIf: { field: "safeToCommence", equals: "No" }
        }
      ]
    },

    {
      id: "photos",
      title: "Additional photos",
      fields: [
        {
          key: "photos", type: "photos", label: "Photos and comments (optional)", max: 20,
          comments: true, buttonLabel: "Add photos", commentLabel: "Comment"
        }
      ]
    },

    {
      id: "terms",
      title: "Terms & conditions",
      terms: true // the read-only text below is shown in the app and printed on the report
    },

    {
      id: "signoff",
      title: "Technician's comments",
      fields: [
        { key: "technicianComments", type: "textarea", label: "Technician's comments", required: true, commentLibrary: true }
      ]
    }
  ],

  // Terms text, copied from your current report with typos fixed. Edit wording here and
  // change termsVersion; each report stores the version it was issued with.
  terms: [
    { type: "p", text: "The client acknowledges that by allowing us to proceed with the service, they agree to the terms and conditions and fully understand that any work carried out should be part of an Integrated Pest Management (IPM) program. Integrated Pest Management is the process where the client and the pest manager work in partnership to eliminate pest infestations and to stop future problems." },
    { type: "p", text: "This process must be made part of the contract, so the client understands that without their participation, the problem will be challenging to manage. IPM is a widely accepted approach that recognises the need for a combination of biological, cultural and chemical control methods to precisely address the risk of pest infestations." },
    { type: "p", text: "IPM recommendations are guidelines that should be followed in addition to or in replacement of chemical pest treatment to assist you to minimise the risk of infestations by eliminating or reducing access to food, water and harbourages." },
    { type: "p", text: "Client responsibilities will include maintaining high levels of cleanliness and inspecting incoming goods for pests." },
    { type: "p", text: "More information about IPM can be found at https://www.epa.nsw.gov.au/Your-environment/Pesticides/integrated-pest-management." },
    {
      type: "ol",
      items: [
        "We will only be required under the agreement to control the specified pests.",
        "It is not always possible to eradicate specific pests; further treatment may be required, and damage from future infection/infestation may occur. We are not liable if such further treatment is required.",
        "The effects of the treatment can occur over a period of weeks and may result in an increase of dead pests in your home/commercial premises over that time.",
        "Limitations and hidden infections/infestations.",
        "Due to the structure and design of some buildings, it is not possible to apply effective chemical barriers and treatments to all areas of such buildings. Pests may therefore exist in concealed areas (both above and below ground level) which cannot reasonably be visually or physically accessed, inspected or treated. This may result in less than full inspection and complete treatment for termites and other pests. As a consequence, this may result in less than total eradication of pests in and outside the building(s) (or below the soil under or around the building) and enable other pests to regain access to the building following treatment.",
        "This treatment has no effect on termites.",
        "Termites are treated with entirely different chemicals. A specialised investigation conducted by a licensed and experienced termite inspector is required for this purpose to comply with Australian Standard AS 3660.2. We can provide this at an additional charge."
      ]
    },
    { type: "h", text: "General payment terms" },
    { type: "p", text: "Please note our standard payment terms apply with invoices due within 3 days of issue unless an alternate payment term was agreed to in writing prior to the service. Accepted payment methods include card, bank transfer, cash, or secure online payment link (located at the bottom of your invoice). Late or overdue accounts may attract fees, interest, or suspension of future services." }
  ]
};
