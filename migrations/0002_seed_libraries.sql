-- Starter product and comment libraries, taken from your current Pest Service Report.
-- APVMA numbers are left blank: add them from each product label (Settings screen comes later;
-- for now: npx wrangler d1 execute booma-ops --remote --command "UPDATE products SET apvma_number='…' WHERE id='…'").

INSERT INTO products (id, name, active_constituent, label_rate, default_unit, default_area, sort_order) VALUES
 ('prd_stardust_pro', 'Stardust Pro', '20 g/kg Permethrin 40:60, 5 g/kg Triflumuron',
  'Applied as per label at 5 g/m² to internal voids and harbourages', 'g', 'Internal', 10),
 ('prd_temprid_75', 'Temprid 75', 'Beta-cyfluthrin 25 g/L & Imidacloprid 50 g/L',
  '10 mL/L mixed solution applied to internal skirtings and target areas', 'L', 'Internal', 20),
 ('prd_biflex_aqua_max', 'Biflex Aqua Max', '100 g/L Bifenthrin',
  'Mixed at 75 mL per 10 L as per label rate (50–100 mL/10 L)', 'L', 'External', 30),
 ('prd_goliath_gel', 'Goliath Cockroach Gel', '0.5 g/kg Fipronil',
  -- Copied from your current report ("0.6 g per kg"); check this against the label.
  'Applied at rate of 0.6 g per kg as per label rate, ready to use', 'g', 'Internal', 40);

INSERT INTO comment_library (id, template_key, field_key, title, body, sort_order) VALUES
 ('cmt_psr_low_activity', 'pest-service-report', 'technicianComments', 'Low activity – preventative',
  'Today''s inspection showed very little pest activity. All key areas were checked and no signs of infestation were found. A standard internal and external treatment was carried out as a preventative measure to keep the property protected. Ongoing maintenance is important for long-term control, so I recommend continuing with a regular 12-month service schedule.', 10),
 ('cmt_psr_end_of_lease', 'pest-service-report', 'technicianComments', 'End of lease',
  'End of lease pest treatment completed. All key areas were inspected and an internal and external treatment was carried out. Some dead insects may appear over the coming weeks as the treatment takes effect; this is normal.', 20),
 ('cmt_psr_cockroach_activity', 'pest-service-report', 'technicianComments', 'Cockroach activity found',
  'Cockroach activity was found in the kitchen and bathroom areas. Gel baits were placed in harbourage areas and a residual treatment applied. To support the treatment, please keep benches and floors clear of food scraps and avoid spraying household insecticides over the gel placements. A follow-up service is recommended if activity continues after 4 weeks.', 30);
