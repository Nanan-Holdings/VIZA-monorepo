import { describe, expect, test, vi } from "vitest";
import type { DocumentRequirement } from "../actions";
import { getRequirementAcceptHint } from "../document-center-client";

vi.mock("next-intl", () => ({
  useLocale: () => "en",
}));

function requirement(key: string, accept: string[]): DocumentRequirement {
  return {
    key,
    documentType: key,
    labelEn: key,
    labelZh: key,
    description: "",
    required: true,
    sortOrder: 1,
    accept,
    source: "fallback",
  };
}

describe("getRequirementAcceptHint", () => {
  test.each([
    ["photo", [".jpg", ".jpeg", ".png", ".webp"], "支持 JPG、PNG、WebP · 不超过 50 MB", "JPG, PNG or WebP · Up to 50 MB"],
    ["passport_copy", [".pdf", ".jpg", ".jpeg", ".png", ".webp"], "支持 PDF、JPG、PNG、WebP · 不超过 50 MB", "PDF, JPG, PNG or WebP · Up to 50 MB"],
    ["travel_itinerary", [".pdf", ".doc", ".docx"], "支持 PDF、DOC、DOCX · 不超过 50 MB", "PDF, DOC or DOCX · Up to 50 MB"],
    ["return_ticket", [".pdf"], "支持 PDF · 不超过 50 MB", "PDF · Up to 50 MB"],
  ])("%s lists only its own formats", (key, accept, zh, en) => {
    expect(getRequirementAcceptHint(requirement(key, accept), "france", "schengen_short_stay", true)).toBe(zh);
    expect(getRequirementAcceptHint(requirement(key, accept), "france", "schengen_short_stay", false)).toBe(en);
  });

  test("a requirement without its own list falls back to the default formats", () => {
    expect(getRequirementAcceptHint(requirement("other_support", []), "united_kingdom", "standard_visitor", false)).toBe(
      "PDF, JPG, PNG, WebP, DOC or DOCX · Up to 50 MB"
    );
  });

  test("Vietnam e-Visa photo shows the 2 MB portal limit", () => {
    expect(getRequirementAcceptHint(requirement("photo", [".jpg", ".jpeg", ".png"]), "vietnam", "evisa_tourism", true)).toBe(
      "支持 JPG、PNG · 不超过 2 MB"
    );
  });

  test("U.S. DS-160 photo keeps its JPEG-only rules", () => {
    expect(getRequirementAcceptHint(requirement("photo", [".jpg", ".jpeg", ".png", ".webp"]), "united_states", "B1_B2", false)).toBe(
      "JPG/JPEG · Up to 240 KB · Square color image, 600–1200 pixels"
    );
  });
});
