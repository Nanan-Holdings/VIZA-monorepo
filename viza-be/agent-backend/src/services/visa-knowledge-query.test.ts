import { describe, expect, it } from "vitest";
import {
  documentTypesForIntent,
  normalizeKnowledgeFilters,
  visaTypeFilterValues,
} from "./visa-knowledge-query.js";

describe("visa knowledge query normalization", () => {
  it("preserves the current country aliases", () => {
    expect(normalizeKnowledgeFilters({ country: "USA" })).toEqual({
      country: "us",
      visaType: undefined,
    });
    expect(normalizeKnowledgeFilters({ country: "United Kingdom" })).toEqual({
      country: "uk",
      visaType: undefined,
    });
    expect(normalizeKnowledgeFilters({ country: "HKSAR" })).toEqual({
      country: "hong_kong",
      visaType: undefined,
    });
    expect(normalizeKnowledgeFilters({ country: "Schengen_Area" })).toEqual({
      country: "france",
      visaType: undefined,
    });
  });

  it("preserves the current visa-type aliases and whitespace behavior", () => {
    expect(normalizeKnowledgeFilters({ visaType: "DS160" })).toEqual({
      country: undefined,
      visaType: "b1_b2",
    });
    expect(normalizeKnowledgeFilters({ visaType: "b211a" })).toEqual({
      country: undefined,
      visaType: "tourist_b211a",
    });
    expect(normalizeKnowledgeFilters({ visaType: "  custom_type  " })).toEqual({
      country: undefined,
      visaType: "custom_type",
    });
  });

  it("keeps null and empty filters compatible with the service", () => {
    expect(normalizeKnowledgeFilters({ country: null, visaType: null })).toEqual({
      country: null,
      visaType: null,
    });
    expect(normalizeKnowledgeFilters()).toEqual({
      country: undefined,
      visaType: undefined,
    });
  });

  it("keeps intent document targeting unchanged", () => {
    expect(documentTypesForIntent("requirements")).toEqual([
      "requirements",
      "form_requirements",
      "photo_requirements",
    ]);
    expect(documentTypesForIntent(undefined)).toBeUndefined();
  });
});

describe("visaTypeFilterValues", () => {
  it.each([
    ["DS160", ["b1_b2", "DS160", "B1_B2"]],
    ["UK_STANDARD_VISITOR", ["standard_visitor", "UK_STANDARD_VISITOR"]],
    ["EU_SCHENGEN_C_SHORT_STAY", ["schengen_short_stay_tourism", "EU_SCHENGEN_C_SHORT_STAY"]],
    ["ID_C1_TOURIST", ["tourist_b211a", "B211A", "ID_C1_TOURIST"]],
    ["visa_free_or_tourist_visa", ["visa_free_or_tourist_visa"]],
  ])("matches every stored code for %s", (visaType, expected) => {
    expect(visaTypeFilterValues(visaType)).toEqual(expected);
  });

  it("returns nothing without a visa type", () => {
    expect(visaTypeFilterValues(null)).toEqual([]);
  });
});
