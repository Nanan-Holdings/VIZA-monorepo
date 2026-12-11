import { describe, expect, it } from "vitest";
import {
  RUN_PROGRESS_FLOW_IDS,
  runFlowCheckpointKeys,
  runProgressForStage,
  runStartCheckpoint,
  typicalRunRange,
} from "./submission-checkpoints";

const FLOW_APPLICATIONS: Record<string, [string, string]> = {
  ph_etravel: ["PH", "PH_ETRAVEL_ARRIVAL_CARD"],
  sgac: ["SG", "SG_ARRIVAL_CARD"],
  mdac: ["MY", "MY_MDAC_ARRIVAL_CARD"],
  tdac: ["TH", "TH_TDAC_ARRIVAL_CARD"],
  vn_prearrival: ["VN", "VN_PREARRIVAL_DECLARATION"],
  vn_evisa: ["VN", "VN_E_VISA"],
  indonesia: ["ID", "ID_B1_EVOA"],
  kr_arrival_card: ["KR", "KR_E_ARRIVAL_CARD"],
  tw_entry_permit: ["TW", "TW_ENTRY_PERMIT"],
  ke_eta: ["KE", "KE_ETA"],
  jp_vjw: ["JP", "JP_VISIT_JAPAN_WEB"],
};

describe("submission checkpoints", () => {
  it.each(RUN_PROGRESS_FLOW_IDS)("%s: every checkpoint resolves, rises, and stays below 100", (flowId) => {
    const [country, visaType] = FLOW_APPLICATIONS[flowId];
    const keys = runFlowCheckpointKeys(flowId).filter((key) => !key.endsWith(":form_step"));
    expect(new Set(keys).size).toBe(keys.length);
    let previous = 0;
    for (const key of keys) {
      const info = runProgressForStage(country, visaType, key);
      expect(info, key).not.toBeNull();
      expect(info!.progress).toBeGreaterThan(previous);
      expect(info!.ceiling).toBeLessThanOrEqual(99);
      expect(info!.ceiling).toBeGreaterThanOrEqual(info!.progress);
      previous = info!.progress;
    }
  });

  it("follows the PH eTravel worker's step names, including numbered form pages", () => {
    const after = runProgressForStage("PH", "PH_ETRAVEL_ARRIVAL_CARD", "ph_step:after_auth");
    const page3 = runProgressForStage("PH", "PH_ETRAVEL_ARRIVAL_CARD", "ph_step:form_step_3");
    const page10 = runProgressForStage("PH", "PH_ETRAVEL_ARRIVAL_CARD", "ph_step:form_step_10");
    const review = runProgressForStage("PH", "PH_ETRAVEL_ARRIVAL_CARD", "ph_step:review");
    expect(after!.progress).toBeLessThan(page3!.progress);
    expect(page3!.progress).toBeLessThan(page10!.progress);
    expect(page10!.progress).toBeLessThan(review!.progress);
    expect(page3!.labelZh).toBe("申报表第 3 页");
  });

  it("reads pool runs reported as <flow_key>:<stage>", () => {
    expect(runProgressForStage("TW", "TW_ENTRY_PERMIT", "tw_entry_permit:form")?.labelZh).toBe("填写申请表");
    expect(runProgressForStage("SG", "SG_ARRIVAL_CARD", "sgac:sgac_review")?.phase).toBe("confirming");
  });

  it("returns null for a stage that is not a checkpoint, so the card keeps the last one", () => {
    expect(runProgressForStage("PH", "PH_ETRAVEL_ARRIVAL_CARD", "ph_step:egov_profile_edit")).toBeNull();
    expect(runProgressForStage("PH", "PH_ETRAVEL_ARRIVAL_CARD", null)).toBeNull();
  });

  it("keeps DS-160, France and UK on their own tables", () => {
    expect(runProgressForStage("US", "DS160", "ceac_page:passport")?.labelZh).toBe("护照信息");
    expect(runProgressForStage("FR", "EU_SCHENGEN_C_SHORT_STAY", "fv_stage:step2")?.labelZh).toBe("个人信息");
    expect(runProgressForStage("UK", "UK_STANDARD_VISITOR", "uk_page:declaration")?.phase).toBe("confirming");
  });

  it("starts every run at a low, honest checkpoint", () => {
    expect(runStartCheckpoint().progress).toBeLessThanOrEqual(5);
    expect(typicalRunRange("PH", "PH_ETRAVEL_ARRIVAL_CARD")).toBe("8–15");
    expect(typicalRunRange("US", "DS160")).toBe("5–10");
  });

  it("estimates the start of a run from that flow's typical length", () => {
    // TDAC usually takes 3–6 minutes, so the start must not promise 10.
    const tdacStart = runStartCheckpoint(true, "TH", "TH_TDAC_ARRIVAL_CARD");
    expect(typicalRunRange("TH", "TH_TDAC_ARRIVAL_CARD")).toBe("3–6");
    expect(tdacStart.minutesLeft).toBeLessThanOrEqual(6);
    expect(tdacStart.labelZh).toContain("云端浏览器");
  });
});
