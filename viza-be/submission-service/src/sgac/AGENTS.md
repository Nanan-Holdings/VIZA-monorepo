# SGAC Submission Runner Module

Scope: Singapore `SG_ARRIVAL_CARD` official ICA portal automation only.

- `normalize.ts` maps VIZA answer keys to the ICA portal payload.
- `official-options.ts` mirrors SGAC official-option lists used by the seed and
  blocks stale/free-text values before the worker opens the ICA portal.
- ICA's nationality API currently returns 204 base records, while the SGAC
  frontend injects `CHN_HK` and `CHN_MC` after `CHN`. Mirror the complete
  206-option frontend list so runner labels match the portal exactly.
- Commercial-air answers store the official carrier dropdown code separately
  from the flight-number field. Accept both `AS` + `223` and a combined value
  such as `AS223`, then send ICA the normalized carrier code and bare flight
  number. Keep land, cruise, and non-cruise vessel requirements branch-specific.
- VIZA never submits the SG Arrival Card. `runner.ts` fills ICA's form up to the
  Review page and stops; the declaration checkbox, the security verification and
  Submit are the applicant's. Do not add CAPTCHA solving or a Submit/declaration
  click back (`__tests__/portal-form.spec.ts` guards this). `isConfirmationBody`,
  `extractReferenceNumbers` and `captureConfirmationPdf` stay for the applicant
  handoff inspector, which reads ICA's confirmation after the applicant submits.
- `portal-form.ts` maps ICA's redesigned visitor form (Angular Material, live
  Nov 2026; ids `traveller-0-input-*`). Radio group names renumber on every
  re-render: find radios by question text + value, never by `mat-radio-group-N`.
  Dates are three auto-advancing segments: type them from DAY, do not `fill` each
  segment. Combobox answers must match an official option (no "pick the first").
  A known SG postal code makes ICA fill and disable Block/Street/Building on
  blur: keep those official values. LAND asks a Vehicle Number after a road
  vehicle (not RAIL).
  `__tests__/fixtures/ica-sgac-form.html` is a local stand-in for the live form;
  update it together with `portal-form.ts` when ICA changes the form.
- Applicant handoff (plan B): `runSgacPortalSubmission(..., { applicantHandoff: true })`
  fills inside a keepAlive Browserbase session (SG proxy, `solveCaptchas: false`)
  and returns `applicantHandoff` on Review; every other exit releases the
  session. The applicant window is exactly 15 minutes (owner, 2026-12-05;
  `SGAC_HANDOFF_TTL_SECONDS`), session timeout 35 min; less than 15 min left
  means no handoff. Never log or persist its `liveViewUrl`. `handoff.ts` is the
  read-only watcher inspector: only ICA's confirmation with a DE/reference
  number settles (final; SGAC has no login and no fee). `src/sg/runner.ts`
  opens it with `openOfficialApplicantJobHandoff` (provider
  `sg_arrival_card_live`, allowlisted by migration 0244) and halts the job;
  the watcher in `src/index.ts` registers `sgacHandoffInspector` and writes the
  submitted SG result. Foreign visitors only; the LTP route never hands off.
- The Long-Term Pass route (`runSgacLongTermPassPortalSubmission`) still uses
  pre-redesign selectors and has not been re-verified on the live LTP form.
- Shared-pool runs receive a `RunnerExecutionContext`; check ownership before declaration/final verification clicks and abort the browser on lease loss. Do not wrap ownership-loss/abort errors as portal failures.
- `date-window.ts` owns the ICA three-day submission-window calculation for worker scheduling.
- Keep SGAC separate from `SG_VISITOR_VISA` and from generic visitor visa/RAG fallbacks.
- Do not log applicant secrets or commit downloaded ICA confirmation artifacts.
- Before marking SGAC verified, run the user-facing browser path: click the
  frontend submit/retry button, confirm the worker picks up the queue and the UI
  progresses, then preserve official trace/screenshot and DB result evidence.
  If the browser-click test is blocked, report the exact reason.
