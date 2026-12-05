import { TwDuplicateRunError } from "./errors.js";

export const TW_ACTIVE_RUNNER_JOB_STATUSES = ["queued", "running", "needs_human", "paused"] as const;

export interface TwPrepareGuardSnapshot {
  submissionResultStatus?: string | null;
  submissionResult?: Record<string, unknown> | null;
  activeRunnerJobs: Array<{ id: string }>;
  /**
   * Unexpired official applicant handoffs (queued/claimed). While one is open
   * the applicant may be confirming that filled page on the official site, so
   * a new fill would create a second official application.
   */
  activeHandoffs?: Array<{ id: string }>;
  currentJobId?: string;
}

export function assertTwPrepareGuard(snapshot: TwPrepareGuardSnapshot): void {
  const result = snapshot.submissionResult;
  if (result?.country === "TW" && result.status === "submitted") {
    throw new TwDuplicateRunError("taiwan: duplicate run blocked; this application is already submitted", {
      details: {
        blocker: "submitted",
        submissionResultStatus: snapshot.submissionResultStatus ?? null,
      },
    });
  }

  if ((snapshot.activeHandoffs ?? []).length > 0) {
    throw new TwDuplicateRunError("taiwan: duplicate run blocked; an official applicant handoff is still open", {
      details: { blocker: "active_applicant_handoff" },
    });
  }

  const hasOtherActiveJob = snapshot.activeRunnerJobs.some((job) => job.id !== snapshot.currentJobId);
  if (hasOtherActiveJob) {
    throw new TwDuplicateRunError("taiwan: duplicate run blocked; another active runner job exists", {
      details: { blocker: "active_runner_job" },
    });
  }
}
