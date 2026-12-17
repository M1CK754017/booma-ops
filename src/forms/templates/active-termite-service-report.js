/*
 * Active Termite Treatment & Service Report (update 54).
 * Laid out like the General Pest report. One report per visit: a one-off treatment, or one visit of a
 * management program (several visits). Program visits are linked by programId (table termite_programs); each
 * report prints the program's visit history. Treatments: baiting & monitoring (station by station), dusting,
 * foam / direct injection, soil / perimeter. The customer's termite plan can be linked and printed.
 * Terms are editable in Settings › Active termite wording; each report keeps the wording it was issued with.
 */

import { PRODUCT_UNITS, TERMITE_SITUATIONS, TERMITE_TREATMENTS } from "../units.js";

const YES_NO = ["Yes", "No"];
const has = (m) => ({ field: "treatmentMethods", includes: m });
const program = { field: "jobKind", equals: "Management program (multiple visits)" };

export const TREATMENT_METHODS = ["Baiting & monitoring", "Dusting", "Foam / direct injection", "Soil / perimeter treatment"];
export const PROGRAM_OUTCOMES = [
  "Continue – termites still active",
  "Continue – no activity this visit",
  "Activity ceased – program complete",
  "Program stopped at the customer's request",
  "Other"
];
export const CONTINUES = (o) => /^Continue/.test(o || "");
export const TERMITE_STATION_ACTIVITY = ["No activity", "Live termites", "Previous activity (no termites now)", "Station damaged / disturbed", "Not accessible"];
export const TERMITE_STATION_ACTIONS = ["Inspected", "Bait added", "Bait replaced", "Station installed", "Station replaced", "Station removed", "Interceptor / aggregation added"];

export default {
  key: "active-termite-service-report",
  version: 1,
  title: "Active Termite Treatment & Service Report",
  shortTitle: "Active Termite Report",
  reportTitle: "Service Report",
  reportSubtitle: "Active Termites",
  reportNumberPrefix: "ATR",
  termsVersion: "2026-11-v1",
  termsSetting: "activetermite",
  planAction: "service", // the plan bar links a plan and fills stations / findings instead of certificate answers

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
        { key: "serviceType", type: "multiselect", label: "Service type", required: true,
          options: ["Initial treatment", "Follow-up visit", "Final visit", "Warranty / callback"] },
        { key: "propertyType", type: "multiselect", label: "Property type", required: true, options: ["Domestic", "Commercial", "Strata / unit", "Rural"] },
        { key: "buildingType", type: "multiselect", label: "Building type", required: true,
          options: ["Single storey", "Double storey", "Highset", "Lowset", "Split level", "Unit / apartment", "Townhouse"] }
      ]
    },

    {
      id: "program",
      title: "Treatment program",
      action: "program", // pick the customer's program or start a new one; shows earlier visits
      fields: [
        { key: "jobKind", type: "select", label: "Type of job", required: true, options: ["One-off treatment", "Management program (multiple visits)"] },
        { key: "programId", type: "text", label: "Program record", hidden: true, noReport: true },
        { key: "programNumber", type: "text", label: "Program number", hidden: true },
        { key: "visitNumber", type: "number", label: "This visit number", required: true, min: 1, max: 99, step: 1, showIf: program },
        { key: "plannedVisits", type: "number", label: "Visits expected in the program", min: 1, max: 99, step: 1, showIf: program,
          hint: "An estimate – the program continues until activity has ceased." },
        { key: "visitFrequency", type: "select", label: "Visits every", showIf: program,
          options: ["2 weeks", "3 weeks", "4 weeks", "6 weeks", "8 weeks", "As needed"] },
        { key: "programOutcome", type: "select", label: "After today’s visit", required: true, showIf: program, options: PROGRAM_OUTCOMES },
        { key: "programOutcomeOther", type: "text", label: "Details", required: true, showIf: { field: "programOutcome", equals: "Other" } },
        { key: "nextVisitDate", type: "date", label: "Next visit due", required: true, showIf: { field: "programOutcome", in: ["Continue – termites still active", "Continue – no activity this visit"] },
          hint: "Added to the schedule as a planned visit for the office to book." },
        { key: "followUp", type: "select", label: "Follow-up", required: true, showIf: { field: "jobKind", equals: "One-off treatment" },
          options: ["Follow-up inspection recommended", "Follow-up visit booked", "No follow-up needed"] },
        { key: "followUpDate", type: "date", label: "Follow-up around", showIf: { field: "followUp", in: ["Follow-up inspection recommended", "Follow-up visit booked"] } }
      ]
    },

    {
      id: "reportPhoto",
      title: "Report photo",
      fields: [
        { key: "reportPhoto", type: "photos", label: "Report photo (usually the front of the house)", max: 1, cover: true,
          buttonLabel: "Take or choose report photo", hint: "Shown on the cover of the report." }
      ]
    },

    {
      id: "weather",
      title: "Weather details",
      action: "weather",
      fields: [
        { key: "windDirection", type: "select", label: "Wind direction", required: true,
          options: ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW", "Calm"] },
        { key: "windSpeed", type: "number", label: "Wind speed (km/h)", required: true, min: 0, max: 150, step: 0.1 },
        { key: "temperature", type: "number", label: "Temperature (°C)", required: true, min: -10, max: 55, step: 0.1 },
        { key: "rainfall", type: "number", label: "Rainfall at time of service (mm)", min: 0, max: 300, step: 0.1 }
      ]
    },

    {
      id: "activity",
      title: "Termite activity",
      fields: [
        { key: "liveTermites", type: "yesno", label: "Live termites found today?", required: true, options: YES_NO },
        { key: "species", type: "select", label: "Termite species (if identified)", showIf: { field: "liveTermites", equals: "Yes" },
          options: ["Coptotermes acinaciformis", "Coptotermes (other)", "Schedorhinotermes", "Nasutitermes", "Heterotermes", "Mastotermes darwiniensis", "Not identified", "Other"] },
        { key: "activityAreas", type: "repeater", label: "Where activity was found", addLabel: "Add an area", itemLabel: "Area",
          fields: [
            { key: "location", type: "text", label: "Location", required: true },
            { key: "findings", type: "multiselect", label: "Found", required: true,
              options: ["Live termites", "Mud leads / shelter tubes", "Workings in timber", "Timber damage", "Nest", "Previous activity only"] },
            { key: "level", type: "select", label: "Activity", options: ["Light", "Moderate", "Heavy", "None now"] },
            { key: "photos", type: "photos", label: "Photos (optional)", max: 4, buttonLabel: "Add photo" },
            { key: "notes", type: "text", label: "Notes (optional)" }
          ] },
        { key: "nestFound", type: "yesno", label: "Nest found?", options: YES_NO },
        { key: "nestLocation", type: "text", label: "Where is the nest?", required: true, showIf: { field: "nestFound", equals: "Yes" } },
        { key: "damageFound", type: "yesno", label: "Timber damage seen?", required: true, options: YES_NO },
        { key: "damageDetails", type: "textarea", label: "Damage seen", required: true, showIf: { field: "damageFound", equals: "Yes" } },
        { key: "damageAssessment", type: "yesno", label: "Recommend a builder or carpenter assesses the damage?", options: YES_NO, showIf: { field: "damageFound", equals: "Yes" } }
      ]
    },

    {
      id: "treatment",
      title: "Treatment carried out",
      fields: [
        { key: "treatmentMethods", type: "multiselect", label: "Treatment methods used today", required: true, options: TREATMENT_METHODS },
        { key: "dustLocations", type: "textarea", label: "Dusting – where", required: true, showIf: has("Dusting") },
        { key: "dustPoints", type: "number", label: "Dusting – number of points", min: 0, step: 1, showIf: has("Dusting") },
        { key: "foamLocations", type: "textarea", label: "Foam / injection – where", required: true, showIf: has("Foam / direct injection") },
        { key: "foamPoints", type: "number", label: "Foam / injection – number of holes or points", min: 0, step: 1, showIf: has("Foam / direct injection") },
        { key: "soilMethod", type: "multiselect", label: "Soil treatment method", required: true, showIf: has("Soil / perimeter treatment"),
          options: ["Trench & treat", "Drill & inject", "Rodding", "Under-slab injection"] },
        { key: "soilLocations", type: "textarea", label: "Soil treatment – where", required: true, showIf: has("Soil / perimeter treatment") },
        { key: "soilLinealMetres", type: "number", label: "Soil treatment – lineal metres", min: 0, step: 0.01, showIf: has("Soil / perimeter treatment") },
        { key: "treatmentNotes", type: "textarea", label: "Treatment notes (optional)" }
      ]
    },

    {
      id: "stations",
      title: "Termite stations",
      fields: [
        { key: "baitSystem", type: "select", label: "Baiting / monitoring system", list: "termite_bait", showIf: has("Baiting & monitoring") },
        { key: "termiteStations", type: "repeater", layout: "stations", label: "Stations", required: true, minRows: 1, showIf: has("Baiting & monitoring"),
          addLabel: "Add station", itemLabel: "Station", doneLabel: "Done – next station",
          copyFromLast: true, noPreset: true, defaults: { actions: ["Inspected"] },
          fields: [
            { key: "number", type: "text", label: "Station number", required: true },
            { key: "stationType", type: "select", label: "Station type", required: true, options: ["In-ground", "Above-ground", "In-concrete"] },
            { key: "location", type: "text", label: "Location", required: true },
            { key: "activity", type: "select", label: "Activity", required: true, options: TERMITE_STATION_ACTIVITY },
            { key: "baitEaten", type: "select", label: "Bait eaten", options: ["None", "Under 25%", "25–50%", "50–75%", "Over 75%", "No bait in station"] },
            { key: "actions", type: "multiselect", label: "Action taken", required: true, options: TERMITE_STATION_ACTIONS, replacesDefault: "Inspected" },
            { key: "baitAmount", type: "text", label: "Bait added (e.g. 2 cartridges, 400 g)" },
            { key: "photos", type: "photos", label: "Photo (optional)", max: 3, buttonLabel: "Add photo" },
            { key: "notes", type: "text", label: "Notes (optional)" }
          ] }
      ]
    },

    {
      id: "plan",
      title: "Termite plan",
      action: "plan",
      fields: [
        { key: "planId", type: "text", label: "Plan record", hidden: true, noReport: true },
        { key: "planNumber", type: "text", label: "Termite plan number" },
        { key: "showPlan", type: "yesno", label: "Print the plan drawing on this report?", options: YES_NO }
      ]
    },
    { id: "plandrawing", title: "Termite plan", reportOnly: true, auto: "termiteServicePlan" },

    {
      id: "products",
      title: "Product(s) applied",
      fields: [
        { key: "products", type: "repeater", label: "Products", required: true, minRows: 1, addLabel: "Add product",
          fields: [
            { key: "productId", type: "product", label: "Product (active ingredient)", required: true },
            { key: "area", type: "multiselect", label: "Area applied to", required: true,
              options: ["Stations", "Active workings", "Wall cavity", "Subfloor", "Roof void", "External perimeter", "Under slab", "Tree / stump", "Other"] },
            { key: "situation", type: "combo", label: "Surface / situation", options: TERMITE_SITUATIONS, otherPlaceholder: "Type the surface or situation" }, // update 92
            { key: "treatment", type: "select", label: "Treatment", options: TERMITE_TREATMENTS },
            { key: "rate", type: "textarea", label: "Quantity of concentrate used / rate", required: true, wide: true, grow: true, noMic: true, rateHint: true },
            { key: "whereTreated", type: "textarea", label: "Where treated", wide: true, grow: true, hint: "e.g. drilled and foamed at the laundry door frame, 4 holes" },
            { key: "totalApplied", type: "number", label: "Total applied", required: true, min: 0, step: 0.01 },
            { key: "unit", type: "combo", label: "Unit", required: true, options: PRODUCT_UNITS, otherPlaceholder: "Type the unit" },
            { key: "batch", type: "text", label: "Batch number (optional)" }
          ] }
      ]
    },

    {
      id: "recommend",
      title: "Recommendations",
      fields: [
        { key: "recommendations", type: "multiselect", label: "Recommendations for the customer",
          options: [
            "Do not disturb treated areas, workings or stations",
            "Do not spray household insecticides near termite activity",
            "Fix leaks and reduce moisture around the building",
            "Remove timber in contact with the soil",
            "Keep garden beds and soil below the slab edge and weep holes",
            "Have the damage assessed by a builder or carpenter",
            "Install a termite management system once activity has ceased",
            "Termite inspection at least every 12 months"
          ] },
        { key: "recommendationNotes", type: "textarea", label: "Other recommendations (optional)" }
      ]
    },
    { id: "program-history", title: "Treatment program", reportOnly: true, auto: "termiteProgram" },

    {
      id: "risk",
      title: "Risk assessment",
      fields: [
        { key: "spillKit", type: "yesno", label: "Spill kit available", required: true, options: YES_NO },
        { key: "msds", type: "yesno", label: "SDS (MSDS) on site", required: true, options: YES_NO },
        { key: "ppeAvailable", type: "yesno", label: "PPE (for technicians)", required: true, options: YES_NO },
        { key: "ppeUsed", type: "multiselect", label: "Personal protective equipment used", required: true,
          options: ["Overalls", "Gloves", "Respirator", "Enclosed footwear", "Glasses", "Hat"] },
        { key: "firstAid", type: "yesno", label: "First aid kit on site", required: true, options: YES_NO },
        { key: "safeToCommence", type: "yesno", label: "Is it safe to commence work?", required: true, options: YES_NO },
        { key: "safetyNotes", type: "textarea", label: "Why not, and what was done?", required: true, showIf: { field: "safeToCommence", equals: "No" } }
      ]
    },

    {
      id: "photos",
      title: "Additional photos",
      fields: [
        { key: "photos", type: "photos", label: "Photos and comments (optional)", max: 20, comments: true, buttonLabel: "Add photos", commentLabel: "Comment" }
      ]
    },

    { id: "terms", title: "Terms & conditions", terms: true },

    {
      id: "signoff",
      title: "Technician's comments",
      fields: [
        { key: "technicianComments", type: "textarea", label: "Technician's comments", required: true, commentLibrary: true }
      ]
    }
  ],

  // Drafted for Booma's active termite work (Michael to check). Editable in Settings › Active termite wording.
  terms: [
    { type: "p", text: "These terms apply to the treatment of active termites described in this report. By allowing us to carry out the treatment, the client agrees to these terms." },
    { type: "h", text: "What this treatment does" },
    { type: "ol", items: [
      "The aim of this treatment is to control the termites found attacking the building at the time of the visit. It is not a termite management system (barrier) under Australian Standard AS 3660.2 unless a system is installed and certified separately. Once activity has ceased, we recommend a termite management system to help protect the building from future attack.",
      "Termite control depends on the termites, the colony, the building and the weather. We cannot guarantee that the colony will be eliminated, or that termites from this or another colony will not attack the building in the future.",
      "Results can take weeks or months. Termites may still be seen during this time."
    ] },
    { type: "h", text: "Baiting and monitoring programs" },
    { type: "ol", items: [
      "Baiting relies on termites finding and feeding on the bait. How long this takes cannot be predicted, and some colonies stop feeding or move away.",
      "The number of visits in a program is an estimate. Visits continue until activity has ceased; extra visits may be charged unless they are included in your quote.",
      "Please give us access for every scheduled visit. Missed or late visits can let the bait run out and may cause the program to fail.",
      "Do not open, move, cover, water heavily around or remove any station. Keep garden beds, mulch and paving clear of stations so they can be checked.",
      "If the program is stopped before activity has ceased, we cannot say whether the termites have been controlled."
    ] },
    { type: "h", text: "Dusting, foam and direct treatments" },
    { type: "ol", items: [
      "Leave treated workings, mud leads and timbers alone. Breaking them open, removing damaged timber or spraying household insecticides can make the termites leave the area before the treatment works.",
      "Holes drilled for treatment are sealed as neatly as practical but may remain visible."
    ] },
    { type: "h", text: "Damage, limitations and hidden areas" },
    { type: "ol", items: [
      "We do not repair termite damage. Damage is often more extensive than can be seen, and may affect the structure. Any damage should be assessed and repaired by a qualified builder or carpenter.",
      "We are not responsible for damage caused by termites before, during or after treatment.",
      "Due to the structure and design of some buildings, termites may be active in concealed areas (inside walls, under floors, under slabs and in roof spaces) that cannot reasonably be seen, reached or treated. Treatment of these areas may be limited."
    ] },
    { type: "h", text: "Your part" },
    { type: "ol", items: [
      "Reduce moisture around the building: fix leaking taps, pipes, gutters and air-conditioner drains, and keep subfloor areas well ventilated.",
      "Remove timber, stored items and garden materials touching the building or the soil, and keep soil and garden beds below the slab edge and weep holes.",
      "Have the property inspected for termites at least every 12 months (more often in high-risk areas), in line with Australian Standard AS 3660.2."
    ] },
    { type: "h", text: "Safety" },
    { type: "p", text: "Keep people and pets away from treated areas until any liquid treatment has dried. Product safety data sheets are available on request." },
    { type: "h", text: "General payment terms" },
    { type: "p", text: "Please note our standard payment terms apply with invoices due within 3 days of issue unless an alternate payment term was agreed to in writing prior to the service. Accepted payment methods include card, bank transfer, cash, or secure online payment link (located at the bottom of your invoice). Late or overdue accounts may attract fees, interest, or suspension of future services." }
  ]
};
