-- Make application_events and consent_events idempotency keys usable by
-- upserts.
--
-- 0014 created both unique indexes as partial (WHERE idempotency_key IS NOT
-- NULL). Postgres cannot use a partial index for a plain
-- ON CONFLICT (idempotency_key), so every supabase-js
-- upsert(..., { onConflict: "idempotency_key" }) on these tables failed with
-- "there is no unique or exclusion constraint matching the ON CONFLICT
-- specification". That blocked the form assistant's warning confirmation
-- (保留这些答案并继续 -> 500; no acknowledgement was ever saved), and silently
-- dropped official-status refresh and official-fee events.
--
-- A plain unique index still allows any number of NULL keys, so only the
-- ON CONFLICT target changes. This also matches the Drizzle schema, which
-- already declares both as plain unique indexes. Idempotent.

BEGIN;

DROP INDEX IF EXISTS public.application_events_idempotency_key_idx;
CREATE UNIQUE INDEX IF NOT EXISTS application_events_idempotency_key_idx
  ON public.application_events (idempotency_key);

DROP INDEX IF EXISTS public.consent_events_idempotency_key_idx;
CREATE UNIQUE INDEX IF NOT EXISTS consent_events_idempotency_key_idx
  ON public.consent_events (idempotency_key);

COMMIT;
