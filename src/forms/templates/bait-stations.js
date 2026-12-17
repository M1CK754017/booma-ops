/*
 * Bait station inspection: shared by the General and Commercial pest service reports.
 * Shown only when the technician answers "Yes" to "Were bait stations serviced?".
 * Station number, type and location can be copied from the customer's last report.
 */

export const STATION_TYPES = [
  "Rodent bait station",
  "Rodent monitoring station (non-toxic)",
  "Snap trap station",
  "Multi-catch trap",
  "Glue board / insect monitor",
  "Other"
];

export const STATION_ACTIVITY = ["None", "Light", "Moderate", "Heavy"];

export const STATION_OBSERVATIONS = [
  "Droppings present",
  "Rodent caught / carcass found",
  "Non-target activity (insects, snails)",
  "Bait mouldy or spoiled"
];

export const STATION_ACTIONS = [
  "Station Inspected",
  "Station Inspected - Bait Added",
  "Station Inspected - Bait Replaced",
  "Station Installed",
  "Station Replaced",
  "Station Replaced - Bait Added",
  "Station Replaced - Bait Replaced",
  "Station Missing",
  "Station Inaccessible",
  "Bait Added",
  "Bait Replaced"
];

export const baitStationSection = {
  id: "baitStations",
  title: "Bait station inspection",
  fields: [
    { key: "baitStationsServiced", type: "yesno", label: "Were bait stations serviced?", required: true, options: ["Yes", "No"] },
    {
      key: "baitStations", type: "repeater", layout: "stations", label: "Stations", required: true, minRows: 1,
      showIf: { field: "baitStationsServiced", equals: "Yes" },
      addLabel: "Add station", itemLabel: "Station", doneLabel: "Done – next station",
      copyFromLast: true,   // offers "Copy stations from the last report"
      noPreset: true,       // stations belong to a site, so presets never carry them
      defaults: { actions: ["Station Inspected"] },
      fields: [
        { key: "number", type: "text", label: "Station number", required: true },
        { key: "stationType", type: "select", label: "Station type", required: true, options: STATION_TYPES },
        { key: "location", type: "text", label: "Area / location", required: true },
        { key: "activity", type: "select", label: "Activity", required: true, options: STATION_ACTIVITY },
        { key: "observations", type: "multiselect", label: "Observations (optional)", options: STATION_OBSERVATIONS },
        { key: "actions", type: "multiselect", label: "Action taken", required: true, options: STATION_ACTIONS, replacesDefault: "Station Inspected" },
        { key: "photos", type: "photos", label: "Photo (optional)", max: 3, buttonLabel: "Add photo" },
        { key: "notes", type: "text", label: "Notes (optional)" }
      ]
    }
  ]
};
