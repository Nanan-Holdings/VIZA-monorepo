import { describe, expect, it } from "vitest";
import { getChinesePlaceholder } from "../ds160-translations";

describe("getChinesePlaceholder", () => {
  it("keeps numeric examples for country-code fields", () => {
    expect(getChinesePlaceholder("e.g. 86", "mobile_country_code")).toBe("例如：86");
    expect(getChinesePlaceholder("e.g., +60", "phone_country_code")).toBe("例如：+60");
  });

  it("still gives a Chinese place example for country fields", () => {
    expect(getChinesePlaceholder("e.g., China", "country_of_birth")).toBe("例如：中国");
  });
});
