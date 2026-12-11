import type { createAdminClient } from "@/lib/supabase/admin";

type AdminClient = ReturnType<typeof createAdminClient>;

/** A storage path inside the artifacts bucket, or null when it is unsafe. */
export function normalizeArtifactPath(value: string | null | undefined): string | null {
  const path = value?.trim().replace(/\\/g, "/");
  if (!path) return null;
  if (path.startsWith("/") || path.includes("..") || /^https?:\/\//i.test(path)) return null;
  return path;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** True when the application's own submission result lists this exact file. */
export function isArtifactReferencedBySubmissionResult(path: string, submissionResult: unknown): boolean {
  if (!isRecord(submissionResult)) return false;

  const directPaths = [
    submissionResult.confirmationPdfStoragePath,
    submissionResult.printablePdfStoragePath,
    submissionResult.reviewScreenshotStoragePath,
  ].filter((value): value is string => typeof value === "string");

  const artifacts = isRecord(submissionResult.artifacts) ? submissionResult.artifacts : null;
  const capturedPaths = artifacts
    ? [
        ...stringList(artifacts.qrCodes),
        ...stringList(artifacts.pdfs),
        ...stringList(artifacts.screenshots),
        ...stringList(artifacts.traces),
      ]
    : [];

  return [...directPaths, ...capturedPaths].some((value) => normalizeArtifactPath(value) === path);
}

const RUNNER_JOB_ARTIFACT_PATH = /^jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//i;

/** The runner job that saved a pool-run file (`jobs/<runner_job id>/…`). */
export function runnerJobIdFromArtifactPath(path: string): string | null {
  return RUNNER_JOB_ARTIFACT_PATH.exec(path)?.[1]?.toLowerCase() ?? null;
}

/**
 * Whether a stored file belongs to this application. Queue runs put the
 * application id in the path; pool runs save under `jobs/<runner_job id>/`,
 * which belongs to the application when that runner job does — this also
 * covers earlier attempts no longer listed in the latest result.
 */
export async function artifactBelongsToApplication(
  admin: AdminClient,
  path: string,
  applicationId: string,
  submissionResult: unknown,
): Promise<boolean> {
  if (path.split("/").includes(applicationId)) return true;
  if (isArtifactReferencedBySubmissionResult(path, submissionResult)) return true;

  const jobId = runnerJobIdFromArtifactPath(path);
  if (!jobId) return false;
  const { data, error } = await admin
    .from("runner_job")
    .select("id")
    .eq("id", jobId)
    .eq("application_id", applicationId)
    .maybeSingle();
  return !error && Boolean(data);
}
