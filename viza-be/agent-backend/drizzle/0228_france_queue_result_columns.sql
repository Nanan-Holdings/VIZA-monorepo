-- France-Visas worker columns on submission_queue that 0013 / 0095 declared
-- but production never received: the run result (failure details, captured
-- field lists), the France-Visas draft reference, and the appointment status.
-- Additive and idempotent; no data is changed. RLS on submission_queue is
-- unchanged.

ALTER TABLE public.submission_queue
  ADD COLUMN IF NOT EXISTS fv_result_payload JSONB,
  ADD COLUMN IF NOT EXISTS fv_application_reference TEXT,
  ADD COLUMN IF NOT EXISTS appointment_status TEXT;

COMMENT ON COLUMN public.submission_queue.fv_result_payload IS
  'FillFranceVisasResult JSON (prefilled or failed outcome, diagnostics; no answer values in captured field lists).';
COMMENT ON COLUMN public.submission_queue.fv_application_reference IS
  'France-Visas 13-digit draft reference, e.g. 2026705103880.';
COMMENT ON COLUMN public.submission_queue.appointment_status IS
  'Live-assisted appointment state written by the submission worker (e.g. booked, manual_required).';
