import assert from "node:assert/strict";
import test from "node:test";

import { reportRunProgress, runProgressStepKey, withRunProgress } from "./run-progress";
process.env.SUPABASE_URL ??= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role";

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

test("step labels become stage keys", () => {
  assert.equal(runProgressStepKey("form-step-3"), "form_step_3");
  assert.equal(runProgressStepKey("  After Auth "), "after_auth");
});

test("checkpoints inside a wrapped run are reported in order, without repeats", async () => {
  const seen: string[] = [];
  await withRunProgress(async (step) => {
    seen.push(step);
  }, async () => {
    reportRunProgress("landing");
    reportRunProgress("landing");
    await Promise.resolve();
    reportRunProgress("after-auth");
  });
  await settle();
  assert.deepEqual(seen, ["landing", "after_auth"]);
});

test("reports outside a wrapped run do nothing", () => {
  assert.doesNotThrow(() => reportRunProgress("landing"));
});

test("a failing reporter never breaks the run", async () => {
  const result = await withRunProgress(async () => {
    throw new Error("db down");
  }, async () => {
    reportRunProgress("landing");
    return "done";
  });
  await settle();
  assert.equal(result, "done");
});

test("runner_job progress merges into metadata for the lease owner only", async () => {
  const { reportRunnerJobProgress } = await import("./queue/runner-job-progress");
  const writes: Record<string, unknown>[] = [];
  await reportRunnerJobProgress("job-1", "worker-a", "tw:form", {
    readMetadata: async () => ({ metadata: { flow: "tw" } }),
    writeMetadata: async (_id, _worker, metadata) => {
      writes.push(metadata);
    },
  });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].flow, "tw");
  assert.equal(writes[0].progress_stage, "tw:form");

  await reportRunnerJobProgress("job-1", "worker-b", "tw:form", {
    readMetadata: async () => null,
    writeMetadata: async () => {
      throw new Error("must not write a job this worker no longer owns");
    },
  });
});
