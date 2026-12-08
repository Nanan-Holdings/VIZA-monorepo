/**
 * The passport reassurance A/B test on /apply step 1 (flag `apply-reassure`,
 * started 2026-12).
 *
 * Question: do more visitors start a passport scan if the page says, under the
 * upload, that they review every detail before anything is sent? Uploading a
 * passport is the biggest ask of the whole flow, and nothing on step 1 says
 * the visitor stays in control of what happens next.
 *
 *   control  the upload card as it is.
 *   reassure one line under the dropzone: "You check every detail on the next
 *            screen before anything is sent." (`apply.reassureCheck`, in every
 *            locale file).
 *
 * The line's space is reserved in both arms, so nothing moves when the flag
 * arrives. Exposure is recorded in both arms when that slot, which sits
 * directly under the dropzone, is on screen.
 *
 * Primary metric: `passport_scan_start`. Secondary: `application_handoff`.
 */
export const APPLY_REASSURE_FLAG = "apply-reassure";

export type ApplyReassureVariant = "control" | "reassure";

export function isApplyReassureVariant(value: unknown): value is ApplyReassureVariant {
  return value === "control" || value === "reassure";
}
