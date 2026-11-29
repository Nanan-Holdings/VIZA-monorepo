import { describe, expect, it } from "vitest";
import { FRANCE_CHECKPOINTS, franceProgressForStage } from "./france-progress";

describe("franceProgressForStage", () => {
  it("maps a France-Visas step to its checkpoint and caps creep below the next one", () => {
    expect(franceProgressForStage("fv_stage:step3")).toMatchObject({
      progress: 56,
      ceiling: 65,
      phase: "filling",
      labelZh: "以往签证",
    });
  });

  it("treats the opened portal as the sign-in checkpoint", () => {
    expect(franceProgressForStage("official_portal_opened")?.key).toBe("running_official_portal");
  });

  it("returns null for unknown or missing stages", () => {
    expect(franceProgressForStage("fv_stage:unknown")).toBeNull();
    expect(franceProgressForStage(undefined)).toBeNull();
  });

  it("keeps checkpoints strictly increasing and below 100", () => {
    for (let i = 1; i < FRANCE_CHECKPOINTS.length; i += 1) {
      expect(FRANCE_CHECKPOINTS[i].progress).toBeGreaterThan(FRANCE_CHECKPOINTS[i - 1].progress);
    }
    expect(franceProgressForStage("fv_stage:finalize")).toMatchObject({ ceiling: 99, phase: "confirming" });
  });
});
