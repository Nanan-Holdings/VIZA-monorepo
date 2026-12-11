import { describe, expect, it } from "vitest";
import type { createAdminClient } from "@/lib/supabase/admin";
import { artifactBelongsToApplication, runnerJobIdFromArtifactPath } from "./submission-artifact-access";

type AdminClient = ReturnType<typeof createAdminClient>;

const APPLICATION_ID = "7dd3aa40-8312-4fb3-b375-a44031db07e6";
const OWN_JOB_ID = "58c160ab-b319-4510-8302-73edbe210cf3";
const OTHER_JOB_ID = "11111111-2222-4333-8444-555555555555";

/** Fake admin client whose runner_job table holds `jobs` (id → application id). */
function adminWithRunnerJobs(jobs: Record<string, string>): AdminClient {
  const filters: Record<string, string> = {};
  const query = {
    select: () => query,
    eq: (column: string, value: string) => {
      filters[column] = value;
      return query;
    },
    maybeSingle: async () => ({
      data: jobs[filters.id] === filters.application_id ? { id: filters.id } : null,
      error: null,
    }),
  };
  return { from: () => query } as unknown as AdminClient;
}

describe("runnerJobIdFromArtifactPath", () => {
  it("reads the runner job id from a pool-run path", () => {
    expect(runnerJobIdFromArtifactPath(`jobs/${OWN_JOB_ID}/tdac/errors/01-landing.png`)).toBe(OWN_JOB_ID);
    expect(runnerJobIdFromArtifactPath(`${APPLICATION_ID}/ds160/confirmation.pdf`)).toBeNull();
    expect(runnerJobIdFromArtifactPath("jobs/not-a-uuid/x.png")).toBeNull();
  });
});

describe("artifactBelongsToApplication", () => {
  const admin = adminWithRunnerJobs({ [OWN_JOB_ID]: APPLICATION_ID, [OTHER_JOB_ID]: "other-application" });

  it("accepts files from any pool run of this application, including earlier attempts", async () => {
    await expect(
      artifactBelongsToApplication(admin, `jobs/${OWN_JOB_ID}/tdac/errors/05-official-invalid.png`, APPLICATION_ID, null),
    ).resolves.toBe(true);
  });

  it("rejects files from another application's pool run", async () => {
    await expect(
      artifactBelongsToApplication(admin, `jobs/${OTHER_JOB_ID}/tdac/pdfs/01-confirmation.pdf`, APPLICATION_ID, null),
    ).resolves.toBe(false);
  });

  it("still accepts queue-run paths that name the application", async () => {
    await expect(
      artifactBelongsToApplication(admin, `${APPLICATION_ID}/screenshots/01.png`, APPLICATION_ID, null),
    ).resolves.toBe(true);
  });
});
