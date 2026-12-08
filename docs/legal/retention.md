# PII retention schedule

> Counsel TODO: confirm jurisdictional minima/maxima where they conflict
> with these defaults. The Privacy Policy mirrors this table; keep them
> in lock-step.

**Last reviewed:** 2026-12-07.

## Defaults

| Data class | Storage location | Retention | Rationale |
|---|---|---|---|
| Passport scan / MRZ | `application_documents` rows + `submission-artifacts` Storage bucket | No later than 90 days after the application is finished; earlier on request (support@viza.it.com) | Published promise to applicants. |
| Applicant photo and other uploaded documents | `application_documents` + `submission-artifacts` Storage bucket | No later than 90 days after the application is finished | Same as passport. |
| Form answers | `visa_application_answers` | 36 months from `applications.updated_at` | Customers reapply within 1–3 years. After that the data is stale and we delete. |
| Submission artefacts (screenshots, run logs, captcha receipts) | `submission_artifacts` bucket + per-country `*_result_payload` JSONB | 90 days from submission completion | Short enough to keep the 90-day promise. |
| Runner walker captures (recon JSON + DOM HTML) | `submission-artifacts/recon/` | 90 days | These are diagnostic artefacts; rotate aggressively. |
| Inbound mail | `inbound_email` rows + R2 `viza-inbox-bodies` | 180 days (configurable; INBOX-007) | Long enough for appeal mail; short enough to bound mail-store growth. |
| Audit logs | `secret_access_log`, `pii_access_log`, `consent_event` | 24 months | Forensic window for a multi-quarter incident. |
| Payment metadata | `orders` (PAY-001+) | None collected while VIZA is free. If fees return: 7 years | Tax / accounting law (Singapore: 5y; we keep 7y as safety margin). |
| Account email + auth | Supabase `auth.users` + `applicant_profiles` | Lifetime of account; deleted on user deletion (LEGAL-004) | The account is the customer relationship; deletion request is the trigger. |

## Cron

We schedule purges via Supabase pg_cron. Each function is idempotent
and writes a row to `retention_purge_log` so we can prove the sweep
ran.

```sql
-- Daily 03:17 local — inbound mail (INBOX-007)
SELECT cron.schedule(
  'inbound-email-purge-180d',
  '17 3 * * *',
  $$ SELECT purge_old_inbound_email(180); $$
);

-- Daily 03:23 — visa_application_answers
SELECT cron.schedule(
  'answers-purge-1095d',
  '23 3 * * *',
  $$ SELECT purge_old_application_answers(1095); $$
);

-- Daily 03:31 — application_documents row + Storage object
SELECT cron.schedule(
  'docs-purge-90d',
  '31 3 * * *',
  $$ SELECT purge_old_application_documents(90); $$
);

-- Daily 03:37 — submission run artefacts + walker captures
SELECT cron.schedule(
  'artifacts-purge',
  '37 3 * * *',
  $$ SELECT purge_old_submission_artifacts(90); $$
);

-- Weekly Sun 04:11 — recon walker captures (90d)
SELECT cron.schedule(
  'recon-purge-90d',
  '11 4 * * 0',
  $$ SELECT purge_old_recon_artifacts(90); $$
);

-- Daily 03:43 — secret_access_log / pii_access_log / consent_event
SELECT cron.schedule(
  'audit-purge-730d',
  '43 3 * * *',
  $$ SELECT purge_old_audit_logs(730); $$
);
```

## Idempotency + audit

Every purge function is implemented as `DELETE … RETURNING id`,
written under a single transaction, and inserts one summary row to
`retention_purge_log(class, retention_days, rows_deleted, started_at,
finished_at, error)`. Running the function twice in a row deletes
nothing the second time — the cutoff timestamp moves forward but the
already-deleted rows are gone.

R2 objects are deleted lazily by a small worker (or cron job) that
reads `retention_purge_log` for `class IN ('inbound_email_r2',
'submission_artifacts_r2')` and issues `DELETE` against the
respective buckets for any keys whose corresponding row no longer
exists in the database.

## Document purge: 90 days after the application is finished (TRUST-RET-90)

Passport scans and every other uploaded document are deleted no later than 90
days after the application is finished. One rule covers every document type.

- Finished: `applications.status` is terminal (approved, rejected, refused,
  issued, completed, delivered, cancelled, withdrawn, expired, abandoned,
  archived). The 90 days count from the earliest terminal entry in
  `application_status_history`, or `applications.updated_at` when there is none.
- Not finished (draft, in progress, submitted): the 90 days count from last
  activity.
- Scope: `application_documents`, `supporting_doc_submission`, generated files
  referenced from `applications` and `submission_queue`, `face_match_audit`
  image paths and `universal_profile_documents` once every application of the
  applicant is due.

Job: pg_cron `viza_retention_purge` runs hourly at :20 and calls
`POST /jobs/retention-purge` on the agent backend (secret
`RETENTION_PURGE_SECRET`, `?dryRun=true` supported). It removes the Storage
objects first, then clears the database references, and writes
`class='document_retention_90d'` to `retention_purge_log`. Failures stay due and
are retried the next hour. The window is clamped to 90 days in SQL and code.
Source: `viza-be/agent-backend/drizzle/0245_document_retention_90_days.sql` and
`src/jobs/retention-purge.ts`. The old `purge_post_delivery_documents` is now a
read-only count.

## Customer-initiated deletion

Customer-initiated deletion (LEGAL-004) bypasses the retention
schedule and erases the account-scoped PII immediately, subject to
the 7-day soft-delete grace window.

## Changes

Material changes to this table imply a Privacy Policy update. Every
change should be paired with a counsel review note in the commit
body.
