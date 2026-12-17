-- Presets: saved answers for standard jobs (e.g. "Standard general pest").
-- Customer details, date/times, weather and photos are never part of a preset.

CREATE TABLE form_presets (
  id            TEXT PRIMARY KEY,
  template_key  TEXT NOT NULL,
  name          TEXT NOT NULL,
  data          TEXT NOT NULL,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_by    TEXT REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_presets_template ON form_presets(template_key, sort_order);

-- Starter preset based on your current General Pest report. Check the amounts in Settings.
INSERT INTO form_presets (id, template_key, name, data, sort_order) VALUES
 ('pre_standard_general', 'pest-service-report', 'Standard general pest', '{"serviceInterval": "12 Monthly", "serviceType": ["Routine"], "propertyType": ["Domestic"], "buildingType": ["Single storey"], "targetPests": ["Cockroaches", "Silverfish", "Spiders", "Fleas", "Ants"], "products": [{"productId": "prd_stardust_pro", "area": ["Internal"], "rate": "Applied as per label at 5 g/m² to internal voids and harbourages", "totalApplied": 35, "unit": "g"}, {"productId": "prd_temprid_75", "area": ["Internal"], "rate": "10 mL/L mixed solution applied to internal skirtings and target areas", "totalApplied": 1.5, "unit": "L"}, {"productId": "prd_biflex_aqua_max", "area": ["External"], "rate": "Mixed at 75 mL per 10 L as per label rate (50–100 mL/10 L)", "totalApplied": 10, "unit": "L"}, {"productId": "prd_goliath_gel", "area": ["Internal"], "rate": "Applied at rate of 0.6 g per kg as per label rate, ready to use", "totalApplied": 4.5, "unit": "g"}], "spillKit": "Yes", "msds": "Yes", "ppeAvailable": "Yes", "ppeUsed": ["Overalls", "Gloves", "Respirator", "Enclosed footwear", "Glasses", "Hat"], "firstAid": "Yes", "safeToCommence": "Yes", "technicianComments": "Today''s inspection showed very little pest activity. All key areas were checked and no signs of infestation were found. A standard internal and external treatment was carried out as a preventative measure to keep the property protected. Ongoing maintenance is important for long-term control, so I recommend continuing with a regular 12-month service schedule."}', 10);
