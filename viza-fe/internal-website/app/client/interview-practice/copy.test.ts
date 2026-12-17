import { describe, expect, it } from "vitest";
import { buildInterviewPlan, INTERVIEW_COPY, INTERVIEW_VISA_TYPES, mainStepDirective, needsFollowUp, pickOfficerVoice } from "./copy";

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

describe("main step directive", () => {
  const destination = buildInterviewPlan("schengen_tourist", "zh")[1];
  const purpose = buildInterviewPlan("schengen_tourist", "zh")[0];

  it("marks a city step answered once an earlier answer named the cities", () => {
    expect(mainStepDirective(destination, ["度蜜月。", "和丈夫去巴黎住六晚，再去罗马住四晚。"]))
      .toEqual({ question: destination.question, topic: destination.topic, answered: "和丈夫去巴黎住六晚，再去罗马住四晚。" });
  });

  it("offers the alternative question otherwise", () => {
    expect(mainStepDirective(destination, ["度蜜月。"]).alternative).toBe(destination.followUp);
    // Steps checked only for detail are never skipped: any long answer would pass.
    expect(mainStepDirective(purpose, ["和丈夫去巴黎住六晚，再去罗马住四晚。"]).answered).toBeUndefined();
  });
});

describe("officer voice", () => {
  const windowsVoices = [
    { name: "Microsoft Huihui - Chinese (Simplified, PRC)", lang: "zh-CN" },
    { name: "Microsoft Hazel - English (United Kingdom)", lang: "en-GB" },
    { name: "Microsoft David - English (United States)", lang: "en-US" },
    { name: "Microsoft Zira - English (United States)", lang: "en-US" },
    { name: "Microsoft Kangkang - Chinese (Simplified, PRC)", lang: "zh-CN" },
  ];

  it("matches the officer's gender and accent with Windows voice names", () => {
    expect(pickOfficerVoice(windowsVoices, "en-US", "male")?.name).toContain("David");
    expect(pickOfficerVoice(windowsVoices, "en-US", "female")?.name).toContain("Zira");
    expect(pickOfficerVoice(windowsVoices, "zh-CN", "male")?.name).toContain("Kangkang");
    expect(pickOfficerVoice(windowsVoices, "zh-CN", "female")?.name).toContain("Huihui");
  });

  it("falls back to any voice in the language", () => {
    expect(pickOfficerVoice([{ name: "Microsoft Hazel", lang: "en-GB" }], "en-US", "male")?.name).toBe("Microsoft Hazel");
    expect(pickOfficerVoice([{ name: "Microsoft Hazel", lang: "en-GB" }], "zh-CN", "male")).toBeUndefined();
  });
});
