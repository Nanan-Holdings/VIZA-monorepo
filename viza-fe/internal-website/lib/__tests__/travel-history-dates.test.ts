import { describe, expect, it } from "vitest";
import {
  isPastUpcomingTravelDate,
  pairedStayArrivalFieldName,
} from "@/lib/application-tab-completion";
import type { VisaFormFieldRow } from "@/types/visa-form-fields";

function dateField(fieldName: string): VisaFormFieldRow {
  return {
    id: fieldName,
    visaType: "UK_STANDARD_VISITOR",
    fieldName,
    label: fieldName,
    fieldType: "date",
    required: true,
    stepNumber: 1,
    stepName: "Travel history",
    displayOrder: 1,
    placeholder: null,
    validationRules: { repeatable: true, repeat_group: "schengen_visits" },
    options: null,
    conditionalLogic: null,
  };
}

const now = new Date("2026-12-03T00:00:00Z");

describe("travel-history dates", () => {
  it("does not treat past-visit arrival dates as upcoming travel", () => {
    expect(isPastUpcomingTravelDate(dateField("schengen_visit_arrival"), "2026-08-08", now)).toBe(false);
    expect(isPastUpcomingTravelDate(dateField("prior_ph_visit_arrival_date"), "2020-01-01", now)).toBe(false);
  });

  it("still flags a past arrival date for the upcoming trip", () => {
    expect(isPastUpcomingTravelDate(dateField("arrival_date"), "2026-08-08", now)).toBe(true);
  });

  it("pairs stay/visit departure fields with their arrival field", () => {
    expect(pairedStayArrivalFieldName("schengen_visit_departure")).toBe("schengen_visit_arrival");
    expect(pairedStayArrivalFieldName("prior_ph_visit_departure_date")).toBe("prior_ph_visit_arrival_date");
    expect(pairedStayArrivalFieldName("uk_accommodation_departure_date")).toBe("uk_accommodation_arrival_date");
  });

  it("does not pair flight dates, where departure precedes arrival", () => {
    expect(pairedStayArrivalFieldName("flight_departure_date")).toBeNull();
    expect(pairedStayArrivalFieldName("departure_date")).toBeNull();
  });
});
