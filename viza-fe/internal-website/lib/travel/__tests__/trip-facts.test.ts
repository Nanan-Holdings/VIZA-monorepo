import { describe, expect, it } from "vitest";
import {
  monthOnlyDepartureDate,
  perPersonBudget,
  statedDayCounts,
  statedTravelerCount,
  statedTripDays,
  tripDayCountStated,
} from "../trip-facts";

const NOW = new Date(Date.UTC(2026, 11, 16));

describe("tripDayCountStated", () => {
  it("accepts the only day count in the message", () => {
    expect(tripDayCountStated("我们玩7天", 7)).toBe(true);
    expect(tripDayCountStated("我们玩7天", 5)).toBe(false);
  });

  it("reads per-city days as parts of the trip, not its length", () => {
    const text = "那就京都和大阪吧，京都4天大阪3天";
    expect(statedDayCounts(text)).toEqual([4, 3]);
    expect(tripDayCountStated(text, 4)).toBe(false);
    expect(tripDayCountStated(text, 7)).toBe(true);
    expect(tripDayCountStated("东京3天京都2天，一共6天", 6)).toBe(true);
  });

  it("ignores dates and words that only contain 日", () => {
    expect(statedDayCounts("10月15日出发去日本，带5000日元")).toEqual([]);
    expect(tripDayCountStated("10月5日出发", 5)).toBe(false);
  });
});

describe("monthOnlyDepartureDate", () => {
  it("keeps a stated month as a flexible date in the next such month", () => {
    expect(monthOnlyDepartureDate("大概四月出发", NOW)).toBe("2027-04-01");
    expect(monthOnlyDepartureDate("打算12月底去", NOW)).toBe("2026-12-25");
    expect(monthOnlyDepartureDate("12月初去", NOW)).toBe("2027-12-01");
    expect(monthOnlyDepartureDate("明年5月中旬走", NOW)).toBe("2027-05-15");
    expect(monthOnlyDepartureDate("We want to travel in April", NOW)).toBe("2027-04-01");
    expect(monthOnlyDepartureDate("leaving late March", NOW)).toBe("2027-03-25");
  });

  it("leaves full dates and unrelated months alone", () => {
    expect(monthOnlyDepartureDate("4月5日出发", NOW)).toBeNull();
    expect(monthOnlyDepartureDate("我的护照4月到期", NOW)).toBeNull();
    expect(monthOnlyDepartureDate("May I bring my parents?", NOW)).toBeNull();
  });
});

describe("statedTripDays", () => {
  it("returns the trip length only when the user states one", () => {
    expect(statedTripDays("去日本玩7天")).toBe(7);
    expect(statedTripDays("a 5-day trip to Tokyo")).toBe(5);
    expect(statedTripDays("京都4天大阪3天")).toBeNull();
    expect(statedTripDays("东京3天京都2天，一共6天")).toBe(6);
    expect(statedTripDays("10月5日出发")).toBeNull();
  });
});

describe("holiday departures and per-person budgets", () => {
  it("reads 五一 and 国庆 as flexible departures", () => {
    expect(monthOnlyDepartureDate("五一假期想出国玩5天", NOW)).toBe("2027-05-01");
    expect(monthOnlyDepartureDate("国庆去日本", NOW)).toBe("2027-10-01");
  });

  it("reads budgets stated per person", () => {
    expect(perPersonBudget("人均预算8000，喜欢海边")).toBe(8000);
    expect(perPersonBudget("每人1.5万")).toBe(15000);
    expect(perPersonBudget("about 5k per person")).toBe(5000);
    expect(perPersonBudget("预算3万人民币")).toBeNull();
  });
});

describe("statedTravelerCount", () => {
  it("reads digits and Chinese numerals", () => {
    expect(statedTravelerCount("我们两个人")).toBe(2);
    expect(statedTravelerCount("3个人，预算3万人民币")).toBe(3);
    expect(statedTravelerCount("一家十二口人")).toBe(12);
    expect(statedTravelerCount("4 people")).toBe(4);
    expect(statedTravelerCount("人均预算8000")).toBeNull();
    expect(statedTravelerCount("预算3万人民币")).toBeNull();
  });
});
