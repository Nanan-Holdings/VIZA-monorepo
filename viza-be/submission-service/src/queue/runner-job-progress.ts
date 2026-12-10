import { supabase } from "../supabase";

type MetadataRow = { metadata: unknown } | null;

interface RunnerJobProgressStore {
  readMetadata(jobId: string, workerId: string): Promise<MetadataRow>;
  writeMetadata(jobId: string, workerId: string, metadata: Record<string, unknown>): Promise<void>;
}

const supabaseStore: RunnerJobProgressStore = {
  async readMetadata(jobId, workerId) {
    const { data, error } = await supabase
      .from("runner_job")
      .select("metadata")
      .eq("id", jobId)
      .eq("leased_by", workerId)
      .eq("status", "running")
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data as MetadataRow;
  },
  async writeMetadata(jobId, workerId, metadata) {
    const { error } = await supabase
      .from("runner_job")
      .update({ metadata })
      .eq("id", jobId)
      .eq("leased_by", workerId)
      .eq("status", "running");
    if (error) throw new Error(error.message);
  },
};

/**
 * Saves a pool run's latest checkpoint as `metadata.progress_stage` so the
 * portal's progress bar follows the run. Only this worker's live lease is
 * written; a job it no longer owns is left untouched.
 */
export async function reportRunnerJobProgress(
  jobId: string,
  workerId: string,
  stage: string,
  store: RunnerJobProgressStore = supabaseStore,
): Promise<void> {
  const row = await store.readMetadata(jobId, workerId);
  if (!row) return;
  const current =
    row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
      ? (row.metadata as Record<string, unknown>)
      : {};
  await store.writeMetadata(jobId, workerId, {
    ...current,
    progress_stage: stage,
    progress_at: new Date().toISOString(),
  });
}
