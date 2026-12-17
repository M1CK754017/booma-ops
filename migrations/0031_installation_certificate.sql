-- Update 52: Certificate of Installation (existing structures). Product label details per termite product
-- (active constituent, service life, replenishment, max pressure, inspection frequency/scope) fill the certificate.
ALTER TABLE termite_products ADD COLUMN label TEXT;
