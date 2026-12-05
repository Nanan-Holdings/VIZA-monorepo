-- Official applicant final-submit handoff for shared runner-pool jobs.
--
-- Product policy (2026-11): VIZA never clicks an official final submit or
-- pays a government fee. 0209/0210 implement the applicant handoff for legacy
-- submission_queue runners. This migration adds the same handoff for runners
-- on the shared runner_job pool, starting with Taiwan (country 'taiwan', flow
-- 'tw_entry_permit'): the runner fills the official form inside a keepAlive
-- Browserbase session, stops with the official final CAPTCHA empty, and opens
-- the handoff while it still owns its live runner_job lease. The applicant
-- types the CAPTCHA and clicks the official submit themselves.
--
-- Differences from 0209, kept deliberately small:
--   * The handoff row is owned by takeover_session.job_id (0209 rows use
--     submission_queue_id; takeover_session_owner_check allows exactly one).
--   * Opening never mutates runner_job, so the 0149 runner_job lifecycle
--     capability triggers are not involved. The pool completes the job
--     normally afterwards and its machine is released.
--   * A finished job cannot be re-leased, so the watcher leases the
--     takeover_session row itself (watch_locked_by / watch_locked_until), and
--     the handoff stage lives on the row (official_stage) instead of a queue
--     status.
--   * Regeneration enqueues a fresh runner_job with the previous job's
--     metadata (it carries the applicant's audited official-terms consent).
--
-- No 0209/0210 function is replaced, so legacy queue handoffs are unchanged.
-- Every RPC here is service_role only. The owning-applicant checks match
-- 0209: claims return the live-view URL only to the exact applicant, and a
-- submitted outcome requires official receipt evidence plus that applicant's
-- own claim. The old Taiwan-only runner_job handoff RPCs from 0149
-- (open/claim/settle_tw_applicant_handoff) are left untouched and unused.

ALTER TABLE public.takeover_session
  ADD COLUMN IF NOT EXISTS official_provider TEXT,
  ADD COLUMN IF NOT EXISTS official_stage TEXT,
  ADD COLUMN IF NOT EXISTS watch_locked_by TEXT,
  ADD COLUMN IF NOT EXISTS watch_locked_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS watch_checked_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'takeover_session_official_stage_check'
      AND conrelid = 'public.takeover_session'::regclass
  ) THEN
    ALTER TABLE public.takeover_session
      ADD CONSTRAINT takeover_session_official_stage_check
      CHECK (official_stage IS NULL OR official_stage IN ('applicant_handoff', 'applicant_submitted'));
  END IF;
END;
$$;

COMMENT ON COLUMN public.takeover_session.official_provider IS
  'Runner-pool official handoffs (0213): allowlisted provider for the watcher inspector, e.g. taiwan_entry_permit_live.';
COMMENT ON COLUMN public.takeover_session.official_stage IS
  'Runner-pool official handoffs (0213): applicant_handoff until official receipt evidence, then applicant_submitted.';
COMMENT ON COLUMN public.takeover_session.watch_locked_by IS
  'Runner-pool official handoffs (0213): worker holding the short read-only watch lease.';

CREATE INDEX IF NOT EXISTS takeover_session_official_job_watch_idx
  ON public.takeover_session (watch_checked_at NULLS FIRST, id)
  WHERE handoff_kind = 'official_applicant_final_submit'
    AND job_id IS NOT NULL
    AND status IN ('queued', 'claimed');

-- Provider allowlist for runner-pool handoffs. Add a flow only after its
-- runner stops before the official final submit.
CREATE OR REPLACE FUNCTION public.official_handoff_job_provider(p_country TEXT, p_flow_key TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_country = 'taiwan' AND p_flow_key = 'tw_entry_permit' THEN 'taiwan_entry_permit_live'
    ELSE NULL
  END;
$$;

REVOKE ALL ON FUNCTION public.official_handoff_job_provider(TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.official_handoff_job_provider(TEXT, TEXT)
  TO service_role;

-- Open: called by the exact worker that owns a live runner_job lease. Creates
-- one queued handoff and writes the applicant-visible result. The runner_job
-- row is only locked, never changed.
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
  v_result := p_stopped_result || jsonb_build_object(
    'handoffId', v_takeover_id,
    'handoffExpiresAt', p_expires_at
  );

  INSERT INTO public.takeover_session (
    id, job_id, submission_queue_id, application_id, applicant_id, status, reason,
    remote_debug_url, vnc_url, handoff_kind, expires_at, created_at,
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
      'expires_at', p_expires_at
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

  RETURN QUERY SELECT TRUE, v_takeover_id, p_application_id, p_expires_at;
END;
$$;

REVOKE ALL ON FUNCTION public.open_official_applicant_job_handoff(
  UUID, TEXT, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, JSONB
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.open_official_applicant_job_handoff(
  UUID, TEXT, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, JSONB
) TO service_role;

-- Claim: called by the authenticated application API for the exact owning
-- applicant. Same contract as claim_official_applicant_handoff (0209).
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
      claimed_at = v_now
  WHERE session.id = p_takeover_id
    AND session.status = 'queued'
    AND session.expires_at > v_now;
  GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
  IF v_updated_rows <> 1 THEN
    RETURN;
  END IF;

  INSERT INTO public.takeover_action_log (takeover_id, action, actor_user_id, detail, ts)
  VALUES (
    p_takeover_id, 'claim', p_applicant_id,
    jsonb_build_object('kind', 'official_applicant_final_submit'), v_now
  );

  RETURN QUERY SELECT TRUE, p_takeover_id, p_application_id,
    v_session.vnc_url, v_session.expires_at;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_official_applicant_job_handoff(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_official_applicant_job_handoff(UUID, UUID, UUID)
  TO service_role;

-- Watch lease: a worker briefly leases runner-pool handoff rows that are due
-- for a receipt check. The lease never changes the handoff status;
-- settle_official_applicant_job_handoff releases it. Columns match
-- lease_official_applicant_handoff_watch plus runner_job_id; queue_status
-- carries the row's official_stage.
CREATE OR REPLACE FUNCTION public.lease_official_applicant_job_handoff_watch(
  p_worker_id TEXT,
  p_limit INTEGER DEFAULT 1,
  p_lease_seconds INTEGER DEFAULT 180,
  p_min_recheck_seconds INTEGER DEFAULT 60
)
RETURNS TABLE (
  takeover_id UUID,
  submission_queue_id UUID,
  runner_job_id UUID,
  application_id UUID,
  applicant_id UUID,
  provider TEXT,
  browserbase_session_ref TEXT,
  handoff_status TEXT,
  queue_status TEXT,
  expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_worker_id TEXT := BTRIM(COALESCE(p_worker_id, ''));
BEGIN
  IF v_worker_id = '' OR length(v_worker_id) > 200 THEN
    RAISE EXCEPTION 'worker id is required and must be at most 200 characters'
      USING ERRCODE = '22023';
  END IF;
  IF p_lease_seconds IS NULL OR p_lease_seconds < 30 OR p_lease_seconds > 600 THEN
    RAISE EXCEPTION 'watch lease must be between 30 and 600 seconds'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH candidates AS (
    SELECT candidate.id AS session_id
    FROM public.takeover_session AS candidate
    WHERE candidate.handoff_kind = 'official_applicant_final_submit'
      AND candidate.job_id IS NOT NULL
      AND candidate.submission_queue_id IS NULL
      AND candidate.status IN ('queued', 'claimed')
      AND candidate.official_provider IS NOT NULL
      AND (
        candidate.official_stage = 'applicant_handoff'
        OR (candidate.official_stage = 'applicant_submitted' AND candidate.status = 'claimed')
      )
      AND (candidate.watch_locked_until IS NULL OR candidate.watch_locked_until < pg_catalog.clock_timestamp())
      AND (
        candidate.watch_checked_at IS NULL
        OR candidate.watch_checked_at < pg_catalog.clock_timestamp()
          - MAKE_INTERVAL(secs => GREATEST(COALESCE(p_min_recheck_seconds, 60), 15))
        OR candidate.expires_at <= pg_catalog.clock_timestamp()
      )
    ORDER BY candidate.watch_checked_at NULLS FIRST, candidate.id
    LIMIT GREATEST(LEAST(COALESCE(p_limit, 1), 10), 1)
    FOR UPDATE OF candidate SKIP LOCKED
  ),
  leased AS (
    UPDATE public.takeover_session AS session
    SET watch_locked_by = v_worker_id,
        watch_checked_at = pg_catalog.clock_timestamp(),
        watch_locked_until = pg_catalog.clock_timestamp() + MAKE_INTERVAL(secs => p_lease_seconds)
    FROM candidates
    WHERE session.id = candidates.session_id
    RETURNING session.id, session.job_id, session.application_id, session.applicant_id,
      session.official_provider, session.remote_debug_url, session.status,
      session.official_stage, session.expires_at
  )
  SELECT leased.id, NULL::UUID, leased.job_id, leased.application_id, leased.applicant_id,
    leased.official_provider, leased.remote_debug_url, leased.status,
    leased.official_stage, leased.expires_at
  FROM leased;
END;
$$;

REVOKE ALL ON FUNCTION public.lease_official_applicant_job_handoff_watch(TEXT, INTEGER, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lease_official_applicant_job_handoff_watch(TEXT, INTEGER, INTEGER, INTEGER)
  TO service_role;

-- Settle: called by the worker holding the watch lease. Same outcomes and
-- evidence rules as settle_official_applicant_handoff (0209 + 0210):
--   pending   -> nothing new observed; release the watch lease only.
--   submitted -> official evidence that the applicant submitted; the
--                application is submitted and the session stays open until
--                it is closed (payment pending) or expires.
--   closed    -> close a submitted handoff, optionally refreshing the result.
--   abandoned -> unsubmitted handoff expired; applicant may regenerate.
--   lost      -> official portal logged the session out before expiry.
CREATE OR REPLACE FUNCTION public.settle_official_applicant_job_handoff(
  p_takeover_id UUID,
  p_worker_id TEXT,
  p_outcome TEXT,
  p_submission_result JSONB DEFAULT NULL
)
RETURNS TABLE (
  settled BOOLEAN,
  application_id UUID,
  handoff_status TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_application public.applications%ROWTYPE;
  v_session public.takeover_session%ROWTYPE;
  v_worker_id TEXT := BTRIM(COALESCE(p_worker_id, ''));
  v_outcome TEXT := p_outcome;
  v_now TIMESTAMPTZ;
  v_receipt JSONB;
  v_reference TEXT;
  v_lost BOOLEAN := FALSE;
BEGIN
  IF p_takeover_id IS NULL THEN
    RAISE EXCEPTION 'takeover id is required' USING ERRCODE = '22023';
  END IF;
  IF v_worker_id = '' OR length(v_worker_id) > 200 THEN
    RAISE EXCEPTION 'worker id is required and must be at most 200 characters'
      USING ERRCODE = '22023';
  END IF;
  IF v_outcome IS NULL OR v_outcome NOT IN ('pending', 'submitted', 'closed', 'abandoned', 'lost') THEN
    RAISE EXCEPTION 'outcome must be pending, submitted, closed, abandoned, or lost'
      USING ERRCODE = '22023';
  END IF;
  IF v_outcome IN ('pending', 'abandoned', 'lost') AND p_submission_result IS NOT NULL THEN
    RAISE EXCEPTION 'only submitted or closed outcomes may write a submission result'
      USING ERRCODE = '22023';
  END IF;

  SELECT application.*
  INTO v_application
  FROM public.applications AS application
  JOIN public.takeover_session AS owner_session ON owner_session.application_id = application.id
  WHERE owner_session.id = p_takeover_id
    AND owner_session.job_id IS NOT NULL
    AND owner_session.submission_queue_id IS NULL
  FOR UPDATE OF application;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT session.*
  INTO v_session
  FROM public.takeover_session AS session
  WHERE session.id = p_takeover_id
    AND session.application_id = v_application.id
    AND session.applicant_id = v_application.applicant_id
    AND session.handoff_kind = 'official_applicant_final_submit'
    AND session.job_id IS NOT NULL
    AND session.submission_queue_id IS NULL
    AND session.status IN ('queued', 'claimed')
    AND session.watch_locked_by = v_worker_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_now := pg_catalog.clock_timestamp();
  IF v_session.watch_locked_until IS NULL OR v_session.watch_locked_until <= v_now THEN
    RETURN;
  END IF;
  IF v_session.official_stage NOT IN ('applicant_handoff', 'applicant_submitted') THEN
    RETURN;
  END IF;

  IF v_outcome = 'lost' THEN
    v_outcome := CASE
      WHEN v_session.official_stage = 'applicant_submitted' THEN 'closed'
      ELSE 'abandoned'
    END;
    v_lost := TRUE;
  END IF;
  IF (v_outcome IN ('submitted', 'abandoned') AND v_session.official_stage <> 'applicant_handoff')
    OR (v_outcome = 'closed' AND v_session.official_stage <> 'applicant_submitted')
  THEN
    RETURN;
  END IF;

  IF v_outcome = 'pending' THEN
    UPDATE public.takeover_session AS session
    SET watch_locked_by = NULL,
        watch_locked_until = NULL
    WHERE session.id = p_takeover_id
      AND session.watch_locked_by = v_worker_id;
    RETURN QUERY SELECT TRUE, v_application.id, v_session.status;
    RETURN;
  END IF;

  IF v_outcome IN ('submitted', 'closed') AND p_submission_result IS NOT NULL THEN
    IF pg_catalog.jsonb_typeof(p_submission_result) <> 'object'
      OR pg_catalog.pg_column_size(p_submission_result) > 524288
      OR p_submission_result ->> 'status' IS DISTINCT FROM 'submitted'
    THEN
      RAISE EXCEPTION 'submitted outcome requires a bounded submitted result'
        USING ERRCODE = '22023';
    END IF;
    v_receipt := p_submission_result -> 'officialReceipt';
    v_reference := BTRIM(COALESCE(v_receipt ->> 'reference', ''));
    IF pg_catalog.jsonb_typeof(v_receipt) IS DISTINCT FROM 'object'
      OR v_receipt ->> 'source' IS DISTINCT FROM 'official_portal_after_applicant_submit'
      OR length(v_reference) < 4
      OR length(v_reference) > 128
      OR NULLIF(BTRIM(v_receipt ->> 'portalUrl'), '') IS NULL
      OR length(v_receipt ->> 'portalUrl') > 4096
      OR v_receipt ->> 'portalUrl' !~* '^https://'
      OR NULLIF(BTRIM(v_receipt ->> 'capturedAt'), '') IS NULL
      OR length(v_receipt ->> 'capturedAt') > 100
    THEN
      RAISE EXCEPTION 'submitted outcome requires official receipt evidence'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_outcome = 'submitted' THEN
    -- Only the applicant can have submitted: the handoff must have been
    -- claimed by the owning applicant.
    IF v_session.status <> 'claimed'
      OR v_session.claimed_by IS DISTINCT FROM v_application.applicant_id
    THEN
      RETURN;
    END IF;
    IF p_submission_result IS NULL THEN
      RAISE EXCEPTION 'submitted outcome requires a submission result'
        USING ERRCODE = '22023';
    END IF;

    UPDATE public.applications AS application
    SET status = 'submitted',
        submitted_at = COALESCE(application.submitted_at, v_now),
        submission_result = p_submission_result,
        submission_result_status = 'completed',
        submission_result_updated_at = v_now,
        updated_at = v_now
    WHERE application.id = v_application.id;

    INSERT INTO public.takeover_action_log (takeover_id, action, actor_user_id, detail, ts)
    VALUES (
      p_takeover_id, 'complete', v_application.applicant_id,
      jsonb_build_object('kind', 'official_applicant_final_submit', 'officialReceiptCaptured', TRUE),
      v_now
    );

    -- The session stays claimed so the applicant can return if the official
    -- site still needs them (for example to pay) until it closes.
    UPDATE public.takeover_session AS session
    SET official_stage = 'applicant_submitted',
        watch_locked_by = NULL,
        watch_locked_until = NULL
    WHERE session.id = p_takeover_id
      AND session.watch_locked_by = v_worker_id;

    RETURN QUERY SELECT TRUE, v_application.id, 'submitted'::TEXT;
    RETURN;
  END IF;

  IF v_outcome = 'closed' THEN
    IF p_submission_result IS NOT NULL THEN
      UPDATE public.applications AS application
      SET submission_result = p_submission_result,
          submission_result_updated_at = v_now,
          updated_at = v_now
      WHERE application.id = v_application.id;
    END IF;

    UPDATE public.takeover_session AS session
    SET status = 'completed',
        closed_at = v_now,
        operator_notes = NULL,
        watch_locked_by = NULL,
        watch_locked_until = NULL
    WHERE session.id = p_takeover_id
      AND session.status IN ('queued', 'claimed');

    INSERT INTO public.takeover_action_log (takeover_id, action, actor_user_id, detail, ts)
    VALUES (
      p_takeover_id, 'close', v_application.applicant_id,
      jsonb_build_object('kind', 'official_applicant_final_submit', 'resultRefreshed', p_submission_result IS NOT NULL),
      v_now
    );

    RETURN QUERY SELECT TRUE, v_application.id, 'completed'::TEXT;
    RETURN;
  END IF;

  -- abandoned (expired), or lost (official portal logged out early)
  IF NOT v_lost AND (v_session.expires_at IS NULL OR v_session.expires_at > v_now) THEN
    RETURN;
  END IF;

  UPDATE public.takeover_session AS session
  SET status = 'abandoned',
      closed_at = v_now,
      watch_locked_by = NULL,
      watch_locked_until = NULL,
      operator_notes = CASE WHEN v_lost
        THEN 'official_portal_session_lost_before_receipt'
        ELSE 'applicant_handoff_expired_before_official_receipt' END
  WHERE session.id = p_takeover_id
    AND session.status IN ('queued', 'claimed');

  INSERT INTO public.takeover_action_log (takeover_id, action, actor_user_id, detail, ts)
  VALUES (
    p_takeover_id, 'abandon', v_application.applicant_id,
    jsonb_build_object(
      'kind', 'official_applicant_final_submit',
      'reason', CASE WHEN v_lost THEN 'official_portal_session_lost' ELSE 'expired_before_official_receipt' END
    ),
    v_now
  );

  UPDATE public.applications AS application
  SET submission_result = COALESCE(application.submission_result, '{}'::jsonb)
        || jsonb_build_object('handoffExpired', TRUE, 'handoffExpiredAt', v_now, 'officialSessionLost', v_lost),
      submission_result_status = 'needs_user_action',
      submission_result_updated_at = v_now,
      updated_at = v_now
  WHERE application.id = v_application.id;

  RETURN QUERY SELECT TRUE, v_application.id, 'abandoned'::TEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.settle_official_applicant_job_handoff(UUID, TEXT, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_official_applicant_job_handoff(UUID, TEXT, TEXT, JSONB)
  TO service_role;

-- Regenerate: called by the authenticated application API for the owning
-- applicant after a runner-pool handoff expired or was lost. Enqueues one
-- fresh runner_job for the same flow with the previous job's metadata (it
-- carries the applicant's audited official-terms consent). Same cap as 0209:
-- at most three official handoffs per application in any rolling 24 hours.
CREATE OR REPLACE FUNCTION public.request_official_applicant_job_handoff_regeneration(
  p_application_id UUID,
  p_applicant_id UUID
)
RETURNS TABLE (
  requested BOOLEAN,
  runner_job_id UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_application public.applications%ROWTYPE;
  v_session public.takeover_session%ROWTYPE;
  v_job public.runner_job%ROWTYPE;
  v_enqueued RECORD;
  v_now TIMESTAMPTZ;
BEGIN
  IF p_application_id IS NULL OR p_applicant_id IS NULL THEN
    RAISE EXCEPTION 'application and applicant ids are required'
      USING ERRCODE = '22023';
  END IF;

  SELECT application.*
  INTO v_application
  FROM public.applications AS application
  WHERE application.id = p_application_id
    AND application.applicant_id = p_applicant_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF v_application.submission_result ->> 'status' = 'submitted' THEN
    RETURN;
  END IF;

  -- No active official handoff of any owner may exist.
  PERFORM 1
  FROM public.takeover_session AS active_session
  WHERE active_session.application_id = p_application_id
    AND active_session.handoff_kind = 'official_applicant_final_submit'
    AND active_session.status IN ('queued', 'claimed');
  IF FOUND THEN
    RETURN;
  END IF;

  SELECT session.*
  INTO v_session
  FROM public.takeover_session AS session
  WHERE session.application_id = p_application_id
    AND session.applicant_id = p_applicant_id
    AND session.handoff_kind = 'official_applicant_final_submit'
    AND session.job_id IS NOT NULL
    AND session.submission_queue_id IS NULL
  ORDER BY session.created_at DESC, session.id DESC
  LIMIT 1;
  IF NOT FOUND
    OR v_session.status <> 'abandoned'
    OR v_session.operator_notes IS NOT DISTINCT FROM 'cancelled_by_applicant'
  THEN
    RETURN;
  END IF;

  v_now := pg_catalog.clock_timestamp();
  IF (
    SELECT COUNT(*)
    FROM public.takeover_session AS recent
    WHERE recent.application_id = p_application_id
      AND recent.handoff_kind = 'official_applicant_final_submit'
      AND recent.created_at > v_now - INTERVAL '24 hours'
  ) >= 3 THEN
    RETURN;
  END IF;

  SELECT job.*
  INTO v_job
  FROM public.runner_job AS job
  WHERE job.id = v_session.job_id
    AND job.application_id = p_application_id;
  IF NOT FOUND OR public.official_handoff_job_provider(v_job.country, v_job.flow_key) IS NULL THEN
    RETURN;
  END IF;

  SELECT enqueued.*
  INTO v_enqueued
  FROM public.enqueue_runner_pool_job(
    p_application_id,
    v_job.country,
    v_job.flow_key,
    NULL,
    1,
    'official-handoff-regeneration:' || v_session.id::TEXT,
    COALESCE(v_job.metadata, '{}'::JSONB)
      || jsonb_build_object('regeneratedFromTakeoverId', v_session.id)
  ) AS enqueued;
  IF v_enqueued.runner_job_id IS NULL OR v_enqueued.blocked_by_legacy THEN
    RETURN;
  END IF;

  UPDATE public.applications AS application
  SET submission_result_status = 'processing',
      submission_result_updated_at = v_now,
      updated_at = v_now
  WHERE application.id = p_application_id;

  RETURN QUERY SELECT TRUE, v_enqueued.runner_job_id;
END;
$$;

REVOKE ALL ON FUNCTION public.request_official_applicant_job_handoff_regeneration(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_official_applicant_job_handoff_regeneration(UUID, UUID)
  TO service_role;

-- Cancel: called by the authenticated application API for the owning
-- applicant. Closes every open runner-pool handoff for the application.
-- Nothing is ever submitted or paid on the applicant's behalf, so cancelling
-- is always safe. Returns no row when there is no open runner-pool handoff.
CREATE OR REPLACE FUNCTION public.cancel_official_applicant_job_handoff(
  p_application_id UUID,
  p_applicant_id UUID
)
RETURNS TABLE (
  outcome TEXT,
  takeover_id UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session public.takeover_session%ROWTYPE;
  v_now TIMESTAMPTZ;
  v_last UUID;
BEGIN
  IF p_application_id IS NULL OR p_applicant_id IS NULL THEN
    RAISE EXCEPTION 'application and applicant ids are required'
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

  v_now := pg_catalog.clock_timestamp();
  FOR v_session IN
    SELECT session.*
    FROM public.takeover_session AS session
    WHERE session.application_id = p_application_id
      AND session.applicant_id = p_applicant_id
      AND session.handoff_kind = 'official_applicant_final_submit'
      AND session.job_id IS NOT NULL
      AND session.submission_queue_id IS NULL
      AND session.status IN ('queued', 'claimed')
      AND session.official_stage = 'applicant_handoff'
    ORDER BY session.id
    FOR UPDATE
  LOOP
    UPDATE public.takeover_session AS session
    SET status = 'abandoned',
        operator_notes = 'cancelled_by_applicant',
        closed_at = v_now,
        watch_locked_by = NULL,
        watch_locked_until = NULL
    WHERE session.id = v_session.id;
    INSERT INTO public.takeover_action_log (takeover_id, action, actor_user_id, detail, ts)
    VALUES (
      v_session.id, 'abandon', p_applicant_id,
      jsonb_build_object('kind', 'official_applicant_final_submit', 'reason', 'cancelled_by_applicant'),
      v_now
    );
    v_last := v_session.id;
  END LOOP;

  IF v_last IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.applications AS application
  SET submission_result = COALESCE(application.submission_result, '{}'::jsonb)
        || jsonb_build_object('cancelledByApplicant', TRUE, 'cancelledAt', v_now),
      submission_result_status = 'cancelled',
      submission_result_updated_at = v_now,
      updated_at = v_now
  WHERE application.id = p_application_id;

  RETURN QUERY SELECT 'cancelled'::TEXT, v_last;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_official_applicant_job_handoff(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_official_applicant_job_handoff(UUID, UUID)
  TO service_role;
