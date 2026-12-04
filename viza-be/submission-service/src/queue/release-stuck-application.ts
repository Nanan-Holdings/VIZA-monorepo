import { supabase } from "../supabase";

/**
 * A pool runner can fail before it writes any application result (for
 * example a portal error or a validation stop thrown before
 * writeRunnerPoolSubmissionResult). The job row then ends as failed or
 * needs_human while applications.submission_result_status stays 'waiting',
 * which keeps the applicant's form locked as "submission in progress"
 * forever. After a terminal job failure, mark the application failed, but
 * only when nothing else still owns it.
 */

/** Statuses the long-form page treats as a submission still in flight. */
export const IN_FLIGHT_SUBMISSION_RESULT_STATUSES = [
  "waiting",
  "processing",
  "queued",
  "pending",
  "running",
  "in_progress",
  "submitting",
] as const;

const OPEN_TAKEOVER_STATUSES = ["queued", "claimed"] as const;
const ACTIVE_JOB_STATUSES = ["queued", "running"] as const;

type QueryResult = { data: unknown; error: { message: string } | null };

/** Minimal query surface used here (satisfied by the Supabase client). */
export interface ReleaseDb {
  from(table: string): {
    select(columns: string): ReleaseFilter;
    update(values: Record<string, unknown>): ReleaseFilter;
  };
}

interface ReleaseFilter extends PromiseLike<QueryResult> {
  eq(column: string, value: unknown): ReleaseFilter;
  neq(column: string, value: unknown): ReleaseFilter;
  in(column: string, values: readonly unknown[]): ReleaseFilter;
  select(columns: string): ReleaseFilter;
  limit(count: number): ReleaseFilter;
}

export type ReleaseOutcome =
  | "released"
  | "open_takeover"
  | "other_active_job"
  | "not_in_flight";

export async function releaseInFlightApplicationAfterTerminalRunnerFailure(
  job: { id: string; application_id: string },
  db: ReleaseDb = supabase as unknown as ReleaseDb,
  now: Date = new Date(),
): Promise<ReleaseOutcome> {
  const takeovers = await db
    .from("takeover_session")
    .select("id")
    .eq("job_id", job.id)
    .in("status", OPEN_TAKEOVER_STATUSES)
    .limit(1);
  if (takeovers.error) throw new Error(`takeover check: ${takeovers.error.message}`);
  if (Array.isArray(takeovers.data) && takeovers.data.length > 0) return "open_takeover";

  const otherJobs = await db
    .from("runner_job")
    .select("id")
    .eq("application_id", job.application_id)
    .neq("id", job.id)
    .in("status", ACTIVE_JOB_STATUSES)
    .limit(1);
  if (otherJobs.error) throw new Error(`active job check: ${otherJobs.error.message}`);
  if (Array.isArray(otherJobs.data) && otherJobs.data.length > 0) return "other_active_job";

  // Conditional update: only an application still marked in flight changes,
  // and submission_result itself is never touched.
  const stamp = now.toISOString();
  const updated = await db
    .from("applications")
    .update({ submission_result_status: "failed", submission_result_updated_at: stamp })
    .eq("id", job.application_id)
    .in("submission_result_status", IN_FLIGHT_SUBMISSION_RESULT_STATUSES)
    .select("id");
  if (updated.error) throw new Error(`application release: ${updated.error.message}`);
  return Array.isArray(updated.data) && updated.data.length > 0 ? "released" : "not_in_flight";
}
