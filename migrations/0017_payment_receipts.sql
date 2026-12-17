-- Update 30: "Payment received" SMS + email (with the paid invoice PDF) sent automatically after each payment.
ALTER TABLE payments ADD COLUMN receipt_sent_at TEXT;
ALTER TABLE payments ADD COLUMN receipt_error TEXT;
