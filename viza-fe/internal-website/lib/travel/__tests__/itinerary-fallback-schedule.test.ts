// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

const generateDeepSeekJson = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/ai/deepseek-json", () => ({ generateDeepSeekJson }));
vi.mock("@/lib/travel/backend", () => ({
  forwardJsonToTravelBackend: vi.fn().mockRejectedValue(new TypeError("fetch failed")),
}));
vi.mock("@/lib/travel/googlePlacesEnrichmentService", () => ({
  isGooglePlacesFallbackEnabled: () => false,
  enrichDestinationWithGooglePlaces: vi.fn(),
}));

import {
  generateItineraryWithFallback,
  itineraryScheduleProblems,
  plannedDayCities,
} from "@/lib/travel/itinerary-fallback";

const trip = {
  country: "India",
  cities: ["新德里", "孟买"],
  travel_order: ["新德里", "孟买"],
  city_days: { 新德里: 3, 孟买: 2 },
  travel_days: 5,
  travelers: 1,
  budget: 8000,
  departure_date: "2027-03-01",
  locale: "zh",
};

const day = (n: number, city: string, activities = ["景点一", "景点二", "景点三"]) => ({
  day: n,
  city,
  activities,
  food: ["午餐", "晚餐"],
  cost: "约800元",
});

const goodPlan = [day(1, "新德里"), day(2, "新德里"), day(3, "新德里"), day(4, "孟买"), day(5, "孟买")];

describe("fallback itinerary day plan", () => {
  afterEach(() => generateDeepSeekJson.mockReset());

  it("lays out each city's days in travel order", () => {
    expect(plannedDayCities(trip)).toEqual(["新德里", "新德里", "新德里", "孟买", "孟买"]);
    expect(plannedDayCities({ cities: ["新德里"], city_days: {} })).toEqual([]);
  });

  it("names a wrong day count, a day in the wrong city and a thin day", () => {
    const broken = [...goodPlan.slice(0, 3), day(4, "新德里", ["只有一个"]), ...goodPlan.slice(3)];

    expect(itineraryScheduleProblems(broken, plannedDayCities(trip))).toEqual([
      "return exactly 5 days, not 6",
      "day 4 must be in 孟买, not 新德里",
      "day 4 needs at least 3 activities",
    ]);
    expect(itineraryScheduleProblems(goodPlan, plannedDayCities(trip))).toEqual([]);
  });

  it("asks the model once more when its first answer breaks the plan", async () => {
    const broken = [...goodPlan.slice(0, 3), day(4, "新德里"), ...goodPlan.slice(3)];
    generateDeepSeekJson
      .mockResolvedValueOnce(JSON.stringify({ itinerary: broken }))
      .mockResolvedValueOnce(JSON.stringify({ itinerary: goodPlan }));

    const result = await generateItineraryWithFallback(trip);

    expect(result.success).toBe(true);
    expect(result.success && result.itinerary.map((item) => item.city)).toEqual([
      "新德里", "新德里", "新德里", "孟买", "孟买",
    ]);
    expect(generateDeepSeekJson).toHaveBeenCalledTimes(2);
    const retryMessages = generateDeepSeekJson.mock.calls[1][0].messages;
    expect(retryMessages.at(-1).content).toContain("return exactly 5 days, not 6");
  });

  it("does not retry a plan that is already right", async () => {
    generateDeepSeekJson.mockResolvedValueOnce(JSON.stringify({ itinerary: goodPlan }));

    await generateItineraryWithFallback(trip);

    expect(generateDeepSeekJson).toHaveBeenCalledTimes(1);
    expect(generateDeepSeekJson.mock.calls[0][0].messages[0].content).toContain(
      "day 1 新德里, day 2 新德里, day 3 新德里, day 4 孟买, day 5 孟买"
    );
  });
});
