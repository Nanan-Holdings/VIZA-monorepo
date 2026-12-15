-- Official applicant handoff: shorter window until the applicant opens it.
--
-- Browserbase bills every minute a handoff session stays open. Of the 18
-- handoffs in the 30 days before 2026-12-15, 7 were never opened by the
-- applicant and each kept its session for the full 60-minute window. Every
-- opened handoff was opened within 17 minutes.
--
-- An opened handoff keeps exactly the window it has today. An unopened one now
-- expires 20 minutes after it opens (or sooner when the runner asked for a
-- shorter window, e.g. the 15-minute SG Arrival Card). The existing watcher
-- expiry path then settles it as abandoned and releases the Browserbase
-- session; the applicant can prepare a new session as before.
--
--   * takeover_session.applicant_window_expires_at keeps the runner's full
--     window (p_expires_at); expires_at starts at the shorter "open by" time.
--   * open_official_applicant_handoff / _job_handoff write the short expiry
--     into the row, the application result (handoffExpiresAt) and the reply.
--     Signatures are unchanged, so runners need no change.
--   * claim_official_applicant_handoff / _job_handoff extend expires_at to the
--     full window on the first claim and record handoffExpiresAt and
--     handoffOpenedAt in the application result.
--
-- Lease, settle and regeneration RPCs are unchanged. Function bodies are the
-- 0209 / 0243 definitions with only the expiry handling changed.

ALTER TABLE public.takeover_session
  ADD COLUMN IF NOT EXISTS applicant_window_expires_at TIMESTAMPTZ;

COMMENT ON COLUMN public.takeover_session.applicant_window_expires_at IS
  'Official applicant handoff (0245): full applicant window requested by the runner. expires_at is the shorter open-by time until the applicant claims the handoff.';


CREATE OR REPLACE FUNCTION public.open_official_applicant_handoff(
  p_queue_id UUID,
  p_worker_id TEXT,
  p_application_id UUID,
  p_applicant_id UUID,
  p_browserbase_session_id TEXT,
  p_live_view_url TEXT,
  p_expires_at TIMESTAMPTZ,
  p_stopped_result JSONB
)
RETURNS TABLE (
  opened BOOLEAN,
  takeover_id UUID,
  application_id UUID,
  expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_application public.applications%ROWTYPE;
  v_queue public.submission_queue%ROWTYPE;
  v_session public.takeover_session%ROWTYPE;
  v_prefix TEXT;
  v_now TIMESTAMPTZ;
  v_worker_id TEXT := BTRIM(COALESCE(p_worker_id, ''));
  v_session_id TEXT := BTRIM(COALESCE(p_browserbase_session_id, ''));
  v_live_view_url TEXT := BTRIM(COALESCE(p_live_view_url, ''));
  v_takeover_id UUID;
  v_open_expires_at TIMESTAMPTZ;
  v_result JSONB;
  v_updated_rows INTEGER;
BEGIN
  IF p_queue_id IS NULL OR p_application_id IS NULL OR p_applicant_id IS NULL THEN
    RAISE EXCEPTION 'queue, application, and applicant ids are required'
      USING ERRCODE = '22023';
  END IF;
  IF v_worker_id = '' OR length(v_worker_id) > 200 THEN
    RAISE EXCEPTION 'worker id is required and must be at most 200 characters'
      USING ERRCODE = '22023';
  END IF;
  IF v_session_id = '' OR length(v_session_id) > 200 THEN
    RAISE EXCEPTION 'Browserbase session id is required and must be at most 200 characters'
      USING ERRCODE = '22023';
  END IF;
  IF v_live_view_url = '' OR length(v_live_view_url) > 4096 OR v_live_view_url !~* '^https://' THEN
    RAISE EXCEPTION 'live-view URL must be a bounded https:// URL'
      USING ERRCODE = '22023';
  END IF;
  IF p_expires_at IS NULL THEN
    RAISE EXCEPTION 'handoff expiry is required' USING ERRCODE = '22023';
  END IF;
  IF p_stopped_result IS NULL
    OR pg_catalog.jsonb_typeof(p_stopped_result) <> 'object'
    OR pg_catalog.pg_column_size(p_stopped_result) > 524288
    OR p_stopped_result ->> 'status' IS DISTINCT FROM 'awaiting_applicant_official_submit'
  THEN
    RAISE EXCEPTION 'handoff requires a bounded awaiting_applicant_official_submit result'
      USING ERRCODE = '22023';
  END IF;

  -- Lock order: application, then queue row, then handoff rows.
  SELECT application.*
  INTO v_application
  FROM public.applications AS application
  WHERE application.id = p_application_id
    AND application.applicant_id = p_applicant_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT queue.*
  INTO v_queue
  FROM public.submission_queue AS queue
  WHERE queue.id = p_queue_id
    AND queue.application_id = p_application_id
    AND queue.locked_by = v_worker_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_prefix := public.official_handoff_queue_prefix(v_queue.provider);
  IF v_prefix IS NULL
    OR v_queue.status IS DISTINCT FROM v_prefix || 'live_assisted_processing'
    OR v_queue.cancel_requested_at IS NOT NULL
  THEN
    RETURN;
  END IF;

  v_now := pg_catalog.clock_timestamp();
  IF v_queue.locked_until IS NULL OR v_queue.locked_until <= v_now THEN
    RETURN;
  END IF;
  IF p_expires_at <= v_now OR p_expires_at > v_now + INTERVAL '2 hours' THEN
    RAISE EXCEPTION 'handoff expiry must be in the next two hours'
      USING ERRCODE = '22023';
  END IF;

  -- A still-active handoff for this application is never superseded by a
  -- second open; an expired one is abandoned first.
  FOR v_session IN
    SELECT session.*
    FROM public.takeover_session AS session
    WHERE session.application_id = p_application_id
      AND session.handoff_kind = 'official_applicant_final_submit'
      AND session.status IN ('queued', 'claimed')
    ORDER BY session.id
    FOR UPDATE
  LOOP
    v_now := pg_catalog.clock_timestamp();
    IF v_session.expires_at IS NOT NULL AND v_session.expires_at > v_now THEN
      RETURN;
    END IF;
    UPDATE public.takeover_session AS session
    SET status = 'abandoned',
        operator_notes = 'superseded_after_official_handoff_expiry',
        closed_at = v_now
    WHERE session.id = v_session.id
      AND session.status IN ('queued', 'claimed');
    INSERT INTO public.takeover_action_log (takeover_id, action, detail, ts)
    VALUES (
      v_session.id, 'abandon',
      jsonb_build_object('kind', 'official_applicant_final_submit', 'reason', 'expired_before_reopen'),
      v_now
    );
  END LOOP;

  v_now := pg_catalog.clock_timestamp();
  IF v_queue.locked_until <= v_now THEN
    RETURN;
  END IF;

  v_takeover_id := pg_catalog.gen_random_uuid();
  -- 0245: an unopened handoff expires after 20 minutes; the claim extends
  -- it to the full applicant window the runner asked for.
  v_open_expires_at := LEAST(p_expires_at, v_now + INTERVAL '20 minutes');
  v_result := p_stopped_result || jsonb_build_object(
    'handoffId', v_takeover_id,
    'handoffExpiresAt', v_open_expires_at
  );

  INSERT INTO public.takeover_session (
    id, job_id, submission_queue_id, application_id, applicant_id, status, reason,
    remote_debug_url, vnc_url, handoff_kind, expires_at, applicant_window_expires_at, created_at
  )
  VALUES (
    v_takeover_id,
    NULL,
    p_queue_id,
    p_application_id,
    p_applicant_id,
    'queued',
    'Official form is filled and waiting for the applicant''s own final official submission',
    'browserbase-session:' || v_session_id,
    v_live_view_url,
    'official_applicant_final_submit',
    v_open_expires_at,
    p_expires_at,
    v_now
  );

  INSERT INTO public.takeover_action_log (takeover_id, action, detail, ts)
  VALUES (
    v_takeover_id, 'open',
    jsonb_build_object(
      'kind', 'official_applicant_final_submit',
      'submission_queue_id', p_queue_id,
      'provider', v_queue.provider,
      'worker_id', v_worker_id,
      'expires_at', v_open_expires_at,
      'applicant_window_expires_at', p_expires_at
    ),
    v_now
  );

  UPDATE public.applications AS application
  SET submission_result = v_result,
      submission_result_status = 'needs_user_action',
      submission_result_updated_at = v_now,
      updated_at = v_now
  WHERE application.id = p_application_id;
  GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
  IF v_updated_rows <> 1 THEN
    RAISE EXCEPTION 'Application % disappeared during official handoff open', p_application_id
      USING ERRCODE = '55000';
  END IF;

  UPDATE public.submission_queue AS queue
  SET status = v_prefix || 'applicant_handoff',
      current_stage = 'awaiting_applicant_official_submit',
      locked_by = NULL,
      locked_until = NULL,
      locked_at = NULL,
      updated_at = v_now
  WHERE queue.id = p_queue_id
    AND queue.locked_by = v_worker_id;
  GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
  IF v_updated_rows <> 1 THEN
    RAISE EXCEPTION 'Queue row % changed during official handoff open', p_queue_id
      USING ERRCODE = '55000';
  END IF;

  RETURN QUERY SELECT TRUE, v_takeover_id, p_application_id, v_open_expires_at;
END;
$$;

REVOKE ALL ON FUNCTION public.open_official_applicant_handoff(
  UUID, TEXT, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, JSONB
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.open_official_applicant_handoff(
  UUID, TEXT, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, JSONB
) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_official_applicant_handoff(
  p_takeover_id UUID,
  p_application_id UUID,
  p_applicant_id UUID
)
RETURNS TABLE (
  claimed BOOLEAN,
  takeover_id UUID,
  application_id UUID,
  live_view_url TEXT,
  expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session public.takeover_session%ROWTYPE;
  v_queue public.submission_queue%ROWTYPE;
  v_prefix TEXT;
  v_now TIMESTAMPTZ;
  v_updated_rows INTEGER;
  v_expires_at TIMESTAMPTZ;
BEGIN
  IF p_takeover_id IS NULL OR p_application_id IS NULL OR p_applicant_id IS NULL THEN
    RAISE EXCEPTION 'takeover, application, and applicant ids are required'
      USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.applications AS application
  WHERE application.id = p_application_id
    AND application.applicant_id = p_applicant_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT session.*
  INTO v_session
  FROM public.takeover_session AS session
  WHERE session.id = p_takeover_id
    AND session.application_id = p_application_id
    AND session.applicant_id = p_applicant_id
    AND session.handoff_kind = 'official_applicant_final_submit'
    AND session.submission_queue_id IS NOT NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT queue.*
  INTO v_queue
  FROM public.submission_queue AS queue
  WHERE queue.id = v_session.submission_queue_id
    AND queue.application_id = p_application_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_prefix := public.official_handoff_queue_prefix(v_queue.provider);
  IF v_prefix IS NULL OR v_queue.status NOT IN (
    v_prefix || 'applicant_handoff',
    v_prefix || 'applicant_submitted'
  ) THEN
    RETURN;
  END IF;

  v_now := pg_catalog.clock_timestamp();
  IF v_session.expires_at IS NULL OR v_session.expires_at <= v_now THEN
    RETURN;
  END IF;

  IF v_session.status = 'claimed' THEN
    IF v_session.claimed_by IS DISTINCT FROM p_applicant_id THEN
      RETURN;
    END IF;
    RETURN QUERY SELECT TRUE, v_session.id, p_application_id,
      v_session.vnc_url, v_session.expires_at;
    RETURN;
  END IF;
  IF v_session.status <> 'queued' OR v_session.vnc_url IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.takeover_session AS session
  SET status = 'claimed',
      claimed_by = p_applicant_id,
      claimed_at = v_now,
      -- 0245: opening extends an unopened handoff to the full applicant window.
      expires_at = GREATEST(
        session.expires_at,
        COALESCE(session.applicant_window_expires_at, session.expires_at)
      )
  WHERE session.id = p_takeover_id
    AND session.status = 'queued'
    AND session.expires_at > v_now
  RETURNING session.expires_at INTO v_expires_at;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Keep the applicant's countdown in the result in step with the claim.
  UPDATE public.applications AS application
  SET submission_result = application.submission_result
        || jsonb_build_object('handoffExpiresAt', v_expires_at, 'handoffOpenedAt', v_now),
      submission_result_updated_at = v_now,
      updated_at = v_now
  WHERE application.id = p_application_id
    AND application.submission_result ->> 'handoffId' = p_takeover_id::TEXT;

  INSERT INTO public.takeover_action_log (takeover_id, action, actor_user_id, detail, ts)
  VALUES (
    p_takeover_id, 'claim', p_applicant_id,
    jsonb_build_object('kind', 'official_applicant_final_submit'), v_now
  );

  RETURN QUERY SELECT TRUE, p_takeover_id, p_application_id,
    v_session.vnc_url, v_expires_at;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_official_applicant_handoff(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_official_applicant_handoff(UUID, UUID, UUID)
  TO service_role;

CREATE OR REPLACE FUNCTION public.open_official_applicant_job_handoff(
  p_job_id UUID,
  p_worker_id TEXT,
  p_application_id UUID,
  p_applicant_id UUID,
  p_browserbase_session_id TEXT,
  p_live_view_url TEXT,
  p_expires_at TIMESTAMPTZ,
  p_stopped_result JSONB
)
RETURNS TABLE (
  opened BOOLEAN,
  takeover_id UUID,
  application_id UUID,
  expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_application public.applications%ROWTYPE;
  v_job public.runner_job%ROWTYPE;
  v_session public.takeover_session%ROWTYPE;
  v_provider TEXT;
  v_now TIMESTAMPTZ;
  v_worker_id TEXT := BTRIM(COALESCE(p_worker_id, ''));
  v_session_id TEXT := BTRIM(COALESCE(p_browserbase_session_id, ''));
  v_live_view_url TEXT := BTRIM(COALESCE(p_live_view_url, ''));
  v_takeover_id UUID;
  v_open_expires_at TIMESTAMPTZ;
  v_result JSONB;
  v_updated_rows INTEGER;
BEGIN
  IF p_job_id IS NULL OR p_application_id IS NULL OR p_applicant_id IS NULL THEN
    RAISE EXCEPTION 'job, application, and applicant ids are required'
      USING ERRCODE = '22023';
  END IF;
  IF v_worker_id = '' OR length(v_worker_id) > 200 THEN
    RAISE EXCEPTION 'worker id is required and must be at most 200 characters'
      USING ERRCODE = '22023';
  END IF;
  IF v_session_id = '' OR length(v_session_id) > 200 THEN
    RAISE EXCEPTION 'Browserbase session id is required and must be at most 200 characters'
      USING ERRCODE = '22023';
  END IF;
  IF v_live_view_url = '' OR length(v_live_view_url) > 4096 OR v_live_view_url !~* '^https://' THEN
    RAISE EXCEPTION 'live-view URL must be a bounded https:// URL'
      USING ERRCODE = '22023';
  END IF;
  IF p_expires_at IS NULL THEN
    RAISE EXCEPTION 'handoff expiry is required' USING ERRCODE = '22023';
  END IF;
  IF p_stopped_result IS NULL
    OR pg_catalog.jsonb_typeof(p_stopped_result) <> 'object'
    OR pg_catalog.pg_column_size(p_stopped_result) > 524288
    OR p_stopped_result ->> 'status' IS DISTINCT FROM 'awaiting_applicant_official_submit'
    OR p_stopped_result ->> 'handoffOwner' IS DISTINCT FROM 'runner_job'
  THEN
    RAISE EXCEPTION 'handoff requires a bounded awaiting_applicant_official_submit runner_job result'
      USING ERRCODE = '22023';
  END IF;

  -- Lock order: application, then runner job, then handoff rows (the same
  -- application -> job order used by runner result and enqueue writers).
  SELECT application.*
  INTO v_application
  FROM public.applications AS application
  WHERE application.id = p_application_id
    AND application.applicant_id = p_applicant_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT job.*
  INTO v_job
  FROM public.runner_job AS job
  WHERE job.id = p_job_id
    AND job.application_id = p_application_id
    AND job.status = 'running'
    AND job.leased_by = v_worker_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_provider := public.official_handoff_job_provider(v_job.country, v_job.flow_key);
  IF v_provider IS NULL THEN
    RETURN;
  END IF;

  v_now := pg_catalog.clock_timestamp();
  IF v_job.leased_until IS NULL OR v_job.leased_until <= v_now THEN
    RETURN;
  END IF;
  IF p_expires_at <= v_now OR p_expires_at > v_now + INTERVAL '2 hours' THEN
    RAISE EXCEPTION 'handoff expiry must be in the next two hours'
      USING ERRCODE = '22023';
  END IF;

  -- A still-active official handoff for this application (queue- or
  -- job-owned) is never superseded; an expired one is abandoned first.
  FOR v_session IN
    SELECT session.*
    FROM public.takeover_session AS session
    WHERE session.application_id = p_application_id
      AND session.handoff_kind = 'official_applicant_final_submit'
      AND session.status IN ('queued', 'claimed')
    ORDER BY session.id
    FOR UPDATE
  LOOP
    v_now := pg_catalog.clock_timestamp();
    IF v_session.expires_at IS NOT NULL AND v_session.expires_at > v_now THEN
      RETURN;
    END IF;
    UPDATE public.takeover_session AS session
    SET status = 'abandoned',
        operator_notes = 'superseded_after_official_handoff_expiry',
        closed_at = v_now,
        watch_locked_by = NULL,
        watch_locked_until = NULL
    WHERE session.id = v_session.id
      AND session.status IN ('queued', 'claimed');
    INSERT INTO public.takeover_action_log (takeover_id, action, detail, ts)
    VALUES (
      v_session.id, 'abandon',
      jsonb_build_object('kind', 'official_applicant_final_submit', 'reason', 'expired_before_reopen'),
      v_now
    );
  END LOOP;

  -- The loop may have waited on row locks; recheck the owner lease.
  v_now := pg_catalog.clock_timestamp();
  IF v_job.leased_until <= v_now THEN
    RETURN;
  END IF;

  v_takeover_id := pg_catalog.gen_random_uuid();
  -- 0245: an unopened handoff expires after 20 minutes; the claim extends
  -- it to the full applicant window the runner asked for.
  v_open_expires_at := LEAST(p_expires_at, v_now + INTERVAL '20 minutes');
  v_result := p_stopped_result || jsonb_build_object(
    'handoffId', v_takeover_id,
    'handoffExpiresAt', v_open_expires_at
  );

  INSERT INTO public.takeover_session (
    id, job_id, submission_queue_id, application_id, applicant_id, status, reason,
    remote_debug_url, vnc_url, handoff_kind, expires_at, applicant_window_expires_at, created_at,
    official_provider, official_stage
  )
  VALUES (
    v_takeover_id,
    p_job_id,
    NULL,
    p_application_id,
    p_applicant_id,
    'queued',
    'Official form is filled and waiting for the applicant''s own final official submission',
    'browserbase-session:' || v_session_id,
    v_live_view_url,
    'official_applicant_final_submit',
    v_open_expires_at,
    p_expires_at,
    v_now,
    v_provider,
    'applicant_handoff'
  );

  INSERT INTO public.takeover_action_log (takeover_id, action, detail, ts)
  VALUES (
    v_takeover_id, 'open',
    jsonb_build_object(
      'kind', 'official_applicant_final_submit',
      'runner_job_id', p_job_id,
      'provider', v_provider,
      'worker_id', v_worker_id,
      'expires_at', v_open_expires_at,
      'applicant_window_expires_at', p_expires_at
    ),
    v_now
  );

  UPDATE public.applications AS application
  SET submission_result = v_result,
      submission_result_status = 'needs_user_action',
      submission_result_updated_at = v_now,
      updated_at = v_now
  WHERE application.id = p_application_id;
  GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
  IF v_updated_rows <> 1 THEN
    RAISE EXCEPTION 'Application % disappeared during official handoff open', p_application_id
      USING ERRCODE = '55000';
  END IF;

  RETURN QUERY SELECT TRUE, v_takeover_id, p_application_id, v_open_expires_at;
END;
$$;

REVOKE ALL ON FUNCTION public.open_official_applicant_job_handoff(
  UUID, TEXT, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, JSONB
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.open_official_applicant_job_handoff(
  UUID, TEXT, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, JSONB
) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_official_applicant_job_handoff(
  p_takeover_id UUID,
  p_application_id UUID,
  p_applicant_id UUID
)
RETURNS TABLE (
  claimed BOOLEAN,
  takeover_id UUID,
  application_id UUID,
  live_view_url TEXT,
  expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session public.takeover_session%ROWTYPE;
  v_now TIMESTAMPTZ;
  v_updated_rows INTEGER;
  v_expires_at TIMESTAMPTZ;
BEGIN
  IF p_takeover_id IS NULL OR p_application_id IS NULL OR p_applicant_id IS NULL THEN
    RAISE EXCEPTION 'takeover, application, and applicant ids are required'
      USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.applications AS application
  WHERE application.id = p_application_id
    AND application.applicant_id = p_applicant_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT session.*
  INTO v_session
  FROM public.takeover_session AS session
  WHERE session.id = p_takeover_id
    AND session.application_id = p_application_id
    AND session.applicant_id = p_applicant_id
    AND session.handoff_kind = 'official_applicant_final_submit'
    AND session.job_id IS NOT NULL
    AND session.submission_queue_id IS NULL
    AND session.official_stage IN ('applicant_handoff', 'applicant_submitted')
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_now := pg_catalog.clock_timestamp();
  IF v_session.expires_at IS NULL OR v_session.expires_at <= v_now THEN
    RETURN;
  END IF;

  IF v_session.status = 'claimed' THEN
    IF v_session.claimed_by IS DISTINCT FROM p_applicant_id THEN
      RETURN;
    END IF;
    RETURN QUERY SELECT TRUE, v_session.id, p_application_id,
      v_session.vnc_url, v_session.expires_at;
    RETURN;
  END IF;
  IF v_session.status <> 'queued' OR v_session.vnc_url IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.takeover_session AS session
  SET status = 'claimed',
      claimed_by = p_applicant_id,
      claimed_at = v_now,
      -- 0245: opening extends an unopened handoff to the full applicant window.
      expires_at = GREATEST(
        session.expires_at,
        COALESCE(session.applicant_window_expires_at, session.expires_at)
      )
  WHERE session.id = p_takeover_id
    AND session.status = 'queued'
    AND session.expires_at > v_now
  RETURNING session.expires_at INTO v_expires_at;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Keep the applicant's countdown in the result in step with the claim.
  UPDATE public.applications AS application
  SET submission_result = application.submission_result
        || jsonb_build_object('handoffExpiresAt', v_expires_at, 'handoffOpenedAt', v_now),
      submission_result_updated_at = v_now,
      updated_at = v_now
  WHERE application.id = p_application_id
    AND application.submission_result ->> 'handoffId' = p_takeover_id::TEXT;

  INSERT INTO public.takeover_action_log (takeover_id, action, actor_user_id, detail, ts)
  VALUES (
    p_takeover_id, 'claim', p_applicant_id,
    jsonb_build_object('kind', 'official_applicant_final_submit'), v_now
  );

  RETURN QUERY SELECT TRUE, p_takeover_id, p_application_id,
    v_session.vnc_url, v_expires_at;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_official_applicant_job_handoff(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_official_applicant_job_handoff(UUID, UUID, UUID)
  TO service_role;
