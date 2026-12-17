-- Update 24: Commercial Pest Control Service Report, bait stations, more product units.

-- Products can now have any usual unit (Blocks, Sachets, Tubes, ... or one you type),
-- so the old "L, mL, g or kg only" rule is removed by rebuilding the table.
CREATE TABLE products_new (
  id                  TEXT PRIMARY KEY,
  name                TEXT NOT NULL,
  active_constituent  TEXT NOT NULL,
  apvma_number        TEXT,
  label_rate          TEXT,
  default_unit        TEXT NOT NULL DEFAULT 'L',
  default_area        TEXT,
  active              INTEGER NOT NULL DEFAULT 1,
  sort_order          INTEGER NOT NULL DEFAULT 0
);
INSERT INTO products_new (id, name, active_constituent, apvma_number, label_rate, default_unit, default_area, active, sort_order)
  SELECT id, name, active_constituent, apvma_number, label_rate, default_unit, default_area, active, sort_order FROM products;
DROP TABLE products;
ALTER TABLE products_new RENAME TO products;

-- Starter saved comments for the commercial report (edit or remove in Settings > Saved comments).
INSERT OR IGNORE INTO comment_library (id, template_key, field_key, title, body, sort_order) VALUES
 ('cmt_cps_routine', 'commercial-pest-service-report', 'technicianComments', 'Routine – no activity',
  'Routine service completed. All monitoring points and serviced areas were inspected and no pest activity was found. Treatments were applied as listed in this report. Please continue to record any sightings in the pest sighting log between services.', 10),
 ('cmt_cps_activity', 'commercial-pest-service-report', 'technicianComments', 'Activity found – treated',
  'Pest activity was found during today''s service and has been treated as detailed in this report. Please review the recommendations section and action the items marked for the client as soon as possible to support ongoing control. We will check these areas again at the next service.', 20),
 ('cmt_cps_rodent', 'commercial-pest-service-report', 'technicianComments', 'Rodent activity at stations',
  'Rodent activity was recorded at the bait stations noted in this report. Bait has been replenished and stations checked and secured. Please keep doors closed, waste areas clean and report any sightings so we can monitor the activity closely.', 30);

-- Existing General Pest presets answer "No" to "Were bait stations serviced?" so everyday jobs need no extra tap.
UPDATE form_presets SET data = json_set(data, '$.baitStationsServiced', 'No')
 WHERE template_key = 'pest-service-report' AND json_extract(data, '$.baitStationsServiced') IS NULL;
