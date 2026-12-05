import type { createAdminClient } from "@/lib/supabase/admin";

/**
 * Which RPC family owns this application's official applicant handoff.
 * "runner_job": shared runner-pool flows such as Taiwan (migration 0243).
 * "submission_queue": legacy queue flows such as Indonesia (migration 0209).
 * The marker is written by the open RPC into the applicant's own result.
 */
export type OfficialHandoffOwner = "runner_job" | "submission_queue";

export function officialHandoffOwnerFromResult(result: unknown): OfficialHandoffOwner {
  return result && typeof result === "object" && (result as Record<string, unknown>).handoffOwner === "runner_job"
    ? "runner_job"
    : "submission_queue";
}

/** Reads the owner marker for the signed-in applicant's own application only. */
export async function readOfficialHandoffOwner(
  admin: ReturnType<typeof createAdminClient>,
  applicationId: string,
  applicantId: string,
): Promise<OfficialHandoffOwner | null> {
  try {
    const { data, error } = await admin
      .from("applications")
      .select("submission_result")
      .eq("id", applicationId)
      .eq("applicant_id", applicantId)
      .maybeSingle();
    if (error) return null;
    return officialHandoffOwnerFromResult((data as { submission_result?: unknown } | null)?.submission_result);
  } catch {
    // Unknown owner: callers fall back to the legacy RPC, which refuses safely.
    return null;
  }
}
