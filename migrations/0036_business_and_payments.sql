-- Update 62: business customers. A business customer's Booma name is the business name; the contact person
-- is the HighLevel contact's first/last name (companyName = business name in HighLevel).
ALTER TABLE customers ADD COLUMN kind TEXT NOT NULL DEFAULT 'person';   -- 'person' | 'business'
ALTER TABLE customers ADD COLUMN abn TEXT;                              -- 11 digits, checksum-checked
ALTER TABLE customers ADD COLUMN contact_role TEXT;                     -- e.g. Facilities manager
ALTER TABLE customers ADD COLUMN accounts_email TEXT;                   -- invoices, reminders and receipts by email go here
ALTER TABLE customers ADD COLUMN accounts_ghl_contact_id TEXT;          -- HighLevel contact (tag booma-accounts) used to email the accounts address
ALTER TABLE customers ADD COLUMN postal_address TEXT;                   -- JSON {street, suburb, state, postcode}; empty = same as the site address
ALTER TABLE customers ADD COLUMN contact_person TEXT;                   -- a business's contact person (HighLevel first + last name), for greetings

-- Update 62: a Stripe payment recorded in Booma that Xero already had (the customer paid the Xero invoice online):
-- Booma counts it but doesn't send it to Xero again.
ALTER TABLE payments ADD COLUMN found_in_xero INTEGER NOT NULL DEFAULT 0;
