-- Update 92: how each product was applied – surface/situation, treatment, target pests, where treated – and each product's label rates.
ALTER TABLE products ADD COLUMN label_rates TEXT;               -- JSON: [{ situation, treatment, pest, rate }]
ALTER TABLE chemical_applications ADD COLUMN situation TEXT;
ALTER TABLE chemical_applications ADD COLUMN treatment TEXT;
ALTER TABLE chemical_applications ADD COLUMN target_pests TEXT;
ALTER TABLE chemical_applications ADD COLUMN where_treated TEXT;
