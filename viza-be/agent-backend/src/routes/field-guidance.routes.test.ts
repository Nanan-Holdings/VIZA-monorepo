import { describe, expect, it } from "vitest";
import { genericQuestionFallback, validateAnswer } from "./field-guidance.routes.js";

function dateField(validationRules: Record<string, unknown> = {}) {
  return {
    fieldName: "father_date_of_birth",
    label: "Father's date of birth",
    fieldType: "date" as const,
    required: true,
    validationRules,
  };
}

describe("field guidance date sentinel validation", () => {
  it.each([
    ["DO_NOT_KNOW", { allow_do_not_know: true }],
    ["DO_NOT_KNOW", { allow_unknown: true }],
    ["DOES_NOT_APPLY", { allow_does_not_apply: true }],
    ["DOES_NOT_APPLY", { has_does_not_apply: true }],
  ] as const)("accepts an explicitly allowed date sentinel %s", (value, rules) => {
    expect(validateAnswer(
      dateField({
        pattern: "^\\d{4}-\\d{2}-\\d{2}$",
        maxLength: 10,
        ...rules,
      }),
      value,
      {},
      "zh",
    )).toEqual({ severity: "ok", messages: [] });
  });

  it("rejects an unknown date sentinel when the schema does not allow it", () => {
    const result = validateAnswer(dateField(), "DO_NOT_KNOW", {}, "zh");
    const malformedRuleResult = validateAnswer(
      dateField({ allow_unknown: "true" }),
      "DO_NOT_KNOW",
      {},
      "zh",
    );

    expect(result.severity).toBe("error");
    expect(result.messages).toContain("日期格式无法识别。");
    expect(malformedRuleResult.severity).toBe("error");
  });

  it("does not weaken impossible-date validation", () => {
    const result = validateAnswer(
      dateField({ allow_do_not_know: true }),
      "2023-02-29",
      {},
      "zh",
    );

    expect(result.severity).toBe("error");
    expect(result.messages).toContain("日期格式无法识别。");
  });
});

describe("genericQuestionFallback", () => {
  const longEnglishLabel =
    "Have you ever been refused a U.S. Visa, or been refused admission to the United States?";

  it("does not quote a long English label into a Chinese answer or leave an empty example", () => {
    const reply = genericQuestionFallback(
      { label: longEnglishLabel },
      { summary: "请根据题目含义和实际情况选择最合适的官方选项。", examples: [] },
      { messages: ["此必填项还没有填写。"] },
      "zh",
    );
    expect(reply).toBe("请根据题目含义和实际情况选择最合适的官方选项。 此必填项还没有填写。");
  });

  it("keeps a short label and the examples", () => {
    expect(
      genericQuestionFallback(
        { label: "Given Names" },
        { summary: "Copy your given names from the passport.", examples: ["XIAOMING"] },
        { messages: [] },
        "en",
      ),
    ).toBe('For "Given Names": Copy your given names from the passport. Examples: XIAOMING.');
  });
});
