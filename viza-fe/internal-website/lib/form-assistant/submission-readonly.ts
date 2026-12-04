import { hasSuccessfulArrivalCardSubmission } from "@/features/arrival-cards/application-lifecycle";
import { isDigitalArrivalCardApplication } from "@/lib/submission-queue";
import {
  getAutomatedOnlineSubmissionEvidence,
  isAutomatedOnlineVisaType,
} from "@/lib/submission-result-evidence";
import type { FormAssistantState } from "@/types/form-assistant";

const SUCCESSFUL_RESULT_STATUSES = new Set([
  "approved",
  "completed",
  "paid",
  "submitted",
  "submitted_mock",
  "submitted_pending_email",
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function normalize(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/**
 * A durable successful result makes the completed application immutable while
 * leaving its form-assistant history available for audit. Status text alone
 * is never sufficient: the saved submission_result must also be present.
 * Workflows with stronger evidence contracts keep their dedicated checks.
 */
export function hasSuccessfulFormSubmission(input: {
  country?: string | null;
  visaType?: string | null;
  submissionResultStatus?: string | null;
  submissionResult: unknown;
}): boolean {
  if (isDigitalArrivalCardApplication(input.country, input.visaType)) {
    return hasSuccessfulArrivalCardSubmission({
      country: input.country,
      visaType: input.visaType,
      submissionResult: input.submissionResult,
    });
  }

  if (isAutomatedOnlineVisaType(input.visaType)) {
    return getAutomatedOnlineSubmissionEvidence(
      input.submissionResult,
      input.visaType,
    ).submitted;
  }

  const result = asRecord(input.submissionResult);
  if (!result) return false;

  const payloadStatus = normalize(result.status);
  const storedStatus = normalize(input.submissionResultStatus);
  if (payloadStatus) return SUCCESSFUL_RESULT_STATUSES.has(payloadStatus);
  return SUCCESSFUL_RESULT_STATUSES.has(storedStatus);
}

const IN_FLIGHT_RESULT_STATUSES = new Set([
  "waiting",
  "processing",
  "queued",
  "pending",
  "running",
  "in_progress",
  "submitting",
]);

/**
 * Result payload statuses a runner writes only once its job has ended without
 * success. Every path that queues a new run clears submission_result, so such
 * a payload under an in-flight column means the column was never released.
 */
const ENDED_WITHOUT_SUCCESS_PAYLOAD_STATUSES = new Set([
  "failed",
  "error",
  "needs_human",
  "needs_attention",
  "action_required",
  "cancelled",
]);

/**
 * True while a submission job is queued or running. The answers it reads must
 * not change underneath it, so the form is locked until it finishes, fails or
 * is cancelled. Scheduled jobs (e.g. SG Arrival Card) stay editable because
 * they read the answers only when their submission window opens.
 */
export function isSubmissionInFlight(input: {
  submissionResultStatus?: string | null;
  submissionResult: unknown;
}): boolean {
  const storedStatus = normalize(input.submissionResultStatus);
  const payloadStatus = normalize(asRecord(input.submissionResult)?.status);
  // The stored column is the normalized lifecycle; when it says the job ended
  // (or is only scheduled), a stale payload status must not keep the lock.
  // Safety net the other way: a job that ended without success never keeps
  // the form locked, even if the stored column was not released.
  if (storedStatus) {
    return IN_FLIGHT_RESULT_STATUSES.has(storedStatus) &&
      !ENDED_WITHOUT_SUCCESS_PAYLOAD_STATUSES.has(payloadStatus);
  }
  return IN_FLIGHT_RESULT_STATUSES.has(payloadStatus);
}

/**
 * A successful submission is historical evidence, not a draft that should be
 * revalidated against today's date. Keep the saved conversation while showing
 * the readiness that was necessarily reached at submission time.
 */
export function toSubmittedFormAssistantState(
  state: FormAssistantState,
): FormAssistantState {
  return {
    ...state,
    missingFields: [],
    progress: toSubmittedFormAssistantProgress(state.progress),
    canRunFinalCheck: false,
  };
}

export function toSubmittedFormAssistantProgress(
  progress: FormAssistantState["progress"],
): FormAssistantState["progress"] {
  const total = Math.max(0, progress.total);
  return { completed: total, total };
}
