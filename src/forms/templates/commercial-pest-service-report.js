/*
 * Commercial Pest Control Service Report
 *
 * Built from the same parts as the General Pest report (weather, products, bait stations,
 * risk assessment, photos, terms), so a change to one of those parts updates both forms.
 * Commercial-only parts: site contact, premises type, areas serviced, pest sighting log,
 * pest activity found, recommendations / non-conformances and client sign-off.
 * See pest-service-report.js for the field types. Bump `version` when changing fields.
 */

import { currentBrand } from "../../lib/brand.js";
import general from "./pest-service-report.js";
import { baitStationSection } from "./bait-stations.js";

const YES_NO = ["Yes", "No"];
const shared = (id) => general.sections.find((s) => s.id === id);
const sharedField = (key) => general.sections.flatMap((s) => s.fields || []).find((f) => f.key === key);

const TARGET_PESTS = ["Cockroaches", "Rodents", "Ants", "Flies", "Stored product pests", "Spiders", "Silverfish",
  "Fleas", "Bed bugs", "Wasps / bees", "Birds", "Other"];

export const AREAS_SERVICED = [
  "Kitchen", "Food preparation", "Dry store / pantry", "Cool room / freezer", "Dining / front of house", "Bar",
  "Bin / waste area", "Loading dock", "Warehouse / storage", "Office", "Amenities / toilets", "Staff room",
  "Plant room / services", "Roof void", "Subfloor", "External perimeter", "Car park", "Gardens / landscaping", "Other"
];

const ISSUE_TYPES = ["Proofing / entry point", "Hygiene / sanitation", "Food storage", "Waste management",
  "Harbourage / clutter", "Moisture / leak", "Structural damage", "Vegetation", "Door / screen / seal", "Other"];

export default {
  key: "commercial-pest-service-report",
  version: 1,
  title: "Commercial Pest Control Service Report",
  shortTitle: "Commercial Pest Service",
  reportTitle: "Service Report",
  reportSubtitle: "Commercial Pest Control",
  reportNumberPrefix: "CPS",
  termsVersion: general.termsVersion,
  termsSetting: "pestservice",        // update 69: shares the pest report terms

  sections: [
    {
      id: "job",
      title: "Job details",
      fields: [
        { key: "serviceDate", type: "date", label: "Date", required: true, prefill: "today" },
        { key: "clientName", type: "text", label: "Business / client name", required: true, prefill: "customer.name" },
        { key: "siteAddress", type: "text", label: "Site address", required: true, prefill: "customer.address" },
        { key: "siteContact", type: "text", label: "Site contact on the day" },
        { key: "siteContactRole", type: "text", label: "Their role (e.g. Head chef, Manager)" },
        { key: "siteContactPhone", type: "tel", label: "Site contact phone" },
        { key: "clientPhone", type: "tel", label: "Client phone", prefill: "customer.phone" },
        { key: "clientEmail", type: "email", label: "Client email", prefill: "customer.email" },
        { key: "startTime", type: "time", label: "Start time", required: true, prefill: "now" },
        { key: "finishTime", type: "time", label: "Finish time", required: true },
        sharedField("serviceInterval"),
        sharedField("serviceType"),
        {
          key: "premisesType", type: "multiselect", label: "Premises type", required: true,
          options: ["Restaurant / café", "Commercial kitchen", "Food manufacturing", "Retail", "Office", "Warehouse / logistics",
            "Childcare", "School", "Healthcare / medical", "Aged care", "Hotel / accommodation", "Industrial / factory",
            "Strata common areas", "Other"]
        },
        {
          key: "targetPests", type: "multiselect", label: "Target pests", required: true, options: TARGET_PESTS
        },
        {
          key: "targetPestsOther", type: "text", label: "Other pests", required: true,
          showIf: { field: "targetPests", includes: "Other" }
        }
      ]
    },

    {
      ...shared("reportPhoto"),
      fields: [{ ...shared("reportPhoto").fields[0], label: "Report photo (usually the front of the premises)" }]
    },

    {
      id: "areasServiced",
      title: "Areas serviced",
      fields: [
        { key: "areasServiced", type: "multiselect", label: "Areas serviced today", required: true, options: AREAS_SERVICED },
        { key: "areasServicedOther", type: "text", label: "Other areas", required: true, showIf: { field: "areasServiced", includes: "Other" } }
      ]
    },

    {
      id: "sightingLog",
      title: "Pest sighting log",
      fields: [
        { key: "sightingLogReviewed", type: "select", label: "Pest sighting log reviewed?", required: true, options: ["Yes", "No", "No log on site"] },
        {
          key: "sightingsRecorded", type: "yesno", label: "Sightings recorded since the last service?", required: true, options: YES_NO,
          showIf: { field: "sightingLogReviewed", equals: "Yes" }
        },
        {
          key: "sightingNotes", type: "textarea", label: "What was recorded, and the follow-up", required: true,
          showIf: { field: "sightingsRecorded", equals: "Yes" }
        }
      ]
    },

    {
      id: "pestActivity",
      title: "Pest activity found",
      fields: [
        { key: "activityFound", type: "yesno", label: "Was pest activity found today?", required: true, options: YES_NO },
        {
          key: "pestActivity", type: "repeater", label: "Activity", required: true, minRows: 1, addLabel: "Add activity",
          showIf: { field: "activityFound", equals: "Yes" }, noPreset: true,
          reportLayout: "cards", cardTitle: ["pest", "location"], cardBadge: "level",
          fields: [
            { key: "pest", type: "select", label: "Pest", required: true, options: TARGET_PESTS },
            { key: "location", type: "text", label: "Where", required: true },
            { key: "level", type: "select", label: "Level", required: true, options: ["Low", "Medium", "High"] },
            { key: "notes", type: "text", label: "Notes (optional)" },
            { key: "photos", type: "photos", label: "Photo (optional)", max: 3, buttonLabel: "Add photo" }
          ]
        }
      ]
    },

    shared("weather"),
    shared("products"),
    baitStationSection,

    {
      id: "nonConformances",
      title: "Recommendations & non-conformances",
      fields: [
        { key: "issuesFound", type: "yesno", label: "Any issues for the client to fix?", required: true, options: YES_NO },
        {
          key: "nonConformances", type: "repeater", label: "Issues", required: true, minRows: 1, addLabel: "Add issue",
          showIf: { field: "issuesFound", equals: "Yes" }, noPreset: true,
          reportLayout: "cards", cardTitle: ["issueType", "location"], cardBadge: "priority",
          fields: [
            { key: "issueType", type: "select", label: "Type of issue", required: true, options: ISSUE_TYPES },
            { key: "location", type: "text", label: "Where", required: true },
            { key: "details", type: "textarea", label: "What we found", required: true },
            { key: "recommendation", type: "textarea", label: "Recommended action", required: true },
            { key: "responsibility", type: "select", label: "Who needs to act", required: true, get options() { return ["Client", currentBrand().name, "Building owner / landlord"]; } }, // update 69: the business's own name
            { key: "priority", type: "select", label: "Priority", required: true, options: ["Low", "Medium", "High – urgent"] },
            { key: "photos", type: "photos", label: "Photo (optional)", max: 3, buttonLabel: "Add photo" }
          ]
        }
      ]
    },

    shared("risk"),
    shared("photos"),
    shared("terms"),

    {
      id: "signoff",
      title: "Technician's comments & client sign-off",
      fields: [
        { key: "technicianComments", type: "textarea", label: "Technician's comments", required: true, commentLibrary: true },
        { key: "clientRepName", type: "text", label: "Client representative's name (optional)" },
        { key: "clientSignature", type: "signature", label: "Client representative's signature (optional)" }
      ]
    }
  ],

  terms: general.terms
};
