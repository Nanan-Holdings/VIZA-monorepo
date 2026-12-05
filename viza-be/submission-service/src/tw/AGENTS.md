# Taiwan Online Entry Permit Runner

Scope: Taiwan `TW_ENTRY_PERMIT` (旅居海外大陸地區人民申請來臺觀光入境許可) — the
official National Immigration Agency online entry-permit application at
coa.immigration.gov.tw only.

Product policy (2026-11): **the applicant submits on the official site.** This
supersedes every earlier instruction here about VIZA solving the final CAPTCHA,
clicking "確認資料", or capturing the receipt itself.

- **The runner fills, then hands over.** After the applicant completes VIZA's
  final confirmation and separately authorizes the official entry prompt plus
  terms modal, the runner fills every field, verifies every required
  field/file, and stops on the official form with the final image CAPTCHA
  (`/coa-frontend/captcha`) visible and **empty**
  (`assertTwFinalCaptchaLeftForApplicant`). It never solves that CAPTCHA and
  never clicks "確認資料" (a real POST to NIA; there is no review page). The
  email send-code CAPTCHA earlier in the flow is still solved through
  `src/captcha` — it is not the final submit.
- **Production fills inside a keepAlive Browserbase session**
  (`startTwSession({ applicantHandoff: true })`, prefix `TW_ENTRY_PERMIT`,
  timeout `OFFICIAL_HANDOFF_SESSION_TIMEOUT_SECONDS`). `close()` only
  disconnects the worker (never close the context: that closes the applicant's
  page); `release()` ends the session and runs on every exit that does not hand
  off. Local runs (`scripts/run-tw-pre-submit-e2e.ts`) use the stealth browser
  and stop at the same point.
- **Handoff registration.** `runTwHalt` opens a runner_job-owned official
  applicant handoff with `openOfficialApplicantJobHandoff`
  (`open_official_applicant_job_handoff`, migration 0243) while it still owns
  its live lease, then returns `halted_before_pay` so the pool completes the
  job and releases the machine. If registration fails, it releases the
  Browserbase session. Never put the live-view URL in `submission_result`,
  logs, or diagnostics.
- **Submitted only from official evidence.** The sticky official-handoff
  watcher (`src/official-handoff`, run by the Indonesia worker) re-attaches
  read-only and settles `submitted` only after the applicant claimed the
  handoff and `tw/handoff.ts` sees the official success page with a case
  number (`parseTwOfficialReceiptEvidence`). The watcher never clicks, types,
  navigates, or closes the applicant's page.
- **One open handoff at a time.** The prepare guard blocks a new fill while an
  unexpired official handoff is queued/claimed for the application, or after a
  TW `submitted` result.
- **Two official terms authorizations are mandatory and auditable.** The
  `runner_job.metadata.taiwanOfficialTermsConsent` record must confirm the
  official entry prompt and official terms modal separately. If an expected
  Agree-first alert already exists, accept it; then check the official terms
  checkbox, verify `checked=true`, and only then click the modal's confirm
  button. Unknown alerts and unchecked controls fail closed. Applicant
  regeneration (0243) copies this metadata to the new job.
- **No VIZA-created persistent account.** Taiwan may use an authorized
  official login through the replaceable `TwOfficialLoginProvider`, but this
  runner must not create, store, fixture, log, or document any real official
  username, password, OTP, cookie, or storage state. Every application fill
  remains a single continuous browser session: authorized login hook → terms
  modal → delivery location → application form tab → one-time email OTP
  verification → every field/file verified → stop with the final CAPTCHA
  empty → applicant handoff (the applicant types the CAPTCHA and confirms).
- **Verify after every field/file.** Required fields, enum values, and uploads
  must fail immediately when the official page's actual value/file input does
  not match the normalized VIZA contract. Successful CAPTCHA-boundary metadata
  may include field names, control names, counts, page fingerprint, and masked
  screenshot references only; never persist applicant values or OTPs there.
- Field/value contract lives in
  `viza-be/agent-backend/scripts/seed-tw-entry-permit-form-fields.ts` —
  `src/tw/normalize.ts`'s output keys/enum values must match it exactly.
- If the official portal blocks access, changes layout, the CAPTCHA boundary
  can't be confirmed, or 2captcha fails, return a precise `{ status: "failed" }`
  result with the error and current URL. Do not fake official submission.
- `src/tw/captcha.ts` owns the Taiwan CAPTCHA selectors, the email send-code
  CAPTCHA solve/retry/report-bad flow, and the read-only final-CAPTCHA ready
  check. It has no final-submit click. Persist solve telemetry only; never
  persist the solved CAPTCHA text.
- `src/tw/handoff.ts` is the read-only watcher inspector for
  `taiwan_entry_permit_live` handoffs.
- Label-based Playwright locators in `fillers.ts`/`apply.ts` are provisional
  (no concrete DOM ids/names were captured during the live walkthrough) —
  see the TODOs in those files. Verify against the live site before trusting
  this for a real application.
- `twFillByNameStrict` reads the official input's `maxlength` before filling.
  A longer value fails as integrity-fatal `exceeds_official_limit` (lengths
  only in the error, never the value) instead of three blind value-mismatch
  rounds. Taiwan contact-address text answers are not machine-translated on
  the website (`TW_CONTACT_ADDRESS_TEXT_FIELD`), so `value_text` is what the
  applicant typed.
