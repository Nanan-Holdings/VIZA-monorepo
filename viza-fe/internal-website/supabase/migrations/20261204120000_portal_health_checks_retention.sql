-- Raw portal_health_checks grew without limit (about 8,400 rows a day) and,
-- with its indexes, became about 87% of the database. On Micro compute the
-- database no longer fit in memory, reads and swap went to disk, and the
-- project exhausted its Disk IO budget on 2026-12-04. Nothing reads raw checks:
-- the public status page reads portal_health_check_daily, which the INSERT-only
-- rollup trigger from 0208 maintains. Deleting raw rows therefore keeps every
-- daily count. Keep a short raw window for debugging probes and purge the rest
-- every night. Also trim pg_cron run history, which grows the same way.

CREATE OR REPLACE FUNCTION public.purge_portal_health_checks(p_keep_days INTEGER DEFAULT 14)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_cutoff TIMESTAMPTZ := NOW() - make_interval(days => GREATEST(COALESCE(p_keep_days, 14), 7));
  v_batch INTEGER;
  v_total INTEGER := 0;
  v_rounds INTEGER := 0;
BEGIN
  -- Small batches keep each statement's WAL and lock time bounded, and at most
  -- 100,000 rows go per run, so a large backlog drains over several nights
  -- instead of causing the same IO burst this migration exists to prevent.
  LOOP
    v_rounds := v_rounds + 1;
    DELETE FROM public.portal_health_checks
    WHERE id IN (
      SELECT checks.id
      FROM public.portal_health_checks AS checks
      WHERE checks.checked_at < v_cutoff
      ORDER BY checks.checked_at
      LIMIT 5000
    );
    GET DIAGNOSTICS v_batch = ROW_COUNT;
    v_total := v_total + v_batch;
    EXIT WHEN v_batch < 5000 OR v_rounds >= 20;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_cron') THEN
    DELETE FROM cron.job_run_details
    WHERE end_time < NOW() - INTERVAL '7 days';
  END IF;

  RETURN v_total;
END;
$function$;

REVOKE ALL ON FUNCTION public.purge_portal_health_checks(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_portal_health_checks(INTEGER) TO service_role;

DO $$
DECLARE
  existing_job_id BIGINT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    SELECT jobid INTO existing_job_id
    FROM cron.job
    WHERE jobname = 'viza-portal-health-retention-daily'
    LIMIT 1;
    IF existing_job_id IS NOT NULL THEN
      PERFORM cron.unschedule(existing_job_id);
    END IF;
    PERFORM cron.schedule(
      'viza-portal-health-retention-daily',
      '30 3 * * *',
      'SELECT public.purge_portal_health_checks(14);'
    );
  END IF;
END
$$;
