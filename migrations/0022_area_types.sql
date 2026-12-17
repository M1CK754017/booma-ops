-- Termite areas and observations by area type (update 38).
-- Every area is External, Internal, Roof void or Subfloor (kept in the list's group, changeable in Settings › Lists).
-- Internal rooms start as Hindered (wall and floor coverings, furniture) and show internal observations only.
UPDATE option_lists SET group_name = 'Internal' WHERE list_key = 'termite_areas' AND group_name IN ('Interior', 'Inside', 'Internal rooms');
UPDATE option_lists SET group_name = 'Internal' WHERE list_key = 'termite_areas' AND value IN ('Entry / hallway', 'Kitchen', 'Pantry', 'Dining room', 'Living / lounge room', 'Family / rumpus room', 'Bedroom 1 (main)', 'Bedroom 2', 'Bedroom 3', 'Bedroom 4', 'Ensuite', 'Bathroom', 'Toilet / WC', 'Laundry', 'Study / office', 'Stairwell', 'Linen & built-in cupboards', 'Garage (internal)', 'Under stairs / storage');
UPDATE option_lists SET group_name = 'Roof void' WHERE list_key = 'termite_areas' AND value IN ('Roof void – main', 'Roof void – extension');
UPDATE option_lists SET group_name = 'Subfloor' WHERE list_key = 'termite_areas' AND value IN ('Subfloor – main', 'Subfloor – extension');
UPDATE option_lists SET group_name = 'External' WHERE list_key = 'termite_areas' AND value = 'Roof exterior';
UPDATE option_lists SET group_name = 'External' WHERE list_key = 'termite_areas' AND (group_name IS NULL OR group_name NOT IN ('Internal', 'Roof void', 'Subfloor'));

-- Where each pre-written observation applies (JSON list of area types). Changeable in Settings › Termite comments.
ALTER TABLE condition_library ADD COLUMN zones TEXT NOT NULL DEFAULT '["External"]';
UPDATE condition_library SET zones = '["Subfloor"]' WHERE category = 'Subfloor conditions';
UPDATE condition_library SET zones = '["Internal", "Subfloor"]' WHERE condition IN ('Leaking water supply pipe', 'Leaking waste pipe', 'Timber floor softness');
UPDATE condition_library SET zones = '["Internal"]' WHERE condition IN ('Water staining to wall', 'Bathroom moisture leakage', 'Laundry moisture leakage', 'Fixed cabinetry concealment', 'Floor coverings concealment', 'Wall linings concealment', 'Furniture obstructing inspection', 'Moisture damaged skirting');
UPDATE condition_library SET zones = '["Internal", "Roof void"]' WHERE condition IN ('Roof leak evidence');
UPDATE condition_library SET zones = '["Subfloor"]' WHERE condition IN ('Subfloor damp soil', 'Subfloor water accumulation', 'Stored timber beneath house', 'Discarded cardboard in subfloor', 'Restricted subfloor access');
UPDATE condition_library SET zones = '["External", "Subfloor"]' WHERE condition IN ('Buried timber debris', 'Timber formwork left in place', 'Overgrown subfloor perimeter', 'Timber framing close to grade', 'Fungal decay to timber post');
UPDATE condition_library SET zones = '["Internal", "External"]' WHERE condition IN ('Cracked concrete slab', 'Construction joint concealed', 'Service pipe slab penetration', 'Locked room or enclosure', 'Damaged timber window sill');
UPDATE condition_library SET zones = '["External", "Internal", "Roof void"]' WHERE condition IN ('New extension interface');
UPDATE condition_library SET zones = '["Subfloor", "External"]' WHERE condition IN ('Concealed brick pier base');
UPDATE condition_library SET zones = '["Roof void"]' WHERE condition IN ('Roof void insulation obstruction', 'Roof void inaccessible', 'Roof leak at timber framing', 'Roof condensation', 'Stored goods in roof space');
UPDATE condition_library SET zones = '["External", "Internal"]' WHERE condition IN ('No system records available', 'Termite management notice absent', 'Unprotected renovation interface', 'Deteriorated timber stairs');
UPDATE condition_library SET zones = '["Roof void", "External"]' WHERE condition IN ('Unsafe roof access');
