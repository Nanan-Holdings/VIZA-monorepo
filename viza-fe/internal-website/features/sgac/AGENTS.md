# SGAC Frontend Module

Scope: SG Arrival Card-specific UI and server helpers.

- Keep result UI applicant-focused: status, DE/reference number, PDF, submit-another action, official link.
- `__tests__/result-card.test.tsx` guards the successful status, arrival date,
  and authenticated ICA confirmation-PDF download shown on `/application`.
- Do not expose portal dumps, payloads, storage paths, logs, or internal queue status to applicants.
- A new submission creates a new application and preserves previous confirmation evidence.
- `date-window.ts` owns the ICA three-day submission-window calculation. SGAC callers pass
  `{ utcOffsetHours: SGAC_UTC_OFFSET_HOURS }` so the window is counted in Singapore time; MDAC/TDAC
  callers keep the old server-local default.
- SGAC no longer schedules unattended future runs (2026-12, applicant submits on ICA themselves):
  retry-submission rejects an arrival date outside today..today+2 (SGT) with `sgac_arrival_outside_window`.
- Next.js route files may delegate here, but SGAC business logic belongs in this folder.
