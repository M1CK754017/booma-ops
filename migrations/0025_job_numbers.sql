-- Update 45: job numbers (BPC-J26001, BPC-J26002, …) and the job's title, so an invoice can be linked to a job by its number.
-- Jobs live in HighLevel; job_records is Booma's record of each one. Numbers are given in date order to the jobs
-- Booma already knows about, then to each new job as it is booked or first seen on the schedule.
ALTER TABLE job_records ADD COLUMN job_seq INTEGER;
ALTER TABLE job_records ADD COLUMN title TEXT;

UPDATE job_records SET job_seq = 26000 + (
  SELECT x.rn FROM (
    SELECT appointment_id AS a,
           ROW_NUMBER() OVER (ORDER BY COALESCE(job_date, completed_on, substr(created_at, 1, 10)), created_at, appointment_id) AS rn
      FROM job_records
  ) x WHERE x.a = job_records.appointment_id
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_job_records_seq ON job_records(job_seq);
