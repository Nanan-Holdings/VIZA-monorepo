-- Singapore SG Arrival Card joins the runner-pool official applicant handoff
-- (0243). The shared runner fills ICA's foreign-visitor form inside a
-- keepAlive Browserbase session (security verification solving off), stops on
-- ICA's Review page with the declaration unticked, and opens the handoff. The
-- applicant ticks the declaration and clicks Submit themselves within 15
-- minutes; the watcher records the DE number read-only. VIZA never submits.
--
-- Only the allowlist changes. The taiwan entry from 0243 is kept unchanged.

CREATE OR REPLACE FUNCTION public.official_handoff_job_provider(p_country TEXT, p_flow_key TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_country = 'taiwan' AND p_flow_key = 'tw_entry_permit' THEN 'taiwan_entry_permit_live'
    WHEN p_country = 'singapore' AND p_flow_key = 'sgac' THEN 'sg_arrival_card_live'
    ELSE NULL
  END;
$$;

REVOKE ALL ON FUNCTION public.official_handoff_job_provider(TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.official_handoff_job_provider(TEXT, TEXT)
  TO service_role;
