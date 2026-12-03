import { describe, expect, it } from "vitest";
import { getChinesePlaceholder } from "../ds160-translations";

describe("getChinesePlaceholder", () => {
  it("keeps numeric examples for country-code fields", () => {
    expect(getChinesePlaceholder("e.g. 86", "mobile_country_code")).toBe("例如：86");
    expect(getChinesePlaceholder("e.g., +60", "phone_country_code")).toBe("例如：+60");
  });

  it("translates duration and known phrase examples instead of '示例'", () => {
    expect(getChinesePlaceholder("e.g., 2 weeks", "prev_uk_visit_duration")).toBe("例如：2 周");
    expect(getChinesePlaceholder("e.g., Standard Visitor, Student", "prev_uk_visa_type")).toBe(
      "例如：标准访客签证、学生签证",
    );
  });

  it("keeps an untranslatable English example rather than '示例'", () => {
    expect(getChinesePlaceholder("e.g., Heathrow", "arrival_airport_name")).toBe("例如：Heathrow");
  });

  it("still gives a Chinese place example for country fields", () => {
    expect(getChinesePlaceholder("e.g., China", "country_of_birth")).toBe("例如：中国");
  });
});
