/* Units for products: the usual unit set on each product, and the unit chosen on a report. */
export const PRODUCT_UNITS = [
  "L", "mL", "g", "kg",
  "Blocks", "Sachets", "Pellets/baits", "Tubes", "Cartridges/syringes", "Gel dots",
  "Bait stations", "Traps", "Glue boards", "Cans (aerosol)", "Units/each"
];

/* Update 92: how a product was applied. Lists are suggestions – "Other – type it…" is always there. */
export const SITUATIONS = [
  "Porous surface", "Non-porous surface", "Cracks and crevices", "Wall / roof / subfloor voids", "Soil / garden beds",
  "Lawn / turf", "Spot treatment", "Bait placement", "Space spray / fogging", "Nests / harbourages"
];
export const TERMITE_SITUATIONS = ["Soil (treated zone)", "Timber (foam / dust)", "Wall cavity", "Stations / bait", "Tree / stump", "Under slab (drilled)"];
export const TREATMENTS = ["Initial clean-out", "Maintenance", "Follow-up"];
export const TERMITE_TREATMENTS = ["Initial treatment", "Follow-up", "Top-up"];
export const TARGET_PESTS = [
  "Cockroaches", "Spiders", "Ants", "Silverfish", "Fleas", "Ticks", "Bed bugs", "Flies", "Mosquitoes", "Wasps / bees",
  "Rodents", "Stored product pests", "Carpet beetles", "Other"
];
