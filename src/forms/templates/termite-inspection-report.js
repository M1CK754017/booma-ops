/*
 * Termite Inspection Report (AS 3660.2-2017), area-by-area.
 *
 * Extra template features used here (see engine.js / report.js):
 *   list: "<key>"        options come from Settings > Lists (editable), not this file
 *   layout: "areas"      repeater shown as area cards in the app and photo/observation rows in the report
 *   reportOnly + auto    sections the report writes itself (summary, access limits, conducive conditions)
 *   reportOnly + content fixed text printed in the report only
 *   reportIntro / reportNote   explanatory text printed in the report with a section / field
 */

const YES_NO = ["Yes", "No"];
const ADEQ = ["Adequate", "Inadequate", "Not applicable"];
const p = (text) => ({ type: "p", text });
const h = (text) => ({ type: "h", text });
const ul = (...items) => ({ type: "ul", items });
const ol = (...items) => ({ type: "ol", items });

export default {
  key: "termite-inspection-report",
  version: 5,
  title: "Termite Inspection Report (AS 3660.2-2017)",
  shortTitle: "Termite Inspection",
  reportTitle: "Termite Inspection Report",
  reportSubtitle: "In accordance with AS 3660.2-2017",
  reportNumberPrefix: "TIR",
  termsVersion: "2026-11-v2",
  termsSetting: "inspection",         // update 69: editable in Settings › Termite › Inspection report terms
  signoffTitle: "Contact the inspector",
  signoffIntro: "The Inspector is the individual that performed the Inspection on behalf of the Inspection Provider. If anything is unclear or you would like to better understand any item in this Report, please contact the Inspector immediately. All items should be clearly understood before any action is taken on this Report.",

  sections: [
    {
      id: "inspection",
      title: "Client & inspection details",
      reportIntro: [p("The Client is the person or entity for whom the inspection is being undertaken.")],
      fields: [
        { key: "serviceDate", type: "date", label: "Inspection date", required: true, prefill: "today",
          reportNote: "It is highly recommended that the Property be re-inspected if this Report is being considered more than thirty days after the Inspection Date." },
        { key: "startTime", type: "time", label: "Inspection time", required: true, prefill: "now" },
        { key: "clientName", type: "text", label: "Client name", required: true, prefill: "customer.name" },
        { key: "siteAddress", type: "text", label: "Property inspected", required: true, prefill: "customer.address" },
        { key: "siteContact", type: "text", label: "Site contact (if not the client)" },
        { key: "siteContactRole", type: "text", label: "Their role (e.g. Site manager, Tenant)" },
        { key: "siteContactPhone", type: "tel", label: "Site contact phone" },
        { key: "clientPhone", type: "tel", label: "Client phone", prefill: "customer.phone" },
        { key: "clientEmail", type: "email", label: "Client email", prefill: "customer.email" },
        { key: "finishTime", type: "time", label: "Finish time" },
        { key: "weather", type: "select", label: "Weather at time of inspection", required: true,
          options: ["Dry", "Prolonged dry period", "Wet", "Prolonged wet period", "Recent rain", "Overcast", "Windy", "Hot and humid"] },
        { key: "recentWeather", type: "select", label: "Recent weather conditions", options: ["Dry", "Wet", "Mixed"] },
        { key: "agreementSigned", type: "yesno", label: "Has an inspection agreement been completed and signed?", required: true, options: YES_NO,
          reportNote: "This Report has been prepared in accordance with the inspection agreement (where one was signed) and with Australian Standard AS 3660.2-2017, which sets a minimum standard for the Inspection." },
        { key: "agreementDate", type: "date", label: "Agreement date", showIf: { field: "agreementSigned", equals: "Yes" } },
        { key: "agreementRef", type: "text", label: "Agreement reference number", showIf: { field: "agreementSigned", equals: "Yes" } },
        { key: "tools", type: "multiselect", label: "Inspection equipment used", required: true, list: "inspection_tools",
          reportNote: "AS 3660.2-2017 sets out the equipment required for an inspection. Where high moisture cannot be readily explained or termite activity is suspected but cannot be located, non-destructive tools such as thermal imaging, termite radar or a detector dog should be used." }
      ],
      reportOutro: [
        p("On a large Property (as reasonably determined by the Inspection Provider), the part of the Property subject to the Inspection will be fifty (50) metres from the main building (as nominated by the Client)."),
        h("Strata properties"),
        p("If the Inspection relates to a Property that is part of any kind of strata or company title, the Inspection will be limited to the interior of the nominated residence/unit and the immediate exterior of the building/features being Inspected. The Inspection will not include any of the common areas, any areas not owned by the Client, or documents or records related to the body corporate of the Property.")
      ]
    },

    {
      id: "reportPhoto",
      title: "Report photo",
      fields: [
        { key: "reportPhoto", type: "photos", label: "Report photo (front of the property)", max: 1, cover: true,
          buttonLabel: "Take or choose report photo", hint: "Shown on the cover of the report." }
      ]
    },

    {
      id: "summary",
      title: "Inspection summary",
      reportOnly: true,
      auto: "termiteSummary",
      reportIntro: [
        p("It is very important to note that the following is a summary only and must be read together with the entire Report. There are limitations, notes, terms and conditions that must be read, understood and acknowledged as part of the entire Report that are not included in this summary. If any discrepancy exists between this summary and the main Report, the main Report will prevail.")
      ]
    },

    {
      id: "purpose",
      title: "About this inspection",
      reportOnly: true,
      content: [
        h("Purpose of inspection"),
        p("This report is a Visual Termite Inspection Report used to record the outcomes of the inspection of the nominated property for termite activity. The inspection is a routine, regular inspection, not a special-purpose inspection, and aims to determine appropriate termite management options."),
        p("The inspection includes:"),
        ul("Identifying visual evidence of termites",
          "Collecting specimens to identify species, where possible",
          "Determining, via limited testing, whether visual evidence of timber damage is due to termites or other timber pests",
          "Identifying conditions likely to increase the risk of termite attack",
          "Identifying conditions that increase the risk of concealed termite attack that may be present but not detected during this inspection",
          "Reporting the general location of visual evidence found, describing the potential for associated damage, and noting whether live termites were present at the time of inspection",
          "Identifying areas that were not able to be inspected due to restricted or limited access",
          "Determining the most suitable actions for ongoing termite management",
          "Assessing possible and likely limitations of the recommended ongoing termite management options",
          "Identifying risk factors that may influence ongoing termite management outcomes",
          "Recommending the need for and frequency of future inspections",
          "Providing clear instructions on the ongoing maintenance of termite management for the property"),
        p("This inspection does not provide a structural damage assessment or cover other non-termite risks."),
        p("The technician will follow the industry Code of Practice process by:"),
        ul("Addressing any current termite activity found, with recommendations, a termite management plan, and a proposal.",
          "Managing ongoing risks of termite infestation and associated damage, with recommendations for risk reduction and ongoing termite management systems (termite management system, risk management, monitoring, and bait stations).",
          "Providing recommendations for follow-up inspections to monitor the property as part of ongoing termite management."),
        p("The Australian Standard AS 3660 series outlines methods for the detection, treatment, and minimisation of the risk of subterranean termite infestation in and around buildings. This inspection is conducted in accordance with AS 3660.2-2017 and includes:"),
        ul("The exterior of the building(s), including trees within the property boundaries, up to a distance of 50 m from the building(s)",
          "Any accessible subfloor areas",
          "The interior of the building(s) (excluding furniture and stored items)",
          "Any accessible roof voids"),
        h("Customer considerations"),
        p("The client must understand and accept that termite activity is progressive in nature and evidence can appear within days or hours. It is very important that you do not disturb any termite workings, leads, galleries, or similar evidence before the commencement of any treatment program. Contact your pest control consultant immediately if any suspected evidence appears or is found after the inspection."),
        h("Do not disturb termites"),
        p("After the discovery of an active infestation, it is important that termite workings are not further disturbed until the proposed method of management has been determined. Premature attempts to treat, repair, or replace infested timber may cause the termites to temporarily withdraw from the area, thereby hindering effective management. Termites are often discovered during renovations or building works. It is important that all work on the building ceases until any termite issues are resolved.")
      ]
    },

    {
      id: "property",
      title: "About the property",
      fields: [
        { key: "facadeFaces", type: "select", label: "Front of the dwelling faces (approx.)", required: true,
          options: ["North", "North-east", "East", "South-east", "South", "South-west", "West", "North-west"] },
        { key: "topography", type: "select", label: "Site topography", required: true, list: "property_topography" },
        { key: "propertyStructure", type: "select", label: "Type of structure", required: true, list: "property_structure" },
        { key: "propertyHeight", type: "multiselect", label: "Height of structure", required: true, list: "property_height" },
        { key: "wallConstruction", type: "multiselect", label: "Wall construction", required: true, list: "property_walls" },
        { key: "floorType", type: "multiselect", label: "Floor type", required: true, list: "property_floors",
          reportNote: "If the building, or any part of it, includes a concrete slab, there is the possibility of concealed termite entry and therefore a higher probability of termite attack." },
        { key: "pierType", type: "multiselect", label: "Pier type", list: "property_piers" },
        { key: "roofType", type: "multiselect", label: "Roof type", required: true, list: "property_roofs" },
        { key: "furnished", type: "select", label: "Furnishing", required: true, options: ["Fully furnished", "Partly furnished", "Unfurnished"],
          reportNote: "If the Property is furnished, the Inspection will not include areas that cannot be inspected due to furniture, furnishings, stored items, wall or floor coverings, and this may conceal evidence of termite activity. If this limitation is present, a further inspection is highly recommended." },
        { key: "occupied", type: "select", label: "Occupancy", required: true, options: ["Occupied", "Vacant"] },
        { key: "propertyComments", type: "textarea", label: "Additional comments about the property" }
      ]
    },

    {
      id: "areas",
      title: "Findings by area",
      reportIntro: [p("The location and details of what was found in each area at the time of the Inspection.")],
      fields: [
        {
          key: "areas", type: "repeater", layout: "areas", reorder: true, label: "Areas inspected", required: true, minRows: 1,
          addLabel: "Add area", itemLabel: "Area",
          defaults: { access: "Accessible", concern: "None", findings: ["No visible evidence of termites"] },
          fields: [
            { key: "area", type: "combo", label: "Area", required: true, list: "termite_areas" },
            { key: "zone", type: "select", label: "Area type", options: ["External", "Internal", "Roof void", "Subfloor"],
              hint: "Set from the area. Inside rooms and roof voids start as Hindered with the usual reasons ticked (Settings › Lists › Termite – access limitations)." },
            { key: "photos", type: "photos", label: "Photos", max: 8, buttonLabel: "Add photos" },
            { key: "access", type: "select", label: "Access", required: true,
              options: ["Accessible", "Hindered (temporary obstruction)", "Restricted (permanent / locked)", "Not accessible – high risk"] },
            { key: "accessReasons", type: "multiselect", label: "What limited access", list: "termite_access_reasons",
              showIf: { field: "access", notEquals: "Accessible" } },
            { key: "conditionItems", type: "conditionitems", label: "Observations",
              hint: "Add what you saw: only this area's observations are listed. Tap what caused it and the finding and recommendation fill in; edit them for this property.",
              fields: [{ key: "photos", type: "photos", label: "Photos of this condition", max: 4, buttonLabel: "Add photo" }] },
            { key: "observations", type: "textarea", label: "Additional comments", commentLibrary: true },
            { key: "findings", type: "multiselect", label: "Termite findings", required: true, list: "termite_findings" },
            { key: "species", type: "select", label: "Termite species (genus)", list: "termite_species",
              showIf: { field: "findings", includesAny: ["Live termites", "Termite mud leads / workings", "Termite damage", "Termite nest"] } },
            { key: "sampleTaken", type: "yesno", label: "Specimen collected for identification", options: YES_NO,
              showIf: { field: "findings", includesAny: ["Live termites", "Termite nest"] } },
            { key: "affectedElements", type: "text", label: "Affected building elements (e.g. skirting, door frame, floor joists)",
              showIf: { field: "findings", includesAny: ["Live termites", "Termite mud leads / workings", "Termite damage", "Old/inactive termite damage", "Borer damage", "Fungal decay (wood rot)"] } },
            { key: "damagePotential", type: "select", label: "Damage this species has the potential to cause",
              options: ["Moderate damage", "Moderate to extensive damage", "Extensive damage", "Extensive to severe damage", "Severe damage"],
              showIf: { field: "findings", includesAny: ["Live termites", "Termite mud leads / workings", "Termite damage", "Termite nest"] } },
            { key: "extent", type: "select", label: "Visible workings or damage appear to be (we are not builders)",
              options: ["Minor / localised", "Moderate damage", "Moderate to extensive damage", "Extensive damage", "Extensive to severe damage", "Severe damage"],
              showIf: { field: "findings", includesAny: ["Termite mud leads / workings", "Termite damage", "Old/inactive termite damage", "Borer damage", "Fungal decay (wood rot)"] } },
            // Reports started before update 33 used a short list; kept so they still show and can be amended.
            { key: "conditions", type: "multiselect", label: "Conducive conditions (previous list)", list: "termite_conditions", legacy: true },
            { key: "moisture", type: "number", label: "Moisture reading (%)", min: 0, max: 100, step: 0.1 },
            { key: "thermal", type: "text", label: "Thermal imaging / radar notes" },
            { key: "concern", type: "select", label: "Concern level", required: true, options: ["None", "Monitor", "Action required"] },

          ]
        }
      ],
      reportOutro: [
        p("IMPORTANT: If live termites, termite nests, termite damage or any termite activity have been detected at the Property, it is highly likely that concealed termite activity and termite damage exist. A more invasive inspection is highly recommended; this is outside the scope of this Inspection. It is strongly recommended that the full extent of any such activity and damage be understood through a licensed builder, structural engineer or appropriately qualified expert.")
      ]
    },

    {
      id: "access",
      title: "Areas we were unable to inspect & why",
      reportOnly: true,
      auto: "termiteAccess",
      reportIntro: [
        p("Hindered access areas were not accessible at the time of inspection due to temporary obstructions. Restricted access areas were not accessible due to permanent restriction or locked entry. High-risk areas are areas where access was not possible but which are deemed to be at high risk of concealed termite activity."),
        p("Only areas where reasonable access is available were inspected. Access will not be available where there are safety concerns or obstructions, or where the space available is less than the following:"),
        ul("Roof void: access hole at least 500 mm × 400 mm, reachable by a 3.6 m ladder, with at least 600 mm × 600 mm of crawl space.",
          "Roof exterior: must be accessible by a 3.6 m ladder placed safely on the ground.",
          "Subfloor: access hole at least 500 mm × 400 mm and at least 400 mm of crawl space beneath the lowest bearer, or 500 mm beneath the lowest part of any concrete floor."),
        p("Reasonable access does not include destructive or invasive inspection methods, cutting or making access traps, or moving heavy furniture or stored goods. As these areas could not be inspected, termite activity or damage may exist in them.")
      ]
    },

    {
      id: "conditions",
      title: "Conducive conditions to termite attack",
      reportOnly: true,
      auto: "termiteConditions",
      reportIntro: [
        p("Conducive conditions are elements around a property, or environmental factors, that could increase the likelihood of termite attack: for example construction methods, types of timber used, reduced subfloor ventilation, increased moisture or dampness, storage of timber around the property, and garden beds close to concrete slabs.")
      ]
    },

    {
      id: "site",
      title: "Site assessment",
      fields: [
        { key: "waterTank", type: "yesno", label: "Water tank(s) on the property", required: true, options: YES_NO,
          reportNote: "Tanks may include overflow pipes or ineffective drainage, leading to dampness. Suitable drainage should be in place to prevent any build-up of moisture." },
        { key: "waterTankWork", type: "yesno", label: "Is work needed to rectify tank overflow drainage?", options: YES_NO,
          showIf: { field: "waterTank", equals: "Yes" } },
        { key: "moistureMeter", type: "text", label: "Moisture meter used",
          reportNote: "Elevated moisture levels in building materials can be an indicator of termites and are a clear conducive condition to termite attack. Where high moisture is reported, further expert advice should be obtained to determine the reason, the extent of any damage and the cost of rectification." },
        { key: "siteDrainage", type: "select", label: "Site drainage appears to be", required: true, options: ADEQ,
          reportNote: "We claim no expertise in plumbing and drainage. Where site drainage is inadequate, remedial action should be undertaken by an engineer, plumber, drainer or licensed builder." },
        { key: "subfloorDrainage", type: "select", label: "Subfloor drainage appears to be", required: true, options: ADEQ },
        { key: "ventilation", type: "select", label: "Subfloor ventilation appears to be", required: true, options: ADEQ,
          reportNote: "Subfloor ventilation keeps the floor frame dry. Where ventilation is inadequate, remove obvious blockages; an engineer, licensed builder or suitably qualified expert should assess and rectify if required. If evidence of mould is recorded, there may be associated health or environmental issues; an appropriately qualified inspector should be engaged as a high priority to investigate and advise." },
        { key: "slabEdge", type: "select", label: "Slab edge inspection zone", required: true,
          options: ["Fully visible", "Partly concealed", "Concealed", "Not applicable"],
          reportNote: "The slab edge should not be concealed. A visible inspection zone of at least 75 mm should be maintained, with regular inspections in accordance with AS 3660.3. If the edge is concealed, termite entry may already have occurred but could not be detected." },
        { key: "antCapping", type: "select", label: "Ant capping / termite shields", required: true,
          options: ["Adequate", "Damaged or missing", "Not applicable"],
          reportNote: "Ant caps or strip shields are corrosion-resistant metal shields placed on top of brickwork or building elements to prevent hidden termite access. We claim no expertise in building. To maintain the integrity of the shields, all joins should be adequately soldered and sealed. Damaged or missing ant caps increase the risk of termite attack, and a chemical treated zone may be required." },
        { key: "weepHoles", type: "select", label: "Weep holes", required: true, options: ["Clear", "Partly obstructed", "Obstructed", "Not applicable"],
          reportNote: "Weep holes must be kept clear for airflow and visibility. Covered weep holes are susceptible to concealed termite entry." },
        { key: "durableNotice", type: "yesno", label: "Durable notice found", required: true, options: YES_NO,
          reportNote: "A Durable Notice or Notice of Application records previous termite treatment and is often located in the meter box, subfloor or kitchen cupboard. We recommend the client requests copies of any previous reports, treatments and warranties." },
        { key: "durableNoticeDate", type: "text", label: "Date of treatment on the notice (if known)", showIf: { field: "durableNotice", equals: "Yes" } },
        { key: "durableNoticePhotos", type: "photos", label: "Photo of the durable notice", max: 2, buttonLabel: "Add photo", reportStyle: "document",
          hint: "Get the whole notice in, then a close-up of the treatment details if it's hard to read.", showIf: { field: "durableNotice", equals: "Yes" } },
        { key: "previousTreatment", type: "yesno", label: "Evidence of a previous treatment (drill holes, dusting or baiting)", required: true, options: YES_NO,
          reportNote: "If evidence of previous termite treatments or records of previous actions has been detected, it is highly likely that concealed termite activity and termite damage has occurred in the past and may still exist. A more invasive inspection is highly recommended, and the full extent of any activity and damage should be understood through a licensed builder, structural engineer or appropriately qualified expert." },
        { key: "previousTreatmentEvidence", type: "multiselect", label: "Evidence found", list: "termite_previous_treatment",
          showIf: { field: "previousTreatment", equals: "Yes" } },
        { key: "previousTreatmentDetails", type: "text", label: "Previous treatment details (product, date, protection period per label if known)",
          showIf: { field: "previousTreatment", equals: "Yes" } },
        { key: "otherConditions", type: "textarea", label: "Other conducive conditions (optional)" },
        { key: "tmsType", type: "multiselect", label: "Termite management system present", required: true, list: "termite_management_systems" },
        { key: "tmsCondition", type: "select", label: "Condition of the termite management system", required: true,
          options: ["Appears maintained", "Not maintained / overdue", "Bridged or compromised", "Not applicable"],
          reportNote: "AS 3660.2-2017 requires an assessment of the presence and maintenance of any termite management system. Any bridging of barriers or inspection zones is a serious issue requiring attention." }
      ]
    },

    {
      id: "recommendations",
      title: "Recommendations",
      fields: [
        { key: "treatmentRecommended", type: "yesno", label: "Is a termite treatment recommended?", required: true, options: YES_NO },
        { key: "invasiveRecommended", type: "yesno", label: "Is an invasive inspection recommended?", required: true, options: YES_NO },
        { key: "susceptibility", type: "select", label: "Susceptibility of the property to termites", required: true,
          options: ["Low", "Moderate", "High"] },
        { key: "riskFactors", type: "multiselect", label: "Main risk factors", required: true, list: "termite_risk_factors" },
        { key: "treatmentOptions", type: "multiselect", label: "Treatment options to consider", list: "termite_treatment_options",
          showIf: { field: "treatmentRecommended", equals: "Yes" },
          reportNote: "Under AS 3660.2-2017, a termite management plan, including the proposed course of action, risks and expected outcomes, is provided before any management action is carried out. We will provide this with our proposal." },
        { key: "nextInspection", type: "select", label: "Next full inspection recommended every", required: true,
          options: ["3 months", "6 months", "12 months"],
          reportNote: "AS 3660.2-2017 recommends inspections at least every twelve months, more often where the likelihood of termite activity is greater. Inspections will not stop termite activity, but the sooner activity is detected, the sooner action can be taken." },
        { key: "invasiveComments", type: "textarea", label: "Invasive inspection comments", showIf: { field: "invasiveRecommended", equals: "Yes" },
          reportNote: "An invasive inspection is outside the scope of this Inspection. It requires invasive techniques or specialist equipment and may require wall, floor or ceiling removal, all of which need authority from the property owner. Please contact us for more information as a matter of high urgency." },
        { key: "recommendations", type: "textarea", label: "Recommendations & comments", required: true, commentLibrary: true }
      ]
    },

    {
      id: "info",
      title: "Background information on subterranean termites",
      reportOnly: true,
      content: [
        p("Australia is home to five families of termites, made up of around 30 genera and approximately 350 species. Only 30 Australian termite species are known to attack timber important to humans. The remainder are soil, debris, or grass feeders."),
        p("Termites that attack timber can be roughly divided into three groups: subterranean, dampwood, and drywood."),
        p("Dampwood termites nest and feed entirely within timber of high moisture content, often degraded by wood-rotting fungi. They do not usually travel through tunnels in the ground. Most dampwood termite infestations are Porotermes."),
        p("Drywood termites nest and feed entirely within dry timber and do not have contact with the ground. The most common genus is Kalotermes."),
        p("Subterranean termites move through the soil from their nest to reach food and moisture. Nests are commonly located below ground level, at ground level, in trees, or on trees. Common genera include Coptotermes, Mastotermes, Schedorhinotermes, Nasutitermes, and Heterotermes."),
        p("The 30 pest species account for an annual cost of about $1 billion in damage and treatment costs in mainland Australia. Subterranean termites cause by far the most damage to timber in service in Australia. They are mostly ground-dwelling and require soil contact as a source of water, but can survive in buildings above ground if they have access to an internal source of moisture."),
        p("Termites live together in communal nests called colonies, which can contain in excess of one million termites. It is not uncommon for multiple colonies to attack a single structure, causing damage at a very fast pace. This is the reason for frequent inspections, regardless of what other measures are taken to reduce risk."),
        p("Worker termites are responsible for the majority of damage to properties. There can be multiple nests within attacking range, often 50 to 100 m or more, of a structure such as a house, and multiple species within the area that can attack it."),
        p("All termites consume cellulose. Subterranean termites find food by foraging through underground galleries, tunnels, or covered tracks built between their food sources and their nests. Termites from a single colony may exploit food sources over as much as one hectare, with some extending up to 200 m from the nest."),
        p("Termites prefer damp, dark habitats. Their subterranean galleries may extend 50 m or more from the colony's nest to the point of attack, which means the attacking termites may originate from another property."),
        p("Almost all termite attack is caused by subterranean species. When dampwood termites attack a structure, the usual solution is to replace the decayed timber and rectify any moisture problems. Drywood termite colonies tend to be located within a single piece of timber, such as poles, window frames, furniture, and doors."),
        p("Dampwood and drywood termites, and the damage they cause, are not within the scope of AS 3660.2-2017. The measures given here cannot be relied upon to be effective against these termites. Source: AS 3660.2-2017."),
        h("Frequency of inspections"),
        p("Termite activity is a very regular occurrence in Australia, so regular monitoring and inspections are encouraged to assist in early detection and help limit damage. The overall risk is assessed by the Inspector at the time of Inspection, taking into account variables such as the property location, the building components and the conducive conditions present. Risk levels are subjective and can only be used as an indicative guide.")
      ]
    },

    { id: "terms", title: "Terms & conditions", terms: true }
  ],

  // Full terms, word for word from your Formitize form, except: the Formitize company name is
  // removed from "Third Party Providers", and "Section B" now reads "named on this Report".
  terms: [
    h("1. Disclaimer to third parties using or relying on this Report"),
    p("Any third party reviewing and considering this Report must do so in conjunction with the terms and conditions which sets out, amongst other things, the purpose of the Inspection, scope of the Inspection, areas of the Inspection and limitations of the Inspection."),
    p("This Report does not conclusively determine that the Property is free of Termites and damage caused by Termites. The use of and reliance upon this Report by third parties is solely at their own risk and the Inspection Provider and all parties engaged by the Inspection Provider to provide services with respect to, or in connection with the Inspection, will not, be liable for any loss, damage, cost or expense suffered by any third party incurred in connection with the use of and reliance upon this Report for any purpose or in any way, including the use and reliance of this Report for any purpose connected with the sale, purchase or use of the Property. A third party cannot rely on this Report, or otherwise make any claim against, the Inspection Provider in connection with this report."),
    p("The Client requested the Inspection Provider undertake a visual Termite Inspection of the Property in accordance with Australian Standard AS 3660.2-2017 that sets a minimum acceptable standard for such inspections as part of the Building Inspection group of Standards. The Inspection Provider is not liable for any third party reliance on this report."),

    h("2. Purpose of Inspection"),
    p("The Client has requested that the Inspection Provider undertake an Inspection of the Property for the purpose of providing advice on the condition of the Property at the time of the Inspection in relation to the activity of Termites."),

    h("3. Scope of Inspection"),
    h("3.1 Compliance with Australian Standard"),
    p("(1) Australian Standard AS 3660.2-2017 (Standard) sets a minimum acceptable standard for the Inspection."),
    p("(2) The Inspection will be undertaken by the Inspection Provider in accordance with the Standard."),
    p("(3) The Inspection Provider warrants its compliance with the Standard in undertaking and reporting on the Inspection."),
    h("3.2 Scope of Inspection"),
    p("(1) Subject to clause 3.3, the Inspection will be a Non-Invasive Inspection of the Property for evidence of Termites, Termite activity, and damage caused by Termites."),
    p("(2) The scope of the Inspection and Reporting by the Inspection Provider is limited to the following:"),
    p("(a) Conditions conducive to Termites (i.e. conditions that increase the likelihood of the presence of Termites)."),
    p("(b) Factors that may allow undetected entry by Termites."),
    p("(c) Opinion regarding the susceptibility of the Property to damage/infestation of the Property by Termites at the time of Inspection."),
    p("(d) Evidence of the presence of Termites and evidence of damage probably caused by Termites activity (and resultant hazards (if any)) whether or not the Termites are considered active at the time of Inspection (i.e. includes evidence and damage of past or current Termites)."),
    p("(e) Signs of past or present Termite activity or past treatment for Termite activity."),
    p("(f) If damage is detected, the location of damage, severity of the visible damage (which may not be the full extent of the damage actually present) and identification of the Termites."),
    p("(g) Recommendations for the reduction of Termite risk on the Property and recommended further investigations."),
    p("(h) Recommendations for the management of Termites on the Property and further investigations."),
    p("(i) If the Inspection Provider is of the opinion that there is a major safety hazard to the occupants of the Property due to Termites, the Inspection Provider will clearly identify the hazard in the Report."),
    h("3.3 Extended scope of Inspection"),
    p("(1) If the Client instructs that the scope for the Inspections under clause 3.2(2) be extended, the extended scope will be set out in the Special Conditions Details."),
    p("(2) A request by the Client to extend the scope of the Inspection is at all times subject to the approval of the Inspection Provider and can be rejected at the Inspection Provider's discretion."),

    h("4. Areas for Inspection"),
    h("4.1 Property to be Inspected"),
    p("(1) The parts of the Property that will be subject to the Inspection is as follows:"),
    p("(a) All accessible areas on the Property, being the areas of the Property where sufficient, safe and reasonable access is available to allow Inspection."),
    p("(b) All buildings on the Property, which includes any detached or semi-detached items and includes Inspection of the interior and the exterior of those buildings."),
    p("(c) All features on the Property."),
    p("(d) All timber within the Property, but does not include timber that is not part of a building and/or features (e.g. furniture, furnishings, stored items and concealed timbers) or that is obstructed from being Inspected."),
    p("(2) On a large Property (as reasonably determined by the Inspection Provider), the part of the Property subject to the Inspection will be thirty (30) meters from the main building (as nominated by the Client)."),
    p("(3) If the Inspection relates to a Property that is part of any kind of strata or company title, the Inspection will be limited to the interior of the nominated residence and the immediate exterior of the building/features being Inspected. The Inspection will not include any of the common areas, any areas not owned by the Client, or documents or records related to the body corporate of the Property."),
    h("4.2 Accessibility"),
    p("(1) The Inspection will only include accessible areas of the Property as determined by the Inspection Provider at the time of the Inspection."),
    p("(2) The Inspection Provider is not responsible for arranging entry to the Property or any part of it."),
    p("(3) The Client must, at all times during the Inspection:"),
    p("(a) supply all information reasonably requested by the Inspection Provider to allow it to undertake the Inspection; and"),
    p("(b) arrange and permit a right of entry to all parts of the Property to enable the Inspection Provider to undertake the Inspection."),
    p("(4) If sufficient access to enable Inspection is not available, the Inspection Provider will make recommendations for gaining access and, if that access is not achievable, the area that cannot be accessed will not form part of the Inspection."),

    h("5. Limitations of Inspection"),
    p("The limitations under this clause 5 are reasonably expected to be present or may occur as part of the Inspection and may therefore restrict the full achievement of the Client's purpose of the Inspection."),
    h("5.1 Access limitations"),
    p("(1) The Inspection will not include the following areas of the Property:"),
    p("(a) Areas that the Inspection Provider reasonably considers unsafe or inaccessible."),
    p("(b) Areas that cannot be accessed due to temporary or permanent obstruction or temporary or permanent restricted access (e.g. locked doors, security systems etc.)"),
    p("(2) Limitations in accessing parts of the Property for Inspection may include:"),
    p("(a) the Client not owning the Property and therefore not having the legal right to grant the Inspection Provider access to parts of the Property; and"),
    p("(b) the Client not being present at time of the Inspection to allow the Inspection Provider access to parts of the Property."),
    p("(3) If the Property is furnished, the Inspection will not include those areas of the Property that cannot be Inspected due to furniture, furnishings, stored items etc. The Inspection does not include the Inspection Provider moving any furniture, furnishings or stored items to conduct its Inspection."),
    p("(4) Reasonable access does not include the cutting of access holes or the removal of screws and bolts or any other fastenings to access covers, removal of any sealants to access covers or removal of coverings or cladding."),
    p("(5) In respect to the determination of whether sufficient space is available to allow safe access to confined areas, the Inspection Provider will determine whether access is possible in its reasonable opinion, which includes the Inspection Provider considering the following criteria:"),
    p("(a) Roof interior must be accessible from a 3.6m ladder and the roof exterior must be accessible from a 3.6m ladder placed on the ground."),
    p("(b) Roof Interior: access hole 400mm x 500mm and crawl space 600mm x 600mm."),
    p("(c) The ability to access areas of the Property due to height, narrow boundary clearance, thick vegetation, small roof space, small subfloor crawl space etc."),
    h("5.2 Non-Invasive Inspection limitations"),
    p("As the Inspection is a Non-Invasive Inspection of the Property:"),
    p("(1) the Inspection is not a guarantee that Timber Pests do not exist at the Property;"),
    p("(2) the Inspection does not prevent Timber Pests or Timber Pest activity and damage occurring in the future;"),
    p("(3) the Inspection does not use specialist tools, equipment, techniques or the performance of specialist timber pest inspections such as thermal imaging, intrusive or movement detecting devices;"),
    p("(4) it is not possible to conclusively determine that the Property is free of Timber Pests and damage, as Timber Pest existence and damage may be concealed and can only be detected by invasive and probing techniques;"),
    p("(5) the extent of damage probably caused by Termite activity will not be determined by the Inspection and can only be determined by intrusive techniques and the involvement of third party experts;"),
    p("(6) non-detectable Termite activity and damage may be present at the time of Inspection."),
    h("5.3 General limitations"),
    p("(1) An estimate for the cost of treatment of Termites or for repairs for any damage caused by Termites is not included in this Report."),
    p("(2) If the Inspection Provider is of the opinion that an invasive or destructive test is to be conducted or particular proprietary or specialist equipment is to be used, such inspection and work must be undertaken under a separate inspection agreement between the Client and the Inspection Provider."),
    p("(3) The Inspection is solely for the purpose of identifying Termites and therefore any other pests present in or on the Property are not covered by the Inspection."),
    p("(4) The conduct of the Inspection and issue of the Report is at all times subject to and conditional upon:"),
    p("(a) weather conditions;"),
    p("(b) the accuracy of information provided by the Client;"),
    p("(c) deliberate concealment of Termite activity or resultant damage; and"),
    p("(d) any other fact limiting the Inspection and preparation of the Report."),
    h("5.4 Unexpected and unforeseen limitations"),
    p("(1) The limitations set out in this clause 5 are not exhaustive and unexpected and unforeseen limitations may arise upon the Inspection Provider conducting the Inspection."),
    p("(2) Should unexpected and unforeseen limitations arise, the Inspection Provider will endeavour to inform the Client as soon as possible upon becoming aware of the limitation and will document the limitation in the Report and how that limitation restricts the scope of the Inspection."),

    h("6. Price, invoicing and payment"),
    h("6.1 Price"),
    p("The Price for the Inspection is set out in the Inspection Invoice."),
    h("6.2 Invoice and payment"),
    p("(1) The Inspection Provider will invoice the Client for the Price."),
    p("(2) The Customer must pay the Price on the payment terms directed by the Inspection Provider without set-off or counterclaim of any kind."),

    h("7. Risk, indemnity and liability"),
    h("7.1 Risk and liability"),
    p("(1) The Client acknowledges and agrees that the Inspection and Report does not conclusively determine that the Property is free of Termites and damage caused by Termites and accepts and relies on the Inspection and Report solely at its own risk."),
    p("(2) The Client releases the Inspection Provider from all liability and Claims arising out of or in connection with:"),
    p("(a) the Inspection;"),
    p("(b) the Report; or"),
    p("(c) anything arising under these Terms and Conditions, except to the extent that any such liability or Claim arose as a result of the negligence of the Inspection Provider, or a breach of these terms and conditions by the Inspection Provider."),
    p("(3) The Client releases all Third Party Providers from all liability and Claims arising out of or in connection with:"),
    p("(a) the Inspection;"),
    p("(b) the Report; or"),
    p("(c) anything arising under these terms and conditions, except to the extent that any such liability or Claim arose as a result of the negligence of the Third Party Providers."),
    h("7.2 Indemnity"),
    p("The Client indemnifies the Inspection Provider from and against any Claims arising out of or in connection with:"),
    p("(1) the Inspection;"),
    p("(2) the Report; or"),
    p("(3) anything arising under these terms and conditions,"),
    p("except to the extent that any such Claim arose as a result of the negligence of the Inspection Provider, or a breach of these terms and conditions by the Inspection Provider."),
    h("7.3 Limitation"),
    p("To the full extent permitted by law, liability of the Inspection Provider for any breach of the terms and conditions arising as a result of the negligence of the Inspection Provider or for breach of any conditions or warranty implied in this Report or by law is limited to the Price."),
    h("7.4 Indirect losses"),
    p("To the full extent permitted by law, the Inspection Provider will not be liable to the Client for any exemplary, aggravated or punitive damages or any indirect or consequential losses, any rectification costs or third party claims in connection with this Report."),

    h("8. Complaints"),
    p("(1) If the Client has a complaint with respect to the Inspection or Report, the Client must contact the Inspection Provider in writing no later than fourteen (14) days after the issue of the Report with any concerns (Complaint)."),
    p("(2) The Client must allow the Inspection Provider access to the Property within twenty-one (21) days of the date of the Complaint in order to further investigate the Complaint. A response will then be provided by the Inspection Provider within a reasonable period after the Inspection Provider's further investigation."),
    p("(3) If the Client is not satisfied with the response provided by the Inspection Provider, the Client must, within twenty-one (21) days of receipt of the Inspection Provider's response, refer the matter to a mediator nominated by the Inspection Provider. The mediation costs will be shared equally or as agreed by the mediated settlement."),
    p("(4) If mediation fails, the matter may be taken to an Independent Arbitrator for resolution."),
    p("(5) Notwithstanding the existence of a complaint, each party will continue to perform its obligations under these terms and conditions."),
    p("(6) The parties must follow the complaint process set out in this clause and those processes have failed to resolve the dispute before commencing any proceedings."),

    h("9. General provisions"),
    h("9.1 Entire Report"),
    p("This Report is the entire agreement of the parties on the subject matter. All representations, communications and prior agreements in relation to the subject matter are merged in and superseded by this Report."),
    h("9.2 Amendment"),
    p("The terms and conditions may only be amended or supplemented in writing signed by the parties."),

    h("10. Definitions"),
    p("Claim means any allegation, debt, cause of action, liability, claim, proceeding, suit or demand of any nature whatsoever arising and whether present or future, fixed or unascertained, actual or contingent whether at law, in equity, under statute or otherwise."),
    p("Inspection Provider means the entity named on this Report."),
    p("Non-Invasive Inspection means visual inspection supplemented by sounding that does not mark the surface and may include limited use of equipment."),
    p("Report means the Visual Termite Inspection Report setting out the results of the Inspection and provided to the Client within a reasonable time after completion of the Inspection by the Inspection Provider."),
    p("Third Party Providers means all parties engaged by the Inspection Provider to provide services with respect to, or in connection with, the Inspection."),
    p("Termites means subterranean and dampwood termites but does not include drywood termites.")
  ]
};
