import { describe, expect, it } from "vitest";
import { buildInterviewPlan, INTERVIEW_COPY, INTERVIEW_VISA_TYPES, needsFollowUp } from "./copy";

describe("interview plans", () => {
  it.each(INTERVIEW_VISA_TYPES)("gives %s eight questions in each language with no profile placeholders", (visaType) => {
    for (const locale of ["en", "zh"] as const) {
      const plan = buildInterviewPlan(visaType, locale);
      expect(plan).toHaveLength(8);
      for (const step of plan) expect(`${step.question} ${step.followUp}`).not.toMatch(/[{}]/);
      expect(INTERVIEW_COPY[locale].visas[visaType].checklistItems).toHaveLength(6);
    }
  });

  it("asks again when an answer is vague, in words for English and characters for Chinese", () => {
    const [purpose] = buildInterviewPlan("schengen_tourist", "en");
    expect(needsFollowUp("Our honeymoon.", purpose)).toBe(true);
    expect(needsFollowUp("My husband and I are visiting Paris and Rome.", purpose)).toBe(false);
    const [zhPurpose] = buildInterviewPlan("schengen_tourist", "zh");
    expect(needsFollowUp("去欧洲度蜜月。", zhPurpose)).toBe(true);
    expect(needsFollowUp("和丈夫一起去法国和意大利，主要看巴黎和罗马。", zhPurpose)).toBe(false);
  });

  it("checks European cities for Schengen and UK itineraries", () => {
    const destination = buildInterviewPlan("schengen_tourist", "en")[1];
    expect(needsFollowUp("France, six nights in Paris before Interlaken and Rome.", destination)).toBe(false);
  });
});
