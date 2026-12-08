/**
 * The price card button A/B test on visa destination pages (flag
 * `visa-cta-free`, started 2026-12).
 *
 * Question: does saying "free" on the button that opens the application get
 * more visitors to /apply? The card already shows "VIZA service: Free", but
 * the button beside it only says "Start application".
 *
 *   control  the button as it is ("Start application" on destination pages,
 *            "Start your application" on the thin fallback template).
 *   free     "Start your free application" (`cta.startFreeApplication`, the
 *            same string the home hero uses, already in every locale).
 *
 * Only the price card button changes; the closing "start" block lower on the
 * page keeps its label. The button is full width, so the longer label moves
 * nothing. Exposure is recorded in both arms when the price card button is on
 * screen. Consult-only destinations ("Talk to a consultant") are not in the test.
 *
 * Primary metric: `apply_start` without `entry_point` (the click on a link to
 * /apply, reported by the page's click tracker). Secondary: `application_handoff`.
 */
export const VISA_CTA_FREE_FLAG = "visa-cta-free";

export type VisaCtaFreeVariant = "control" | "free";

export function isVisaCtaFreeVariant(value: unknown): value is VisaCtaFreeVariant {
  return value === "control" || value === "free";
}
