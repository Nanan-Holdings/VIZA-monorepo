-- Finish retiring Indonesia B211A into the C1 tourist visa.
--
-- 0135 did this but was never applied to production: the B211A package was
-- still active and the visa_type defaults still pointed at B211A. B211A has no
-- form fields, so open B211A drafts opened an empty form; move them to C1 and
-- keep their answers. Archived B211A applications stay as history. Idempotent.

BEGIN;

UPDATE public.visa_packages
SET
  is_active = false,
  updated_at = NOW()
WHERE lower(trim(country)) = 'indonesia'
  AND upper(trim(visa_type)) IN ('B211A', 'TOURIST_B211A')
  AND is_active IS DISTINCT FROM false;

UPDATE public.applications
SET
  visa_type = 'ID_C1_TOURIST',
  updated_at = NOW()
WHERE lower(trim(country)) = 'indonesia'
  AND upper(trim(visa_type)) IN ('B211A', 'TOURIST_B211A')
  AND status = 'draft';

ALTER TABLE public.applications
  ALTER COLUMN visa_type SET DEFAULT 'ID_C1_TOURIST';

ALTER TABLE public.visa_form_fields
  ALTER COLUMN visa_type SET DEFAULT 'ID_C1_TOURIST';

COMMIT;
