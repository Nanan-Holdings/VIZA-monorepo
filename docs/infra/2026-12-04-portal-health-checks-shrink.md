# One-off shrink of `portal_health_checks` (2026-12-04)

## Why
On 2026-12-04 the production project used up its Disk IO budget and Postgres
restarted. The database (305 MB) no longer fit in the Micro instance's memory.
276 MB of it was raw `portal_health_checks` rows (since 2026-08-18) and their
indexes, which nothing reads: the status page uses `portal_health_check_daily`.

Migration `0242_portal_health_checks_retention.sql` adds a nightly purge, but a
purge only marks rows dead; the files keep their size. This one-off step frees
the space at once by keeping the last 14 days and truncating the rest.

## When
Run it after migration 0242, once the dashboard no longer shows the Disk IO
budget banner, at a quiet time. The rewrite is about 40 MB.

## 1. Snapshot the rollup (keep the result)

```sql
SELECT COUNT(*) AS rows, SUM(checks) AS checks FROM public.portal_health_check_daily;
```

## 2. Shrink (one transaction)

```sql
BEGIN;
LOCK TABLE public.portal_health_checks IN ACCESS EXCLUSIVE MODE;

CREATE TEMP TABLE keep_checks ON COMMIT DROP AS
SELECT * FROM public.portal_health_checks
WHERE checked_at >= NOW() - INTERVAL '14 days';

-- The rollup trigger counts inserts; re-inserting kept rows must not count them twice.
ALTER TABLE public.portal_health_checks DISABLE TRIGGER portal_health_checks_rollup_daily;
TRUNCATE public.portal_health_checks;
INSERT INTO public.portal_health_checks SELECT * FROM keep_checks;
ALTER TABLE public.portal_health_checks ENABLE TRIGGER portal_health_checks_rollup_daily;

COMMIT;
```

Probe inserts wait on the lock for a few seconds and then continue. `TRUNCATE`
keeps the table's grants, RLS, indexes and trigger.

## 3. Verify

```sql
SELECT COUNT(*) AS rows, SUM(checks) AS checks FROM public.portal_health_check_daily; -- same as step 1 (plus any new probes)
SELECT pg_size_pretty(pg_total_relation_size('public.portal_health_checks')) AS table_size,
       pg_size_pretty(pg_database_size(current_database())) AS db_size;
SELECT tgenabled FROM pg_trigger WHERE tgname = 'portal_health_checks_rollup_daily'; -- 'O' = enabled
SELECT MAX(checked_at) FROM public.portal_health_checks; -- keeps moving
```
