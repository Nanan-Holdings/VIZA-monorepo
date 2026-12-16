// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

const generateDeepSeekJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/deepseek-json", () => ({ generateDeepSeekJson }));
vi.mock("@/lib/travel/backend", () => ({ forwardJsonToTravelBackend: vi.fn() }));

const day = (n: number, city: string) => ({
  day: n,
  city,
  activities: [`第${n}天活动`],
  food: [],
  cost: "约1500元",
});

const currentItinerary = [day(1, "东京"), day(2, "东京"), day(3, "东京"), day(4, "大阪"), day(5, "大阪")];

function revise(body: Record<string, unknown>) {
  return new Request("http://localhost/api/travel/itinerary/revise", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("itinerary revision day counts", () => {
  it("takes city days from the revised itinerary, not the model's patch", async () => {
    const revised = currentItinerary.map((item) =>
      item.day === 2 ? { ...item, activities: ["台场海滨公园"] } : item
    );
    generateDeepSeekJson.mockResolvedValue(
      JSON.stringify({
        action: "revise",
        reply: "已把第2天换成台场。",
        itinerary: revised,
        // The model sometimes sends a wrong patch like this one.
        state_patch: { city_days: { 东京: 1, 大阪: 1 }, travel_days: 2 },
      })
    );
    const { POST } = await import("@/app/api/travel/itinerary/revise/route");

    const response = await POST(
      revise({
        locale: "zh",
        message: "把第2天下午的上野公园换成台场",
        current_itinerary: currentItinerary,
        state: { cities: ["东京", "大阪"], city_days: { 东京: 3, 大阪: 2 }, travel_days: 5 },
      })
    );
    const body = (await response.json()) as { state_patch: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(body.state_patch.city_days).toEqual({ 东京: 3, 大阪: 2 });
    expect(body.state_patch.travel_days).toBe(5);
  });

  it("leaves the patch alone when a day's city is not one of the plan's cities", async () => {
    generateDeepSeekJson.mockResolvedValue(
      JSON.stringify({
        action: "revise",
        itinerary: [day(1, "Tokyo"), day(2, "Tokyo")],
        state_patch: { travel_days: 2 },
      })
    );
    const { POST } = await import("@/app/api/travel/itinerary/revise/route");

    const response = await POST(
      revise({
        locale: "zh",
        message: "只留东京两天",
        current_itinerary: currentItinerary,
        state: { cities: ["东京", "大阪"] },
      })
    );
    const body = (await response.json()) as { state_patch: Record<string, unknown> };

    expect(body.state_patch).toEqual({ travel_days: 2 });
  });
});
