# Application API Agent Guide

Scope: this file applies to `viza-fe/internal-website/app/api/applications/**`.

Current product policy (2026-09-15): application checkout and official-fee
routes are retired. The `submission-checkout` and `official-fee/**` routes
return HTTP 410 with `code: "payment_removed"` before authentication,
database access, card handoff, queue enqueue, or provider calls.

## Purpose

Application API routes expose same-origin helpers for application-specific
downloads, translation review, and customer-facing artifacts. They sit between
browser components and backend services so client pages do not call service
ports directly.

## Guardrails

- Verify the signed-in applicant owns the application before proxying or
  returning application data.
- Use `createAdminClient()` only after route-level authorization.
- Prefer graceful JSON fallbacks for optional services such as translation so
  review pages remain usable when the agent backend is offline.
- Keep official submission automation out of these routes. Status routes may
  read queue/application state, but runner execution remains in
  `viza-be/submission-service`.
- Vietnam/Indonesia official-fee payment enqueue must call the service-role
  `enqueue_official_fee_submission` RPC. It serializes by application, reuses
  claimed work, supersedes only same-application stale work, and prevents
  duplicate active browser jobs.
- Vietnam cloud card handoff must wait for the explicitly started legacy
  worker's `/ready` endpoint before posting the short-lived in-memory card
  session. A Fly start request is not evidence that the HTTP service is ready;
  never enqueue a payment job unless the card-session handoff succeeded.
- Generic retry enqueue must call the service-role `enqueue_submission_retry`
  RPC so supersede-and-insert is atomic. Never reintroduce separate update and
  insert calls; concurrent retries for one application must reuse one job.
- Korea C-3-9 routes may render the filled Annex-17 fallback PDF, proxy official
  e-Form/KVAC actions to gated `viza-be/submission-service` runners, expose
  redacted evidence artifacts, and record appointment state in existing
  `appointment_*` tables. They must not fake official e-Form PDF or booking
  success without runner-captured official evidence.

## Related Files

- `viza-fe/internal-website/app/api/applications/[id]/retry-submission/route.ts`
- `viza-fe/internal-website/app/api/applications/[id]/submission-access/route.ts`
  is retired with the rest of submission payment gating; the owning lifecycle
  boundary decides access without collecting payment.
- `viza-fe/internal-website/app/api/applications/[id]/submission-checkout/route.ts`
  is a retired compatibility route and returns HTTP 410 before creating an
  order, redirecting to a provider, or reading payment state.
- `viza-fe/internal-website/app/api/applications/[id]/official-handoff/route.ts`
  (POST) claims a generic official applicant handoff through
  `claim_official_applicant_handoff` using `submission_result.handoffId`, the
  exact application, and the signed-in applicant. It returns only an allowlisted
  Browserbase live-view URL with `no-store`. `official-handoff/regenerate`
  calls `request_official_applicant_handoff_regeneration`; both rely on the RPC
  for expiry, ownership, and the 24-hour cap. `official-handoff/cancel` calls
  `cancel_official_applicant_submission` for the signed-in applicant (never
  under impersonation). VIZA never submits or pays. Supported: Indonesia C1/B1 and Vietnam e-Visa; a
  Vietnam submitted result keeps status `submitted_pending_email` with
  `submittedBy: applicant_on_official_portal` and stays claimable for payment.
  When the stored result has
  `handoffOwner: "runner_job"` (runner-pool flows such as Taiwan, migration
  0243), `official-handoff/owner.ts` routes all three to the `_job_` RPCs
  (`claim_official_applicant_job_handoff`,
  `request_official_applicant_job_handoff_regeneration`,
  `cancel_official_applicant_job_handoff`); a successful claim wakes the
  official-handoff watcher worker (`indonesia` target) via `after()`, and a
  regeneration wakes the runner pool for the new job.
- `viza-fe/internal-website/app/api/applications/[id]/taiwan-handoff/route.ts`
  claims the authoritative Taiwan handoff through
  `claim_tw_applicant_handoff` with the exact application, applicant, and
  takeover ID returned in `submission_result.handoffId`. It must not query a
  latest takeover session or write an audit row; strict zero-row, identity,
  expiry, and URL-allowlist coverage lives in the adjacent `route.test.ts`.
- `viza-fe/internal-website/app/api/applications/[id]/cancel-submission/route.ts`
  resolves exact shared-runner flow/country tuples before using the atomic
  cancellation RPC, while unmapped arrival-card flows remain on legacy queue.
- `viza-fe/internal-website/app/api/applications/[id]/official-fee/**`
  exposes only retired 410 route handlers; the former auth, managed-payment,
  cloud-worker handoff, status-loader, and focused payment tests were removed
  with the payment flow.
- `viza-fe/internal-website/app/api/applications/[id]/official-status/refresh/route.ts`
- `viza-fe/internal-website/app/api/applications/[id]/artifact-url/route.ts`
- `viza-fe/internal-website/app/api/applications/[id]/ds160-proof/route.ts`
- `viza-fe/internal-website/app/api/applications/[id]/submission-artifact/route.ts`
  delegates to its adjacent `route-handler.ts`; artifact reference matching
  remains reusable by focused tests without widening the route module exports.
  authorizes both legacy application-id paths and exact artifact paths recorded
  in the owned application's trusted submission result, including shared-runner
  `jobs/<job-id>/**` QR paths.
- `viza-fe/internal-website/app/api/applications/[id]/submission-artifact/route.test.ts`
  guards shared-runner artifact access without allowing unrelated job paths or
  strings found only in runner logs.
- `viza-fe/internal-website/app/api/applications/[id]/arrival-card-new-application/route.ts`
- `viza-fe/internal-website/app/api/applications/[id]/jp-vjw-portal-credentials/route.ts`
  is a POST-only, owner-session proxy for an explicit Visit Japan Web account
  reveal. It must forward a bearer token to the agent backend, return no-store
  responses, and never place credentials in URLs, logs, or status projections.
- `viza-fe/internal-website/app/api/applications/[id]/new-application/route.ts`
  starts the next U.S. DS-160 VIZA flow from an owner-authorized application
  with an authoritative official submitted result and returns the explicit
  form URL. Its implementation/test helpers live in the adjacent
  `route-handler.ts`; it copies saved answers into a new or owner-scoped empty
  draft, reuses a non-empty draft without overwriting it, and handles the
  ongoing-draft unique-constraint race. It must not enqueue official
  submission work. Real-draft reuse excludes `VIZA_PLACEHOLDER_DRY_RUN`, matching
  the ongoing-draft index; never remove a QA marker to make a live retry pass.
  An explicit JSON body of `{ "intent": "restart_unsigned" }` is the only
  supported path for a same-owner DS-160 blocked/failed terminal source whose
  official submission has not succeeded. It fails closed when active queue/job
  work or a `ds160_final_submission_attempts` fence exists, then creates or
  reuses the owner draft, copies only applicant answers and
  `application_documents` references, and never copies CEAC identifiers,
  recovery metadata, or secrets. Both paths return `{ applicationId, href }`;
  copied drafts use HTTP 201 and non-empty owner drafts use HTTP 200.
  Vietnam e-Visa (`vietnam.ts`) can start again at any time, not only after
  a submitted result: it refuses while a VIZA run is queued or running,
  cancels an open official handoff through `cancel_official_applicant_submission`,
  requires `{ "confirmOfficialDuplicate": true }` once the old attempt reached
  the official site (registration code / official status), archives the old
  row with the 0211 `superseded_*` columns before inserting the draft (the
  one-ongoing-application index would reject it otherwise), copies answers
  and document references, and restores the old row if any later step fails.
  Errors carry a `code` (`submission_in_progress`, `official_submission_exists`,
  `source_changed`, `no_answers`, `cancel_unavailable`, `copy_failed`).
- `viza-fe/internal-website/app/api/applications/[id]/sgac-new-application/route.ts`
- `viza-fe/internal-website/app/api/applications/[id]/submission-status/route.ts`
  returns a retryable `503` response when its database dependency times out so
  the client can keep polling without losing the durable submission state. Its
  status derivation helpers live in the adjacent `route-handler.ts` module so
  the Next route exports only HTTP methods/configuration.
  A persisted `submitted` result is terminal success. Exclude proof providers
  and `ds160_proof_*` statuses in the database query before limiting queue
  history, so later email/download jobs cannot hide the submission result.
  The 8-second request deadline and client disconnect share one abort signal
  across Auth, database fetches and retries. Stop between read stages after
  cancellation; do not restore a response-only `Promise.race` timeout. The
  Next `after` hook keeps the already-started aborted operation alive only
  until its fetch/permit cleanup settles when Vercel reclaims the request.
  Adjacent `request-lifecycle.test.ts` covers GET cancellation, ownership,
  deadline and normal response behavior with local dependencies.
- `viza-fe/internal-website/app/api/applications/customer-submission-result.ts`
  creates the browser-safe submission-result projection. UK portal credentials,
  ciphertext, usernames, and force-resume URLs must never cross the customer
  status API boundary.
- `viza-fe/internal-website/app/api/applications/[id]/submission-status/payment-country.ts`
  keeps Vietnam and Indonesia payment checkpoints country-scoped before a
  temporary customer-facing result is synthesized.
- `viza-fe/internal-website/app/api/applications/[id]/kr-annex17-pdf/route.ts`
- `viza-fe/internal-website/app/api/applications/[id]/korea-official-eform/route.ts`
- `viza-fe/internal-website/app/api/applications/[id]/korea-appointment/route.ts`
- `viza-fe/internal-website/app/api/applications/[id]/france-visas-account/route.ts`
  and its `route-handler.ts` expose only a masked, browser-safe France-Visas
  account status projection; the focused regression test must keep passwords
  and official references out of the response.
  Its `reveal/route.ts` is the only path that returns the login: an explicit
  owner-session POST (staff impersonation rejected) proxied to agent-backend,
  which holds the cipher key.
- `viza-fe/internal-website/app/api/applications/[id]/korea-evidence/route.ts`
  serves private Korea appointment screenshots and PDFs only after application
  ownership checks. Storage paths must stay under the owned application's
  `korea-appointments/<application-id>/` prefix; the adjacent
  `route-handler.ts` keeps path authorization covered by focused tests.
- `viza-fe/internal-website/app/api/applications/[id]/korea-appointment-proof-pdf/route.ts`
- `viza-fe/internal-website/app/api/applications/[id]/submission-status/route.test.ts`
- `viza-fe/internal-website/app/api/applications/[id]/form-assistant/transcribe/route.ts`
  accepts a short-lived, ownership-checked multipart recording, forwards it to
  the configured OpenAI transcription model, and returns editable text. It
  must not persist raw audio or expose provider error payloads.
- `viza-fe/internal-website/app/api/applications/[id]/form-assistant/route.ts`
  and its `turn`, `undo`, `validate`, `acknowledge-warnings`, and owned `documents/*/extract`
  children provide the application-level assistant for DB-driven forms. Keep
  schema-scoped extraction, exact country/product RAG binding, user-wins conflict checks, and
  no-official-submission boundary intact. Undo must compare the current
  assistant-owned value before restoring or deleting it so later manual edits
  always win.
- `viza-fe/internal-website/components/application-steps/dynamic-review-step.tsx`
- `viza-fe/internal-website/components/application-steps/translation-panel.tsx`
- `viza-fe/internal-website/lib/submission-queue.ts`
- `viza-fe/internal-website/lib/payments/submission-access.ts`
- `viza-be/agent-backend/src/routes/translation.routes.ts`
