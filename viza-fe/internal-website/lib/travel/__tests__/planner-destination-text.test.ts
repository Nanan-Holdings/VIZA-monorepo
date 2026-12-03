import { describe, expect, it } from "vitest";
import {
  applyTravelStateOperations,
  coerceTravelState,
} from "@/lib/travel/conversation-state";
import { createTravelFormMessage, nextMissingField } from "@/lib/travel/planner";
import {
  bareDestinationAnswerParts,
  parsePlannerDestinationSelection,
} from "@/lib/travel/planner-destination-text";

describe("parsePlannerDestinationSelection", () => {
  it.each(["zh", "en"] as const)(
    "parses the %s country-card message the planner form sends",
    (locale) => {
      const message = createTravelFormMessage(
        {
          countries: ["Poland"],
          country: "Poland",
          display: { countries: ["波兰"], country: "波兰" },
        },
        locale
      );
      expect(parsePlannerDestinationSelection(message)?.countries).toEqual([
        locale === "zh" ? "波兰" : "Poland",
      ]);
    }
  );

  it.each(["zh", "en"] as const)(
    "parses the %s city-card message the planner form sends",
    (locale) => {
      const message = createTravelFormMessage(
        { cities: ["Warsaw", "Krakow"] },
        locale
      );
      expect(parsePlannerDestinationSelection(message)?.cities).toHaveLength(2);
    }
  );

  it.each(["zh", "en"] as const)(
    "parses the %s combined destination-update message",
    (locale) => {
      const message = createTravelFormMessage(
        { countries: ["Poland"], cities: ["Warsaw"] },
        locale
      );
      const selection = parsePlannerDestinationSelection(message);
      expect(selection?.countries).toHaveLength(1);
      expect(selection?.cities).toHaveLength(1);
    }
  );

  it("ignores free text", () => {
    expect(parsePlannerDestinationSelection("波兰需要签证吗")).toBeNull();
  });
});

describe("bareDestinationAnswerParts", () => {
  it("accepts a plain country answer to the planner's country question", () => {
    expect(bareDestinationAnswerParts("波兰")).toEqual(["波兰"]);
    expect(bareDestinationAnswerParts("波兰吧。")).toEqual(["波兰"]);
    expect(bareDestinationAnswerParts("Poland and Germany")).toEqual([
      "Poland",
      "Germany",
    ]);
    expect(bareDestinationAnswerParts("波兰、德国")).toEqual(["波兰", "德国"]);
  });

  it("rejects questions, numbers and long sentences", () => {
    expect(bareDestinationAnswerParts("波兰吗？")).toBeNull();
    expect(bareDestinationAnswerParts("去波兰 5 天")).toBeNull();
    expect(bareDestinationAnswerParts("")).toBeNull();
  });
});

describe("country selection moves the planner on to cities", () => {
  // Regression: choosing 波兰 in the country card made the advisor say it was
  // recorded, then ask for the country again because nothing was persisted.
  it("persists the parsed country and asks for cities next", () => {
    const selection = parsePlannerDestinationSelection(
      createTravelFormMessage({ countries: ["波兰"] }, "zh")
    );
    expect(selection).not.toBeNull();
    const mutation = applyTravelStateOperations(
      coerceTravelState(null),
      (selection?.countries ?? []).map((valueText) => ({
        op: "add" as const,
        path: "countries" as const,
        valueText,
        valueNumber: null,
        valueBoolean: null,
        explicit: true,
        evidence: selection?.evidence ?? "",
      }))
    );
    expect(mutation.state.countries).toEqual(["波兰"]);
    expect(nextMissingField(mutation.state)).toBe("cities");
  });
});
