-- Update 29: tap to pay through the Square app (Square reader or Tap to Pay on the phone).
ALTER TABLE payments ADD COLUMN square_payment_id TEXT;
CREATE UNIQUE INDEX idx_payments_square ON payments(square_payment_id) WHERE square_payment_id IS NOT NULL;

-- Each time the Square app is opened from Booma. `state` is a random code Square hands back.
CREATE TABLE square_requests (
  state          TEXT PRIMARY KEY,
  invoice_id     TEXT NOT NULL REFERENCES invoices(id),
  amount_cents   INTEGER NOT NULL,
  created_by     TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','cancelled','error')),
  error          TEXT,
  transaction_id TEXT,
  payment_id     TEXT
);
CREATE INDEX idx_square_requests_invoice ON square_requests(invoice_id, status);

-- View-payments-only connection to Square (OAuth, PAYMENTS_READ).
CREATE TABLE square_connection (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  merchant_id   TEXT,
  access_token  TEXT NOT NULL,
  refresh_token TEXT,
  expires_at    TEXT,
  scopes        TEXT,
  connected_by  TEXT,
  connected_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
