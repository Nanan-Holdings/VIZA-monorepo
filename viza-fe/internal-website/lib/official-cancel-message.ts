// Shared between the submission-status API (which reports an applicant's own
// cancel as a failed run) and the client FailureCard (which must show it as a
// cancel, not as an official-site error).
export const APPLICANT_CANCELLED_MESSAGE =
  "You cancelled this submission. Nothing was submitted on the official site and your answers are saved; you can submit again at any time.";

export function isApplicantCancelledMessage(message?: string | null): boolean {
  return message === APPLICANT_CANCELLED_MESSAGE;
}
