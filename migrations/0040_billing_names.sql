-- Update 74: billing names. One customer can be invoiced under several business names; each is its own contact in Xero.
CREATE TABLE billing_names (
  id                      TEXT PRIMARY KEY,
  customer_id             TEXT NOT NULL REFERENCES customers(id),
  name                    TEXT NOT NULL,          -- the name on the invoice (and the Xero contact's name)
  abn                     TEXT,                   -- "51 824 753 556" (optional)
  accounts_email          TEXT,                   -- where this business's invoices, reminders and receipts are emailed (optional)
  accounts_ghl_contact_id TEXT,                   -- HighLevel contact for that email (tagged booma-accounts, made on first use)
  postal_address          TEXT,                   -- optional, one line
  xero_contact_id         TEXT,                   -- set on the first invoice
  created_by              TEXT REFERENCES users(id),
  created_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  archived_at             TEXT                    -- removed: no longer offered; past invoices keep it
);
CREATE INDEX idx_billing_names_customer ON billing_names(customer_id);

-- Which name an invoice is billed to: NULL = the customer's own name (as before).
ALTER TABLE invoices ADD COLUMN billing_name_id TEXT REFERENCES billing_names(id);
-- Drafts and quotes remember the choice: NULL = not chosen yet, 'customer' = the customer's own name, otherwise a billing_names id.
ALTER TABLE invoice_drafts ADD COLUMN bill_to TEXT;
ALTER TABLE quotes ADD COLUMN bill_to TEXT;
