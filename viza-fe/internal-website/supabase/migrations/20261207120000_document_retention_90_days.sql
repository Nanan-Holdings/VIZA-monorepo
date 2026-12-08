-- =============================================================================
-- Document retention: 90 days after an application is finished (TRUST-RET-90)
--
-- Public promise: "Passport scans and uploaded documents are deleted no later
-- than 90 days after your application is finished."
--
-- Why this migration exists:
--   * 0064 purge_post_delivery_documents filtered on application_documents.kind,
--     a column that does not exist (the column is document_type), so it always
--     failed. It also used 30 / 90 / 180 day windows and deleted rows only.
--   * 0049 purge_old_application_documents deletes rows only, after 12 months.
--   * Nothing ever deleted the files in Supabase Storage.
--   * 0079 scheduled POST /jobs/retention-purge, which had no handler.
--
-- Design: SQL decides WHAT is due and cleans the database references; the agent
-- backend (src/jobs/retention-purge.ts, POST /jobs/retention-purge) deletes the
-- Storage objects in between, so a row is never cleaned before its file is gone.
--
--   1. retention_due_documents()      lists due rows with bucket + object path
--   2. backend removes the objects    (already-missing objects are fine)
--   3. retention_finalize_documents() nulls or deletes the database references
--
-- "Finished" definition (one rule for every document type):
--   * applications.status in a terminal state (approved, rejected, refused,
--     issued, completed, delivered, cancelled, withdrawn, expired, abandoned,
--     archived): the clock starts at the earliest terminal entry in
--     application_status_history, or applications.updated_at when that table has
--     none, whichever is earlier.
--   * Any other status (draft, in progress, submitted, awaiting applicant):
--     the application is not finished, so the clock starts at last activity,
--     the later of applications.updated_at and the newest document touch.
--   The window is clamped to at most 90 days inside SQL, so configuration can
--   shorten it but never weaken the promise.
--
-- Re-runnable: every function is CREATE OR REPLACE, the cron job is
-- unscheduled before it is scheduled, and finalizing is idempotent.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.retention_terminal_statuses()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT ARRAY[
    'approved', 'rejected', 'refused', 'issued', 'completed', 'delivered',
    'cancelled', 'withdrawn', 'expired', 'abandoned', 'archived'
  ]::text[]
$$;

-- Splits "bucket/path" or a bare path into (bucket, object_path). Returns no
-- row for an empty path.
CREATE OR REPLACE FUNCTION public.retention_split_path(p_path text, p_default_bucket text)
RETURNS TABLE (bucket text, object_path text)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT
    CASE
      WHEN t.trimmed LIKE 'application-documents/%' THEN 'application-documents'
      WHEN t.trimmed LIKE 'submission-artifacts/%' THEN 'submission-artifacts'
      ELSE p_default_bucket
    END,
    CASE
      WHEN t.trimmed LIKE 'application-documents/%'
        THEN substr(t.trimmed, length('application-documents/') + 1)
      WHEN t.trimmed LIKE 'submission-artifacts/%'
        THEN substr(t.trimmed, length('submission-artifacts/') + 1)
      ELSE t.trimmed
    END
  FROM (SELECT NULLIF(btrim(p_path, ' /'), '') AS trimmed) AS t
  WHERE t.trimmed IS NOT NULL
$$;

-- Applications whose documents are due for deletion.
CREATE OR REPLACE FUNCTION public.retention_due_application_ids(p_days integer DEFAULT 90)
RETURNS TABLE (application_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT a.id
  FROM public.applications AS a
  WHERE (
    CASE
      WHEN lower(COALESCE(a.status, '')) = ANY (public.retention_terminal_statuses())
        THEN LEAST(
          COALESCE(a.updated_at, a.created_at),
          COALESCE(
            (SELECT min(h.created_at)
               FROM public.application_status_history AS h
              WHERE h.application_id = a.id
                AND lower(h.to_status) = ANY (public.retention_terminal_statuses())),
            'infinity'::timestamptz
          )
        )
      ELSE GREATEST(
        COALESCE(a.updated_at, a.created_at),
        (SELECT max(GREATEST(d.updated_at, d.created_at))
           FROM public.application_documents AS d
          WHERE d.application_id = a.id)
      )
    END
  ) < now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 90), 1), 90))
$$;

-- ---------------------------------------------------------------------------
-- 1. What is due: one row per document reference, with its Storage location.
--    bucket / object_path are NULL when the row holds no file (metadata only).
--    p_exclude holds "source:row_id" keys that failed earlier in the same run.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.retention_due_documents(
  p_days integer DEFAULT 90,
  p_limit integer DEFAULT 200,
  p_exclude text[] DEFAULT '{}'
)
RETURNS TABLE (source text, row_id uuid, bucket text, object_path text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH due AS MATERIALIZED (
    SELECT application_id FROM public.retention_due_application_ids(p_days)
  ),
  items AS (
    -- Uploaded documents and passport scans (every document_type).
    SELECT 'application_documents'::text AS source, d.id AS row_id, s.bucket, s.object_path
      FROM public.application_documents AS d
      JOIN due ON due.application_id = d.application_id
      LEFT JOIN LATERAL public.retention_split_path(
        d.storage_path,
        COALESCE(NULLIF(d.metadata ->> 'bucket', ''), 'application-documents')
      ) AS s ON TRUE
     WHERE d.storage_path IS NOT NULL
        OR d.filename IS NOT NULL
        OR d.document_hash IS NOT NULL
        OR d.metadata IS NOT NULL

    UNION ALL
    -- Supporting document uploads (bucket submission-artifacts).
    SELECT 'supporting_doc_submission', sd.id, s.bucket, s.object_path
      FROM public.supporting_doc_submission AS sd
      JOIN due ON due.application_id = sd.application_id
      LEFT JOIN LATERAL public.retention_split_path(sd.storage_path, 'submission-artifacts') AS s ON TRUE

    UNION ALL
    -- Generated files that carry passport data, referenced from applications.
    SELECT 'applications.result_storage_path', a.id, s.bucket, s.object_path
      FROM public.applications AS a
      JOIN due ON due.application_id = a.id
      CROSS JOIN LATERAL public.retention_split_path(a.result_storage_path, 'application-documents') AS s
    UNION ALL
    SELECT 'applications.packet_storage_path', a.id, s.bucket, s.object_path
      FROM public.applications AS a
      JOIN due ON due.application_id = a.id
      CROSS JOIN LATERAL public.retention_split_path(a.packet_storage_path, 'application-documents') AS s
    UNION ALL
    SELECT 'applications.ds160_dat_storage_path', a.id, s.bucket, s.object_path
      FROM public.applications AS a
      JOIN due ON due.application_id = a.id
      CROSS JOIN LATERAL public.retention_split_path(a.ds160_dat_storage_path, 'application-documents') AS s

    UNION ALL
    -- Generated forms and review screenshots on the submission queue.
    SELECT 'submission_queue.fv_pdf_storage_path', q.id, s.bucket, s.object_path
      FROM public.submission_queue AS q
      JOIN due ON due.application_id = q.application_id
      CROSS JOIN LATERAL public.retention_split_path(q.fv_pdf_storage_path, 'application-documents') AS s
    UNION ALL
    SELECT 'submission_queue.au_review_screenshot_storage_path', q.id, s.bucket, s.object_path
      FROM public.submission_queue AS q
      JOIN due ON due.application_id = q.application_id
      CROSS JOIN LATERAL public.retention_split_path(q.au_review_screenshot_storage_path, 'submission-artifacts') AS s

    UNION ALL
    -- Face match audit keeps its score and decision; only the image paths go.
    SELECT 'face_match_audit.passport_storage_path', f.id, s.bucket, s.object_path
      FROM public.face_match_audit AS f
      CROSS JOIN LATERAL public.retention_split_path(f.passport_storage_path, 'application-documents') AS s
     WHERE (f.application_id IS NOT NULL AND f.application_id IN (SELECT application_id FROM due))
        OR (f.application_id IS NULL
            AND f.created_at < now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 90), 1), 90)))
    UNION ALL
    SELECT 'face_match_audit.applicant_storage_path', f.id, s.bucket, s.object_path
      FROM public.face_match_audit AS f
      CROSS JOIN LATERAL public.retention_split_path(f.applicant_storage_path, 'application-documents') AS s
     WHERE (f.application_id IS NOT NULL AND f.application_id IN (SELECT application_id FROM due))
        OR (f.application_id IS NULL
            AND f.created_at < now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 90), 1), 90)))

    UNION ALL
    -- Reusable profile documents: due once every application of the applicant
    -- is due (or the applicant has none) and the document itself is idle.
    SELECT 'universal_profile_documents', u.id, s.bucket, s.object_path
      FROM public.universal_profile_documents AS u
      LEFT JOIN LATERAL public.retention_split_path(u.storage_path, 'application-documents') AS s ON TRUE
     WHERE GREATEST(u.updated_at, u.created_at)
             < now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 90), 1), 90))
       AND NOT EXISTS (
         SELECT 1
           FROM public.applications AS a
           LEFT JOIN due ON due.application_id = a.id
          WHERE a.applicant_id = u.applicant_id
            AND due.application_id IS NULL
       )
  )
  SELECT i.source, i.row_id, i.bucket, i.object_path
    FROM items AS i
   WHERE (i.source || ':' || i.row_id::text) <> ALL (COALESCE(p_exclude, '{}'::text[]))
   ORDER BY i.source, i.row_id
   LIMIT LEAST(GREATEST(COALESCE(p_limit, 200), 1), 1000)
$$;

-- ---------------------------------------------------------------------------
-- 3. Clean the database side once the Storage objects are gone.
--    Never touches updated_at, so the "finished" clock is not reset.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.retention_finalize_documents(p_source text, p_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  n integer := 0;
BEGIN
  IF p_ids IS NULL OR cardinality(p_ids) = 0 THEN
    RETURN 0;
  END IF;

  CASE p_source
    WHEN 'application_documents' THEN
      -- Extracted passport fields came from the scan; clear them with it.
      UPDATE public.ocr_extractions
         SET extracted_fields = '{}'::jsonb
       WHERE document_id = ANY (p_ids)
         AND extracted_fields <> '{}'::jsonb;
      -- ocr_extractions.document_id references this table without ON DELETE,
      -- so the row stays and loses everything that identifies the file.
      UPDATE public.application_documents
         SET storage_path = NULL, filename = NULL, document_hash = NULL,
             metadata = NULL, status = 'purged'
       WHERE id = ANY (p_ids);
    WHEN 'supporting_doc_submission' THEN
      DELETE FROM public.supporting_doc_submission WHERE id = ANY (p_ids);
    WHEN 'universal_profile_documents' THEN
      DELETE FROM public.universal_profile_documents WHERE id = ANY (p_ids);
    WHEN 'applications.result_storage_path' THEN
      UPDATE public.applications SET result_storage_path = NULL WHERE id = ANY (p_ids);
    WHEN 'applications.packet_storage_path' THEN
      UPDATE public.applications SET packet_storage_path = NULL WHERE id = ANY (p_ids);
    WHEN 'applications.ds160_dat_storage_path' THEN
      UPDATE public.applications SET ds160_dat_storage_path = NULL WHERE id = ANY (p_ids);
    WHEN 'submission_queue.fv_pdf_storage_path' THEN
      UPDATE public.submission_queue SET fv_pdf_storage_path = NULL WHERE id = ANY (p_ids);
    WHEN 'submission_queue.au_review_screenshot_storage_path' THEN
      UPDATE public.submission_queue SET au_review_screenshot_storage_path = NULL WHERE id = ANY (p_ids);
    WHEN 'face_match_audit.passport_storage_path' THEN
      UPDATE public.face_match_audit SET passport_storage_path = NULL WHERE id = ANY (p_ids);
    WHEN 'face_match_audit.applicant_storage_path' THEN
      UPDATE public.face_match_audit SET applicant_storage_path = NULL WHERE id = ANY (p_ids);
    ELSE
      RAISE EXCEPTION 'retention_finalize_documents: unknown source %', p_source
        USING ERRCODE = '22023';
  END CASE;

  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

-- ---------------------------------------------------------------------------
-- Replace the broken 0064 function, keeping its signature so existing grants
-- and the 0167 baseline still apply. It is now a read-only report: it returns
-- how many document references are due and deletes nothing, because a
-- database-only delete would orphan the files in Storage.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.purge_post_delivery_documents(
  passport_days INTEGER DEFAULT 90,
  supporting_days INTEGER DEFAULT 90,
  artefacts_days INTEGER DEFAULT 90
) RETURNS INTEGER
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT count(*)::integer
    FROM public.retention_due_documents(
      LEAST(COALESCE(passport_days, 90), COALESCE(supporting_days, 90), COALESCE(artefacts_days, 90)),
      1000
    )
$$;

COMMENT ON FUNCTION public.purge_post_delivery_documents(integer, integer, integer) IS
  'Report only: counts document references due for deletion. Deletion runs through POST /jobs/retention-purge, which removes Storage objects first.';

-- ---------------------------------------------------------------------------
-- Permissions: service-role only, like the other destructive retention helpers.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.retention_terminal_statuses() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.retention_split_path(text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.retention_due_application_ids(integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.retention_due_documents(integer, integer, text[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.retention_finalize_documents(text, uuid[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.purge_post_delivery_documents(integer, integer, integer) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.retention_due_documents(integer, integer, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.retention_finalize_documents(text, uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.purge_post_delivery_documents(integer, integer, integer) TO service_role;

-- ---------------------------------------------------------------------------
-- Schedule: hourly, so a failed run is retried within the hour and a backlog
-- drains in bounded batches. Each call is idempotent and bounded.
--
-- Required database settings (Project Settings > Database > Custom Postgres
-- Config, or ALTER DATABASE postgres SET ...):
--   app.backend_url             = https://<agent backend host, no trailing slash>
--   app.retention_purge_secret  = same value as RETENTION_PURGE_SECRET on the backend
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.run_retention_purge_job()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url text := NULLIF(btrim(current_setting('app.backend_url', true)), '');
  v_secret text := NULLIF(btrim(current_setting('app.retention_purge_secret', true)), '');
  v_request_id bigint;
BEGIN
  IF v_url IS NULL OR v_secret IS NULL THEN
    RAISE EXCEPTION 'retention purge not configured: set app.backend_url and app.retention_purge_secret'
      USING ERRCODE = '55000';
  END IF;

  SELECT net.http_post(
    url := rtrim(v_url, '/') || '/jobs/retention-purge',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'authorization', 'Bearer ' || v_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  ) INTO v_request_id;

  RETURN v_request_id;
END;
$$;

REVOKE ALL ON FUNCTION public.run_retention_purge_job() FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE
  v_job_id bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    FOR v_job_id IN
      SELECT jobid FROM cron.job WHERE jobname = 'viza_retention_purge'
    LOOP
      PERFORM cron.unschedule(v_job_id);
    END LOOP;

    PERFORM cron.schedule(
      'viza_retention_purge',
      '20 * * * *',
      'SELECT public.run_retention_purge_job();'
    );
  END IF;
END
$$;
