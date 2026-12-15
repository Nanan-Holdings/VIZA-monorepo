# Submission Service Agent Guide

`docs/ds160-item-parity-2026-09-22.md` records the second, per-control B1/B2
audit and fixes. Its `ds160-field-control-audit-2026-09-22.json`, CSV checklist,
and `ds160-branch-control-audit-2026-09-22.json` retain audit snapshots and
distinguish exact selector evidence from page/catalog associations. Never
promote aggregate evidence or HTML required=false to verified server behavior.
The fresh unsigned QA delta is recorded separately in
`docs/ds160-live-evidence-delta-2026-09-22.json` and
`docs/ds160-live-evidence-delta-2026-09-22.csv`. These files contain only
public CEAC control metadata and state/error summaries, exclude applicant
answers and identifiers, keep `officialParityVerified=false`, and preserve
unknown or grouped evidence until mapping reconciliation is complete. They do
not replace the older audit snapshots or authorize a new official submission.
The companion 143-row selector reconciliation is in
`docs/ds160-live-reconciliation-delta-2026-09-22.json` and
`docs/ds160-live-reconciliation-delta-2026-09-22.csv`. Its current snapshot
has 126 observed states, 143 fields with direct-ID candidates, zero label-only
rows, and zero missing runtime bindings after the mapping-worker repair. These
are finalized selector-reconciliation counts for that snapshot; selector
evidence is never official server verification, and later raw point checks
must produce a new snapshot rather than silently changing these counts.
The 331-row consolidated checklist is in
`docs/ds160-consolidated-field-checklist-2026-09-22.json` and
`docs/ds160-consolidated-field-checklist-2026-09-22.csv`. It is an auditable
effective merge of 187 historical exact rows, 143 fresh reconciliation rows,
and the repaired `sex` row. It preserves the historical audit files, has
`countsFinalized=true` for the current 126-state selector snapshot, and keeps
`officialVerification=false`; the row partition must not be read as 331
independent official server proofs.
The independent Part 5 navigation supplement is in
`docs/ds160-security5-navigation-proof-2026-09-22.json`. It records six public
control states, disabled `Next: PHOTO` observations, Back/save acceptance, and
successful top `PHOTO` link navigation. It does not prove the disabled Next
button can submit, and it contains no uploaded photo, signature, or applicant
answer.
Related public-control supplements are
`docs/ds160-security5-saved-readback-2026-09-22.json`,
`docs/ds160-security-exact-id-proof-2026-09-22.json`, and
`docs/ds160-other-occupation-accepted-2026-09-22.json`. They preserve only
boolean/control-ID/navigation evidence and do not contain entered answer text.
The current Security Part 5 PHOTO fallback implementation is commit
`c9371000`: it uses same-origin PHOTO-link navigation only after an explicit
disabled `Next: PHOTO` state, with Back/save/readback and lease/gate checks;
normal enabled Next navigation remains the preferred path. Keep the focused
security5/navigation regression covered by the final combined 121-test run,
and keep the final runner-image digest aligned with this boundary.
The frontend/runtime branch audit is recorded in
`docs/ds160-b1-b2-branch-audit-2026-09-28.md`; it uses the dated live
337-row metadata export and must remain separate from official CEAC server
verification claims.

Product policy (2026-09-15): payment execution has been removed.
`src/payment-removed.ts` defines the unconditional retirement boundary.
Card-session HTTP routes return 410; issuer and portal payment functions cannot
spend or acquire cards, regardless of environment flags. Official fee checkpoints
remain needs-attention states, never fabricated paid/submitted outcomes.
Existing form filling, ownership/lease fences, consent, and browser cleanup remain.
This supersedes historical payment pilot instructions below.
Payment regression coverage lives in `src/__tests__/payment-removal.spec.ts`;
old issuer, card-session, and successful-payment-only tests have been removed.
Payment-only npm scripts and credential templates are retired. The old PhotonPay
issuance/smoke, paid-order backfill, and Vietnam card-profile/autopay scripts are
removed. Fly configs and secret sync no longer enable or require payment sessions;
cold start, sizing, readiness, leases, and cleanup settings are preserved.

`src/deploy-readiness.ts` contains the pure safety decision used before a
retained Fly machine is stopped or replaced; keep its focused test in sync.
The legacy Fly worker claims DS-160 jobs. Its deployment config explicitly
enables live-assisted CEAC with the review/final-submit guards, headless mode,
and a bounded US Browserbase session. CEAC uses the verified direct route;
its proxy route returned an explicit official block on 2026-09-29. Do not
silently re-enable the proxy during deployment. Do not release frontend retry UI
without updating this worker image and verifying these runtime flags.

France-Visas jobs (`france_visas_live`, `france_visas_dry_run`) run on the
dedicated Frankfurt worker `viza-prod-submission-france` (`deploy/fly/fly.france.toml`,
`scripts/fly/deploy-france.sh`) next to the eu-central-1 France-Visas Browserbase
browser; the Singapore legacy worker denylists those providers. Deploy the
France worker before legacy so France jobs are never left unclaimed. France TLS
appointment work stays on legacy.

Scope: this file applies to `viza-be/submission-service/**`.

Automatic DS-160 confirmation-email intents are retired. New successful
submissions preserve the official submitted state, final-submission fence, and
failure-contained confirmation/PDF artifacts, then release the exact queue
claim only after browser close and heartbeat shutdown, with a short bounded
retry for transport failures. Historical
`automaticEmail` payloads are left untouched: the worker performs no startup
scan, drain, backfill, or automatic enqueue for them. The explicit,
authenticated proof/recovery API remains available through
`src/ds160-proof-email.ts`; this retirement does not remove that compatibility
surface. The retirement and cleanup contract lives in
`src/__tests__/ds160-auto-email.spec.ts`.

`src/ds160-proof-email.ts` handles explicitly authorized recovery email jobs on
the existing proof queue. It retrieves an already submitted application,
verifies the authenticated owner's email digest and official recipient,
reserves one durable email dispatch, and preserves encrypted official evidence.
It never writes application submission state or invokes Sign. Terminal
settlement clears the exact claim only after provider cleanup; ambiguous email
dispatch is `unknown` and requires a new explicit user request. Its local
lifecycle fixtures are in `src/__tests__/ds160-proof-email.spec.ts`.
Pre-send failures retain a sanitized phase and typed CEAC error/status even
when session bootstrap fails before returning a browser. No raw error message,
URL or applicant value belongs in this public evidence; reserved sends remain
unknown unless the official receipt is verified.
The email audit captures text and screenshot independently: one capture failure
must not discard the other. Public evidence may expose only capture-stage names
and typed storage codes; private text/images stay encrypted. An artifact ref is
recorded only after acknowledged storage, and partial diagnostics never turn an
unknown email outcome into sent.
Immediately before the durable dispatch reservation, capture the verified
email form in memory, then recheck ownership. Store this pre-send capture only
inside the final encrypted official-evidence bundle; retain it even if the
final page capture fails. Neither capture may expose applicant text or images
through public queue fields or logs.
The optional final-POST comparison is also private: only bounded booleans/counts
are encrypted as `submittedFormMetadata`. Transient native form names, values
and request payloads must never enter artifacts, public diagnostics or logs;
the comparison cannot mutate the form or replay the final click.

`src/ds160-derive-answers.ts` treats present canonical form values as
authoritative over persisted legacy key aliases, including explicit No and
empty answers. Legacy target-only drafts remain supported. Keep the pure
derivation and CEAC field-fill regressions together so branch visibility,
the official radio, its read-back and the input audit agree.

The U.S. appointment exact-job endpoint `/internal/us-appointment/wake` uses
`src/us-appointment/dispatch.ts` and `claim-repository.ts` with migration 0193.
It is separate from the shared runner RPC cutover, requires the internal bearer
token, and rejects work before runner startup/capacity-lease readiness. Include
appointment admission, queued work, and browser cleanup in idle, readiness,
deployment and shutdown decisions. Unresponsive cleanup must terminate the
worker without enabling automatic replay of an ambiguous official action.

## Purpose

The submission service is a Node/TypeScript worker with two explicit transports:
the shared `runner_job` pool, drained at startup and after an authenticated
enqueue wake, and separately enabled legacy/country `submission_queue` workers.
It drives country-specific official-portal automation with Playwright. Its
product contract is persisted, ownership-fenced form filling and one logical
one-shot submission when the applicant's explicit action and provider gates are
satisfied, followed by official result/evidence verification.

## Concurrency phase-two strict cutover

The phase-two migration and its RPC callers are a single controlled cutover;
do not run mixed old/new claim contracts. Before changing the claim contract:

1. Pause enqueue and wake publication at the frontend and worker boundaries.
2. Drain the existing workers until `runner_job.status = 'running'` is zero,
   then stop the BASE/legacy submission worker.
3. Apply the strict phase-two migration and verify the exact RPC signatures and
   service-role grants. Do not add a fallback wrapper or caller-controlled
   timestamp override.
4. Deploy the matching RPC callers, run the queue/cancellation/takeover smoke
   checks, and resume enqueue and wakes only after all checks pass.

Any false or zero-row result from a settlement/cancellation RPC is a conflict
and must fail closed; callers must not perform a direct table settlement.

## User Override

- 如果碰到captcha，则用TWOCAPTCHA API 通过这个测试。
- 我不想要用户做任何额外的事，自动提交会帮他们搞定所有的填写表单的事。
- 对美国 B1/B2 面签预约，把登录、CAPTCHA/MFA、等待室、付款、政策提示或最终官方确认实现成绕过流程。
  Runner 可以继续处理可自动化的准备和状态捕获步骤，包括通过 VIZA alias email、Cloudflare Email Worker 和
  `inbound_email` 自动完成官方账号邮箱验证,登录风控、CAPTCHA/MFA、等待室、付款、政策提示或最终官方确认.
- DS-160/official portal automation changes must be verified with real
  Playwright runs when credentials/data are available. Keep improving the
  runner until it can complete successfully, or pause and tell the user exactly
  what manual action/data is required.
- During Playwright runs, compare the VIZA frontend form data and uploaded
  documents against the official portal pages being filled. If the official
  portal requires a field, validation shape, photo, or e-signature input that
  the frontend form does not provide correctly, update the frontend/schema
  contract or normalization rather than masking the mismatch in the runner.
- If a blocker is external or cannot be completed by the agent (for example:
  missing applicant data, invalid official-portal account/session, payment,
  legal applicant confirmation, unavailable CAPTCHA service, or portal outage),
  stop further retries and report the required user/operator step clearly.
- After successful live submission, document how success was verified and make
  sure the frontend confirmation UI displays Chinese success copy with official
  evidence such as CEAC Application ID, confirmation number/reference, timestamp,
  and retrieval/status URL when available.
- The frontend submission loading UI must be connected only to an active
  submission queue for the same application. Show it while the user has just
  clicked submit/retry and the worker is pending/processing/scheduled/running;
  hide it once the application is submitted/completed, failed/stalled, or only
  non-submission proof/download jobs remain. Proof artifact jobs such as
  `ceac_proof` must not make the confirmation tab look like a new submission is
  still running.
- Opening or revisiting the frontend confirmation tab must never enqueue a new
  official submission when a submitted/completed result already exists. A new
  submission is allowed only from an explicit submit/retry/resubmit button in
  that tab, except for first-time applications that have no submission record.
- Before claiming any submission-service flow is complete, verify the chain from
  the user's browser perspective by clicking the real frontend submit/retry
  button, watching queue pickup/progress in the UI, and preserving the official
  portal trace/screenshot plus DB result evidence. If this browser-click test
  cannot be completed, report the exact blocker.
- For any official portal blocked by Cloudflare, Turnstile, or a government
  WAF, follow the local `browser-api-cloudflare-runner` skill first. 所有
  Cloudflare/Turnstile/WAF 的场景优先按该 skill 执行：优先国家级 Browser
  API/CDP，其次是显式允许的全局 Browser API。不得静默降级，必须保留官方阻断与
  放行证据。端点凭证不得入日志。

## Current runtime and browser contract

- `runner_job` is the normal shared-pool transport. Startup performs one
  explicit drain; later enqueues use authenticated `/internal/runner-job/wake`.
  The compatibility `/internal/submission-queue/wake` invokes both configured
  drain callbacks. Legacy `submission_queue` polling,
  Vietnam cloud polling, and Indonesia polling are separate environment-gated
  consumers; there is no fixed 30-second polling contract.
- Code defaults are fail-closed for live work: DS-160 mode is `dry_run` and
  `DS160_LIVE_SUBMISSION_ENABLED` is false; US appointment assisted-live and
  real Playwright are both false; France mode is `dry_run`, with live payment and
  appointment flags false. These are repository defaults, not proof of any
  production runtime value. `.env.example` is illustrative and currently has a
  legacy-queue value that differs from the `src/index.ts` code default.
- The important default bounds are 3 ordinary queue attempts, a 900-second
  submission lease with a 60-second minimum, a 10-minute generic stale cutoff,
  a 35-minute default DS-160 live cutoff (`1800 + 300` seconds), 30-minute stale
  maintenance with a batch of 100 capped at 500, and a 120-second Fly idle
  grace when idle exit is enabled. Runner machine slots use a 30-minute lease
  renewed every 60 seconds. The active DS-160 heartbeat renews the legacy
  `submission_queue` lease through the service-role-only
  `renew_submission_queue_lease` RPC every 60 seconds. The RPC uses a
  server-clock owner/status/expiry fence; an empty/error renewal aborts and
  closes CEAC, and the stale worker skips queue/application settlement writes.
- DS-160 browser state is an ephemeral CEAC Browserbase or Chromium context.
  A dropped Browserbase control connection may reconnect to the same provider
  session only after the official origin, Application ID and allowed page are
  verified. CEAC defaults to a 1,800-second provider TTL; its validated
  deployment override is bounded at 3,600 seconds and the legacy deployment
  sets both provider TTL and DS-160 stale-duration configuration to 3,600.
  It explicitly releases the
  provider session on close; final signing is never replayed by reconnect logic.
  Mid-flow expiry creates a fresh context and retrieves the application with
  the persisted Application ID, surname prefix, birth year, and security answer.
  Captured `.dat` Save-to-File artifacts, checkpoints, screenshots and result
  metadata support operator-driven recovery; the trace flag alone does not
  establish trace capture. The current module does not replay
  `.dat` into a new CEAC session. `DS160_KEEP_TEMP=1` is the explicit diagnostic
  retention switch.
- DS-160 selectors, page identities, field mappings, conditional navigation,
  retry limits, and success classification are deterministic; the browser
  runner does not call an LLM. A missing mapping/value must surface as a data or
  schema issue. The final CEAC click is fenced by the persistent
  `ds160_final_submission_attempts` authorization row and ownership-checked
  RPCs. Each retry reads that fence, the application-scoped
  `ds160_application_id`/submission result, and the queue's encrypted
  recovery checkpoint before CEAC bootstrap. A complete, identity-matched
  checkpoint with no final attempt resumes the same draft automatically,
  including when an explicit frontend retry created a new queue row. The
  checkpoint is copied onto the owned retry row before CEAC Retrieve. Missing
  or mismatched checkpoints and `started`, `unknown`, or `confirmed` final
  attempts route to result recovery or an explained stop, never a new draft
  or replayed final click. A click whose
  confirmation remains unknown is permanently reviewable for that authorization;
  a new explicit resubmission must use a new authorization id.
- `src/queue/captured-resume-recovery.ts` and
  `scripts/queue/recover-ds160-captured-resume.ts` are the operator-only
  diagnostic/continuation tool for a captured DS-160 queue row. Normal customer
  retries now use `src/ceac/submission-retry.ts` and do not require an operator
  or the former `DS160_RESUME_CAPTURED_JOB_ID` environment override. The command is read-only
  by default and requires exact application/job UUIDs plus `--execute` for the
  conditional status transition. It must preserve all encrypted recovery
  fields and never replace the captured queue row with a new retry job.
  Preflight rejects active sibling work, official success evidence, and any
  final-submission fence. The transition repeats the checkpoint/lease/status
  predicates in its `WHERE` clause and treats zero-row or constraint errors as
  concurrent conflicts. The existing
  `submission_queue_one_active_job_per_application_idx` partial unique index
  protects the pending-status transition against a concurrent active sibling;
  the worker's captured-resume preflight and durable final-submission guard
  remain the final cross-table fence before official work or a final click.
- US appointment browser selection is Browserbase, authorized CDP, or local
  Playwright. An explicit storage-state path may load/save cookies. A persisted
  job fixture or `playwrightEnabled=false` blocks live processing; local tests
  must inject the fixture client explicitly. The real client is restricted to the configured
  provider/country allowlist, retries only retryable Cloudflare Browser API
  sessions, and closes the browser in `finally`.
- US appointment state remains persisted and user-gated: consent/review,
  account or verification checkpoint, observed slots, selected slot, final
  approval, booking, confirmation, and status check. The official confirmation
  number is required; the real Playwright client currently returns null PDF and
  screenshot fields, so consumers must not claim artifact evidence that was not
  captured.
- Production flags, Browser API endpoints, cookies, tokens, and provider
  credentials cannot be inferred from this file, startup logs, Fly templates, or
  the frontend readiness probe. Verify deployment state through the authorized
  release/runbook process before claiming a live flow is enabled.

## Key Flows

- `src/kr-arrival-card/confirmation.ts`: pure Korea e-Arrival Card issue-number parsing. It rejects unloaded completion-table labels such as `country/region`; keep runner success and PDF evidence gated on a digit-bearing official issue token after the portal loading overlay has cleared.
- `src/korea-vfs-shenyang/runner.ts`: Browserbase-backed Shenyang VFS account FSM. It requires explicit portal-term authorization, stores only an encrypted portal password, uses the managed alias for official activation email, preserves a five-minute SMS OTP session, records only current official slot observations, revalidates the exact user-selected slot, and requires a real confirmation number plus stored screenshot before success. The South Korea Fly machine and `/deploy-ready` protect active OTP sessions. `src/korea-vfs-shenyang/applicant-details.ts` is fail-closed: validate the complete required answer set before any Browserbase call; the runner then uses typed field mappings and visible duplicate-selector/evidence checks without retaining raw applicant data. Only the selected Shenyang center may invoke this helper; other centers must not fall through to it.
- `src/index.ts`: startup/wake queue consumers, optional legacy polling,
  Supabase data loading, document download, per-country dispatch, retry/failure
  handling, stale maintenance, and queue status transitions.
- `src/ceac/submission-retry.ts`: read-only application-wide final-attempt and
  official-result checks, encrypted checkpoint selection across retry queue
  rows, and bounded runtime-failure classification. Validation and official
  gates stop for correction; transient pre-final failures retain their draft
  and use the existing attempt limit. Keep its focused tests alongside the
  final-submission guard, lease, and captured-resume tests.
- `src/documents/reusable-document-aliases.ts` and
  `src/documents/resolve-application-documents.ts`: map private Universal
  Profile passport, portrait, bank-statement, insurance, signature, and
  identity-card files to country requirement aliases. Resolve and validate the
  metadata inventory before downloading anything, accept only the explicit
  usable-status allowlist, and keep application-specific uploads authoritative.
  Callers that genuinely require plaintext paths receive a disposable lease
  and must run its cleanup in `finally`, including after partial preparation.
- `src/queue/arrival-card-runners.ts` and
  `src/queue/korea-eform-runner.ts`: shared-pool adapters for complete
  MDAC/TDAC/Vietnam Pre-Arrival portal runs and Korea background e-Form
  validation/readiness. Korea final-review browser, SMS, and KVAC appointment
  sessions remain on the sticky Korea service.
- `src/queue-scheduler.ts`: local submission queue concurrency scheduler.
  Allows different account/country/provider work to run in parallel while
  serializing the same application and the same user/provider lane. The current
  single-runner local maximum is 10 via `SUBMISSION_SERVICE_MAX_CONCURRENCY`;
  wider product-scale concurrency uses `src/submission-queue-claim.ts` and
  migration `0105_submission_queue_claim_locks.sql` for DB-level leases.
- `src/queue/poll-backoff.ts`: exponential jittered database-outage backoff and
  bounded queue error summaries; keep runner failures from amplifying a
  degraded Supabase data plane or dumping provider HTML into logs.
- `src/submission-queue-claim.ts`: all production `submission_queue` pickup,
  including provider allowlists and targeted failed retries, goes through an
  atomic service-role claim RPC. Missing/unavailable claim RPCs fail closed;
  never add a plain table-select fallback because concurrent workers could run
  the same official submission. DS-160 cleanup stops browser work and lease
  renewal before releasing the exact owner/claim timestamp. Terminal failed
  or blocked rows additionally require a fresh application-wide check proving
  no final-submission attempt and no official success; unreadable or ambiguous
  evidence retains the lease. Final-submission recovery is never unlocked by
  this cleanup path.
- `src/queue/worker.ts`: shared `runner_job` settlement must call the
  service-role-only `complete_runner_pool_job` RPC with the stable worker id.
  Failure and renewal use the service-role-only `fail_runner_pool_job` and
  `renew_runner_pool_job` RPCs, whose ownership predicates use PostgreSQL's
  `clock_timestamp()` rather than a caller timestamp. Production callers do not
  pass caller-controlled timestamps; all failure, renewal, and success writes
  are fenced by status, owner, and a live lease; a typed
  `runner_job_ownership_lost` result skips fallback failure writes, alerts, and
  metrics so a stale worker cannot mutate a reclaimed job.
- Queue handlers receive a `RunnerExecutionContext` with an `AbortSignal` and
  `assertOwned` checkpoints. Lease renewal loss or expiry aborts the active
  portal session, and every shared-pool adapter checks ownership immediately
  before final official submit/payment and before persisting a successful or
  failed local result. Cancellation/ownership errors must escape runner catch
  blocks without being converted into portal failures.
- `src/result-writer.ts` keeps `writeSubmissionResult` for explicitly non-pool
  callers. Shared-pool adapters must use `writeRunnerPoolSubmissionResult`
  with the required `jobId`/`workerId` execution identity; a missing identity,
  rejected RPC, or zero-row RPC result must fail closed without a direct
  `applications` update.
- All six `runner_job` pool adapters require the dispatch `jobId` to exactly
  match `RunnerExecutionContext.jobId` before loading answers, launching a
  portal, persisting artifacts, or writing a result. The Vietnam legacy
  `submission_queue` entrypoint is explicitly separate from its pool runner.
- `src/queue/portal-safety.ts` is the shared boundary for cancellation-safe
  portal clicks, dialog acceptance, and browser/session launch. Keep irreversible
  actions behind its ownership checks, dismiss dialogs on lease loss, and close
  resources when an abort races launch or listener handoff; resource-close
  failures are best-effort and must not become unhandled rejections or replace
  the typed ownership cancellation. The queue handler
  reports ownership cancellation as `ownership_lost`, never as an ordinary
  portal `failed` event.
- `src/queue/handler.ts` treats `runner_job.flow_key` as required pool
  identity. Null/blank flow keys fail before dispatch, so the pool consumer
  never falls through to the legacy country dispatch table. The paid-order
  backfill derives only explicit supported pool flows and always inserts the
  exact non-null `flow_key`; Vietnam eVisa remains excluded because it uses
  the sticky worker.
- `src/queue/takeover.ts` requires the claiming `workerId` and filters the
  update by `runner_job.id`, `status='running'`, and `leased_by` before
  inserting a takeover session or sending an alert. A zero-row/`RETURN NULL`
  update is a `RunnerJobOwnershipLostError` and creates no takeover side effects.
- `src/vietnam/status-check-lease.ts`: Vietnam official-status checks are
  worker-leased and may be completed or failed only by their claiming worker;
  the consumer must honor a false conditional-RPC result as lost ownership.
  Provider-gate denial uses the service-role-only
  `defer_vn_official_status_check` RPC to requeue the live claim, reverse the
  admission attempt, and avoid consuming portal retry budget.
- `src/resilience-gate.ts` and `src/vietnam/status-tracking.ts`: each Vietnam
  official status lookup optionally acquires the `vietnam`/`evisa/status`
  provider gate with a 120-second fenced lease around official-portal I/O only.
  The gate is disabled by default and fail-open only on transport/429/5xx
  acquisition unavailability; an `at_capacity` or `capacity_mismatch` response
  defers the check without opening the portal. Missing/invalid enabled config or
  malformed/non-retryable responses fail loudly without marking the check failed.
  PostgreSQL ownership remains authoritative for artifact/status settlement. A
  lost gate or database lease skips both final completion and failure settlement,
  and the exact latest lease/fencing token is released in `finally`. A typed
  gate denial defers the current Postgres claim for a bounded 1–300 seconds;
  configuration/protocol errors remain fail-loud and are never converted into
  a failed official check.
- Resilience gate configuration is server-only and read from
  `VIZA_RESILIENCE_GATEWAY_URL`, `VIZA_RESILIENCE_HMAC_KEY_ID`,
  `VIZA_RESILIENCE_HMAC_SECRET`, `RESILIENCE_VN_STATUS_GATE_ENABLED`, and
  `RESILIENCE_VN_STATUS_GATE_CAPACITY`. Gateway requests use the Worker HMAC
  contract and a three-second abort timeout; secrets, signatures, nonces, raw
  bodies, and owner references must never be logged. This provider gate does not
  create, retain, or scale runner machines.
- Official-fee enqueue operations use migration
  `0118_official_fee_queue_isolation.sql`: the application row is the mutex,
  claimed/running jobs are reused, and stale jobs for only that application
  are superseded before a replacement is inserted.
- Generic retry enqueue operations use migration
  `0119_submission_retry_queue_isolation.sql`: supersede-and-insert is one
  transaction, one application has at most one active browser job, and
  different application IDs remain independent queue items.
- Shared cloud topology uses `viza-runner-pool` for Vietnam Pre-Arrival,
  Singapore, Malaysia, Thailand, Korea background, and Taiwan Entry Permit
  `runner_job` flows.
  Indonesia B1/C1 uses one retained sticky `viza-runner-indonesia` Machine and
  its dedicated `submission_queue` claim RPC so its account, OTP, card and
  payment state stay on one process. `src/runner-slot-lease.ts` binds every
  started process to a database slot using `FLY_MACHINE_ID`; idle workers exit
  after 120 seconds. Slot leases renew through the dedicated
  `renew_runner_machine_slot` RPC every 60 seconds against a 30-minute lease.
  A zero-row renewal or a returned slot-number mismatch is an authoritative
  ownership loss: stop the renewal timer, mark the worker unhealthy, and shut
  it down without switching slots. Temporary renewal/RPC errors retain the
  current slot and never re-reserve; consecutive failures are emitted as
  structured capacity diagnostics. Claim latency/outcome telemetry is written
  to `runner_concurrency_metric` only with operational dimensions and no
  applicant/job identifiers, and telemetry failures must never affect queue
  behavior. The dedicated 4GB legacy worker remains authoritative for other
  active `submission_queue` and maintenance work. The Korea worker remains
  sticky for SMS, appointment, and continuous browser sessions.
- `deploy/fly/` contains credential-free Fly templates and country mappings.
  Production endpoints and keys belong only in Fly Secrets.
  Retained workers drain database queues only at startup or after the
  authenticated `/internal/submission-queue/wake` endpoint. Deployment must
  provide the same `SUBMISSION_QUEUE_INTERNAL_TOKEN` to Vercel and every
  retained Fly target; do not reintroduce an idle database claim loop.
  `deploy/fly/fly.pool.toml` defines the retained shared pool. Application
  enqueue wakes exact capacity through the Machines API and the scheduled
  reconciler is recovery-only. Since 19 Oct 2026 the pool, legacy and South
  Korea apps also enable native Fly autostart (never autostop), so any HTTP
  request, including the enqueue wake call and `/health` probes, starts a
  stopped Machine if the Machines API wake failed. Workers still take their
  own database slot at boot and exit after the idle timeout.
  `deploy/fly/fly.indonesia.toml` defines the one-CPU/2GB Indonesia sticky
  Machine with scale-to-zero and one-job concurrency.
  `deploy/fly/fly.south-korea.toml` pins the interactive Korea e-Form/KVAC
  service to one retained machine. Explicit server-side wake starts it, while
  `/deploy-ready` blocks autoscaler stop whenever an SMS/cancellation browser
  session is still in memory so the OTP request and follow-up code reach the
  same process.
- `scripts/fly/` renders and deploys country workers, the sticky Indonesia and
  Korea services, the dedicated legacy worker and shared pool, syncs
  boot-required runtime secrets, and applies autoscaler decisions without
  stopping Machine IDs that own active
  jobs. These scripts require operator-provided Fly authentication and must
  never print or persist secret values.
  The four retained production names may be overridden by
  `FLY_RUNNER_POOL_APP`, `FLY_SUBMISSION_LEGACY_APP`,
  `FLY_RUNNER_INDONESIA_APP`, and `FLY_RUNNER_SOUTH_KOREA_APP`; scripts retain
  the original names when these variables are unset.
  The production deploy workflow defaults `countries` to `none`: current
  arrival-card background work belongs to the shared pool, while generic
  country workers are legacy/operator-explicit only. `/deploy-ready` blocks
  real queue claims and active user work, but does not treat interruptible
  maintenance queries as protected browser work.
- `src/submission-queue-claim.ts`: service-role RPC wrapper around
  `claim_submission_queue_batch`, which atomically claims legacy
  `submission_queue` rows with `FOR UPDATE SKIP LOCKED` so multiple
  submission-service runners can run safely. Vietnam e-Visa production jobs
  use the separate `claim_vn_cloud_submission_queue_batch` RPC and
  `vn_cloud_live_pending`; only the Fly legacy worker may enable
  `VN_CLOUD_QUEUE_ENABLED`.
- `src/inbox/forwarding-consent.ts`: shared applicant-level authorization
  lookup used by Vietnam Pre-Arrival and Indonesia canonical alias setup.
- `src/__tests__/fly-topology-config.spec.ts`: static deployment contract for
  shared-pool Vietnam routing plus the dedicated sticky Indonesia and South
  Korea Machines. Korea deployments must use
  `scripts/fly/deploy-south-korea.sh`, which explicitly starts the retained
  Machine to check `/deploy-ready` before secret staging and replacement; the
  generic country-template script must reject `south_korea`.
- `src/ds160-live-config.ts`: DS-160 dry-run/live-assisted feature flags and
  startup safety validation. Dry-run is the default.
- `src/france-live-config.ts`: France Schengen dry-run/live-assisted feature
  flags and safety validation. Dry-run is the default; France-Visas live
  assisted is visible-browser only and blocks final validation/payment/booking;
  TLS appointment/payment require separate explicit
  `FRANCE_TLS_APPOINTMENT_ENABLED` and `FRANCE_TLS_PAYMENT_ENABLED` gates.
- `src/form-mappings.ts`: Indonesia-specific legacy e-visa selectors. Do not
  treat this file as the generic submission schema; DS-160, appointment, and
  France mappings remain package-specific.
- `src/ds160-form-mappings.ts`: DS-160 field selector mappings.
- `src/ds160-parity.ts` and `src/__tests__/ds160-parity.spec.ts`: side-effect-free
  seed AST inventory and bidirectional derivation coverage. The
  `audit:ds160-parity` command treats unconsumed fields (including inactive
  branches) as gaps; `-- --json` exports branch/repeater inventory. Passing
  this internal contract audit never proves live CEAC field/option parity.
- `docs/ds160-field-parity-2026-09-14.md`: reproducible DS-160 branch/repeater
  gap inventory. Keep its internal-contract status separate from historical
  submitted records and live CEAC verification evidence.
- `docs/ds160-field-parity-2026-09-21.md`: no-PII audit for the current 337-field,
  83-condition, 22-active-repeat internal contract and the separate current-live
  evidence index. It explicitly keeps official full parity unverified.
- The current DS-160 contract also follows migration 0204 for the CEAC sex
  select, former-spouse count text control, and marriage-ended textarea.
  `job_title` remains a persistence-only compatibility alias and must not
  become a new CEAC question. Migration 0205 aligns the marital-status OTHER,
  passport-document OTHER, and present-occupation OTHER explanation fields to
  CEAC textarea controls; selectors live in `src/ds160-extended-mappings.ts`.
- `docs/ds160-field-parity-evidence-template.json`: generated B1/B2 evidence
  manifest for every seeded field, both directions of each conditional branch,
  and repeat-row add/delete controls. Empty slots are fail-closed; published
  or historical evidence never counts as current live-DOM verification.
- `docs/ds160-live-audit-2026-09-21.json`: sanitized journal of current-live
  CEAC observations for the scoped B1/B2 pages, photo recovery, e-Sign
  structure, database readback, and cross-field checks. It records proven
  findings separately from pending checks and must keep `officialParityVerified`
  false until the full B1/B2 scope, including any seed-external controls after
  contract reconciliation, is reviewed.
- `docs/ds160-current-live-evidence-manifest-2026-09-21.json`: generated
  no-PII evidence index that maps the current-live journal into the field,
  branch, and repeat evidence slots. It is intentionally incomplete and must
  remain separate from the empty evidence template.
- `docs/ds160-live-browser-raw-evidence-2026-09-21.json` preserves sanitized
  control metadata and dated observation states, with no applicant answers.
  `scripts/index-ds160-live-browser-evidence.mjs` creates the aggregate
  `docs/ds160-live-evidence-index-2026-09-21.json` trace index. Its covers and
  parentFindingIds associate records with raw page/control observations; they
  do not establish independent server-side validation for each field.
  HTML required attributes must never be treated as CEAC server requiredness.
- Evidence slots expose `liveDomObserved` and `contractComparison`, not a
  per-field officialVerified claim. The two singleton explanation contracts
  are `structure_not_applicable`, excluded from actual Add/Remove counts.
  Evidence-slot totals include scope gaps; preserve the overall fail-closed
  officialParityVerified result while those gaps remain.
- `src/ds160-coverage-audit.ts` and `src/ds160-completeness-verify.ts`:
  coverage/verification utilities. `src/__tests__/ds160-evidence-manifest.spec.ts`
  protects the evidence manifest counts and fail-closed semantics; use
  `scripts/audit-ds160-field-parity.ts --write-template <path>` to regenerate
  the no-PII template.
- `src/ceac/**`: CEAC runtime pipeline for DS-160 prefill and live-assisted
  one-shot submission, including page identity, deterministic mappings,
  CAPTCHA, session recovery, `.dat` checkpoints, and official proof handling.
- `src/france-visas/**`: France-Visas sign-in, five fill steps, dashboard
  reference capture, optional CERFA PDF finalization, Browserbase-only launch,
  VIZA-alias account registration,
  registration CAPTCHA solving when explicitly enabled, manual checkpoints,
  and typed failures. Blank pages and Cloudflare/WAF pages fail closed; failure
  screenshots are masked and written outside the repository by default.
- `src/france-tls/**`: TLScontact China appointment scaffold for France
  Schengen. Keeps the mainland China center registry in one provider, models
  selector/page boundaries, reads backend-observed slots, consumes short-TTL
  payment sessions, clears sensitive PAN/CVV after use, and must capture
  redacted confirmation/payment evidence only after explicit user slot,
  payment, and final approval. `src/france-tls/recaptcha-grid.ts` maps visible
  reCAPTCHA image-grid challenges to 2captcha `GridTask` solves and page
  clicks; it must not be treated as a Cloudflare/WAF, MFA, identity, or
  payment-challenge bypass. `src/france-tls/browser-api.ts` owns TLS-specific
  Browserbase sessions, provider-native CAPTCHA solve attempts,
  Cloudflare/WAF classification, and shared live-smoke page state detection.
  `src/france-tls/slot-observation.ts` reads one official DOM container per
  slot and requires a provider slot id plus a paired date/time; it never
  creates Cartesian-product or `00:00` fallback slots. Empty availability is
  returned explicitly and unparseable containers become `selector_drift`.
  `src/france-tls/account-registration.ts` owns the idempotent VIZA-alias
  account preparation path: encrypted password persistence, mandatory legal
  consent only, Cloudflare Email Worker activation, separately authorized
  official password recovery for a routable account alias, login, and
  France-Visas reference prefill. It always stops before submitting appointment
  data, selecting a slot, payment, or booking; real account creation and
  password reset use separate explicit gates at the caller boundary.
- `POST /local/france-tls/check-slots`: localhost-only health-server endpoint
  gated by `FRANCE_TLS_LOCAL_OFFICIAL_SESSION_ENABLED=true`. It opens the
  configured TLS VAC official URL through Browserbase, returns visible slots
  when safely observed, and otherwise
  returns structured checkpoints such as `login`, `captcha`, `waf`, `payment`,
  or `selector_drift` without logging Browser API endpoints.
- `POST /internal/vietnam/card-session`: bearer-protected production handoff
  from Vercel to the single Fly legacy queue worker. It keeps one Vietnam
  official-fee card in worker memory until one consumption or expiry and must
  never log or persist PAN/CVV.
- Vietnam payment-search CAPTCHA capture must wait for a stable bitmap and
  re-resolve the current image after every reload. The official Vue SPA may
  replace the image node during mount/reload; never solve or resubmit a
  detached, transient, or previously rejected challenge.
- `POST /internal/france-tls/register-account`: internal-token protected
  account preparation endpoint gated by
  `FRANCE_TLS_ACCOUNT_REGISTRATION_ENABLED=true`. It runs exactly one
  application/session, persists only encrypted credentials, activates through
  `inbound_email`, and stops before reference submission, slot selection,
  payment, or booking.
- `POST /internal/france-tls/book-selected-slot`: internal-token protected live
  booking handoff gated by `FRANCE_TLS_LIVE_BOOKING_ENABLED=true`. It logs in
  with the stored alias account, matches only the exact backend-observed slot
  selected by the applicant, and returns either a verifiable official
  confirmation number or an explicit payment/WAF/CAPTCHA/selector checkpoint.
  It must never synthesize a live confirmation number.
- `src/jp-vfs-sg/runner.ts`: Japan VFS Singapore appointment runner. It reuses
  one encrypted VIZA-alias portal account per application, consumes VFS account
  verification mail through `inbound_email`, logs in, opens the official
  booking calendar, returns observed slots, and matches only the exact
  applicant-selected slot. Payment remains an explicit hosted-provider
  checkpoint; a booking may be persisted only when VFS displays a real
  confirmation/reference number.
- `src/jp-vfs-sg/payment-session.ts`: short-lived in-memory Japan VFS card
  handoff. It binds a validated one-time card to one booking job, exposes only
  redacted metadata, and deletes the full card on consume or expiry.
- `scripts/run-japan-vfs-registration-fill-smoke.ts`: opens the real empty VFS
  Japan/Singapore registration form, fills clearly synthetic placeholder data
  through the same production selector helper, verifies the rendered values,
  masks evidence, and exits without clicking Continue or creating an account.
- `scripts/run-indonesia-visible-qa.ts`: headed local QA runner for one
  authorized Indonesia C1 application. It signs into the local VIZA form with
  a one-time test session, uploads the operator-approved local documents, and
  can fill the public official WNA registration page with the production
  selector helper. It never clicks VIZA Submit or the official Register button,
  and it deliberately omits official-site file uploads because those endpoints
  may retain files before registration is submitted.
- `scripts/run-active-schema-dry-run-qa.ts`: concurrently loads the newest
  operator-marked dry-run application for every active schema and runs the
  country-provider validation/dry-run boundary without enqueueing or opening an
  official portal.
- `scripts/run-arrival-card-pre-submit-qa.ts`: concurrently opens the seven
  supported arrival-card portals from tagged QA drafts, disables external
  CAPTCHA/cloud-browser services, and always stops before final submission.
- `scripts/run-tourist-live-pre-submit-qa.ts`: checks the verified Canada,
  Türkiye, India, Saudi Arabia, and UAE tourist-product entry points, selects
  only harmless public dropdown values, and stops before credentials, CAPTCHA,
  Continue/application creation, payment, or submission.
- `src/tr/preflight.ts` and `src/in/preflight.ts`: fail-closed Türkiye and
  India tourist-product answer/document/credential checks. They force official
  correspondence to the VIZA-managed alias, report only missing field or slot
  keys, and keep official-record creation unreachable until intake is complete.
  Türkiye may run its public CAPTCHA-backed nationality/arrival eligibility
  check from the smaller `readyForEligibility` field set; a visa-exempt result
  is a successful no-application terminal, while all later steps still require
  the full preflight and operator gate.
- `src/tr/live-flow.ts`: dedicated Türkiye ASP.NET/Kendo public-flow state
  machine. It follows the rotating DTV signed handoff, sets hidden official
  selectors, uses TWOCAPTCHA for the image challenge, matches only explicitly
  confirmed prerequisite statements, fills the arrival/personal/supporting
  document steps, and defaults to stopping before official application
  creation. `TR_LIVE_QA_TO_PAYMENT=1` is the explicit operator-only live-QA
  gate; it consumes the managed-alias verification email, accepts
  only trusted evisa.gov.tr verification URLs, and strictly observes an unpaid
  USD payment checkpoint without using card material or clicking Pay.
- India registration likewise defaults to the pre-application checkpoint.
  The runner must honor the current official nationality-specific service
  allowlist and stop before CAPTCHA when the requested tourist service is not
  offered. `IN_LIVE_QA_TO_PAYMENT=1` is the explicit operator-only live-QA
  gate that may confirm the official required-document dialog and create a
  Temporary Application ID; it currently stops at the explicit
  downstream-selector-mapping checkpoint rather than claiming unverified
  applicant-details/document/review/payment coverage.
- `src/__tests__/tr-in-schema-preflight-parity.spec.ts`: prevents the Türkiye
  and India applicant-answer seeds from drifting away from fixed and
  conditional live-preflight requirements, and forbids workflow-only live-QA
  gates from reappearing as applicant questions.
- `src/sa/live-flow.ts` and `src/ae/live-flow.ts`: disabled-by-default Saudi
  VisitSaudi and UAE ICP transaction-783 account/session, CAPTCHA, document,
  and payment-checkpoint boundaries. Saudi credentials use the encrypted
  applicant vault and may not be used for login until official activation is
  confirmed; UAE requires an explicitly authorized UAE Pass CDP session.
  Both flows must remain on their exact credential-free HTTPS official host,
  retain no authenticated full-page screenshots, require exact schema answers
  and usable documents before browser work, and observe payment without
  entering card material or submitting. Saudi passport type must come from an
  explicit truthful answer; there is no default or separate filler fallback.
  `src/ae/document-evidence.ts` additionally requires the exact immutable
  staff transaction-783 review command for each bank/insurance document,
  recomputes the current Storage object and evidence-state fingerprints, and
  honors the latest decisive audit event. A generic reviewed status, stale
  approval, or Universal Profile metadata must not unlock an ICP session.
  `src/sa/privacy-authorization.ts` additionally binds VisitSaudi account
  registration, activation, CAPTCHA progression, and login to an accepted,
  unrevoked, application-scoped `consent_events` row for the current hashed
  official Privacy Policy snapshot. A feature flag alone is never consent.
- `src/ca/browser.ts`, `src/ca/readiness.ts`, `src/ca/preflight.ts`, `src/ca/portal.ts`,
  `src/ca/password-recovery.ts`, `src/ca/purpose-page.ts`, and
  `src/ca/post-purpose.ts`: Canada TRV staged
  readiness, managed-account login/recovery through authenticated IRCC mail in
  `inbound_email`, encrypted vault rotation, versioned IRCC-terms
  authorization, exact live purpose/application-type selectors, a fail-closed
  representative-status boundary, and schema/document gates.
  Expected data/legal stops persist an action-required checkpoint instead of
  retrying. Payment evidence is observation-only and must never enter card data
  or click payment. `scripts/check-canada-trv-readiness.ts` prints a PII-free
  staged report and never opens the official portal.
- `scripts/run-japan-vfs-placeholder-account.ts`: explicit operator-only
  Browserbase-proxy smoke that creates one clearly marked placeholder VFS
  account for a supplied local test application, consumes managed-alias
  activation mail when available, encrypts the generated password, and never
  proceeds to slot selection, payment, or booking.
- `scripts/recover-japan-vfs-account.ts`: activates a newly registered Japan
  VFS account from the VIZA-managed inbox, resets an unavailable test password
  through the official portal, and persists only the encrypted replacement.
- `POST /internal/japan-vfs-sg/book-selected-slot`: internal-token protected
  Japan live-booking handoff gated by `JP_VFS_SG_LIVE_BOOKING_ENABLED=true`.
  It never logs card data or fabricates slot/payment/confirmation success.
- `src/inbox/alias.ts`, `src/email/inbound-ingest.ts`, and
  `src/france-visas/mailbox-provider.ts`: VIZA email alias provisioning,
  official-email ingestion, original-message forwarding to the applicant's
  real email, and verification-link extraction for official account
  registration. Country runners that need email OTP must force the managed
  alias into the official form; user-entered email remains the forwarding
  destination only.
  `ensureApplicationInboxAlias` is mandatory for new unattended products;
  applicant-level aliases remain compatibility-only for older runners.
- `scripts/ts-node-js-resolver.cjs`: local dev preload that lets `ts-node`
  resolve relative `.js` source imports to sibling `.ts` files while preserving
  build output imports.
- `src/country-submissions/**`: safe provider registry, schema/dry-run
  validation, unsupported-country handling, and inventory metadata for country
  submission capability audits.
- `src/arrival-card-browser.ts`: shared arrival-card browser provider. MDAC,
  TDAC, PH eTravel, and Vietnam Pre-Arrival can use a configured Browser API/CDP endpoint such as
  Bright Data Scraping Browser before local Chromium. PH eTravel is
  Cloudflare-protected and now accepts the global `BRIGHTDATA_BROWSER_API_*`
  endpoint by default when no PH-specific endpoint is configured; when a
  Browser API endpoint is configured, PH eTravel must not silently fall back to
  local Chromium on connection failure. Use `PH_ETRAVEL_BROWSER_API_ENDPOINT`
  for a country-specific endpoint, `PH_ETRAVEL_CDP_ENDPOINT` for an already
  authorized local session, or `PH_ETRAVEL_REQUIRE_BROWSER_API=false` only when
  intentionally debugging local fallback. Never log endpoint credentials.
- `src/arrival-card-success-guard.ts`: prevents completed dry runs from being
  mistaken for official arrival-card submissions when suppressing duplicate
  live retries. A live queue counts as success only with persisted official
  submitted evidence.
- `src/vn-prearrival/data/`: build-owned snapshots of the official Vietnam
  Pre-Arrival option catalogs used by the cloud worker. Keep these synchronized
  with the frontend catalogs whenever the official portal options are refreshed.
- `src/uk/**`: application-scoped UKVI saved-application registration/resume
  flow. It binds credentials to the exact application and applicant, fails
  closed on legacy-unbound accounts or ambiguous widget fills, and records
  registration, incomplete-form, review, declaration, and payment checkpoints.
  Declaration/legal acknowledgement and payment remain applicant/staff
  handoffs; no unsupported terminal success or credential-bearing result is
  exposed. Deterministic lifecycle/contract coverage lives beside the runner
  in `src/uk/*.{spec,test}.ts`; `src/uk/timing.ts` emits only redacted,
  fixed-stage timing summaries and never records portal or applicant values.
  The current `standardApplicantsEmail` contract is covered by
  `src/uk/page-bindings.spec.ts`: UKVI's applicant branch has no
  `#emailAddress`, while the conditional "Someone else" branch remains
  fail-closed when its input is absent.
- `src/us-appointment/**`: China `CN/usvisascheduling` assisted-live
  appointment runner. It processes `appointment_assistance_jobs` only when
  `US_APPOINTMENT_ASSISTED_LIVE_ENABLED=true`, reads VIZA-created
  `appointment_accounts` credentials, uses the managed alias/
  `inbound_email` path for verification mail helpers, automates supported
  official login/account-prep steps, and writes only current official slot
  observations to `appointment_slots`. Booking requires the applicant's exact
  selected slot and a separate persisted final VIZA approval. The real
  Playwright client currently requires a confirmation number but may return
  null PDF/screenshot fields; never claim an artifact that was not captured.
  Keep the DB state machine in `runner.ts` and official-page selectors/page
  interactions in `usvisascheduling-portal.ts`. When `portalFixture` is present
  or `US_APPOINTMENT_PLAYWRIGHT_ENABLED` is not exactly `true`, persisted live
  jobs stop at a configuration checkpoint and never write simulated evidence.
  Account registration must use the applicant's actual stored name; missing
  names remain null and must not be replaced with placeholder identities.
- `scripts/run-us-appointment-login-smoke.ts`: one-account login diagnostic for
  an explicitly selected existing China application. It only reads database
  state, uses stored encrypted credentials, writes masked screenshots/redacted
  reports under ignored `output/playwright`, and stops before registration,
  policy acceptance, profile submission, payment, or booking. It does not save
  cookies or change the appointment job. `--browserbase` explicitly selects the
  configured Browserbase session; all browsers close in `finally`.
- `scripts/run-us-appointment-registration-recon.ts`: Browserbase Developer
  single-session registration-entry recon. It clicks the official B2C
  `Sign up now` control, verifies the empty registration form, saves masked
  screenshots, and stops before entering alias/credentials, sending email, or
  creating a permanent account. The recon and production registration share
  `reachUSVisaSchedulingRegistrationForm()` so selector drift is detected in
  the same path.
- `src/au-visitor/**`: ImmiAccount Subclass 600 runner; walks to Review and
  stops before applicant-controlled submit.
- `src/vietnam/**`: Vietnam e-Visa runner; uses a portal state machine for
  landing/NOTE/CAPTCHA/form/payment/white-screen checkpoints, fills the SPA
  when the official form is reached, uses a VIZA alias for official
  correspondence, tracks newly paid submissions through daily/email/user
  official queries, and privately delivers validated official PDFs. Email
  status matching is parsed in `status-tracking.ts` and handed to the bounded
  `email-status-matcher.ts` adapter, which calls the service-only batch RPC
  once for up to 100 messages; matching, ambiguity, idempotency, and event
  audit writes stay in the database function.
- `src/sgac/**`: Singapore SG Arrival Card runner. Normalizes
  `SG_ARRIVAL_CARD` answers only, fills ICA SGAC Foreign Visitor pages, submits
  after Review in worker mode, and captures confirmation/error artifacts.
- `src/sg/**`: runner_job adapter for the Singapore worker. It maps canonical
  answers into the SGAC package-specific payload and never claims success
  without an ICA confirmation/reference.
- `scripts/fly/verify-country-worker.sh`: read-only Fly post-deploy readiness
  probe; it verifies the country worker without creating an applicant job.
- `src/mdac/**`: Malaysia MDAC arrival-card runner. Normalizes
  `MY_MDAC_ARRIVAL_CARD` answers only, keeps MDAC separate from Malaysia eVisa,
  dispatches through the official MDAC portal, and captures confirmation/error
  evidence artifacts.
- `src/tdac/**`: Thailand TDAC arrival-card runner. Normalizes
  `TH_TDAC_ARRIVAL_CARD` answers only, keeps TDAC separate from Thailand eVisa,
  defaults to a Thailand-targeted Browserbase session (Bright Data rejects the
  government portal), dispatches through the official TDAC portal, and captures
  confirmation/error evidence artifacts.
- `src/ph-etravel/**`: Philippines eTravel arrival/departure runner. Normalizes
  independent `PH_ETRAVEL_ARRIVAL_CARD` and `PH_ETRAVEL_DEPARTURE_CARD` answers, keeps eTravel separate from
  `PH_TEMPORARY_VISITOR_VISA`, respects the 72-hour official window, defaults
  smoke/live runs to stop-before-submit, clicks into the official eTravel login
  path when live submission is explicitly enabled, and must capture
  QR/reference evidence before marking success. Local VIZA portal credentials
  are not official eTravel credentials; use `PH_ETRAVEL_ACCOUNT_EMAIL` /
  `PH_ETRAVEL_ACCOUNT_PASSWORD` or a local `PH_ETRAVEL_CDP_ENDPOINT` session
  that is already authorized for the official portal. When no official account
  is configured, live PH eTravel may create/verify an official account using the
  applicant's VIZA inbox alias and the Cloudflare Email Worker ->
  `inbound_email` path; non-email steps such as SMS, app approval, CAPTCHA, or
  MFA must stop with a structured checkpoint instead of being hidden. Reuse
  `ph_etravel_accounts` by applicant before creating a new official account;
  do not mint a fresh inbox-alias account when a prior PH eTravel account row
  exists. `src/ph-etravel/form-filler.ts` owns the post-authenticated official
  form state machine, reaches Review in stop-before-submit mode, and allows the
  worker to click final Submit only when that safety stop is explicitly off.
- `src/browserbase-session.ts`: API-key-only Browserbase session creation for
  arrival-card and appointment runners. It can request a country-targeted
  managed residential proxy and, for organizations explicitly approved by
  Browserbase, a Verified Browser via the country-scoped
  `*_BROWSERBASE_VERIFIED=true` gate. It returns only a replay URL to
  caller-visible diagnostics; CDP connection URLs and signing credentials must
  never be logged. MDAC keeps this provider explicitly gated by
  `MDAC_BROWSERBASE_ENABLED` and defaults to requiring Browserbase proxy access
  when enabled.
  Sessions block ads by default (`blockAds`); set
  `<PREFIX>_BROWSERBASE_BLOCK_ADS=false` only for a country whose official
  site breaks without them.
  Proxied sessions also abort text fonts and third-party analytics
  (`src/browserbase-traffic.ts`; icon fonts and all images still load); opt out
  with `<PREFIX>_BROWSERBASE_BLOCK_HEAVY_RESOURCES=false`.
  `<PREFIX>_BROWSERBASE_PROXY_FROM_ATTEMPT=2` runs the first queue attempt
  without the paid proxy and retries with it; the pool sets this for MDAC, TDAC,
  SGAC and VN_PREARRIVAL. The worker passes the 1-based attempt on
  `RunnerExecutionContext.attempt`; calls outside the queue keep the proxy.
  The pool also caps those four arrival cards at
  `<PREFIX>_BROWSERBASE_TIMEOUT_SECONDS=600` (runs finish in about 3 minutes),
  so a hung run bills 10 minutes instead of the 15-minute default. Applicant
  handoff sessions pass their own `timeoutSeconds` and are not affected.
  Unopened applicant handoffs expire 20 minutes after they open; opening one
  extends it to the runner's full window (migration 0245).
- Browserbase usage budget: the Developer plan includes 1 GB of proxy traffic a
  month and charges $12/GB beyond it, so proxy traffic is the cost to protect.
  Develop and debug runners against a local browser
  (`<PREFIX>_BROWSERBASE_ENABLED=false`, headed if needed) and use Browserbase
  only for the final live check or a real applicant submission. Pool jobs must
  not retry an official-site rejection of the applicant's answers: list such
  portal error codes in `src/queue/portal-retry.ts` so the job stops on the
  first attempt instead of spending more sessions.
- `src/appointment-free-smoke.ts` and
  `scripts/run-appointment-free-smoke.ts`: Browserbase reachability validation
  for China USVisaScheduling, China France TLScontact, and Japan VFS/JVAC
  Singapore. It defaults to the proxy-free Free Plan, while the explicit
  `--proxies` and `--verified` flags test paid proxy and approved Verified
  sessions. It forces cloud concurrency 1, runs selected portals sequentially,
  strips URL query secrets, masks form values before screenshots, and classifies
  each portal as `pass`, `conditional`, or `proxy_required`.
  `--application-id` validates canonical VIZA answers/documents without using
  placeholders; `--prepare-alias` is the only option that writes an applicant
  alias, and the smoke never pays, selects a real slot, or confirms a booking.
- `scripts/run-france-tls-registration-recon.ts`: Browserbase-only TLScontact
  registration-entry recon. It establishes CAPTCHA clearance from `/en-us`,
  navigates to a selected mainland China center, and may click only empty
  login/register entry controls. It records redacted form structure and stops
  before entering account data, sending verification email, selecting a slot,
  paying, or booking. On the official generic center error page it may perform
  at most two sequential delayed refreshes in the same session; it must never
  fan out across centers. Run with `npm run france-tls:registration-recon --
  --center=shanghai --refresh-retries=2`.
- `scripts/check-france-tls-readiness.ts`: redacted, read-only readiness probe
  for a single France application. It verifies the application/profile alias,
  encrypted France-Visas reference, TLS account state, and `inbound_email`
  table reachability without exposing applicant data or credentials.
- `scripts/run-france-tls-register-account.ts`: single-application TLScontact
  account preparation command. It is dry-run/form-entry by default; a real
  registration additionally requires both `--submit-registration` and
  `FRANCE_TLS_ACCOUNT_REGISTRATION_ENABLED=true`, then waits for the applicant
  alias activation email and stops before appointment reference submission.
  The separately authorized `--reset-password` path requires
  `FRANCE_TLS_ACCOUNT_PASSWORD_RESET_ENABLED=true`, uses the immutable account
  alias bound to the existing verified appointment account, verifies that
  alias/domain can receive mail before clicking the official reset control,
  persists only the encrypted replacement password, verifies a real login,
  and never creates a second account. Legacy accounts bound to an unreachable
  non-VIZA mailbox must stop before another reset request.
- `scripts/run-france-tls-appointment-flow.ts`: resumable, single-application
  TLScontact operator flow. It prepares the alias account, observes and persists
  official slots, stops for the applicant's Portal slot choice and final
  approval, and can click the official final booking control only with both a
  completed `final_confirmation` action, `--book-approved-slot`, and
  `FRANCE_TLS_LIVE_BOOKING_ENABLED=true`.
- `scripts/run-us-appointment-flow.ts`: processes one persisted
  USVisaScheduling job at a time through the same production runner used by the
  Fly worker. It automatically consumes alias verification mail when possible,
  but stops for Portal slot selection and final approval; only a job already
  transitioned to `appointment_booked` may reach the official confirmation
  click.
- `scripts/run-appointment-pre-submit-fixture.ts`: offline Playwright safety
  fixture for the U.S. and France appointment paths. It uses only synthetic
  placeholder values, exercises the production selector maps through local
  registration/login, profile/reference, calendar, slot, and review screens,
  saves screenshots with the final official-style control visible, asserts
  zero final-submit clicks, and never sends a request to an official portal.
- `scripts/run-us-appointment-placeholder-flow.ts` / `npm run
  us-appointment:placeholder-flow`: local full U.S. appointment regression using
  the production browser client and runner with `src/us-appointment/testing/**`.
  It intercepts all browser HTTP into a loopback server, blocks other origins,
  and uses only synthetic data/in-memory persistence. It covers approval denial,
  simulated booking, duplicate prevention and status capture. Unobserved
  visa/delivery/payment pages are fixture-only, never official-site evidence.
- `src/vn-prearrival/**`: Vietnam Pre-Arrival Information Declaration runner,
  including its pure OTP response classifier and official result capture.
  Normalizes `VN_PREARRIVAL_DECLARATION` answers only, keeps pre-arrival
  declaration separate from Vietnam e-Visa, respects the 72-hour pre-arrival
  window, uses only `https://prearrival.immigration.gov.vn/`, and must fail
  with structured validation/portal errors instead of falling back dropdown or
  boolean values. Health declaration automation stays disabled until an
  official Ministry of Health electronic declaration system is confirmed
  active.
- `src/korea-eform/**`: Korea Visa Portal official e-Form/barcode PDF runner
  scaffold. `src/korea-eform/documents.ts` downloads uploaded applicant photo
  and passport scan files from `application-documents` for official portal
  upload. `src/korea-eform/address-search.ts` calls the official Juso address
  APIs used by the Korea Visa Portal address popup, and
  `scripts/crawl-korea-addresses.ts` / `npm run korea-addresses:crawl` provide
  a resumable JSONL crawler for nationwide Korea stay-address options. Live
  automation must be explicitly env-gated and must not mark success until the
  official portal-generated PDF is captured in storage.
- `scripts/start-korea-eform-local.ts` / `npm run korea-eform:local`: local-only
  health-server entrypoint for the Korea official e-Form endpoint on port 8081.
  It enables the gated local e-Form runner for browser-click smoke tests and
  still requires the official portal PDF to be downloaded before success.
- `scripts/audit-korea-eform-fill.ts` / `npm run korea-eform:audit`: real
  Korea Visa Portal fill-retention smoke. It fills the official e-Form, reads
  each selector/radio back from the DOM, and writes screenshots plus
  `output/playwright/korea-eform-audit-report.json` so selector drift is caught
  before the frontend reports a generated PDF.
- `src/kr/**`: Korea C-3-9 dispatch adapter. It writes the customer-facing
  `KR` result for KVAC/Annex-17 readiness and keeps live Korea Visa Portal
  e-Form completion behind the gated `src/korea-eform/**` automation.
- `src/korea-kvac/**`: Korea C-3-9 KVAC appointment flows with center-specific
  maturity. Dry-run observes deterministic slots and books only after a
  user-selected slot. Live KVAC booking must be explicitly env-gated, use
  TWOCAPTCHA if CAPTCHA appears, and stop with structured manual-required
  evidence for unsupported SMS, real-name, WAF, or center-specific policy
  gates instead of marking success. Shenyang VFS is implemented separately in
  `src/korea-vfs-shenyang/**` with its fail-closed applicant-details validation
  and authenticated account/session flow; the remaining centers retain their
  assisted/scaffold gates until their own selectors are validated.
  The Korea KVAC endpoints are
  `/local/korea-kvac/sms/start`, `/local/korea-kvac/sms/submit`, and
  `/local/korea-kvac/sms/complete`. They accept localhost calls or remote
  private-service calls authenticated with `KR_SUBMISSION_INTERNAL_TOKEN`; the
  final endpoint may report success only after the official portal returns a
  confirmation number. Official confirmation PDFs must be uploaded to the
  private `submission-artifacts` bucket so cloud workers never return ephemeral
  Fly filesystem paths to the portal.
- `src/jp-vfs-sg/**`: Japan VFS/JVAC Singapore observer. It uses an authorized
  Browser API/CDP session, validates canonical application answers when an
  application id is supplied, optionally prepares the VIZA alias, records
  redacted page state, and stops at official
  login, CAPTCHA/WAF, identity verification, payment, or selector drift.
  The observation endpoint is `/local/japan-vfs-sg/observe`, requires
  `JP_VFS_SG_LOCAL_OFFICIAL_SESSION_ENABLED=true`, and accepts remote private
  service calls only with `JP_VFS_SG_INTERNAL_TOKEN`.
- `scripts/smoke-korea-kvac-centers.ts`: local Korea KVAC/consulate reachability
  smoke for all mainland China filing channels. It opens the official booking
  or guidance entry for each center and saves evidence screenshots without
  sending SMS codes or clicking final booking.
- `src/korea-kvac/chengdu-slots.ts` reads Chengdu's official live
  calendar and schedule APIs and accepts only `isUse=Y` schedules with positive
  remaining capacity. `scripts/probe-korea-shenyang-browserbase.ts` is the
  read-only Browserbase reachability probe for Shenyang/VFS and must never log
  provider credentials or submit an appointment.
- `src/in/**`, `src/lk/**`, `src/kh/**`, `src/la/**`, `src/za/**`,
  `src/italy-vfs-cn/**`, `src/egypt/**`: smoke/recon/scaffold modules at
  varying maturity. Check `docs/visa-packages-status.md` before extending.
- `scripts/run-fv-smoke.ts`, `scripts/run-au-smoke.ts`,
  `scripts/run-vn-smoke.ts`, `scripts/run-vn-payment-pre-card-smoke.ts`,
  `scripts/run-vn-cloud-pre-card-smoke.ts`,
  `scripts/run-sgac-smoke.ts`,
  `scripts/run-mdac-smoke.ts`, `scripts/run-tdac-smoke.ts`: local live smoke
  entry points for official portal reach/fill validation. The cloud Vietnam
  pre-card smoke is an explicit service-role/operator harness for one selected
  application: it attests the Fly stop-before-card guard, rejects receipts and
  active/successful payment attempts, uses the atomic queue RPC plus encrypted
  registration-code handoff, and verifies card-entry readiness without taking
  or submitting a card. Arrival-card smokes
  stop before final submit unless run with `--submit` and real applicant data.
- `src/tw/**`: Taiwan Online Entry Permit (`TW_ENTRY_PERMIT`) — real
  DOM-name-attribute-driven fill of the coa.immigration.gov.tw application
  (no persistent portal account, single continuous keepAlive Browserbase
  session), email send-code CAPTCHA via the shared `src/captcha` client, and a
  hard stop with the final CAPTCHA empty before the real "確認資料" submit (a
  genuine POST to the National Immigration Agency — never clicked by
  automation). The filled session is handed to the applicant through the
  runner_job official applicant handoff (migration 0243); `src/tw/handoff.ts`
  lets the official-handoff watcher record their own submit. See
  `docs/tw-entry-permit-auto-submit-plan.md` for the full live-verification
  trail. Supersedes an earlier, unrelated `src/tw-entry-permit/` scaffold
  (Singapore-resident-only, placeholder-draft filler, 2captcha-solved final
  submit) that has been removed in favor of this implementation.
- `scripts/setup-vn-card-profile.ps1` and `scripts/start-vn-autopay-dev.ps1`:
  local-only Vietnam official-fee payment helpers. The dev start script enables
  one-time frontend card sessions by default and reads no card values in the
  terminal unless `-FixedCard` is passed. The setup script may save only
  non-sensitive card metadata such as last4/expiry/holder in ignored local
  files. Full PAN and CVV must not be committed, logged, or stored in `.env`.
- `scripts/start-local-official-helpers.ps1` / `npm run local:official-helpers`:
  local watchdog for developer smoke testing across official-helper endpoints.
  It keeps the submission-service running with Vietnam and Indonesia one-time
  card-session endpoints plus Korea local helper endpoints enabled, prefers
  port 18080, falls back when that port is already occupied, and restarts the
  worker if it exits. It must not read, log, or persist PAN/CVV values.
- `scripts/start-us-appointment-user-chrome.ps1`: local helper that starts the
  Chrome with a CDP port for the USVisaScheduling runner. If normal Chrome is
  already running, it starts an isolated VIZA automation profile under
  `output/chrome-profiles/us-appointment-cdp` so the user can keep using their
  browser. Use `-RequireDefaultProfile` only when the runner must attach to the
  user's default Chrome profile, and ask the user to close Chrome first instead
  of killing their browser process.
- `scripts/start-ph-etravel-user-chrome.ps1`: local helper that starts Chrome
  with a CDP port for Philippines eTravel. It defaults to an isolated VIZA
  automation profile under `output/chrome-profiles/ph-etravel-cdp` and prints
  the `PH_ETRAVEL_CDP_ENDPOINT` value for smoke/worker runs.
- `scripts/check-ph-etravel-browserbase-test-profile.ts`: sanitized Browserbase
  connectivity check that authenticates only as the local VIZA test client and
  reports whether its own profile/alias are available without printing PII,
  passwords, tokens, or Browserbase session credentials.
- `src/vietnam/card-session.ts` plus the health-server
  `POST /local/vietnam/card-session` endpoint: local-only one-time card handoff
  for frontend-entered Vietnam official-fee payments. It is enabled only by
  `VN_LOCAL_CARD_SESSION_ENABLED=true`, accepts localhost requests, stores PAN
  and CVV in process memory with a short TTL, and deletes the card when the
  payment worker consumes it. Do not persist these values to DB, queue payloads,
  logs, traces, `.env`, AGENTS, or profile records.
- `src/vietnam/fixed-card-payment.ts` waits a bounded period for a delayed
  Standard Chartered bank-app challenge after the payment gateway handoff and
  exits early if an official receipt or terminal payment result appears first.
- `src/vietnam/payment-resume.ts` opens each official eVisa payment-search load
  attempt in a fresh browser context. This avoids retaining a transient failed
  SPA module graph when evisa.gov.vn intermittently returns a 4xx response for
  a hashed static asset; keep `src/vietnam/__tests__/payment-resume.spec.ts` in
  sync with that fresh-context retry contract. The search CAPTCHA is exactly
  six numeric characters: send those constraints to 2captcha, report unusable
  answers, refresh the challenge, and persist only safe attempt telemetry
  (length, duration, outcome and fingerprint prefix), never the answer. If the
  challenge changes while solving, its input redraw cannot be confirmed, the
  official page rejects it, or refresh cannot be proven, discard the page and
  repeat the whole search in a new context under one shared timeout budget.
  A stable challenge may be sent to the solver even when the official Vue SPA
  reuses its initial bitmap across fresh contexts. If 2captcha fails before it
  returns any answer (bounded unsolvable/network/timeout outcomes), the same
  stable bitmap may be retried within the shared solver/time budget because no
  value reached the official portal. A structurally unusable answer that was
  never entered may retry the same stable bitmap within the bounded solver
  budget. Once an answer is entered, becomes stale, or is rejected, keep the
  fingerprint registered, use the official
  reload control, and prove that the bitmap changed before another solver
  request. If a bounded reload cannot produce a new fingerprint, stop without
  resending the answered/rejected challenge or submitting the form.
- `src/issuing/photonpay-card-provider.ts` owns durable just-in-time virtual
  card issuance. Scope cards to `government_fee_allocations` and
  `official_fee_payment_intents`, use the database issuer request id for
  restart recovery, and persist only card id plus masked PAN. PAN, expiry, CVV,
  and OTP must stay in memory. Do not call it for `client_in_portal`,
  `applicant_direct_link`, or `paper_only_no_fee` routes.
- `src/issuing/managed-card-provider.ts` selects an issuer before the durable
  claim. Prefer PhotonPay only with an exact currency BIN/account pair; use the
  vault-free `src/issuing/airwallex-card-provider.ts` fallback only for an
  explicitly configured currency capability. Active attempts never switch
  issuer on retry, and neither adapter may persist PAN, CVV, or expiry.
  Airwallex creation is application/allocation/attempt-idempotent, accepts only
  exact two-decimal official-fee amounts in explicitly allowlisted currencies,
  and requires a configured per-currency card maximum before any API call;
  it must also pass Airwallex Config Read with Remote Auth version 2 enabled
  and `default_action=DECLINED` before it claims an issuer-card attempt;
  `src/clients/airwallex-issuing.spec.ts` keeps those client-side guards covered
  without network access.
- The historical applicant-vault Airwallex adapter
  `src/issuing/escrow-card-provider.ts` was removed. Do not restore a path that
  stores PAN/CVV or creates a generic issuer card; every runtime card must pass
  through the durable application/allocation-bound issuer router above.
- `src/official-fee/execution-context.ts` resolves one explicitly consented
  VIZA-managed payment intent to one exact issuer-ready government-fee
  allocation. Issuer claims must carry that allocation id and fail closed on
  ambiguous, mismatched, unconsented, or non-issuable financial state.
- `src/official-fee/managed-payment-hooks.ts` adapts that exact execution
  context and the country-neutral issuer router into lazy card/finalizer
  callbacks for generic country runners.
- `src/official-fee/accounting.ts` records redacted official-fee attempts and
  receipts, intent outcomes, allocation review quarantine, and application
  official-fee status for country runner payments.
- `src/runners/managed-payment-boundary.ts` provides the lazy managed-card
  contract for generic e-Visa runners, strict amount/currency and receipt
  evidence gates, and an explicit staff-review state when no payment controls
  have been evidenced.
- Vietnam and Indonesia may acquire a managed issuer card only after the
  official payment page is visible. An uncertain provider or portal result must enter
  `review_required`; never issue a second card while that state is unresolved.
- `src/indonesia/card-session.ts` supports the same one-consumption, short-TTL
  memory contract for Indonesia C1/B1 official-fee payments. Local development
  uses `POST /local/indonesia/card-session`; production may use
  `POST /internal/indonesia/card-session` only on the single retained Indonesia
  Fly worker with `ID_CLOUD_CARD_SESSION_ENABLED=true`, Fly HTTP autostart, and a matching
  `INDONESIA_CARD_SESSION_INTERNAL_TOKEN` supplied as Fly/Vercel secrets.
- `GET /deploy-ready` reports whether the worker is idle and holds no
  unconsumed Vietnam/Indonesia card session or protected Korea KVAC browser
  session. `scripts/fly/deploy-legacy.sh`, `scripts/fly/deploy-indonesia.sh`,
  and `scripts/fly/deploy-south-korea.sh` must fail closed unless this endpoint
  returns HTTP 200 before secret staging and again immediately before the
  controlled cutover replacement. The Indonesia deploy retries this readiness
  check for a bounded three minutes so an initial maintenance/claim tick does
  not cause a false failure; exhausting the bound still refuses the rollout.
  Runtime secrets are staged
  into that release so secret synchronization cannot independently restart the
  single memory-backed worker.
- `src/idle-exit-controller.ts`, `src/work-availability.ts`, and
  `src/scheduled-work.ts` own Fly scale-to-zero safety. A Fly worker may exit
  cleanly only after the configured idle grace, a second five-second
  authoritative queue check, and confirmation that no protected in-memory
  payment or Korea browser session remains. Future-window arrival-card rows do
  not count as runnable work until their persisted `scheduledFor` date.
  Reading submitted DS-160 results or serving an already saved PDF must not
  reset the idle grace. Active proof jobs remain protected by the surrounding
  poll/in-flight guard and authoritative queue checks; keep both exit checks
  and protected-session checks intact.
  Health and one-time-card endpoints must listen before Machine slot
  reservation completes. A transient Supabase/Cloudflare outage keeps the
  process alive with bounded retry and no queue claims until a slot is acquired;
  it must not cause a Fly restart loop or dump gateway HTML into logs.
- `scripts/run-us-appointment-register.ts`: application-bound USVisaScheduling
  registration command. Requires `--application-id`, a consented China live job,
  its existing encrypted pending account, and actual applicant names. It reuses
  credentials, refuses created/active/verified accounts, and never overwrites
  passwords. `--browserbase` selects managed sessions; `--local-browser` is for
  intentional local debugging. It consumes current verification mail addressed
  to the immutable account alias and persists active status only with verified
  creation evidence. `--credential-config` loads only the existing writer's
  encryption key into this process. All sessions close in `finally`; logs must
  not contain passwords, endpoints, codes, links, or raw provider errors.
- Vietnam runner note/acknowledgement handling must never auto-check
  "Agree to create account by email" or similar account-creation checkboxes.
  It may auto-check required official declarations needed to continue the
  e-Visa flow, but account creation by email must remain unchecked.
- `src/alert.ts`: Resend failure alerts.
- `src/supabase.ts`: Supabase service client.

## Data Contract

- Runners read applicant answers from `visa_application_answers` first and use
  `applicant_profiles` only as a fallback or for ownership/user metadata.
- The frontend bilingual flows must materialize shared fields into
  `visa_application_answers`; do not add runner-only UI state.
- Keep per-country normalization in the runner module (`normalize.ts`,
  `field-mappings.ts`, or equivalent) so the stored answer keys stay portable.

## Current Package Progress

| Country/package | Status | Stop point / result |
| --- | --- | --- |
| US DS-160 / CEAC | Live assisted gated | Dry-run by default; live assisted requires explicit env enablement, uses CAPTCHA solving when needed, and completes applicant Sign/Submit as part of one-shot submission. |
| US B1/B2 appointment / China USVisaScheduling | Assisted-live gated | Requires `US_APPOINTMENT_ASSISTED_LIVE_ENABLED=true`, `US_APPOINTMENT_PROVIDER_ALLOWLIST=usvisascheduling`, and `US_APPOINTMENT_SUPPORTED_COUNTRIES=CN`; reads VIZA-created appointment account credentials, automates supported login/account-prep and official slot/status observation, books only after user slot selection plus payment/final approval, and must handle supported CAPTCHA, waiting rooms, policy warnings, and approval checkpoints without hiding unsupported gates or skipping user slot selection/payment/final VIZA approval. |
| France Schengen | Live assisted gated + TLS appointment scaffold | Dry-run by default; France-Visas live assisted requires explicit env enablement, can register a France-Visas account with a VIZA alias and 2captcha for the registration image CAPTCHA only, captures encrypted/redacted official references where available, and stops before final validation/payment/booking. TLScontact China appointment/payment require separate explicit env gates, use the shared mainland China center registry, and book only after backend slot observation, user slot selection, one-time payment authorization, and final approval. |
| Australia Subclass 600 | Phase 3 | Walks ImmiAccount form to Review, captures TRN/review artifact; user submits. |
| Vietnam e-Visa | Phase 3 + gated payment pilot | Fills form and stops before Pay/Submit by default; captures registration code when portal review is reached. With explicit VIZA official-fee authorization plus fixed-card pilot env flags, may continue from the official payment page until paid or a 3DS/OTP/unknown-gateway manual checkpoint appears. |
| Singapore SG Arrival Card | Live assisted | Dry-run validates `SG_ARRIVAL_CARD`; live worker uses an application-scoped VIZA alias, fills ICA's visitor or Long-Term Pass route, submits after Review, and stores the official confirmation PDF for the applicant result panel. |
| Malaysia MDAC | Live dispatch + portal evidence | Dry-run validates `MY_MDAC_ARRIVAL_CARD`; live worker dispatches to the official MDAC portal and records exact portal block/error evidence. Current official-form completion depends on MDAC portal reachability from the runner network/session. |
| Thailand TDAC | Live dispatch + Turnstile entry | Dry-run validates `TH_TDAC_ARRIVAL_CARD`; live worker dispatches to the official TDAC portal, attempts official Turnstile solving through the configured CAPTCHA provider, and records exact portal block/error evidence until the complete final-submit selector path is mapped. |
| Philippines eTravel | Live dispatch scaffold + 72-hour scheduling | Dry-run validates `PH_ETRAVEL_ARRIVAL_CARD`; live worker dispatches to `https://etravel.gov.ph`, defaults to stop-before-submit, stores portal block/error evidence, and must not mark success without official QR/reference evidence. |
| Vietnam Pre-Arrival | Live dispatch scaffold + 72-hour scheduling | Dry-run validates `VN_PREARRIVAL_DECLARATION`; live worker dispatches to `https://prearrival.immigration.gov.vn/`, records portal mismatch/error evidence, and must not mark success without official QR/reference evidence. |
| Korea e-Arrival Card | Live dispatch gated + KST scheduling | Dry-run validates `KR_E_ARRIVAL_CARD`; the shared pool injects only a VIZA-managed inbox alias, the pre-submit QA always stops before the official final action, and live success requires both an official confirmation page and issue number before PDF evidence is persisted. |
| Taiwan Online Entry Permit | `runner_job` dispatch, DOM-verified fill | `TW_ENTRY_PERMIT` fills every field via confirmed-live DOM `name` attributes (see `src/tw/**`), uploads required supporting documents, leaves the final CAPTCHA empty, and halts before the real "確認資料" submit POST — never clicks it; the live session is handed to the applicant (migration 0243). No persistent account; single continuous session with inline email-OTP verification. |
| UK Standard Visitor | Application-scoped assisted handoff | Pre-auth registration is explicitly gated; the bound resume runner fills only verified answer bindings, stops before declaration/legal acknowledgement or payment, and records needs-attention checkpoints. UK radio-fill timing may include only a fixed diagnostic code; never expose raw portal errors, labels, answers, or URLs. No real-portal completion is claimed without terminal evidence. |
| India/Sri Lanka/Cambodia/Laos/South Africa | Smoke/scaffold | Use per-country smoke scripts and status docs before promoting. |
| Italy/Egypt/Indonesia/Japan/Canada | Recon/docs or document renderer scope | Requires official-form recon and schema/runner acceptance before queue enablement. |
| Korea C-3-9 | Official e-Form + center-specific appointment flows | Frontend prioritizes Korea Visa Portal barcode e-Form generation/download and keeps Annex-17 only as fallback. `src/korea-eform/**` models official e-Form checkpoints; Shenyang VFS uses the fail-closed applicant-details contract and authenticated slot/account FSM, while other KVAC centers retain their dry-run/assisted gates pending per-center selector validation and official PDF capture. |

## Ownership Boundaries
- France-Visas registration CAPTCHA solving is allowed only for the explicit
  account-registration flow guarded by `FRANCE_ACCOUNT_REGISTRATION_ENABLED`
  and `FRANCE_REGISTRATION_2CAPTCHA_ENABLED`; login risk challenges and
  anti-bot/Cloudflare gates remain manual checkpoints.
- France TLS service-fee payment sessions must be short TTL, in-memory/local
  handoffs. Do not persist full card numbers, CVV, OTP, payment passwords, or
  official TLS cookies to DB, logs, traces, screenshots, `.env`, or AGENTS.
- France-Visas and mainland-China France TLScontact are Browserbase-only.
  Their runners must ignore country/global CDP and Bright Data endpoint
  variables, fail closed when Browserbase is disabled or unavailable, and
  never fall back to local Chromium. Use a France proxy location for
  France-Visas and a China proxy location for the mainland TLS centers. Never
  log Browserbase API keys, connection URLs, session credentials, or live-view
  URLs.
- France TLS live booking must not bypass unsupported official-site MFA,
  real-name, WAF, policy, or payment-challenge gates. Stop with structured
  checkpoint/error evidence instead of marking success.
- Keep Playwright selectors isolated in mapping files where possible.
- Keep retries and queue status transitions explicit.
- Do not move AI/RAG logic here; use `agent-backend`.
- Do not move frontend submission UI here; use `viza-fe/internal-website`.
- Never log or commit portal credentials, service-role keys, applicant
  documents, screenshots with secrets, or CAPTCHA/API keys.
- Appointment loading UI must be tied only to an active appointment job for the
  same application. Opening or revisiting the appointment page must read the
  latest VIZA DB status and must not create, rerun, or rebook a job. New
  official-site work is allowed only from explicit start, check-slots,
  check-status, select-slot, or confirm-booking actions, with backend cooldowns
  for official status and slot refreshes.

## Validation

Run from this directory:

```powershell
npm run type-check
npm run build
```

Smoke order for official-portal validation:

```powershell
npm run install-browsers
npx ts-node src/ceac/smoke.ts
# Requires FV_EMAIL/FV_PASSWORD and creates a France-Visas draft/reference:
npx ts-node scripts/run-fv-smoke.ts .\scripts\fv-answers.example.json
# Requires the authorized France TLS Browserbase configuration;
# captures official TLS WAF/login/slot/payment checkpoints:
npm run france-tls:live-smoke -- --url=https://visas-fr.tlscontact.com/en-us/login
# Requires AU_USERNAME/AU_PASSWORD, optional AU_TOTP_SECRET:
npm run au:smoke
# Public Vietnam form; stops before Pay/Submit:
npm run vn:smoke
# Read-only local/Browserbase reachability matrix for Indonesia B1/C1,
# Vietnam eVisa, SGAC, TDAC, DS-160, and France-Visas. Never fills or submits:
npm run portal:connectivity-smoke
# Browserbase Free Plan, no proxies, sequential appointment reachability.
# Optional: -- --application-id=<authorized-id> --prepare-alias
npm run appointment:free-smoke
# Offline placeholder coverage for U.S./France through final-button visibility.
# Never contacts an official portal and never clicks the final control:
npm run appointment:pre-submit-fixture
# Public arrival-card forms; stop before final Submit unless --submit is passed:
npx tsx scripts/run-mdac-smoke.ts
npx tsx scripts/run-tdac-smoke.ts
npm run ph-etravel:chrome
npx tsx scripts/run-ph-etravel-smoke.ts
# Korea KVAC/consulate center reachability only; no SMS/final booking:
npx ts-node scripts/smoke-korea-kvac-centers.ts
# UK recon/pre-auth walk:
npx ts-node scripts/walk-uk-portal.ts
```

For CEAC changes, follow `docs/ceac-smoke-test.md` and preserve diagnostics
artifacts for failures. For France smoke, delete any test draft/reference from
the France-Visas account after confirming the run.

## 2026-06-04 Local Validation Notes

- `npm run type-check` initially failed because the local `node_modules` tree did
  not contain `imapflow` even though it is declared in `package.json` and
  `package-lock.json`. Restore dependencies from the lockfile before treating
  TypeScript failures as product regressions.
- `npx ts-node src/ceac/smoke.ts` initially failed before reaching CEAC because
  the Playwright Chromium executable was missing. Run `npm run install-browsers`
  before CEAC or country smoke tests.
- `.env` contained Supabase/Resend/2captcha/OpenAI keys but no
  `FV_EMAIL`/`FV_PASSWORD`, so France live smoke could not be run until those
  credentials are provided out of band.
- After `npm install` and `npm run install-browsers`, `npm run type-check` and
  `npm run build` passed.
- US CEAC basic smoke passed on 2026-06-04:
  `npx ts-node src/ceac/smoke.ts` returned `outcome: "start_page"`,
  `detectedPageId: "start"`, heading `Apply For a Nonimmigrant Visa`. CAPTCHA
  solve smoke and full worker path were not run.
- Vietnam smoke was made executable via `npm run vn:smoke`, but the live run
  timed out after 120 seconds before reaching a terminal pre-pay/review result.
  Treat Vietnam as requiring selector/progress diagnostics before promotion.
- AU smoke harness exists via `npm run au:smoke`, but it requires
  `AU_USERNAME`/`AU_PASSWORD` and was not run in this environment.

## Related Files

- `src/ds160-extended-mappings.ts` and `src/ds160-extended-derivations.ts`
  cover the additional conditional fields without inventing applicant values.
- `src/ds160-field-contract.ts` is the checked-in seed shape, verified against
  the AST parser by `src/__tests__/ds160-field-contract.spec.ts`.
- `src/__tests__/ds160-travel-contract.spec.ts` verifies the confirmed
  B1/B2 Travel Information, payer and companion required branches, hidden
  optional controls, explicit Does Not Apply choices and checked-in lengths.
- `src/__tests__/ds160-previous-contact-contract.spec.ts` verifies the
  confirmed Previous U.S. Travel, Address and Phone, parent, and spouse
  required branches, date precision metadata, explicit unknown/NA choices,
  social-platform options, and checked-in lengths.
- `src/__tests__/ds160-remaining-live-contract.spec.ts` verifies the proven
  Passport, family, U.S. Contact, Work/Education, Additional Work, Security,
  age-gate, repeat-group, and CEAC option-source metadata.
- `src/ds160-conditions.ts`, `src/ds160-repeat-contract.ts`, and
  `src/ceac/field-contract.ts` own branch/repeat applicability in the runner.
- `src/ceac/repeat-browser-adapter.ts` and its adjacent browser tests own
  observed row scopes, Add/Remove controls, and final row read-back.

- `viza-be/submission-service/README.md`
- `viza-be/submission-service/.env.example`
- `viza-be/submission-service/src/index.ts`
- `viza-be/submission-service/src/ds160-submitted-artifacts.ts` and
  `src/__tests__/ds160-submitted-artifacts.spec.ts` own the failure-contained
  optional DS-160 proof capture/storage boundary.
- `viza-be/submission-service/src/__tests__/ds160-auto-email.spec.ts` covers
  retirement of automatic intent creation/drain, submitted-claim release after
  browser cleanup, and preservation of the official result/PDF artifact payload.
- `viza-be/submission-service/src/result-writer.ts`
- `viza-be/submission-service/src/__tests__/result-writer.spec.ts`
- `viza-be/submission-service/src/queue/__tests__/pool-result-writes.spec.ts`
- `viza-be/submission-service/src/queue/__tests__/pool-identity.spec.ts`
- `viza-be/submission-service/src/queue/requeue-runner-job.ts` and
  `src/queue/__tests__/requeue-jobs.spec.ts` own the strict
  `requeue_runner_job` RPC adapter. It returns success only for an explicit
  `true`; a false result is a concurrent conflict and must not be counted as
  requeued.
- `viza-be/submission-service/src/queue/captured-resume-recovery.ts`,
  `scripts/queue/recover-ds160-captured-resume.ts`, and
  `src/queue/__tests__/recover-ds160-captured-resume.spec.ts` own the guarded
  DS-160 captured-resume operator transition. Its usage and exact safety gates
  are documented in `docs/ds160-captured-resume-recovery.md`.
- `viza-be/submission-service/src/queue/__tests__/takeover.spec.ts`
- `viza-be/submission-service/src/queue-scheduler.ts`
- `viza-be/submission-service/src/submission-queue-claim.ts`
- `viza-be/submission-service/src/__tests__/queue-pickup-order.spec.js`
- `viza-be/submission-service/src/__tests__/queue-scheduler.spec.ts`
- `viza-be/submission-service/src/__tests__/queue-claim-rpc.spec.ts`
- `viza-be/submission-service/src/country-submissions/*`
- `viza-be/submission-service/src/korea-eform/*`
- `viza-be/submission-service/src/korea-kvac/*`
- `viza-be/submission-service/src/korea-vfs-shenyang/*`
- `viza-be/submission-service/src/types.ts`
- `viza-be/submission-service/src/inbox/alias.ts`
- `viza-be/submission-service/src/vietnam/email-status-matcher.ts`
- `viza-be/submission-service/src/resilience-gate.ts`
- `viza-be/submission-service/src/resilience-gate.spec.ts`
- `viza-be/submission-service/src/vietnam/status-tracking.ts`
- `viza-be/submission-service/src/vietnam/__tests__/status-check-lease.spec.ts`
- `viza-be/submission-service/src/france-visas/mailbox-provider.ts`
- `viza-be/submission-service/src/france-tls/*`
- `viza-be/submission-service/src/tw/*`
- `viza-be/submission-service/scripts/run-france-tls-live-smoke.ts`
- `viza-be/submission-service/scripts/run-france-tls-registration-recon.ts`
- `viza-be/submission-service/scripts/run-france-visas-browser-recon.ts`
- `viza-be/submission-service/src/france-visas/__tests__/browser.spec.ts`
- `viza-be/submission-service/src/france-tls/__tests__/browser-api.spec.ts`
- `viza-be/submission-service/src/france-tls/__tests__/slot-observation.spec.ts`
- `viza-be/submission-service/src/france-tls/__tests__/recaptcha-grid.spec.ts`
- `viza-be/submission-service/src/captcha/__tests__/two-captcha-grid.spec.ts`
- `viza-be/submission-service/src/ceac/AGENTS.md`
- `viza-be/agent-backend/src/db/schema.ts`
- `docs/prd-ds160-ceac-runtime-validation.md`
