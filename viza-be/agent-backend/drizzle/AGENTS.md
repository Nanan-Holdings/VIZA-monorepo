# Agent Backend Migrations Guide

Scope: this file applies to `viza-be/agent-backend/drizzle/**`.

## Purpose

`0192_ds160_local_payment_deferral.sql` provides service-role-only, expiring
authorization for one local CEAC queue. It preserves financial entitlements,
never authorizes the shared runner or appointments, and must be revoked after
the test. The local frontend requires an exact application-id environment gate.

This directory owns sequential SQL migrations for the agent backend Supabase
database.

`0193_us_appointment_runner_claims.sql` owns service-role-only RPCs and a
private, RLS-protected claim history for mainland-China USVisaScheduling jobs.
Claim creation locks the exact eligible appointment job and permits one active
owner. Active claims never expire or transfer automatically; reconcile any
official side effects before settling a lost worker. These RPCs do not change
the shared `runner_job` claim/cutover contract or authorize payment/booking.

`0194_disable_payment_execution.sql` disables database-side checkout, payment
confirmation, official-fee queueing, and managed-card issuance while retaining
historical payment tables and rows. It releases payment-only submission
defaults/gates, removes payment risk/fence triggers and fee cron scheduling,
and preserves consent, authorization, QA, queue ownership, and runner cutover
checks. Keep the timestamped frontend Supabase mirror byte-identical; do not
apply this migration to a remote database from local development.

`0195_ds160_submission_queue_lease_renewal.sql` adds the service-role-only
DS-160 legacy queue lease renewal RPC. It locks the exact queue row before
sampling `clock_timestamp()`, requires the current owner, an unexpired lease,
and a DS-160 processing status, and caps the renewed lease at one hour. An
expired or reclaimed worker receives no row and cannot renew the replacement
worker's lease through this RPC.

`0196_ds160_preparer_fields.sql` publishes the eleven `ds160_preparer_*`
schema rows already defined by the DS-160 seed. It upserts only those stable
`visa_type`/`field_name` keys, preserves existing field IDs, and does not
modify applicant answers or reseed the rest of the catalog. Keep the
timestamped frontend Supabase mirror byte-identical.

`0197_ds160_personal_identity_required_fields.sql` aligns DS-160 Personal
Information 1 and 2 controls that CEAC validates on Next:
`full_name_native_alphabet`, `state_of_birth`, `national_id_number`,
`us_social_security_number`, `us_taxpayer_id`,
`other_nationality_has_passport`, and
`other_nationality_passport_number`. It changes required metadata, preserves
the existing explicit Does Not Apply validation rules, and records the current
20-character CEAC passport-number limit plus the verified Personal Information
1 text limits (native name 100; other names 33; birth city/state 20). Keep the
timestamped frontend Supabase mirror byte-identical.

`0198_ds160_travel_required_fields.sql` aligns the confirmed B1/B2 Travel
Information, payer, and companion branches: required controls, verified text
limits, and the companion relationship option set. It preserves conditional
logic, repeat groups, and existing Does Not Apply rules. Keep the timestamped
frontend Supabase mirror byte-identical.

`0201_ds160_remaining_live_parity.sql` aligns the live Passport, family,
U.S. Contact, Work/Education, Additional Work, Security, age-gate, repeat-group,
and CEAC option-source metadata. It preserves applicant answers and the legacy
passport-issuance-state clearing behavior. Keep the timestamped frontend
Supabase mirror byte-identical.

`0211_archive_superseded_applications.sql` keeps only the newest application
live per applicant + country + visa type. An `AFTER INSERT` trigger archives
the older rows (skipping in-flight submission jobs, QA placeholders and
QA-archived rows) and records `superseded_by_application_id` plus
`superseded_previous_status`; an `AFTER DELETE` trigger restores them if the
superseding row is deleted. The migration backfills existing groups once.
Keep the timestamped frontend Supabase mirror byte-identical.

`0212_claim_provider_denylist.sql` recreates `claim_submission_queue_batch`
with a trailing `p_provider_denylist TEXT[] DEFAULT NULL` (NULL-provider rows
stay claimable). The Singapore legacy worker denylists `ceac_*` because DS-160
runs on its own US East worker next to the CEAC browser. The body is otherwise
the 0151 definition; service_role-only grants are re-applied. Apply it before
deploying a worker that sets `SUBMISSION_SERVICE_PROVIDER_DENYLIST`. Keep
`20261119120000_claim_provider_denylist.sql` byte-identical.

`0217_claim_uk_live_assisted.sql` restores `uk_live_assisted_pending` to the
eight-argument `claim_submission_queue_batch` status list omitted by 0212. It
preserves the provider denylist, `FOR UPDATE SKIP LOCKED` lease fence, and
service-role-only execution, and asserts those invariants against
`pg_get_functiondef` inside the migration transaction. Keep
`20261120150000_claim_uk_live_assisted.sql` byte-identical.

`0219_uk_additional_email_fields.sql` adds the official additional-email
question and its conditional answer to UK Standard Visitor without changing
application answers. Keep the timestamped Supabase mirror byte-identical.
`0220_uk_purpose_showif_values.sql` corrects four UK purpose conditional
values to match the available selection values without changing answers.
`0224_uk_telephone_contact_fields.sql` adds the observed UK telephone purpose,
type, contact-preference, and conditional explanation controls without
changing application answers. Keep the timestamped Supabase mirror
byte-identical.
`0225_uk_home_duration_months_required.sql` marks the UK home-property month
component required and constrains it to the live UKVI 0–11 range after the
official validator rejected an empty month value. Keep the timestamped
Supabase mirror byte-identical.
`0226_uk_ads_agreement.sql` adds the China-nationality ADS tour-operator
question observed on UKVI. Keep its timestamped Supabase mirror byte-identical.
`0227_uk_spending_currency_gbp.sql` aligns planned-spend and monthly-outgoings
fields with UKVI's live GBP-only amount inputs. Keep its timestamped Supabase
mirror byte-identical.

## Key Responsibilities

- Keep migration filenames sequentially numbered.
- Make migrations idempotent where practical with `IF NOT EXISTS` and
  `ADD COLUMN IF NOT EXISTS`.
- Update `src/db/schema.ts` when SQL migrations add tables or columns that
  TypeScript code uses.
- Keep service-role-only tables behind RLS unless a clear authenticated policy
  is required.

## Internal Automation Tables

The website automation loop uses:

- `payment_records`
- `invoice_requests`
- `refund_records`
- `consent_events`
- `application_signatures`
- `document_requirements`
- `application_packets`
- `application_events`
- `notification_events`
- `ocr_extractions`
- `data_privacy_requests`
- `coverage_matrix`
- `government_fee_rules`
- `pii_retention_jobs`

The current internal automation migrations are:

- `0013_internal_automation_loop.sql`: first website automation tables and
  application/application document columns.
- `0014_internal_automation_db_refinements.sql`: coverage matrix,
  government-fee rules, retention jobs, data-rights columns, and lookup
  indexes.
- `0087_application_documents_bucket.sql`: private
  `application-documents` Storage bucket and user-prefix object policies.
- `0088_travel_destination_index.sql`: Travel AI destination index, aliases,
  lazy cards, itinerary session archive, and unresolved destination queue.
- `0089_official_fee_payment.sql`: official visa fee quote, consent-linked
  intent, attempt, receipt, instrument abstraction, reconciliation, and
  application-level official-fee status columns.
- `0090_applicant_profile_bilingual_fields.sql`: applicant profile Chinese and
  English value columns used by bilingual filling UI.
- `0091_us_appointment_assistant.sql`: U.S. appointment assistant tables,
  application-level appointment columns, RLS, service-role policies, and
  lookup indexes.
- `0092_travel_local_first_enrichment.sql`: local-first Travel destination
  localization fields, attraction/assets tables, destination-card source
  metadata, and enrichment job/event history.
- `0093_ds160_live_assisted_controls.sql`: DS-160 live assisted queue/job,
  encrypted official retrieval fields, review snapshot/diff tables, and manual
  checkpoint tables. Dry-run remains the default and final applicant
  Sign/Submit remains outside automation.
- `0123_viza_knowledge_releases_and_chat_memory.sql`: versioned RAG releases,
  structured entry rules, durable per-session VIZA memory, and redacted agent
  diagnostics.
- `0124_travel_agent_conversation_state.sql`: server-owned Travel Agent state,
  optimistic versions, idempotent messages, OpenAI response continuity, and
  opt-in cross-session preferences.
- `0130_universal_profile_answers.sql`: service-only field-keyed reusable
  applicant facts synced explicitly from completed country forms and reused as
  non-overwriting autofill in future applications.
- `0094_vn_evisa_documents_and_labels.sql`: Vietnam e-Visa package document
  requirements and bilingual label metadata so the app uses official materials
  instead of generic fallback requirements.
- `0095_france_live_assisted_controls.sql`: France-Visas live assisted queue
  fields and manual checkpoint table. Dry-run remains default and final
  validation, payment, and appointment booking remain applicant-controlled.
- `0096_vietnam_live_assisted_controls.sql`: Vietnam e-Visa live-assisted
  queue stage/heartbeat fields, encrypted registration-code storage, and manual
  checkpoint table. CAPTCHA, payment, and final submit remain manual.
- `0097_ds160_live_queue_compat.sql`: DS-160 queue-level confirmation URL
  fields and a compatibility live-session table for encrypted official
  identifiers. CAPTCHA and final Sign/Submit remain manual.
- `0098_sg_arrival_card_package.sql`: Singapore SG Arrival Card package catalog
  row. It is separate from Singapore Visit Visa / SAVE.
- `0099_vietnam_payment_status_tracking.sql`: Vietnam official-fee queue links
  and redacted official status check history for applicant status refreshes.
- `0100_mdac_tdac_arrival_card_packages.sql`: Malaysia MDAC and Thailand TDAC
  package catalog rows. They are separate from eVisa/tourist visa workflows.
- `0151_kr_e_arrival_card.sql`: Korea e-Arrival Card package/catalog metadata,
  official-free fee rows, and the sequential shared-runner tuple/cancellation
  compatibility patch for `south_korea + kr_arrival_card`.
- `0152_repair_arrival_card_product_country_identity.sql`: repairs legacy
  dedicated arrival-card rows whose stored country conflicts with their product
  code, archives colliding in-flight drafts, and adds the database invariant
  that prevents another cross-country product identity. Its catalog-backed
  trigger also enforces exact linked-package identity and the canonical country
  for every product offered by exactly one country.
- `0153_france_appointment_slot_expiry.sql`: adds the ten-minute expiry
  contract and job/status/expiry lookup indexes for observed France TLS slots.
- `0154_japan_vjw_kenya_eta_products.sql`: installs the separate
  `JP_VISIT_JAPAN_WEB` arrival-declaration and `KE_ETA` travel-authorisation
  catalog rows, baseline official-fee metadata, and package-owned document
  requirements. Japan remains paper-form compatible and its delegated live
  automation is explicitly gated pending Digital Agency authorization; Kenya
  eTA is the only first-phase delegated online authorisation.
- `0155_application_inbox_aliases.sql`: adds the service-role-only,
  application-scoped alias table used by unattended portal runners so OTP and
  approval mail remain isolated between applications.
- `0157_jp_vjw_compliance_approval.sql`: records the operator-approved VJW
  compliance decision in package and fee-rule metadata while leaving runtime
  and applicant final-submission gates fail-closed.
- `0158_database_access_baseline.sql`: establishes deny-by-default future
  public-schema privileges for the `postgres` application migration owner and
  requires postflight findings for unsafe defaults owned by platform roles,
  restores the typed application-translation table
  with authenticated ownership RLS, restricts encrypted/runner/takeover state
  to service role, enables own-row RLS on `users`, switches
  `runner_queue_depth` to security-invoker, and removes the confirmed
  SECURITY DEFINER search-path/execute exposure without changing RPC identity.
- `0159_database_performance_indexes.sql`: creates three evidence-backed online
  indexes for application-scoped submission lookups and the confirmed
  `visa_chunks.document_id` / `pii_access_log.application_id` foreign-key scan
  gaps. It must run only through the non-transactional concurrent-index batch
  executor and never removes an existing index.
- `0160_agent_backend_role_timeouts.sql`: sets the `postgres` runtime role's
  `statement_timeout` and `idle_in_transaction_session_timeout` defaults to 30
  seconds. Apply it before deploying the fail-closed agent-backend runtime;
  postflight must verify the exact `pg_roles.rolconfig` entries and three new
  connections after the application/pooler connection lifecycle is recycled.
  The migration never terminates sessions or restarts PostgreSQL.
- `0161_kr_e_arrival_official_field_contract.sql`: replaces Korea e-Arrival
  combined/free-text transport and address controls with official A/S mode
  codes, mode-specific flight/ship fields, and one address-lookup record that
  derives the Korean address, English address, and five-digit ZIP together.
- `0169_jp_vjw_no_document_uploads.sql`: removes the legacy Japan VJW
  preparation-only document checklist. VIZA collects VJW traveller, trip,
  immigration, and customs answers directly; Kenya eTA uploads are unchanged.
- `0172_enable_jp_ke_shared_runner_flows.sql`: adds the exact `japan/jp_vjw`
  and `kenya/ke_eta` tuples to the on-demand shared runner enqueue, claim,
  recovery, requeue, concurrency-cap, and scale-to-zero database fences.
- `0176_inbound_email_acl.sql`: removes anonymous and signed-in mutation
  privileges from `inbound_email` after the website's Supabase and legacy VIZA
  sessions moved behind an explicit active-alias ownership check. Authenticated
  callers retain policy-scoped SELECT and service-role workers retain full
  access; rows, policies, and RLS state are unchanged.
- `0177_audit_log_rls_initplan.sql`: preserves the two applicant-owned SELECT
  policies on credential and PII audit logs while
  evaluating the authenticated user identity once per statement. It changes no
  rows, relation privileges, policy identities, or service-role behavior; keep
  its Supabase migration mirror byte-identical.
- `0178_account_action_log_rls_initplan.sql`: preserves both the direct user-id
  and applicant-profile ownership paths of the account-action audit-log SELECT
  policy while evaluating each authenticated-user lookup once per statement.
  The migration captures and rechecks the policy OID and raw relation ACL in
  the same transaction so identity or privilege drift aborts the batch.
  Keep its Supabase migration mirror byte-identical; `consent_event` is not part
  of this migration.
- `0179_jp_vjw_official_accommodation_fields.sql`: adds the official VJW
  prefecture and city/ward/town inputs and enforces the observed 10-15 digit
  Japan accommodation contact-number contract in the DB-driven form schema.
- `0180_consent_event_rls_initplan.sql`: reconciles the historical Drizzle and
  website-only consent policy definitions against the metadata-only production
  catalog, preserves production's direct user-id plus applicant-profile
  ownership paths, and evaluates each authenticated-user lookup once per
  statement. It captures and rechecks the policy OID, normalized policy hashes,
  and raw relation ACL in the same transaction; keep its Supabase mirror
  byte-identical.
- `0181_applicant_single_path_rls_initplan.sql`: preserves the four
  production-confirmed single-path ownership policies on `applicant_secret`,
  `notification_preferences`, and `staff_chat_thread` while evaluating the
  authenticated user identity once per statement. It keeps policy OIDs,
  commands, PUBLIC roles, policy counts, RLS state, and relation ACLs unchanged;
  keep its Supabase mirror byte-identical.
- `0182_supporting_doc_submission_rls_initplan.sql`: preserves the sole
  supporting-document submission SELECT policy and its two-hop application to
  applicant ownership path while evaluating `auth.uid()` once per statement.
  It keeps policy/relation OIDs, the PUBLIC role, command, policy count, RLS
  state, and relation ACL unchanged; keep its Supabase mirror byte-identical.
- `0183_notification_preferences_policy_dedupe.sql`: removes only the
  redundant permissive SELECT policy after proving its predicate is identical
  to the surviving ALL policy. It pins both pre-policy contracts and preserves
  the surviving policy OID, PUBLIC role, relation identity, ACL, and RLS state;
  keep its Supabase mirror byte-identical.
- `0184_jp_ke_cancel_pending_submission.sql`: extends the application-first,
  null-lease cancellation RPC to Japan VJW and Kenya eTA pending/scheduled
  legacy queue states. Keep its Supabase migration mirror byte-identical.
- `0101_vn_evisa_official_form_parity.sql`: Vietnam e-Visa official portal
  form parity fields, conditional tables, ward/commune metadata hooks, and
  official date/expense/insurance validation rules.
- `0102_vn_evisa_photo_face_rules.sql`: Vietnam e-Visa photo/passport upload
  metadata, 2MB official image limits, face-match hints, and passport expiry
  validity relative to the e-Visa start date.
- `0104_ph_etravel_accounts.sql`: Philippines eTravel/eGovPH official account
  records, reused per applicant before creating a new VIZA inbox-alias account.
- `0095_universal_profile_documents.sql`: reusable Universal Profile passport
  document records, creation-time application profile snapshots, and answer
  source metadata for profile autofill provenance.
- `0105_submission_queue_claim_locks.sql`: legacy `submission_queue` claim
  leases and service-role RPC using `FOR UPDATE SKIP LOCKED` for horizontally
  scaled submission-service workers.
- `0107_indonesia_official_evisa_packages.sql`: Indonesia C1 and B1 official
  eVisa package catalog rows and provider metadata.
- `0108_indonesia_b1_evoa_document_requirements.sql`: Indonesia B1 e-VoA
  official document checklist, replacing the generic proof-of-funds fallback
  with passport/photo, return-or-onward ticket, and passport-validity support
  materials.
- `0109_taiwan_overseas_cn_tourism_entry_permit.sql`: Taiwan package catalog
  and official document requirements for mainland Chinese passport holders
  resident in Singapore; keep it separate from Taiwan arrival-card concepts.
- `0111_vietnam_evisa_status_tracking_delivery.sql`: service-only Vietnam
  tracking rows, idempotent daily queueing, atomic claims, email/user audit
  fields, and private official-PDF delivery pointers.
- `0112_inbound_email_alias_forwarding.sql`: delivery and retry state for
  forwarding VIZA alias inbox messages, including official OTP, QR, and PDF
  correspondence, to the applicant's real profile email.
- `0114_appointment_slot_check_timestamp.sql`: last official appointment-slot
  observation timestamp used by France appointment cooldown and recovery state.
- `0115_france_tls_applicant_profile_parity.sql`: adds the TLScontact China
  origin-departure date and French-overseas-territory questions to the France
  Schengen review form before the cloud runner opens the official profile.
- `0116_vietnam_cloud_only_queue_claim.sql`: introduces the dedicated,
  service-role-only claim RPC for `vn_cloud_live_pending`, keeping Vietnam
  e-Visa production jobs invisible to older local queue consumers.
- `0117_vietnam_prearrival_queue_claim.sql`: adds Vietnam Pre-Arrival dry-run,
  scheduled, and live pending states to the atomic legacy queue claim RPC so
  cloud workers do not depend on the unlocked compatibility fallback.
- `0118_official_fee_queue_isolation.sql`: serializes Vietnam/Indonesia
  official-fee enqueue operations per application, supersedes stale work and
  manual checkpoints, and enforces one active payment browser job per
  application/provider.
- `0119_submission_retry_queue_isolation.sql`: makes generic retry enqueue a
  per-application transaction, reuses an already-active job, expires stale
  checkpoints, and enforces one active submission job per application.
- `0120_vn_evisa_strict_validity_range.sql`: requires the Vietnam e-Visa
  validity end date to be at least one calendar day after its start date,
  matching the official portal's strict date-order validation.
- `0121_ds160_consular_post.sql`: adds the required CEAC China issuing-post
  selector to the DS-160 form using the live official location codes.
- `0125_backfill_account_alias_forwarding_consent.sql`: promotes accepted
  application-alias forwarding consent into the canonical consent event used
  by queue and email-worker authorization checks.
- `0126_sgac_country_runner_retry.sql`: adds the SGAC country-runner retry RPC
  and compatibility mapping for queued runner jobs.
- `0127_runner_pool.sql`: adds typed six-country `runner_job` scheduling,
  service-role-only atomic enqueue/claim RPCs, country concurrency caps, ten
  logical Machine lease slots, sticky-service priority, scheduled availability,
  lease recovery, and the shared-pool depth view.
- `0128_dedupe_visa_packages.sql`: removes the unused duplicate Japan and South
  Korea package rows, preserves referenced canonical rows, and adds a
  case-insensitive country/visa-type uniqueness guard.
- `0129_indonesia_sticky_runner.sql`: migrates queued Indonesia B1/C1 jobs out
  of the generic pool, adds the sticky Indonesia Machine slot/claim RPC,
  excludes Indonesia from legacy and pool claims, and prevents new simplified
  Indonesia `runner_job` inserts.
- `0131_client_bootstrap_concurrency.sql`: adds the service-only first-login
  request table and atomic bootstrap/destination-selection RPCs so client
  navigation does not depend on check-then-insert request chains.
- `0132_reviewed_entry_rules_and_product_recommendations.sql`: adds reviewed
  rule evidence, policy expiry/review metadata, structured product
  recommendations, the `not_applicable` outcome, and the 77-row publication
  gate for the first audited passport matrix.
- `0133_harden_visa_knowledge_promotion.sql`: removes inherited anonymous and
  signed-in execution grants from knowledge promotion and keeps it service-only.
- `0134_form_assistant_sessions.sql`: durable application-scoped Form Filling
  Assistant sessions/messages, idempotency keys, validation state, indexes,
  answer provenance columns, explicit grants, and authenticated ownership RLS
  policies.
- `0135_retire_indonesia_b211a.sql`: retires obsolete Indonesia B211A catalog
  rows without deleting historical records, and changes application/form-field
  defaults to the canonical `ID_C1_TOURIST` product code.
- `0136_form_assistant_required_checkbox_rules.sql`: marks the Philippines
  eTravel privacy declarations and Taiwan permit terms as true-only required
  acknowledgements for consistent form and assistant validation.
- `0137_queue_worker_leases_and_runtime_claims.sql`: adds atomic notification
  claims with conditional ack/nack and DLQ settlement, Vietnam status-check
  worker leases with safe completion/failure RPCs and provider-filtered/
  targeted submission-queue claims.
- `0138_bounded_queue_maintenance.sql`: adds a bounded, service-role-only
  atomic stale-processing cleanup RPC and an index matching its heartbeat/status
  cutoff scan; callers run it as low-frequency maintenance rather than per poll.
- `0149_concurrency_phase_two.sql`: supersedes the global runner-pool advisory
  claim lock with country-cap row serialization, bounded one-row lease recovery,
  and partial indexes for queued ordering, running-country counts, lease
  expiry, and one-live-job-per-worker fencing. The service-role-only
  `claim_runner_pool_job`, `complete_runner_pool_job`, `renew_runner_pool_job`,
  and `fail_runner_pool_job` RPCs are `SECURITY DEFINER`, use an empty
  `search_path`, ignore caller-supplied timestamps in favor of
  `clock_timestamp()`, and grant execution only to `service_role`. Each locks
  the exact owner row, mints a generalized full OLD/NEW-row capability, and
  lets the permanent `BEFORE UPDATE` fence consume only that capability;
  metadata-only writes are the sole direct exception. Recovery is just one
  capability operation among the full-row lifecycle set, not a separate
  expired-row bypass.
  The service-role-only `write_runner_pool_submission_result` RPC locks the
  exact live owner, samples the post-lock database clock, and atomically writes
  the application result while changing application status only for
  `submitted`. The migration also carries the
  `defer_vn_official_status_check` RPC used to return provider-gate-denied
  status checks to the queue without consuming an admission attempt. Phase-two
  admission is restricted to the six canonical country/flow tuples and uses
  application-first locking; queued inserts and requeues are guarded against
  staff-review races, while active reuse requires an exact country/flow match.
  Claim candidate scans exclude staff-review applications, and the queued to
  running trigger takes the application mutex with `NOWAIT` before consuming a
  claim capability. Claiming mints and consumes a full old/new-row `claim`
  capability, and a `BEFORE INSERT` guard rejects direct running rows. The
  service-role-only `claim_takeover_session`,
  `cancel_application_submission`, `requeue_runner_job`, and
  `settle_runner_job_takeover` RPCs use exact row locks/capabilities. Takeover
  claims are kind-fenced and same-claimant idempotent; settlement requires the
  claimant's `claimed` session, writes only bounded string-valued answer JSON,
  derives the answer count, and atomically updates answers, queue/job,
  application, session, and takeover action-log state. Review pause atomically
  marks the application, pauses active legacy queue rows, and then pauses
  runner jobs under the application-first mutex.
  Apply this as a controlled-drain-only migration: pause enqueue/wakes, drain
  running jobs to zero, stop BASE workers, apply the migration, deploy strict
  RPC callers, smoke test, then resume workers.
  The same migration also installs the private shared claim core and the
  service-role-only `claim_runner_pool_load_test_job` wrapper. Its
  `runner_private.runner_load_test_config` row is owner-only, seeded disabled,
  and must be enabled/disabled out-of-band for an exact staging/local-test
  project; the load harness must never toggle it. Scoped claims require the
  synthetic application/metadata/correlation marker and never scan production
  rows. The global probe takes a private advisory lock, uses an effective
  per-country cap of ten, and counts all canonical running rows while leaving
  `runner_concurrency_cap` unchanged.
- `0150_vn_status_settlement_fence.sql`: replaces Vietnam official-status
  worker leases with a monotonic `BIGINT` lease generation and exact
  generation-bearing service-role RPCs for claim, renew, defer, fail, and
  complete. Settlement locks application, status-check, and tracking rows in
  that order, derives result state and bounded notification payloads, preserves
  legacy artifact paths, and atomically records deterministic full-SHA eVisa
  documents, events, bounded retry rows, and failure backoff. Legacy
  worker-only signatures are removed for the controlled cutover; callers must
  pass the generation returned by claim.
- `0156_concurrency_stable_speed.sql`: adds the service-role-only exact-owner
  machine-slot renewal RPC, queue/capacity health views for the six canonical
  shared-runner tuples and ten logical slots, and bounded non-PII claim/start
  timing samples. It does not change runner caps or slot allocation.
- `0139_dedupe_ongoing_applications.sql`: consolidates duplicate in-flight
  applications and enforces one ongoing row per applicant/country/visa type
  while preserving completed submission history; QA dry-run rows are isolated
  from deduplication and the customer uniqueness gate.
- `0140_prevent_qa_placeholder_submission.sql`: rejects synthetic QA answers on
  ordinary applications, blocks QA-marked data from live runner queues, and
  removes previously persisted QA sentinels from reusable/customer data.
- `0141_block_known_qa_account_sentinel.sql`: patches already-migrated databases
  to reject and remove the historical dedicated-QA WeChat sentinel.
- `0142_managed_card_issuer_router.sql`: permits PhotonPay and Airwallex card
  identities while preserving exact application/allocation/payment-intent
  binding in the service-only issuer-aware card-attempt claim RPC.
- `0143_scrub_uk_submission_result_credentials.sql`: removes legacy UK portal
  URLs, usernames, and password/cipher fields from customer-readable
  `applications.submission_result`; credentials remain only in `uk_accounts`.
- `0144_exclude_qa_drafts_from_ongoing_uniqueness.sql`: rebuilds the ongoing
  application uniqueness index so isolated schema-QA drafts can coexist with
  one real customer application for the same country and visa type.
- `0145_protect_issuer_card_attempt_leases.sql`: prevents a different worker
  from overwriting an unexpired issuer-card claim lease while preserving
  same-worker renewal and expired-lease recovery.
- `0146_vietnam_payment_registration_code_handoff.sql`: carries an existing
  encrypted Vietnam registration code into the next isolated payment queue row
  for the same application/provider without exposing the code in RPC payloads.
- `0147_uk_passport_upload_document_slot.sql`: maps the UK passport upload to
  the `passport_bio_page` application-document slot so it cannot be treated as
  an ordinary file-path answer.
- `0148_five_tourist_country_packages_and_documents.sql`: corrects the Canada,
  Türkiye, India, Saudi Arabia, and UAE tourist-product catalog boundaries and
  installs their audited Document Center requirements outside the answer
  schema.
- `0162_uae_tourist_document_contract.sql`: corrects the installed ICP
  transaction-783 checklist after live service-card verification: exact bank
  and UAE insurance review traits, optional identity evidence, and
  accommodation evidence requested only by the authenticated form.
- `0150_public_status_tracking.sql`: turns the latest-only portal canary row
  into an evidence-backed public status model with append-only observations,
  incidents, bilingual labels, and service-only RPCs.
- `0163_enable_five_tourist_runner_claims.sql`: routes Canada, Turkiye, India,
  Saudi Arabia, and UAE jobs through the retained on-demand shared pool while
  preserving per-country limits, slot-bound claims, lease recovery, and
  scale-to-zero depth accounting.
- `0164_application_document_review_integrity.sql`: prevents applicants from
  manufacturing privileged document-review fields or reviewed statuses.
  Applicant writes may only use clear `uploaded`/`missing` owner states, and
  legacy `validated`, `accepted`, `approved`, `verified`, or `ready` rows are
  reset for staff re-review without resurrecting rejected or deleted files.
- `0165_runner_needs_human_settlement.sql`: extends the exact live-owner
  failure RPC so applicant/operator checkpoints settle as terminal
  `needs_human` without consuming a retry or weakening the worker lease fence.
- `0166_kr_e_arrival_transport_visibility.sql`: repairs the installed Korea
  e-Arrival Card flight/ship visibility expressions to use the bare official
  A/S option codes understood by the DB-driven form evaluator.
- `0167_database_function_execution_baseline.sql`: fixes the namespace lookup
  path for nine legacy SECURITY INVOKER helpers without replacing their bodies
  or identities. Retention/purge helpers become service-role-only;
  `match_visa_chunks` remains available only to authenticated and service-role
  callers, while the harmless ISO-week helper retains its existing execution
  policy. Keep its Supabase migration mirror byte-identical.
- `0168_core_rls_initplan.sql`: preserves the identities and ownership
  semantics of the eleven audited applicant/application/document/queue RLS
  policies while evaluating the authenticated user identity once per statement.
  Keep its Supabase migration mirror byte-identical.
- `0170_chat_rls_initplan.sql`: preserves nine authenticated chat and Travel AI
  ownership policies while evaluating the caller identity once per statement;
  the separate service-role chat policy remains untouched. Keep its Supabase
  migration mirror byte-identical.
- `0171_user_packages_rls_initplan.sql`: preserves the single authenticated
  user-package SELECT policy while evaluating the caller identity once per
  statement. Keep its Supabase migration mirror byte-identical.
- `0173_notification_signature_rls_initplan.sql`: preserves the two audited
  applicant-owned notification/signature SELECT policies while evaluating the
  caller identity once per statement. Keep its Supabase migration mirror
  byte-identical.
- `0174_inbound_email_rls_initplan.sql`: preserves the applicant inbox SELECT
  policy, including quarantine and retired-alias filtering, while evaluating
  the caller identity once per statement. Service-role mailbox consumers and
  the table ACL remain unchanged; keep its Supabase migration mirror
  byte-identical.
- `0175_expand_runner_result_statuses.sql`: expands the exact-owner shared-pool
  result writer to accept the canonical Japan QR, Kenya approval/rejection,
  and needs-attention/blocked statuses. Keep its Supabase migration mirror
  byte-identical.
- `0185_admin_access_entitlements.sql`: adds service-owned applicant high-access
  grants, application-scoped submission entitlements, admin memberships and
  single-use registration invite digests. It links payment records to orders,
  bootstraps existing administrators, hardens `handle_new_user`, and installs
  fail-closed queue/application payment fences plus refund/dispute review
  events. Keep the frontend Supabase migration byte-identical.
- `0186_jp_vjw_official_control_parity.sql`: publishes the reviewed VJW 3.16
  dropdown/autocomplete masters and exact visible control types. It is ordered
  before the two label-only Japan migrations and remains byte-identical to its
  timestamped frontend Supabase mirror.
- `0187_jp_vjw_chinese_option_labels.sql`: adds Simplified Chinese display
  labels without changing official stored codes or English values. Keep its
  timestamped frontend Supabase mirror byte-identical.
- `0188_jp_vjw_simplified_chinese_admin_labels.sql`: removes residual Japanese
  kana from municipality display labels without changing official romanized
  values. Keep its timestamped frontend Supabase mirror byte-identical.
- `0194_disable_payment_execution.sql`: disables all database payment execution
  entrypoints and payment-only submission fences without deleting historical
  payment data. Legacy RPC identities remain as fail-closed
  `payments_disabled` stubs; ordinary consent/QA/queue/runner checks remain.
  Keep the timestamped frontend Supabase mirror byte-identical.
- `0195_ds160_submission_queue_lease_renewal.sql`: renews a live DS-160 legacy
  `submission_queue` lease only for its current service worker and only while
  the row remains in a DS-160 processing state; stale or reclaimed workers
  receive an empty result.
- `0196_ds160_preparer_fields.sql`: publishes the eleven DS-160 Sign and
  Submit preparer fields from the existing seed contract through a stable-key
  upsert; it preserves field IDs and never changes applicant answer rows.
- `0197_ds160_personal_identity_required_fields.sql`: aligns CEAC-required
  Personal Information 1 and 2 identity controls, preserves explicit Does Not
  Apply rules, and records the verified text-length limits. Keep its frontend
  Supabase migration mirror byte-identical.
- `0198_ds160_travel_required_fields.sql`: aligns the confirmed Travel
  Information, payer, and companion branch metadata and preserves all
  conditional/repeat contracts. Keep its frontend Supabase migration mirror
  byte-identical.
- `0199_ds160_previous_travel_contact_required_fields.sql`: aligns the
  confirmed Previous U.S. Travel, Address and Phone, parent, and spouse
  branches with CEAC-required flags, lengths, date precision, social-platform
  options, and explicit Does Not Apply/Do Not Know conditions. Keep its
  timestamped frontend Supabase migration mirror byte-identical.
- `0200_ds160_telecode_validation.sql`: aligns the Personal Information 1
  telecode controls with CEAC's four-digit-group format and 20-character
  limit; the surname remains required while given names are optional. Keep
  its timestamped frontend Supabase migration mirror byte-identical.
- `0201_ds160_remaining_live_parity.sql`: aligns the remaining live Passport,
  family, U.S. Contact, Work/Education, Additional Work, Security, age-gate,
  repeat-group, and CEAC option-source metadata. Keep its timestamped frontend
  Supabase migration mirror byte-identical.

## Guardrails

- `0190_public_status_aggregate_once.sql`: groups visible portal history once
  before building daily, per-monitor, and overall uptime JSON. Preserve the
  calendar-day versus rolling-time windows, future observations, weighted
  ratios, public field whitelist, and service-only RPC ACL/OID. Its preflight
  rejects a missing or drifted function; keep the timestamped mirror and
  migration-governance SHA-256 byte-identical.

- Do not add final official-site payment/booking/submission automation to this
  automation scope. DS-160 live assisted tables may store audited handoff,
  review-diff, and manual-checkpoint state only.
- U.S. appointment tables may track dry-run/manual checkpoint state only. Keep
  sensitive official-portal credentials, cookies, CAPTCHA answers, MFA codes,
  payment card data, and raw screenshots out of these migrations.
- Do not drop or rewrite existing tables without explicit user approval.
- Do not commit secrets or environment-specific values.

## Validation

Run from `viza-be/agent-backend` when database access is available:

```powershell
npm run db:migrate
npm run type-check
```
# Migration 0202

`0202_ds160_live_catalog_reconciliation.sql` corrects fourteen metadata differences
found by comparing production after 0197–0201 with the B1/B2 seed: companion
lengths, petition order, spouse visibility, partner requiredness, the contact
hours branch, and the preparer NA label. It does not modify applicant answers.
Its frontend mirror is `20260921060000_ds160_live_catalog_reconciliation.sql`.
Production applied 0197–0201 atomically as `20260921185118` and 0202 as
`20260921185319`. The resulting 337 DS-160 rows matched the seed for field type,
requiredness, step/order, conditional logic, and all non-copy validation rules.

# Migration 0203

`0203_ds160_specific_travel_single_block.sql` removes repeat metadata from the
six conditional arrival/departure fields. CEAC exposes one such block; the
`planned_locations` and `trip_purpose` groups remain repeatable. The migration
changes metadata only and preserves existing applicant answer rows, including
historical suffixed keys. Keep its frontend mirror
`20260922000000_ds160_specific_travel_single_block.sql` byte-identical.

# Migration 0204

`0204_ds160_form_control_types.sql` aligns the CEAC `sex` select control while
preserving its male/female options, aligns the former-spouse count with CEAC's
text control (`maxLength` 2 plus the numeric UI pattern), aligns the
marriage-ended explanation with CEAC's 4000-character textarea, and marks the
duplicate present-employer `job_title` as `legacy_compatibility_only`. It is
metadata-only and preserves existing applicant answers and aliases. The count
pattern is a local numeric input guard; it does not claim an independently
verified CEAC server-side range. Keep its frontend mirror
`20260922010000_ds160_form_control_types.sql` byte-identical.

# Migration 0205

`0205_ds160_explanation_textareas.sql` changes the marital-status OTHER,
passport-document-type OTHER, and present-occupation OTHER explanation fields
to textareas after their live CEAC controls were observed as textareas with
4000-character limits. It updates only field metadata, not saved answers. Keep
its frontend mirror `20260922020000_ds160_explanation_textareas.sql` byte-identical.

# Migration 0206

`0206_ds160_official_email_queue.sql` adds the service-role-only,
empty-search-path DS-160 official confirmation-email and proof-download queue
RPCs. Enqueue locks the application and profile owner, validates the submitted
US result and recipient digest shape, serializes active queue and runner jobs,
and persists
the request/send metadata in `ceac_result_payload`. Start and reserve require
the exact live queue owner and lock timestamp; reserve is the one-shot
database-clock send fence. Settlement accepts only sent/unknown/unsent-failed
states after browser cleanup and clears the exact lease atomically. The
frontend mirror
`viza-fe/internal-website/supabase/migrations/20260929000000_ds160_official_email_queue.sql`
must remain byte-identical. The API and worker perform the actual auth email
digest check because the service role does not have `auth.users` SELECT access.

# Migration 0207

`0207_preserve_ds160_proof_stale_results.sql` excludes `ceac_proof` from
generic stale maintenance so proof failures cannot overwrite a submitted
application result. It also excludes every `ds160_proof_*` status, covering
legacy recovery rows whose original provider remains `ceac_live`.
Expired email jobs use 0206's explicit authenticated retry
path, preserving the pre-send versus reserved-send distinction. Other stale
jobs are eligible only after their lease expires. Preserve the later Korea
status additions, service-only ACL and existing non-proof terminal behavior.
Keep `20260930102445_preserve_ds160_proof_stale_results.sql` byte-identical.
The synthetic PostgreSQL fixture under `src/tests/` verifies behavior and
rolls back; it is not a production maintenance command.

## Isolated U.S. appointment release

`0193_us_appointment_runner_claims.sql` adds private exact-owner execution claims for CN USVisaScheduling. It does not change shared runner RPCs. Active claims require reconciliation rather than expiration takeover.

## Official applicant handoff

`0209_official_applicant_handoff.sql` lets a legacy `submission_queue` runner
hand a kept-alive official session to the owning applicant, who submits and
pays on the official site. It adds nullable `takeover_session.submission_queue_id`
(exactly one of `job_id` / `submission_queue_id` per row) and service-role-only
RPCs: `open_` (exact live lease owner; atomically writes the applicant result
and releases the lease), `claim_` (exact applicant, unexpired), a brief watch
lease, `settle_` (`pending`; `submitted` with official receipt evidence after
an applicant claim, which keeps the session claimable so the applicant can
return to pay; `closed` at expiry or on official completion; `abandoned` for an
unsubmitted handoff after expiry), applicant cancellation
(`cancel_official_applicant_submission`, with `submission_queue.cancel_requested_at`
for runs in progress; `open_` refuses a cancel-requested row), and applicant regeneration
capped at three handoffs per application per rolling 24 hours. Providers are
allowlisted in `official_handoff_queue_prefix()`; add one only after its runner
stops before the official final submit. The Taiwan RPCs in 0149 are unchanged.
Keep `20261113120000_official_applicant_handoff.sql` byte-identical.

`0210_official_handoff_session_lost.sql` replaces only
`settle_official_applicant_handoff`, adding the `lost` outcome for a portal
that logged the session out before expiry: an unsubmitted handoff is abandoned
immediately (result gets `officialSessionLost`), a submitted one is closed.
All 0209 ownership, lease, and evidence checks are unchanged. Keep
`20261118090000_official_handoff_session_lost.sql` byte-identical.

`0213_france_accommodation_postcodes.sql` adds `host_postcode` (step 8, after
the host address) and `accommodation_postcode` (step 9, after the
accommodation address) to `EU_SCHENGEN_C_SHORT_STAY`, shifting later fields of
those steps down by one. France-Visas requires a postcode; the worker no longer
invents one and fails with `france_answers_invalid` when it is missing.
Idempotent. Keep `20261119140000_france_accommodation_postcodes.sql`
byte-identical.

`0214_france_form_wording.sql` rewrites the question wording of
`EU_SCHENGEN_C_SHORT_STAY`: questions that map to a box on the harmonised
Schengen form (Visa Code Annex I) take its English verbatim, and every question
gets an explicit `validation_rules.label_zh` so the client stops deriving
Chinese from field names. Only `label` and `label_zh` change. Idempotent. Keep
`20261120120000_france_form_wording.sql` byte-identical.

`0215_uk_account_application_scope.sql` adds the nullable, unique
`uk_accounts.application_id` binding to `applications`, deliberately leaves
historical unbound rows untouched, retains legacy `(applicant_id, email)` only
for NULL-bound rows, and removes applicant-facing access so encrypted UK
credentials remain service-role-only. Keep its frontend mirror
`20261120130000_uk_account_application_scope.sql` byte-identical. Do not add a
production approved-batch source ref until the release commit is reviewed.

`0216_france_submission_centre.sql` adds the required `submission_centre`
select to `EU_SCHENGEN_C_SHORT_STAY` (step 7, after the overseas-territories
question): the 15 mainland-China TLScontact centres, values are centre keys
(`changsha`, ...). France-Visas step 1 needs the city of submission; the worker
matches the chosen city against the live dropdown. Idempotent. Keep
`20261120140000_france_submission_centre.sql` byte-identical.

`0218_france_school_contact_fields.sql` adds `school_city`, `school_country`
and `school_email` (required, step 6, students only) to
`EU_SCHENGEN_C_SHORT_STAY`, and makes `school_phone` and `employer_email`
required. France-Visas' employer / educational-establishment section needs the
name, street, city, phone and e-mail; the worker fills it from the school
answers for students. Idempotent. Keep
`20261121140000_france_school_contact_fields.sql` byte-identical.

`0221_official_handoff_vietnam.sql` adds `vietnam_evisa_live` (prefix `vn_`)
to `official_handoff_queue_prefix()` and the `vn_` statuses to the watch
lease, regeneration, and cancel status lists. Vietnam work is enqueued and
regenerated as `vn_cloud_live_pending` (claimed by the cloud worker), which
cancel treats as queued work. Ownership, lease, and evidence checks are
unchanged. Keep `20261119090000_official_handoff_vietnam.sql` byte-identical. It was
written and applied to production as 0211 on 2026-11-19, before main's
`0211_archive_superseded_applications.sql`; it was renumbered to 0221 when the
Vietnam branch was rebased. It touches only the handoff functions above, which
0211-0220 do not redefine, so the order of application does not matter.

`0222_france_accommodation_contact_required.sql` makes `accommodation_phone`
and `accommodation_email` required on `EU_SCHENGEN_C_SHORT_STAY` (shown only for
hotel/rented stays) with Chinese helper text. France-Visas step 5 requires the
host organisation's telephone and e-mail; VIZA also uses them for the hotel
reception contact. Idempotent. Keep
`20261121170000_france_accommodation_contact_required.sql` byte-identical.

`0223_france_option_labels_zh.sql` sets `label_zh` on the choice options of
`EU_SCHENGEN_C_SHORT_STAY` (yes/no, civil status, document type, purpose,
entries, accommodation, sponsor, EU family, host status) and repairs the
mis-encoded `fv_business_segment` J / M / OTH labels. Only option `label_zh`
changes. Idempotent. Keep `20261125090000_france_option_labels_zh.sql`
byte-identical.

`0228_france_queue_result_columns.sql` adds `fv_result_payload`,
`fv_application_reference` and `appointment_status` to `submission_queue`.
0013 and 0095 declared them, but production never received them, so the
France worker silently dropped its run results (failure details, captured
field lists), the draft reference and the appointment status. Additive,
idempotent; RLS is unchanged. Keep
`20261128200000_france_queue_result_columns.sql` byte-identical.

`0229_uk_parent_nationality_history.sql` adds the UK Standard Visitor
questions `father_had_always_same_nationality` / `mother_had_always_same_nationality`
(yes/no) and `father_nationality_at_birth` / `mother_nationality_at_birth`
(country, shown on No). Access UK's parentOneDetails / parentTwoDetails pages
require `parent.hadAlwaysSameNationality`, which the form never asked, so live
runs stopped on the mother's page. Step 4 parent rows become father 10-15 and
mother 16-21 through a guarded shift. No answers change; idempotent. Keep
`20261129220000_uk_parent_nationality_history.sql` byte-identical.

`0230_uk_family_and_travel_companions.sql` adds UK Standard Visitor step 7
questions at display orders 20-28: `has_family_in_uk`,
`travelling_in_organised_group` + `organised_group_name`, and
`travelling_with_non_partner` + `companion_given_names` / `companion_surname`
/ `companion_nationality` / `companion_relationship` (codes for the seven
official options) / `companion_relationship_other`. Access UK's familyInUk,
travellingWithOtherPeople and travellingWithOtherPeopleDetails pages require
them; run 40441c2e stopped on familyInUk. No answers change; idempotent. Keep
`20261129233000_uk_family_and_travel_companions.sql` byte-identical.

`0231_uk_times_travelled_other_countries.sql` adds the UK Standard Visitor
step 6 radio `times_other_country` (codes `zero` / `once` / `2_to_5` /
`6_or_more`) with Access UK's own wording, recorded by live run f462cad5:
"Travel to Australia, Canada, New Zealand, USA, Switzerland or the European
Economic Area", Zero / Once / 2 to 5 times / 6 or more times. The
timesTravelledToOtherCountries page requires it. No answers change;
idempotent. Keep `20261130010000_uk_times_travelled_other_countries.sql`
byte-identical.

`0232_uk_terrorist_views.sql` adds the UK step 12 radio `terrorist_views` and
its Yes-only details textarea `terrorist_views_details`, with the wording live
run 975bc843 recorded on Access UK's standardTerroristActivities page
(terroristViewsExpressed). The other two questions on that page were already
asked. No answers change; idempotent. Keep
`20261130020000_uk_terrorist_views.sql` byte-identical.

`0233_uk_extremism_questions.sql` adds the UK step 12 radios
`extremist_org_member` and `extremist_views`, each with a Yes-only details
textarea (`extremist_org_details`, `extremist_views_details`), worded as live
run 2b5f03a1 recorded them on Access UK's standardExtremistActivities page.
No answers change; idempotent. Keep `20261130030000_uk_extremism_questions.sql`
byte-identical.

`0234_uk_espionage_question.sql` adds the UK step 12 radio
`espionage_involvement` and its Yes-only `espionage_details`, worded as live
run ce46b3db recorded them on Access UK's standardEspionage page ("Espionage
or sabotage"), which the runner now binds. No answers change; idempotent.
Keep `20261130040000_uk_espionage_question.sql` byte-identical.

`0235_uk_good_character_questions.sql` adds the UK step 12 radios
`non_uk_government_activities` (personOfGoodCharacter) and
`other_character_information` (anyOtherInfo), each with a Yes-only details
textarea, worded as live run b0684f2c recorded them on Access UK's
standardPersonOfGoodCharacter page. The page's middle question is the
existing `bad_character`. No answers change; idempotent. Keep
`20261130050000_uk_good_character_questions.sql` byte-identical.

`0236_uk_employment_history.sql` adds UK step 12 `has_relevant_employment`
(yes/no; No ticks "I have not worked in any of the jobs listed above"), the
Yes-only multi-select `employment_history_categories` (codes for the seven
official categories live run 77571602 recorded on standardEmploymentHistory)
and `employment_history_details`, which the filler uses for every ticked
category. No answers change; idempotent. Keep
`20261130060000_uk_employment_history.sql` byte-identical.

`0237_us_form_fixes_and_country_region_wording.sql` applies reviewer feedback:
the DS-160 `consular_post` options keep only the five mainland posts that
submission accepts (BEJ, GUZ, SHG, SNY, WUH); `us_contact_surname` explains
how a tourist uses the hotel as the U.S. contact; the stray standalone
`visa_number_unknown` checkbox is removed (the visa number's own Do Not Know
checkbox drives CEAC's, and no answers used it) and `visa_number` explains the
other previous-visa questions still need answers. France country labels say
国家/地区. Idempotent. Keep
`20261202090000_us_form_fixes_and_country_region_wording.sql` byte-identical.

`0238_us_contact_and_visa_number_helper_display.sql` sets
`helper_priority: "critical"` on the DS-160 `us_contact_surname` and
`visa_number` fields. 0237 gave them helper text, but the form only renders a
helper when that flag is set, so neither hint appeared. No answers change;
idempotent. Keep
`20261203090000_us_contact_and_visa_number_helper_display.sql` byte-identical.

`0239_event_idempotency_unique_indexes.sql` replaces the partial
`application_events_idempotency_key_idx` and `consent_events_idempotency_key_idx`
(from 0014, `WHERE idempotency_key IS NOT NULL`) with plain unique indexes, as
the Drizzle schema declares. Postgres cannot use a partial index for
`ON CONFLICT (idempotency_key)`, so every upsert on those keys failed (the form
assistant warning acknowledgement, official-status refresh and official-fee
events). NULL keys stay allowed; idempotent. Keep
`20261203100000_event_idempotency_unique_indexes.sql` byte-identical.

`0240_finish_indonesia_b211a_retirement.sql` completes 0135, which was never
applied to production: it deactivates the Indonesia B211A package, moves open
B211A drafts to `ID_C1_TOURIST` (B211A has no form fields, so they opened an
empty form; answers are kept) and points the `visa_type` defaults at
`ID_C1_TOURIST`. Archived B211A applications stay as history; idempotent. Keep
`20261203110000_finish_indonesia_b211a_retirement.sql` byte-identical.

`0241_passport_issuing_place_wording.sql` changes the Chinese passport issuer
labels for PH eTravel (arrival and departure), Visit Japan Web and Kenya eTA
from "护照签发国家" / "护照签发机关 / 国家" to "护照签发地", because Hong Kong,
Macao and Taiwan are not countries. Only `validation_rules.label_zh` changes;
idempotent. Keep `20261203120000_passport_issuing_place_wording.sql`
byte-identical.

`0242_portal_health_checks_retention.sql` adds
`public.purge_portal_health_checks(keep_days)` and a nightly pg_cron job
(`viza-portal-health-retention-daily`, 03:30 UTC) that keeps 14 days of raw
`portal_health_checks` and 7 days of `cron.job_run_details`. Raw checks had
grown to about 87% of the database and pushed Micro compute past its Disk IO
budget on 2026-12-04. Deletes run in 5,000-row batches, at most 100,000 per
run; the rollup trigger is INSERT-only, so `portal_health_check_daily` keeps
every count. The one-off shrink of the existing backlog is a separate manual
step in `docs/infra/2026-12-04-portal-health-checks-shrink.md`. Keep
`20261204120000_portal_health_checks_retention.sql` byte-identical.

`0243_official_handoff_runner_job.sql` adds the same applicant handoff for
shared `runner_job` pool flows (allowlisted in `official_handoff_job_provider()`;
today only `taiwan`/`tw_entry_permit` -> `taiwan_entry_permit_live`). Handoff
rows are owned by `takeover_session.job_id` and carry `official_provider`,
`official_stage` (`applicant_handoff` -> `applicant_submitted`), and their own
watch lease (`watch_locked_by`/`watch_locked_until`/`watch_checked_at`), because
a finished job cannot be re-leased. `open_official_applicant_job_handoff`
requires the exact live `runner_job` lease owner and only locks the job (no
runner_job mutation, so 0149 lifecycle capabilities are not involved); the pool
then completes the job normally. `claim_`, `lease_..._watch`, `settle_`
(same outcomes and receipt-evidence rules as 0209/0210),
`request_official_applicant_job_handoff_regeneration` (same 3-per-24h cap;
enqueues one fresh job with the previous job's metadata, which carries the
audited Taiwan official-terms consent) and `cancel_official_applicant_job_handoff`
are separate `_job_` RPCs, so no 0209/0210 function is replaced. All are
service_role only. Keep `20261121120000_official_handoff_runner_job.sql`
byte-identical. Applied to production on 2026-11-21 as supabase version
`20261121120000`; renumbered from 0213 (collided with France 0213) to 0243 on
2026-12-05 with the SQL unchanged, so it must not be re-run.

`0244_official_handoff_sgac_provider.sql` only replaces
`official_handoff_job_provider()` to add `singapore`/`sgac` ->
`sg_arrival_card_live` (the taiwan entry is kept). The SG runner stops on ICA's
Review page with the declaration unticked and Browserbase CAPTCHA solving off;
the applicant submits within 15 minutes. Keep
`20261205120000_official_handoff_sgac_provider.sql` byte-identical.

`0245_official_handoff_unopened_window.sql` adds
`takeover_session.applicant_window_expires_at` and replaces the four open/claim
official handoff RPCs (0209 queue and 0243 job variants) with their original
bodies plus expiry handling only: an unopened handoff expires 20 minutes after
it opens (or sooner when the runner asked for less), and the first claim
extends `expires_at` and the result's `handoffExpiresAt` to the runner's full
window and records `handoffOpenedAt`. Lease, settle and regeneration RPCs are
unchanged; the watcher's expiry path abandons an unopened handoff and releases
its Browserbase session. Keep
`20261215120000_official_handoff_unopened_window.sql` byte-identical.
