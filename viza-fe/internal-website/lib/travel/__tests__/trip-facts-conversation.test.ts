import { describe, expect, it } from "vitest";
import type { TravelStateOperation } from "@/lib/travel/conversation-state";
import {
  monthOnlyDepartureDate,
  rollPastDepartureDatesForward,
  statedDayCounts,
  statedTravelerCount,
  tripDayCountStated,
} from "@/lib/travel/trip-facts";

const departure = (valueText: string): TravelStateOperation => ({
  op: "set",
  path: "departure_date",
  valueText,
  valueNumber: null,
  valueBoolean: null,
  explicit: true,
  evidence: "",
});

describe("trip facts read from what travellers actually say", () => {
  it("counts a solo traveller without misreading other counts", () => {
    const cases: Array<[string, number | null]> = [
      ["Just me", 1],
      ["solo trip", 1],
      ["就我一个人", 1],
      ["我一个人去", 1],
      ["十一个人", 11],
      ["两个人", 2],
      ["3 people", 3],
      ["每一个人预算5000", null],
    ];
    for (const [text, expected] of cases) {
      expect([text, statedTravelerCount(text)]).toEqual([text, expected]);
    }
  });

  it("reads a later city's days when the unit is left out", () => {
    const text = "Paris for 3 days then Rome for 2, leaving from Singapore on March 1";
    expect(statedDayCounts(text)).toEqual([3, 2]);
    expect(tripDayCountStated(text, 5)).toBe(true);
    expect(statedDayCounts("Bangkok for 5 days for 3 people")).toEqual([5]);
    expect(statedDayCounts("we are flying for 2 hours")).toEqual([]);
  });

  it("moves a past date with no stated year to its next occurrence", () => {
    const now = new Date("2026-12-17T10:00:00Z");
    const roll = (text: string, value: string) =>
      rollPastDepartureDatesForward(text, [departure(value)], now)[0].valueText;
    expect(roll("3月1日从新加坡出发", "2026-03-01")).toBe("2027-03-01");
    expect(roll("April 15", "2026-04-15")).toBe("2027-04-15");
    // A stated year, a future date and an impossible date are left alone.
    expect(roll("2026年3月1日", "2026-03-01")).toBe("2026-03-01");
    expect(roll("12月20日", "2026-12-20")).toBe("2026-12-20");
    expect(roll("2月29日", "2026-02-29")).toBe("2026-02-29");
  });

  it("reads 'next June' as the coming June", () => {
    const now = new Date("2026-12-17T10:00:00Z");
    expect(monthOnlyDepartureDate("Sydney for a week next June", now)).toBe("2027-06-01");
    expect(monthOnlyDepartureDate("Going to Tokyo in late March", now)).toBe("2027-03-25");
  });
});
