// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { isEstimatedTravelOption } from "@/lib/travel/planner";
import {
  buildPlaceholderFlightLegs,
  buildPlaceholderHotelStays,
} from "@/lib/travel/placeholder-options";

const forwardJsonToTravelBackend = vi.hoisted(() => vi.fn());
vi.mock("@/lib/travel/backend", () => ({ forwardJsonToTravelBackend }));

const trip = {
  cities: ["Tokyo", "Osaka"],
  city_days: { Tokyo: 3, Osaka: 2 },
  travelers: 2,
  origin_city: "Singapore",
  departure_date: "2027-03-01",
  locale: "zh",
};

describe("placeholder travel options", () => {
  it("builds one estimated leg per hop, using the travel service's date rules", () => {
    const { legs } = buildPlaceholderFlightLegs(trip, "zh");

    expect(legs.map((leg) => [leg.from, leg.to, leg.departure_date])).toEqual([
      ["Singapore", "Tokyo", "2027-03-01"],
      ["Tokyo", "Osaka", "2027-03-04"],
      // City days include the departure day: a 5-day trip returns on day 5.
      ["Osaka", "Singapore", "2027-03-05"],
    ]);
    for (const leg of legs) {
      expect(leg.options).toHaveLength(2);
      expect(leg.provider_unavailable).toBe(true);
      expect(leg.options.every(isEstimatedTravelOption)).toBe(true);
      expect(leg.provider_message).toContain("不可预订");
    }
  });

  it("gives the last city no night for the departure day", () => {
    const { stays } = buildPlaceholderHotelStays(trip, "en");

    expect(stays.map((stay) => [stay.city, stay.check_in, stay.check_out, stay.nights])).toEqual([
      ["Tokyo", "2027-03-01", "2027-03-04", 3],
      ["Osaka", "2027-03-04", "2027-03-05", 1],
    ]);
    expect(stays[0].options.every(isEstimatedTravelOption)).toBe(true);
    expect(stays[0].options[0].rating).toBeNull();
    expect(stays[0].adults).toBe(2);
  });

  it("returns nothing to choose when no city is planned", () => {
    expect(buildPlaceholderFlightLegs({}, "zh").legs).toEqual([]);
    expect(buildPlaceholderHotelStays({}, "zh").stays).toEqual([]);
  });
});

describe("travel option routes", () => {
  afterEach(() => forwardJsonToTravelBackend.mockReset());

  function post(body: unknown) {
    return new Request("http://localhost/api/travel/flights", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("serves placeholder flights when the travel service cannot be reached", async () => {
    forwardJsonToTravelBackend.mockRejectedValue(new TypeError("fetch failed"));
    const { POST } = await import("@/app/api/travel/flights/route");

    const response = await POST(post(trip));
    const body = (await response.json()) as { legs: unknown[] };

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Travel-Placeholder")).toBe("1");
    expect(body.legs).toHaveLength(3);
  });

  it("serves placeholder hotels when the travel service fails", async () => {
    forwardJsonToTravelBackend.mockResolvedValue(new Response("boom", { status: 503 }));
    const { POST } = await import("@/app/api/travel/hotels/route");

    const response = await POST(post(trip));
    const body = (await response.json()) as { stays: unknown[] };

    expect(response.status).toBe(200);
    expect(body.stays).toHaveLength(2);
  });

  it("passes live results through untouched", async () => {
    const live = { legs: [{ from: "Singapore", to: "Tokyo", departure_date: "2027-03-01", options: [] }] };
    forwardJsonToTravelBackend.mockResolvedValue(Response.json(live));
    const { POST } = await import("@/app/api/travel/flights/route");

    const response = await POST(post(trip));

    expect(response.headers.get("X-Travel-Placeholder")).toBeNull();
    expect(await response.json()).toEqual(live);
  });

  it("still reports a request the travel service rejected", async () => {
    forwardJsonToTravelBackend.mockResolvedValue(new Response("bad", { status: 422 }));
    const { POST } = await import("@/app/api/travel/flights/route");

    const response = await POST(post(trip));

    expect(response.status).toBe(422);
  });
});
