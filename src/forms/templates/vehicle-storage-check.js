/*
 * Vehicle and chemical storage check (update 104) – monthly, one per vehicle or store.
 * Booma adds a To do task on the 1st of each month for each active vehicle not checked in the last 30 days (src/routes/checks.js).
 * Items follow the signed SOPs (storage, transport, spills) – change the list here if the SOPs change.
 */
const OK = ["OK", "Fixed today", "Needs fixing"];
const item = (key, label) => ({ key, type: "select", label, required: true, options: OK });

export default {
  key: "vehicle-storage-check",
  version: 1,
  title: "Vehicle and chemical storage check (monthly)",
  shortTitle: "Vehicle & Storage Check",
  reportTitle: "Vehicle and Chemical Storage Check",
  reportSubtitle: "Monthly check",
  reportNumberPrefix: "VSC",
  termsVersion: "2026-12-v1",
  coverDateLabel: "Checked on",
  noCustomer: true,

  sections: [
    {
      id: "what",
      title: "What's being checked",
      fields: [
        { key: "serviceDate", type: "date", label: "Date checked", required: true, prefill: "today" },
        { key: "vehicle", type: "text", label: "Vehicle (rego) or store", required: true, hint: "e.g. 123ABC – Hilux, or Shed chemical cabinet" },
        { key: "checkedBy", type: "text", label: "Checked by", required: true, prefill: "user.name" },
        { key: "odometer", type: "number", label: "Odometer (vehicles)", min: 0 }
      ]
    },
    {
      id: "storage",
      title: "Chemical storage",
      fields: [
        item("lockedBox", "Chemicals in a locked, secured box or cabinet"),
        item("signage", "Signage / placards in place and readable"),
        item("labels", "Every container in its original labelled container (or correctly labelled)"),
        item("leaks", "No leaks, damaged or swollen containers"),
        item("separation", "Chemicals kept apart from food, drinks and PPE"),
        item("quantities", "Quantities within what's normally carried")
      ]
    },
    {
      id: "safety",
      title: "Safety gear",
      fields: [
        item("spillKit", "Spill kit complete (absorbent, bags, shovel, gloves)"),
        item("eyewash", "Eyewash / clean water on board"),
        item("firstAid", "First aid kit stocked"),
        item("extinguisher", "Fire extinguisher present and tagged"),
        item("ppe", "PPE: gloves, respirator (filters in date), goggles, overalls"),
        item("sds", "SDS can be opened on the phone (More › Chemicals & SDS)")
      ]
    },
    {
      id: "vehicle",
      title: "Vehicle",
      fields: [
        item("tyres", "Tyres, lights and mirrors"),
        item("equipment", "Spray equipment – hoses, fittings, no leaks"),
        item("clean", "Tray / cargo area clean, no residue")
      ]
    },
    {
      id: "notes",
      title: "Anything that needs fixing",
      fields: [
        { key: "notes", type: "textarea", label: "What needs fixing, and who's doing it", grow: true },
        { key: "photos", type: "photos", label: "Photos", max: 6 },
        { key: "signature", type: "signature", label: "Signature", required: true }
      ]
    }
  ]
};
