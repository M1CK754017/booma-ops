/*
 * Certificate of Installation – New Construction (AS 3660.1-2014) (update 58), from Booma's Formitize form.
 * Same systems, products, durable notice, site plan, terms and certification as the Existing Structures certificate
 * (AS 3660.2), plus: building / certifier / approval details, single-visit or staged installation (each stage with its
 * date, technician, work and photos), the subcontractor (if any) and the Form 43 (QBCC licensee aspect certificate),
 * which Booma fills into the official Queensland form (src/routes/form43.js).
 */
import base, { CERTIFICATE_TERMS } from "./termite-installation-certificate.js";

const YES_NO = ["Yes", "No"];
const p = (text) => ({ type: "p", text });
const F43 = { field: "form43", equals: "Yes" };
const STAGED = { field: "installMode", equals: "Staged" };
const sec = (id) => JSON.parse(JSON.stringify(base.sections.find((s) => s.id === id)));

const certificate = sec("certificate");
certificate.reportIntro = [p("This Certificate references Australian Standard AS 3660.1 certifying that a subterranean termite management system has been installed in accordance with that Standard. The Certificate is issued subject to the Terms, Conditions and details included.")];
certificate.fields.find((f) => f.key === "serviceDate").label = "Date the installation was completed (last stage)";

const certify = sec("certify");
certify.reportIntro = [p("We confirm that this document certifies that the installation of the Termite Management System/s as described in this document have been carried out in accordance with Australian Standard AS 3660.1.")];
certify.fields.find((f) => f.key === "emailReportTo").hint = "Anyone listed (e.g. the building certifier) gets a copy of the certificate and the Form 43 when you submit, as well as the client.";

export const STAGES = ["Stage 1 – Pre-pour: penetrations and under-slab", "Stage 2 – Post-pour: slab perimeter", "Stage 3 – Final / external", "Single visit"];

export default {
  ...base,
  key: "termite-preconstruction-certificate",
  version: 1,
  title: "Certificate of Installation – New Construction (AS 3660.1)",
  shortTitle: "New Construction Certificate",
  reportTitle: "Certificate of Installation",
  reportSubtitle: "New Construction – Termite Management (AS 3660.1-2014)",
  reportNumberPrefix: "TNC",
  termsSetting: "newconstruction",
  form43: true,

  sections: [
    certificate,
    {
      id: "building",
      title: "Building and approval",
      fields: [
        { key: "jobNature", type: "select", label: "Building work", required: true, options: ["New building", "Renovation / extension"] },
        { key: "builderName", type: "text", label: "Builder" },
        { key: "builderContact", type: "text", label: "Builder's site contact" },
        { key: "buildingDescription", type: "text", label: "Building / structure description", hint: "e.g. New single-storey dwelling with attached garage" },
        { key: "buildingClass", type: "select", label: "Class of building / structure", options: ["Class 1a", "Class 10a", "Class 10b", "Class 1a and 10a"] },
        { key: "lotPlan", type: "text", label: "Lot and plan details", hint: "e.g. Lot 12 SP123456" },
        { key: "lga", type: "text", label: "Local government area", hint: "e.g. Moreton Bay Regional Council" },
        { key: "certifierName", type: "text", label: "Building certifier" },
        { key: "certifierCompany", type: "text", label: "Certifier's company" },
        { key: "certifierLicence", type: "text", label: "Certifier's licence number" },
        { key: "certifierRef", type: "text", label: "Building certifier reference number" },
        { key: "approvalNumber", type: "text", label: "Development approval number" }
      ]
    },
    sec("reportPhoto"),
    {
      id: "stages",
      title: "Installation stages",
      fields: [
        { key: "installMode", type: "select", label: "Installed in", required: true, options: ["Single visit", "Staged"],
          hint: "Staged: add each stage as it's done (the certificate stays open between visits) and submit after the last stage." },
        { key: "stages", type: "repeater", label: "Stages", required: true, minRows: 1, showIf: STAGED, addLabel: "Add a stage", itemLabel: "Stage",
          fields: [
            { key: "stage", type: "combo", label: "Stage", required: true, options: STAGES, otherPlaceholder: "Describe the stage" },
            { key: "date", type: "date", label: "Date", required: true },
            { key: "by", type: "combo", label: "Installed by", list: "staff", otherPlaceholder: "Type the name" },
            { key: "work", type: "textarea", label: "Work done at this stage", required: true },
            { key: "photos", type: "photos", label: "Photos", max: 8, buttonLabel: "Add photos" }
          ] }
      ]
    },
    ...["system", "chemical", "retic", "physical", "bait", "installation", "slab", "suspended", "products", "durable", "siteplan", "plandrawing", "documents"].map(sec),
    sec("subcontract"),
    {
      id: "form43",
      title: "Form 43 – Aspect certificate (QBCC licensee)",
      fields: [
        { key: "form43", type: "yesno", label: "Issue a Form 43 for the building certifier?", required: true, options: YES_NO,
          hint: "Booma fills in the official Queensland Form 43 from this certificate. Download it from the finished certificate; it's emailed with the certificate." },
        { key: "f43Licensee", noReport: true, type: "select", label: "QBCC licensee giving the Form 43", required: true, showIf: F43, options: ["Our company", "The subcontractor"],
          hint: "Our company uses the details in Settings › Form 43." },
        { key: "f43Scope", noReport: true, type: "textarea", label: "1. Scope of the aspect work", showIf: F43, hint: "Leave blank to use your standard wording (Settings › Form 43)." },
        { key: "f43Aspect", noReport: true, type: "textarea", label: "4. Description of aspect/s certified", showIf: F43, hint: "Leave blank to write it from the systems on this certificate." },
        { key: "f43Basis", noReport: true, type: "textarea", label: "5. Basis of certification", showIf: F43, hint: "Leave blank to use your standard wording (Settings › Form 43)." },
        { key: "f43References", noReport: true, type: "textarea", label: "6. Reference documentation", showIf: F43, hint: "Leave blank to list this certificate and the termite plan." },
        { key: "f43ApprovalToInspect", noReport: true, type: "date", label: "Date approval to inspect received from the building certifier", showIf: F43 },
        { key: "f43Signature", type: "signature", label: "9. Signature of QBCC licensee", required: true, showIf: F43, noReport: true },
        { key: "f43Date", type: "date", label: "Form 43 date", required: true, showIf: F43, prefill: "today", noReport: true }
      ]
    },
    sec("terms"),
    certify
  ],

  terms: CERTIFICATE_TERMS
};
