-- Update 102: customer nurture – review requests sent by Booma (optional), lapsed-customer win-back messages.
ALTER TABLE customers ADD COLUMN review_asked_at TEXT;   -- last time Booma asked this customer for a Google review
ALTER TABLE customers ADD COLUMN winback_sent_at TEXT;   -- last "we haven't seen you in a while" message
ALTER TABLE job_records ADD COLUMN review_sent_at TEXT;  -- Booma sent the review request for this job
