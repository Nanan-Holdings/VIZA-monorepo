import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

process.env.SUPABASE_URL ??= "https://sgac-runner-handoff-test.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "sgac-runner-handoff-test-key";

const runnerSource = readFileSync(path.join(__dirname, "..", "runner.ts"), "utf8");
const watcherSource = readFileSync(path.join(__dirname, "..", "..", "index.ts"), "utf8");
const migration = readFileSync(
  path.join(__dirname, "..", "..", "..", "..", "agent-backend", "drizzle", "0244_official_handoff_sgac_provider.sql"),
  "utf8",
);

test("the stopped result names SG and ICA's Review, and never carries the live-view link", async () => {
  const { sgacHandoffStoppedResult } = await import("../runner.js");
  const result = sgacHandoffStoppedResult({
    applicationId: "app-1",
    handoff: { readyAt: "official_final_review" },
    portalUrl: "https://eservices.ica.gov.sg/sgarrivalcard/fvipa",
    screenshots: ["job/sgac/screenshots/01.png"],
    logs: ["sgac_applicant_handoff_prepared"],
  });
  assert.equal(result.country, "SG");
  assert.equal(result.targetCountry, "SG");
  assert.equal(result.provider, "sg_arrival_card_live");
  assert.equal(result.stoppedAt, "official_review");
  assert.equal(result.handoffReadyAt, "official_final_review");
  assert.doesNotMatch(JSON.stringify(result), /liveView|live\.|connectUrl|sessionId/i);
});

test("foreign visitors run in handoff mode and the handoff is opened on the runner_job lease", () => {
  assert.match(runnerSource, /runSgacPortalSubmission\([\s\S]*?applicantHandoff: true/);
  assert.match(runnerSource, /openOfficialApplicantJobHandoff\(supabase/);
  assert.match(runnerSource, /releaseBrowserbaseCloudSession\(handoff\.sessionId\)/);
});

test("the watcher reads SG handoffs with the read-only ICA inspector", () => {
  assert.match(watcherSource, /sg_arrival_card_live: sgacHandoffInspector/);
  assert.match(watcherSource, /handoff\.provider === "sg_arrival_card_live"/);
});

test("0244 adds SG to the handoff allowlist and keeps Taiwan", () => {
  assert.match(migration, /p_country = 'taiwan' AND p_flow_key = 'tw_entry_permit' THEN 'taiwan_entry_permit_live'/);
  assert.match(migration, /p_country = 'singapore' AND p_flow_key = 'sgac' THEN 'sg_arrival_card_live'/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.official_handoff_job_provider\(TEXT, TEXT\)\s+TO service_role/);
});
