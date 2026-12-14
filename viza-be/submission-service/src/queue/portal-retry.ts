/**
 * Official-portal errors that will fail the same way on every attempt: the
 * official site rejected the applicant's answers, or an answer has no matching
 * official option. Retrying them only spends cloud-browser time and proxy
 * traffic, so the job stops and the applicant sees the failure at once.
 */
const ANSWER_REJECTION_PORTAL_CODES: ReadonlySet<string> = new Set([
  "mdac_official_form_validation_failed",
  "mdac_dropdown_option_not_found",
  "tdac_official_form_validation_failed",
  "tdac_official_dropdown_option_not_found",
  "tdac_conditional_health_answer_required",
  "tdac_yellow_fever_certificate_details_required",
  "vn_prearrival_invalid_evisa_number",
]);

export function isRetryablePortalErrorCode(code: string): boolean {
  return !ANSWER_REJECTION_PORTAL_CODES.has(code);
}
