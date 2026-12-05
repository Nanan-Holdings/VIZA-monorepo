# VIZA Application Route Agent Rules

Scope: this file applies to `viza-fe/internal-website/app/client/application/**`.

## Goal

Keep `/client/application` as the authenticated visa application filling flow:

1. Users arrive from destination cards or VIZA AI redirects with `country` and `visaType`.
2. The page loads or creates the matching draft application instead of assuming a single global active application.
3. DB-driven forms render one entry column in the selected interface language.
   Chinese and English/official values stay synchronized internally and appear
   together on the final review in Chinese mode. Before submission, each
   English/official value uses a bordered editor that preserves the Chinese
   value and the official canonical data contract.
4. Field-level AI help opens only from the `问 AI` button and should support the current field without taking over normal form interaction.
5. Photo upload is handled inside the supporting-documents step; review,
   submit/status steps remain part of the same application progress.

## Source Of Truth

Before changing this route, read:

1. `docs/application/DG.md`
2. `docs/application/UG.md`
3. `viza-fe/internal-website/app/client/application/page.tsx`
4. `viza-fe/internal-website/components/dynamic-step-form.tsx`
5. `viza-fe/internal-website/components/dynamic-form-field.tsx`
6. `viza-fe/internal-website/components/field-guidance-panel.tsx`
7. `viza-fe/internal-website/components/application-steps/dynamic-review-step.tsx`
8. `viza-be/agent-backend/src/routes/field-guidance.routes.ts`
9. `viza-be/agent-backend/src/services/visa-knowledge.service.ts`
10. `knowledge-base/visa-rag-seeds/README.md`

## Key Files

- `long-form/page.tsx` restores the tab-local pending patch before hydration,
  keeps a separate persisted baseline, and drains recovered edits through the
  ordered save queue. Cache scope lookup must remain stable across application
  ID hydration so it does not retrigger initialization. Successful responses
  update the persisted baseline while newer draft values remain visible.
  `long-form/__tests__/page-orchestration.test.tsx` covers immediate reload,
  failed-save recovery and A→B→A while B is still being saved.

- DS-160 cross-section gates in `long-form/page.tsx` use a stable projection of
  current draft nationality, repeated other nationalities, DOB, marital status,
  travel-plan choice and stay units. Ordinary text edits keep sibling form props
  stable. Derived UI refresh compares the previous draft, while persistence
  compares saved answers: returning A→B→A must still refresh before autosave.
  `long-form/__tests__/page-orchestration.test.tsx` exercises this distinction.

- `long-form/use-content-alignment.ts` batches navigation alignment measurements
  into animation frames and skips unchanged geometry before dispatching React
  state. Portal DOM mutations must not trigger synchronous render loops.
  `long-form/__tests__/content-alignment.test.tsx` covers repeated mutations,
  resize updates and observer cleanup.
- `page.tsx` (the 申请 tab): with any query it redirects to `long-form`; without one it is the chooser (the `/client/status` applications index: applications by country plus the destination picker). Destination pickers open forms through `components/client/use-open-destination-application.tsx`, which asks 继续未完成申请 / 开始新申请 when an unfinished application exists; 开始新申请 posts the `start_fresh` intent to `/api/applications/[id]/new-application` (old row → `cancelled`, fresh draft seeded only from the universal profile).
- `long-form/page.tsx`: route entry and application flow coordinator. It resolves query params, loads draft application state, chooses DB-driven versus fallback steps, and appends supporting-documents/review/status steps.
  The normal form-context action preloads answers for the exact returned
  application to avoid a duplicate ownership/read round trip. Reuse those
  answers only while the application ID still matches; a newly bootstrapped or
  explicit team application must perform its own authorized answer read.
- `long-form/submission-reconciliation.ts`: client-only, read-only recovery for
  an ambiguous DS-160 enqueue response. It may confirm an existing queue or
  result through the status endpoint, but must never issue a second enqueue.
- `components/dynamic-step-form.tsx`: shared DB-driven localized form renderer, including hidden Chinese/English synchronization, field-level validation, repeat groups, keyboard undo/redo, and AI trigger buttons.
- `components/dynamic-form-field.tsx`: primitive field renderer for text, textarea, date, select, country, radio, checkbox, phone, SSN, and upload-like fields.
- `components/field-guidance-panel.tsx`: frontend panel for field-level AI help. It calls `POST /api/field-guidance` and must render plain, useful field guidance.
- `components/client/form-assistant/form-filling-assistant.tsx`: reusable application-level assistant for DB-driven forms, including text/voice composer, progress, provenance notices, and final-check controls.
- `components/application-steps/dynamic-review-step.tsx`: bilingual review step
  with guarded English/official-value editing before submission.
- `app/client/application/_components/result-cards/submission-status-poll.ts`:
  bounded retry policy for final-step status polling. Network failures and
  retryable upstream responses must reconnect without marking the durable
  submission job failed or creating another submission.
  `SubmissionStatusStep.tsx` applies the stable-snapshot 5–30 second backoff,
  ignores heartbeat-only timestamp changes for that delay, pauses requests in
  hidden tabs, and refreshes on visibility return. Component-level coverage
  lives in `__tests__/SubmissionStatusStepPolling.test.tsx`; preserve late
  result/QR updates and the existing terminal/retry rules.
- `app/client/application/_components/result-cards/PostSubmissionInfoPanel.tsx`:
  shows customer-safe receipts/results and application updates only after the
  application has crossed a reliable submission boundary.
- `app/actions/visa-form-fields.ts`: loads `visa_form_fields` rows and groups them into wizard steps.
- `lib/application-schema-ui-contract.ts`: compiles the complete visa schema to
  canonical `/ui-components` controls and assigns one shared conditional panel
  owner before the steps reach the renderer.
- `app/actions/application-lifecycle.ts`: creates and reads per-user application progress summaries.
- `app/client/application/_components/result-cards/TaiwanOfficialSubmitGuide.tsx`:
  text-only bilingual guide shown on `OfficialHandoffResultCard` for Taiwan
  (`targetCountry: "TW"`): the applicant reviews, types the final CAPTCHA, and
  clicks the official "確認資料" themselves; no fee step.
- `app/client/application/_components/result-cards/__tests__`: focused regression tests for confirmation/result cards.
  `DigitalArrivalCardResultCard.test.tsx` verifies that Vietnam Pre-Arrival QR
  and confirmation PDF artifacts are rendered as authenticated downloads.
  `UsResultCard.test.tsx` verifies that the completed DS-160 action requests a
  fresh application instead of being swallowed by completed-result idempotency.
  `UsResultCard.tsx` keeps the submitted result read-only while retaining the
  English official confirmation PDF download and the appointment next-step
  link. It does not read or render official confirmation-email state and does
  not enqueue or send email while the result card mounts or refreshes. The
  proof API and historical email-recovery data remain available behind their
  existing server boundaries.
  `Ds160RecoveryResultCard.test.tsx` verifies that a recoverable DS-160
  submission uses the parent save/validation callback with an explicit retry
  intent, while the standalone card keeps the guarded API fallback and
  localized failure message. A `portal_action_required` result may expose the
  ordinary retry only after a successful manual-action read confirms there is
  no pending task for that job. This retry reuses the saved draft, does not
  bypass an official block, and never starts an automatic retry loop. Keep
  form-validation failures on the “修改后重试”/“Retry after corrections” copy,
  preserve retrieval-identity failures and real manual checkpoints, and treat
  unreadable or malformed action responses as unknown rather than an empty
  list.
  `WaitingCardPolling.test.tsx` and `VnResultCardPolling.test.tsx` cover France
  account and Vietnam official-fee reads: each effect allows one pending request
  through response-body completion, owns its abort deadline, and cancels on
  cleanup. Preserve hidden-tab pauses, existing retry delays, and terminal rules.
- `app/client/application/long-form/__tests__/submit-navigation.test.ts` guards
  the shared submit interaction: successful and in-progress submissions keep
  the applicant's viewport in place, while missing-field errors may navigate
  to the correction surface.
- `long-form/ordered-dynamic-save.ts` shares one page-owned persistence tail
  across autosave, navigation, dynamic step completion and review edits. Only
  adjacent identical in-flight patches in the same application scope may join;
  completed writes are never cached. Register work before resolving draft IDs.
  Sidebar navigation flushes all changed draft fields, including clears and
  deleted repeat rows. Never choose the save scope from `currentStep`: scroll
  observers can lag behind the section the user is editing.
  Final submission drains queued work and forces its complete snapshot through
  the same queue. Preserve immediate sidebar scrolling and backend ownership
  checks. The adjacent `__tests__/ordered-dynamic-save.test.ts` covers ordering,
  reverted edits, failure retry, scope isolation and the submission barrier.
- `long-form/__tests__/page-orchestration.test.tsx` mounts the coordinator with
  a minimal DB schema and verifies ordinary draft refreshes reuse dynamic-step
  props while an answer edit during validation rejects the stale response.
- `app/api/applications/[id]/form-assistant/turn/route.test.ts` exercises the
  actual assistant route with deterministic service parsing and in-memory
  persistence, including the DS-160 SSN “不适用” branch, idempotency,
  read-only/ownership guards, malformed requests, and provider failure cleanup.
  `long-form/page.tsx` reconciles manual draft changes on its debounced derived
  refresh without interrupting an in-flight assistant turn. It preserves the
  server clarification while the first missing field's `fieldName` and
  `reason` stay the same, updates only missing/progress state in that case, and
  uses the base field name when clearing repeated-row drafts patched by the
  assistant.

## Guardrails

1. **Edward-approved UI freeze:** Do not make any further visual or interaction
   design change anywhere under `/client/application` without Edward's
   explicit review and approval for that exact change. This includes layout,
   composition, component selection, typography, spacing, colors, borders,
   icons, copy presentation, motion, responsive behavior, hover/focus states,
   and form-control variants. Requests from anyone other than Edward are not
   sufficient approval. Read-only inspection, tests, data fixes, and diagnosis
    may proceed, but stop before an implementation would alter the UI.
    The English/official-value editors on final review are an Edward-approved
    exception recorded on 2026-08-27; this does not relax the freeze elsewhere.
2. The application UI must continue using the frozen canonical components
   demonstrated at `/ui-components`. Do not modify, replace, regenerate,
   restyle, or work around those components without Edward's explicit approval.
3. Form entry follows the selected interface language and renders one language
   column. Preserve synchronized Chinese and English/official values internally;
   Chinese-mode final review shows both for verification before submission.
4. Do not reintroduce section-header rows or nested table/card borders inside the form body unless Edward explicitly reviews and approves that design change. The outer form card is enough.
5. Keep the application page width aligned with the homepage content width. Use the shared `max-w-[1090px]` page rhythm unless Edward explicitly approves a design change.
6. Avoid clipped focus or active borders. Prefer real borders inside the element over rings that overflow a constrained container.
7. Text fields may be edited from either language side. Chinese-side edits may update the English/official side and the canonical value; English/official-side edits must not overwrite the Chinese side.
8. Preserve native input shortcuts. Form-level shortcuts may handle non-text controls, but text inputs and textareas must keep browser-native `Ctrl/Cmd+C`, `Ctrl/Cmd+V`, `Ctrl/Cmd+Z`, and related behavior.
9. Field AI must open only from the explicit `问 AI` button. Do not open it on generic field focus or row click.
10. VIZA AI and field guidance answers must be plain text by default. Do not render Markdown-heavy output in the form panel.
11. Do not hardcode country photo rules in shared copy. Use country/visa-specific data where available, with a generic fallback only when no rule exists.
12. When adding or changing a country workflow, update the country seed in `knowledge-base/visa-rag-seeds/countries`, the form field seed if needed, and the docs in `docs/application`.
13. Before submission, final review must let applicants directly correct every
    English/official value in a bordered control. Text edits update the canonical
    value and `_en` companion while preserving `_zh`; dates and enumerations use
    valid typed controls so display text never replaces an official code. After
    successful submission, review returns to read-only.
14. Be careful with dirty worktrees. This route is commonly edited alongside backend RAG and form seeds; do not revert unrelated files.
15. The form-filling assistant is separate from general VIZA AI and field-level `问 AI`. It may collect form answers only through the owned application APIs, must never modify Universal Profile implicitly, and must leave the manual form usable when AI or voice services fail.
16. Render the form-filling assistant only for an owned application with a
    non-empty DB-driven schema. Keep every prompt, source, option and validator
    scoped to that application's exact country and visa type.
17. Browser code must never insert `submission_queue` rows or wake submission
    workers directly. Route every dry-run and live enqueue through the guarded
    `/api/applications/[id]/retry-submission` server boundary so the global
    controlled-cutover pause cannot be bypassed.
18. Optional application fields must not show an `Optional`/`选填` pill, badge,
    or secondary label. The absence of the required asterisk is the approved
    treatment. Before adding any optional marker in the future, confirm the
    product logic with Edward and obtain his explicit approval for that change.
19. Conditional field spacing and ownership must match the frozen
    `/ui-components` `Conditional multi-option group` and `Conditional
    radio-option group`: top-level controller fields have no extra vertical
    wrapper padding, fields inside the conditional panel use `py-1.5`, and the
    panel uses `-mt-1` against the shared `gap-2` stack. Every active field that
    resolves to the same controller belongs in one panel, even when a field has
    an additional data-loading or derived-value dependency.
19. Across every country's DB-driven application form, configured `helper_zh`
    and `helper_en` copy belongs in field AI guidance and must not repeat below
    the control. Inline helper copy is reserved for exceptional safety, legal,
    or submission-blocking information explicitly tagged with
    `helper_priority: "critical"`. Character limits appear only as the compact
    counter inside the input or textarea and must not be repeated as helper copy.
21. Never select `VIZA_PLACEHOLDER_DRY_RUN` records as a customer's active
    application. Synthetic QA answer markers must block queue creation and must
    not be saved or reused as applicant information.
    DS-160 also requires its DB-driven schema: an unavailable schema must use
    the existing page error boundary instead of exposing the generic intake.
    Durable successful submissions also lock the entry panels, review editors,
    and answer-save actions. Keep result downloads available. Propagate a
    successful status-poll result to the page so this lock works even when
    Realtime is disconnected; queued or failed results must remain repairable.
22. Parse application query parameters through the shared escaped-parameter
    reader. For a dedicated country product, the product code is authoritative
    for country resolution; never combine its schema with an unrelated route,
    active-package, or default country.

## Validation Checklist

For frontend application changes:

1. `cd viza-fe/internal-website && npm run type-check`
2. Run focused tests when touching covered components, for example:
   `npx vitest run components/__tests__/dynamic-step-form-copilot-format.test.tsx --testTimeout=15000`
3. Lint changed frontend files, for example:
   `npx eslint app/client/application/page.tsx components/dynamic-step-form.tsx`
4. For schema or renderer changes, run
   `npm run qa:audit-schema-ui -- --summary --strict`.
5. Smoke test at least one application route:
   `/client/application?country=germany&visaType=schengen_c`
6. If an authenticated browser session is available, verify:
   - destination card opens the expected application
   - Chinese-side text edits update the English/official side, while English/official-side text edits do not overwrite Chinese text
   - `问 AI` opens and closes only from the button
   - photo upload is available from the supporting-documents photo row
   - review English/official values are editable before submission, preserve the Chinese side, and become read-only after successful submission
   - mobile layout does not clip sidebar cards or form controls

For backend field-guidance or RAG changes:

1. `cd viza-be/agent-backend && npm run type-check`
2. Verify `POST /api/field-guidance` returns a plain-text guidance payload with deduplicated sources.
3. If RAG seeds changed, run the relevant ingestion command from `viza-be/agent-backend`.
4. If retrieval behavior changed, run the field-guidance eval script where practical:
   `npm run test:field-guidance-copilot`
