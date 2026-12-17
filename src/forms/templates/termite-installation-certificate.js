/*
 * Certificate of Installation – Termite Management System, Existing Structures (AS 3660.2) – update 52.
 * Fields follow Booma's Formitize certificate. "Fill from the termite plan" (section action "plan") fills the systems,
 * metres, fill points, collars, stations and product label details from a Booma termite management plan, and the
 * plan drawing is printed as the site plan (auto section "termitePlan").
 * Option lists marked `list:` come from Settings: termite_* = Settings › Termite products, staff = Settings › Users.
 * The terms (purpose, limitations, exclusions, definitions, cultural management) are editable in
 * Settings › Certificate wording; each certificate keeps the wording it was issued with.
 */

const YES_NO = ["Yes", "No"];
export const SYSTEM_TYPES = {
  chemical: "Chemically Treated Soil Termite Management System",
  retic: "A Chemical Reticulation Termite Management System",
  physical: "Physical Termite Management System",
  bait: "Baiting & Monitoring Termite Management System"
};
const LOCATIONS_5 = ["Full Under slab", "Subfloor", "External Perimeter", "Partial Under slab", "Slab Pipe Penetrations"];
const p = (text) => ({ type: "p", text });
const h = (text) => ({ type: "h", text });

export const CERTIFICATE_TERMS = [
  h("Purpose of termite management systems"),
  p("The purpose of termite management systems is to deter unobservable termite entry. It is expected that the risk of future undetected termite activity leading to incidents of significant structural damage to the Property will be significantly reduced with a correctly installed termite management system."),
  p("Different termite management systems are appropriate for different environments and forms of construction. More than one type of system may be incorporated as required."),
  h("Limitations"),
  p("This Certificate has been prepared for the use of the named Client only."),
  p("Neither the Installer nor the Installation company, are liable for any reliance placed on this Certificate by any third party other than the disclosed Building Owner that instructed the Client."),
  p("This Certificate is in relation to the installation of a termite management system. The Certificate is not a Building Report, Termite Inspection Report or Termite Management Plan."),
  p("This Certificate is in no way a warranty of any kind as to the absence of termites, termite activity or damage. Please be clear that a termite management system is not a guarantee nor is it implied in any way that it will definitely prevent termite attack. The design, materials and situation of the property may prevent complete protection from termite attack."),
  p("Unless specifically mentioned, this Certificate does not cover sheet material or concrete slab management systems. Where either of these are used as part of the termite management system, it is the responsibility of the Client to ensure compliance with standards."),
  p("The Client is responsible for the integrity of the termite management system ensuring the system is not bridged during the ongoing construction, plumbing and landscaping processes."),
  h("Exclusions"),
  p("This Certificate is in relation solely to the installation of a termite management system."),
  p("The Certificate specifically excludes the inspection for, and treatment of, termite activity. The Certificate also expressly excludes the rectification or repair of any termite damage from past, current or future termite activity."),
  h("Definitions"),
  p("AEPMA – AEPMA is the Australian Environmental Pest Managers Association and is the national peak body for professional pest managers in Australia. This Plan and terminology therein have been developed using content and guidance from the AEPMA Code of Practice."),
  p("Bridging – Bridging occurs when termites gain access to a building by overcoming a termite management system or inspection zone."),
  p("Breaching – Breaching occurs when treated zones are disturbed or broken allowing free passage for termite entry."),
  p("Builders & Building Contractors – People or entities that are contracted to build, or oversee and take responsibility for, the construction of buildings."),
  p("Building Owners & Managers – People or entities that either own the property or have primary responsibility on behalf of the owners for the property."),
  p("Cellulose – A structural organic compound on which termites feed, normally found in plant-based products in the form of timber, paper and cardboard."),
  p("Client(s) – A client is a person for whom or an entity for which, the termite management services are undertaken. Clients may either own the property or manage them on behalf of owners."),
  p("Concealed Access – The situation where termites gain access to a building without such access being easily seen."),
  p("Conducive Conditions – Specific environmental conditions known to be favoured and attractive to termites and encouraging of their foraging behaviour."),
  p("Inspection Report – Means the Inspection Report prepared and referenced in the section “Inspection Report”."),
  p("Inspection Agreement – Means the Agreement in relation to the Inspection Report."),
  p("Inspection Zone – A band of normally no less than 25 mm and typically 75 mm high or wide that is constructed or applied around a building perimeter or subfloor member over which termites overcome in order to reach susceptible materials."),
  p("Installer – The person or persons undertaking the installation."),
  p("Installation – The process of laying out, fitting, checking and if required, testing the termite management systems."),
  p("Limitations – The successful implementation of termite management systems can be affected, compromised or destroyed by events or actions before, during or after their installation."),
  p("Pest Manager – A person licenced to undertake pest management services under relevant legislation and qualified to undertake relevant termite treatments."),
  p("Pesticide – Chemical or biological substance used directly or indirectly for controlling, preventing, destroying, repelling or inhibiting pests."),
  p("Product Label – Product specific document attached to relevant product containers defining how a product should be safely handled and used."),
  p("Property – Means the buildings and structures at the address noted in the section “Property Address”."),
  p("Subterranean Termites – Termites which normally attack structures from the ground. Termites of the economically important wood-feeding species in Australia including Mastotermitidae, Rhinotermitidae and Termitidae."),
  p("Termite Damage – Degradation of materials that can be associated directly to termite attack."),
  p("Termite Management System – A system of treatment that prevents, deters, monitors or detects, controls and/or eliminates termites gaining entry into a building."),
  p("Termites – Insects that live in colonies and primarily feed on cellulose. For the purpose of this Plan, termite refers specifically to subterranean termites."),
  p("Termiticide – A pesticide or pesticide-treated article, element or substance used in termite management systems to control and destroy termites."),
  p("Timber Pest – Economically significant termites, borers, decay-causing fungi and some airborne pollutants which can attack and degrade seasoned timber."),
  p("Timber Pest Inspector – An appropriately qualified person who undertakes specialist timber pest inspections."),
  h("Cultural management"),
  p("There are many factors that can potentially limit the ability of the termite management system to achieve the desired results and ideal outcome."),
  p("As with all termite management systems, no system is failsafe. The systems can never be guaranteed to prevent concealed termite access to buildings and structures. The following provides some examples of areas the Building Owner can have an impact on reducing the likelihood of termite attack."),
  h("Construction issues and faults"),
  p("The actual construction of the building, particularly around the subfloor and slab construction can impact the limitations of treatment effectiveness. Processes are related to different options including suspended floors, slab-on-ground, monolithic and infill slabs. Each construction type has the potential to limit the effectiveness of the management system."),
  h("Site conditions, especially the soil condition"),
  p("The quality and type of soil can have a major impact on successful system outcomes. Some soils are unsuitable for effective soil termiticide treatment in which case certain soil areas may need replacing with more suitable materials. Heavy clay, for example, makes it very difficult for certain chemicals to evenly distribute throughout the treatment zone. Other potential soil issues include very sandy soils, and areas with layers of granite, blue metal or rock."),
  h("Landscaping restrictions"),
  p("Gardens and pool sheds, gardens against buildings, concrete paths adjoining buildings, retaining walls, fences and all other related landscaping items can create a breach of the protective termite treated zones."),
  h("Limitations on access to inspect, treat and monitor areas of the property"),
  p("If the property includes areas with no or restricted access, inspecting, treating and monitoring of that area will naturally cause limitations to the effectiveness of the management system."),
  h("Restrictive vegetation close to buildings"),
  p("Protective zones can be breached by raised garden beds, retaining walls, large trees that touch buildings and even shrubs against or around buildings. Inadequate ventilation of the buildings sub-floor areas and inadequate drainage."),
  p("Availability of food, moisture and warmth is an attraction for termites, so adequately separating the components is an effective strategy against termite activity. Effective ventilation and drainage are therefore very important to be maintained."),
  h("Disturbance or interference of installed termite management systems"),
  p("The treated zones can be deliberately or inadvertently interfered with and broken which can allow concealed entry for termites. Examples include cabling being installed underground, plumbing, drainage and interference by spreading tree roots."),
  h("Client failure to follow recommendations for ongoing maintenance and inspection"),
  p("It is essential that owners follow all written and verbal recommendations. Failure to act on these recommendations may limit the systems ability to achieve successful treatment outcomes."),
  p("The following actions of the Building Owner can be instrumental in reducing the suitability of the environment to subterranean termites.")
];

const has = (type) => ({ field: "systemTypes", includes: SYSTEM_TYPES[type] });

// Subcontracted installations (update 58): the company that did the work for Booma, and their licences.
const SUB = { field: "subcontracted", equals: "Yes" };
export const SUBCONTRACT_SECTION = {
  id: "subcontract",
  title: "Subcontractor",
  fields: [
    { key: "subcontracted", type: "yesno", label: "Was the installation done by a subcontractor?", options: YES_NO },
    { key: "subName", type: "combo", label: "Subcontractor (company)", required: true, list: "subcontractors", otherPlaceholder: "Type the company", showIf: SUB,
      hint: "Pick a saved subcontractor to fill in their details (Settings › Subcontractors)." },
    { key: "subAbn", type: "text", label: "Their ABN", showIf: SUB },
    { key: "subContact", type: "text", label: "Contact / licensee (name in full)", showIf: SUB },
    { key: "subPestLicence", type: "text", label: "Pest management licence number(s)", required: true, showIf: SUB },
    { key: "subQbccClass", type: "text", label: "QBCC licence class", showIf: SUB },
    { key: "subQbccNumber", type: "text", label: "QBCC licence number", showIf: SUB },
    { key: "subPhone", type: "tel", label: "Their phone", showIf: SUB },
    { key: "subEmail", type: "email", label: "Their email", showIf: SUB },
    { key: "subInstallers", type: "text", label: "Their installer(s) and licence numbers", required: true, showIf: SUB }
  ]
};

export default {
  key: "termite-installation-certificate",
  version: 1,
  title: "Certificate of Installation – Termite Management System (Existing Structures)",
  shortTitle: "Installation Certificate",
  reportTitle: "Certificate of Installation",
  reportSubtitle: "Termite Management System – Existing Structures (AS 3660.2)",
  reportNumberPrefix: "TMC",
  termsVersion: "2026-11-v1",
  termsSetting: "certificate",        // editable in Settings › Certificate wording
  coverDateLabel: "Installation completed",
  coverPersonLabel: "Installer",
  signoffTitle: "Installer",
  signoffKind: "certificate",

  sections: [
    {
      id: "certificate",
      title: "Client & property",
      reportIntro: [p("This Certificate references Australian Standard AS 3660.2 certifying that a subterranean termite management system has been installed in accordance with that Standard. The Certificate is issued subject to the Terms, Conditions and details included.")],
      fields: [
        { key: "clientName", type: "text", label: "Client name", required: true, prefill: "customer.name" },
        { key: "clientPhone", type: "tel", label: "Client phone", prefill: "customer.phone" },
        { key: "clientEmail", type: "email", label: "Client email", prefill: "customer.email" },
        { key: "siteAddress", type: "text", label: "Property address of system installation", required: true, prefill: "customer.address" },
        { key: "ownerName", type: "text", label: "Name of property owner" },
        { key: "serviceDate", type: "date", label: "Date the termite management system installation was completed", required: true, prefill: "today" }
      ]
    },
    {
      id: "reportPhoto",
      title: "Report photo",
      fields: [
        { key: "reportPhoto", type: "photos", label: "Photo of property for the front page (1 landscape photo)", max: 1, cover: true, buttonLabel: "Take or choose the front photo", hint: "Shown on the cover of the certificate." }
      ]
    },
    {
      id: "system",
      title: "Termite management system",
      action: "plan", // shows "Fill from the termite plan"
      fields: [
        { key: "planNumber", type: "text", label: "This certificate relates to the Termite Management Plan numbered" },
        { key: "planId", type: "text", label: "Plan record", hidden: true, noReport: true },
        { key: "systemIntegration", type: "select", label: "The termite management system installed is", required: true, options: ["An integrated system", "A single system (not integrated)"] },
        { key: "systemTypes", type: "multiselect", label: "Termite management system type", required: true, options: Object.values(SYSTEM_TYPES) }
      ]
    },
    {
      id: "chemical",
      title: "Chemical system details",
      fields: [
        { key: "chemProduct", type: "multiselect", label: "Name of the chemical product used", required: true, list: "termite_chemical", showIf: has("chemical") },
        { key: "chemServiceLife", type: "text", label: "Service life (as on the manufacturer's product label)", showIf: has("chemical") },
        { key: "chemLocations", type: "multiselect", label: "Specific locations of the chemical application", required: true, showIf: has("chemical"),
          options: ["Partial External Perimeter", "Subfloor Piers", "External Perimeter", "Subfloor", "Cold Joints in the concrete slab", "Underslab", "Subfloor pipe penetrations", "Ramp base", "Hotwater system footing slab", "Front Stairs footing slab"] },
        { key: "chemLinealMetres", type: "number", label: "Number of lineal metres treated (lineal or perimeter applications)", min: 0, step: 0.01, showIf: has("chemical") },
        { key: "chemSquareMetres", type: "number", label: "Number of square metres treated (area applications)", min: 0, step: 0.01, showIf: has("chemical") },
        { key: "chemVolume", type: "number", label: "Total volume of chemical used (L)", min: 0, step: 0.1, showIf: has("chemical") }
      ]
    },
    {
      id: "retic",
      title: "Reticulation system details",
      fields: [
        { key: "reticSystem", type: "combo", label: "Name of the chemical reticulation system installed", required: true, list: "termite_reticulation", otherPlaceholder: "Type the system", showIf: has("retic") },
        { key: "reticLocations", type: "multiselect", label: "Specific locations of the reticulation system installation", required: true, options: LOCATIONS_5, showIf: has("retic") },
        { key: "reticServiceLife", type: "text", label: "Service life (as on the manufacturer's product label)", showIf: has("retic") },
        { key: "reticReplenish", type: "text", label: "Replenishment of the system should take place (manufacturer's specifications)", showIf: has("retic") },
        { key: "reticMaxPressure", type: "text", label: "Maximum pressure to be applied in replenishing the system (manufacturer's specifications)", showIf: has("retic") },
        { key: "fillPoints", type: "repeater", label: "Fill points", addLabel: "Add fill point", showIf: has("retic"),
          fields: [
            { key: "fillPoint", type: "text", label: "Fill point #", required: true },
            { key: "runLength", type: "number", label: "Pipe run length (m)", min: 0, step: 0.01 },
            { key: "volume", type: "number", label: "Volume of termiticide to be applied to fill point (L)", min: 0, step: 0.1 }
          ] },
        { key: "reticTotalVolume", type: "number", label: "Total volume to be applied at replenishment (L)", min: 0, step: 0.1, showIf: has("retic") }
      ]
    },
    {
      id: "physical",
      title: "Physical system details",
      fields: [
        { key: "physSystem", type: "multiselect", label: "Name of the physical termite management system", required: true, list: "termite_physical", showIf: has("physical") },
        { key: "physMethods", type: "multiselect", label: "Method(s) of installation", required: true, options: ["Installation to the perimeter of concrete slab", "Collars to all slab penetrations"], showIf: has("physical") },
        { key: "physLocations", type: "multiselect", label: "Specific locations of the physical system installation", required: true, options: LOCATIONS_5, showIf: has("physical") }
      ]
    },
    {
      id: "bait",
      title: "Baiting & monitoring system details",
      fields: [
        { key: "baitSystem", type: "combo", label: "Name of baiting & monitoring system", required: true, list: "termite_bait", otherPlaceholder: "Type the system", showIf: has("bait") },
        { key: "stationsSoft", type: "number", label: "Qty of “in soft ground” stations installed", min: 0, step: 1, showIf: has("bait") },
        { key: "stationsHard", type: "number", label: "Qty of “in hard ground” stations installed", min: 0, step: 1, showIf: has("bait") },
        { key: "stationsAbove", type: "number", label: "Qty of “above ground” stations installed", min: 0, step: 1, showIf: has("bait") },
        { key: "stationsTotal", type: "number", label: "Total stations installed", min: 0, step: 1, showIf: has("bait") },
        { key: "baitActive", type: "text", label: "Name of active ingredient of bait added", showIf: has("bait") },
        { key: "baitQty", type: "text", label: "Quantity added", showIf: has("bait") },
        { key: "baitInspect", type: "text", label: "Stations should be inspected", showIf: has("bait") }
      ]
    },
    {
      id: "installation",
      title: "Installation",
      fields: [
        { key: "installPhotos", type: "photos", label: "Photos of the system installation", max: 20, comments: true, buttonLabel: "Add photos", commentLabel: "Comment" },
        { key: "labelPhotos", type: "photos", label: "Image of the manufacturer's product label", max: 4, reportStyle: "document", buttonLabel: "Add label photo" },
        { key: "inspectionScope", type: "textarea", label: "The manufacturer's specification for the scope and frequency for ongoing inspections for termite activity is" },
        { key: "maintenanceAdvice", type: "textarea", label: "Advice on the maintenance of this system", commentLibrary: true },
        { key: "limitations", type: "textarea", label: "Limitations to the system installation", commentLibrary: true },
        { key: "limitationPhotos", type: "photos", label: "Photos of limitations to the system installation", max: 12, comments: true, buttonLabel: "Add photos", commentLabel: "Comment" },
        { key: "systemComments", type: "textarea", label: "Additional comments regarding the system" }
      ]
    },
    {
      id: "slab",
      title: "Concrete slab",
      fields: [
        { key: "slabIntegrated", type: "yesno", label: "Is the installed system integrated into a concrete slab?", required: true, options: YES_NO },
        { key: "slabType", type: "select", label: "Slab type", required: true, options: ["Waffle Pod Slab", "Raft Slab", "Infill Slab", "Suspended Slab", "Monolithic Slab"], showIf: { field: "slabIntegrated", equals: "Yes" } },
        { key: "slabInclusions", type: "textarea", label: "Slab inclusions present (heating wires/pipes, water storage etc.)", showIf: { field: "slabIntegrated", equals: "Yes" } },
        { key: "slabPenetrations", type: "number", label: "Number of slab penetrations treated", min: 0, step: 1, showIf: { field: "slabIntegrated", equals: "Yes" } },
        { key: "slabJointLength", type: "number", label: "Length of slab joints treated (l/m)", min: 0, step: 0.01, showIf: { field: "slabIntegrated", equals: "Yes" } },
        { key: "slabDiscontinuities", type: "textarea", label: "Details of any work carried out to discontinuities in the slab", showIf: { field: "slabIntegrated", equals: "Yes" } },
        { key: "slabComments", type: "textarea", label: "Additional comments regarding the slab", showIf: { field: "slabIntegrated", equals: "Yes" } },
        { key: "slabCertPhoto", type: "photos", label: "Builder or concretor's slab certification (AS 2870 or AS 3600)", max: 2, reportStyle: "document", showIf: { field: "slabIntegrated", equals: "Yes" } },
        { key: "slabPhotos", type: "photos", label: "Photos of concrete slab installations", max: 12, comments: true, showIf: { field: "slabIntegrated", equals: "Yes" } }
      ]
    },
    {
      id: "suspended",
      title: "Suspended floor area",
      fields: [
        { key: "suspended", type: "yesno", label: "Is the system installed in a suspended floor area?", required: true, options: YES_NO },
        { key: "subClearance", type: "number", label: "Minimum clearance under the suspended floor to the ground at installation (mm)", min: 0, step: 1, showIf: { field: "suspended", equals: "Yes" } },
        { key: "subFixtureClearance", type: "number", label: "Minimum clearance under fixtures such as ducting or pipework to the ground (mm)", min: 0, step: 1, showIf: { field: "suspended", equals: "Yes" } },
        { key: "subGrading", type: "combo", label: "Grading of the suspended floor area ground level in regards to ponding", options: ["Graded – no ponding", "Minor ponding", "Ponding present"], otherPlaceholder: "Describe it", showIf: { field: "suspended", equals: "Yes" } },
        { key: "subVentilation", type: "combo", label: "Suspended floor area ventilation at the time of installation", options: ["Adequate", "Inadequate"], otherPlaceholder: "Describe it", showIf: { field: "suspended", equals: "Yes" } },
        { key: "subTreatedTo", type: "multiselect", label: "The suspended floor area treatment was applied to", options: ["Stumps", "Foundation walls", "Piers", "Pillars"], showIf: { field: "suspended", equals: "Yes" } },
        { key: "subComments", type: "textarea", label: "Additional comments regarding the suspended floor area treatment", showIf: { field: "suspended", equals: "Yes" } },
        { key: "subPhotos", type: "photos", label: "Subfloor photos", max: 12, comments: true, showIf: { field: "suspended", equals: "Yes" } }
      ]
    },
    {
      id: "products",
      title: "Products used",
      reportIntro: [p("Product – active constituent – rate, quantity used and batch / ID number.")],
      fields: [
        { key: "products", type: "repeater", label: "Products", addLabel: "Add product",
          fields: [
            { key: "productId", type: "product", label: "Product (active constituent)", required: true },
            { key: "area", type: "multiselect", label: "Where", options: ["External perimeter", "Subfloor", "Piers", "Under slab", "Slab penetrations", "Reticulation", "Other"] },
            { key: "rate", type: "text", label: "Rate", required: true },
            { key: "totalApplied", type: "number", label: "Quantity used", required: true, min: 0, step: 0.01 },
            { key: "unit", type: "combo", label: "Unit", required: true, options: ["L", "mL", "kg", "g", "m", "m²", "Each"], otherPlaceholder: "Type the unit" },
            { key: "batch", type: "text", label: "Batch / ID number" }
          ] }
      ]
    },
    {
      id: "durable",
      title: "Durable notice",
      reportIntro: [p("A Durable Notice attests that a termite management system has been installed so that future building owners or occupiers have a record of the work undertaken and relevant dates of installation.")],
      fields: [
        { key: "noticeLocation", type: "multiselect", label: "A durable notice regarding this system(s) has been fixed to", required: true, options: ["The meter box", "The subfloor access door", "Other"] },
        { key: "noticeOther", type: "text", label: "Where else", required: true, showIf: { field: "noticeLocation", includes: "Other" } },
        { key: "noticePhotos", type: "photos", label: "Photos of the durable notice", max: 2, reportStyle: "document", buttonLabel: "Add photo" }
      ]
    },
    {
      id: "siteplan",
      title: "Site plan",
      fields: [
        { key: "sitePlanMode", type: "select", label: "Site plan", required: true, options: ["Use the termite plan drawing", "Photo of a drawn site plan"] },
        { key: "sitePlanPhotos", type: "photos", label: "Photo of the site plan", max: 2, reportStyle: "document", showIf: { field: "sitePlanMode", equals: "Photo of a drawn site plan" } },
        { key: "sitePlanDetails", type: "textarea", label: "Details of site plan" },
        { key: "sitePlanComments", type: "textarea", label: "Site plan additional comments" }
      ]
    },
    {
      id: "plandrawing",
      title: "Diagram showing the location of the termite management system(s) installed at the property",
      reportOnly: true,
      auto: "termitePlan"
    },
    {
      id: "documents",
      title: "Documents",
      fields: [
        { key: "documents", type: "photos", label: "Relevant documents (e.g. slab certification, SDS) – kept on file, not printed", max: 12, noReport: true, buttonLabel: "Add document photos" },
        { key: "additionalComments", type: "textarea", label: "Additional comments" }
      ]
    },
    SUBCONTRACT_SECTION,
    {
      id: "terms",
      title: "Terms, limitations and definitions",
      terms: true
    },
    {
      id: "certify",
      title: "Certification",
      reportIntro: [p("We confirm that this document certifies that the installation of the Termite Management System/s as described in this document have been carried out in accordance with Australian Standard AS 3660.2.")],
      fields: [
        { key: "installCompany", type: "text", label: "Installation company", required: true, prefill: "business.name" },
        { key: "companyPhone", type: "tel", label: "Company phone", prefill: "business.phone" },
        { key: "companyEmail", type: "email", label: "Company email", prefill: "business.email" },
        { key: "installers", type: "text", label: "Name(s) of the system installer", required: true, prefill: "user.name" },
        { key: "responsiblePerson", type: "combo", label: "Name of person responsible for the installation", required: true, list: "staff", otherPlaceholder: "Type the name" },
        { key: "responsibleLicence", type: "text", label: "Their licence number" },
        { key: "authSignature", type: "signature", label: "Authorised signature", required: true },
        { key: "issueDate", type: "date", label: "Date of issue", required: true, prefill: "today" },
        { key: "emailReportTo", type: "text", label: "Email the certificate to (separate addresses with commas)", hint: "Anyone listed gets a copy of the PDF when you submit, as well as the client." }
      ]
    }
  ],

  terms: CERTIFICATE_TERMS
};
