// @vitest-environment node
/**
 * Live regression for itinerary revisions against the real model (DeepSeek).
 * Skipped unless LIVE_AI=1 and DEEPSEEK_API_KEY are set (npm run test:ai-live -- revise).
 * The route reads no database; the trips here are made up.
 */
import { describe, expect, it } from "vitest";
import { createInitialTravelState, type ItineraryDay, type TravelState } from "@/lib/travel/planner";
import { POST } from "./route";

const LIVE = process.env.LIVE_AI === "1" && Boolean(process.env.DEEPSEEK_API_KEY);
const CJK = /[㐀-鿿]/u;

type Locale = "zh" | "en";
type Revision = {
  action: "revise" | "restart" | "clarify";
  reply: string;
  itinerary: ItineraryDay[];
  state_patch: { city_days?: Record<string, number>; travel_days?: number; cities?: string[]; budget?: number };
};

const day = (n: number, city: string, activities: string[], food: string[]): ItineraryDay => ({
  day: n,
  city,
  activities,
  food,
  cost: "",
});

const trips: Record<Locale, { state: TravelState; itinerary: ItineraryDay[] }> = {
  zh: {
    state: {
      ...createInitialTravelState(),
      country: "日本",
      countries: ["日本"],
      cities: ["东京", "大阪"],
      travel_order: ["东京", "大阪"],
      city_days: { 东京: 3, 大阪: 2 },
      travel_days: 5,
      travelers: 2,
      budget: 12000,
      departure_date: "2027-03-01",
      date_flexibility: "fixed",
      origin_country: "新加坡",
      origin_city: "新加坡",
      return_country: "新加坡",
      return_city: "新加坡",
    },
    itinerary: [
      day(1, "东京", ["抵达成田机场", "新宿散步", "东京都厅展望台"], ["一兰拉面", "新宿烤肉"]),
      day(2, "东京", ["浅草寺", "晴空塔", "上野公园"], ["浅草天妇罗", "上野居酒屋"]),
      day(3, "东京", ["明治神宫", "原宿竹下通", "涩谷十字路口"], ["原宿可丽饼", "涩谷烧鸟"]),
      day(4, "大阪", ["大阪城", "黑门市场", "道顿堀"], ["黑门市场海鲜", "道顿堀章鱼烧"]),
      day(5, "大阪", ["心斋桥购物", "前往关西机场返程"], ["心斋桥咖喱", "机场便当"]),
    ],
  },
  en: {
    state: {
      ...createInitialTravelState(),
      country: "France",
      countries: ["France", "Italy"],
      cities: ["Paris", "Rome"],
      travel_order: ["Paris", "Rome"],
      city_days: { Paris: 3, Rome: 2 },
      travel_days: 5,
      travelers: 2,
      budget: 20000,
      departure_date: "2027-03-01",
      date_flexibility: "fixed",
      origin_country: "Singapore",
      origin_city: "Singapore",
      return_country: "Singapore",
      return_city: "Singapore",
    },
    itinerary: [
      day(1, "Paris", ["Arrive at CDG", "Seine walk", "Eiffel Tower at sunset"], ["Cafe de Flore", "Le Relais de l'Entrecote"]),
      day(2, "Paris", ["Louvre Museum", "Tuileries Garden", "Musee d'Orsay"], ["Angelina", "Bouillon Chartier"]),
      day(3, "Paris", ["Montmartre", "Sacre-Coeur", "Le Marais"], ["L'As du Fallafel", "Chez Janou"]),
      day(4, "Rome", ["Colosseum", "Roman Forum", "Trevi Fountain"], ["Pizzarium", "Da Enzo al 29"]),
      day(5, "Rome", ["Vatican Museums", "Fly home from Fiumicino"], ["Bonci", "Airport lunch"]),
    ],
  },
};

type Check = (revision: Revision, before: ItineraryDay[]) => string | null;

const text = (item: ItineraryDay) => [...item.activities, ...item.food].join(" ").toLowerCase();
const lengthIs = (n: number): Check => (revision) =>
  revision.itinerary.length === n ? null : `expected ${n} days, got ${revision.itinerary.length}`;
const dayMentions = (index: number | "last", words: string[]): Check => (revision) => {
  const target = index === "last" ? revision.itinerary.at(-1) : revision.itinerary[index - 1];
  if (!target) return `day ${index} missing`;
  return words.some((word) => text(target).includes(word.toLowerCase()))
    ? null
    : `day ${index} does not mention ${words.join("/")}: ${text(target).slice(0, 160)}`;
};
const cityDays = (city: string, days: number): Check => (revision) => {
  const count = revision.itinerary.filter((item) => item.city.includes(city)).length;
  return count === days ? null : `${city} has ${count} days, expected ${days}`;
};
const noCity = (city: string): Check => (revision) =>
  revision.itinerary.some((item) => item.city.includes(city)) ? `${city} is still in the plan` : null;
const firstCity = (city: string): Check => (revision) =>
  revision.itinerary[0]?.city.includes(city) ? null : `day 1 is in ${revision.itinerary[0]?.city}, expected ${city}`;
const fewerActivities = (index: number): Check => (revision, before) =>
  (revision.itinerary[index - 1]?.activities.length ?? 99) < before[index - 1].activities.length
    ? null
    : `day ${index} still has ${revision.itinerary[index - 1]?.activities.length} activities`;
const othersUnchanged = (changed: number[]): Check => (revision, before) => {
  const moved = before
    .map((item, index) => index + 1)
    .filter((n) => !changed.includes(n))
    .filter((n) => {
      const after = revision.itinerary[n - 1];
      return !after || after.city !== before[n - 1].city ||
        before[n - 1].activities.filter((activity) => !after.activities.includes(activity)).length > 1;
    });
  return moved.length ? `days ${moved.join(",")} changed though only ${changed.join(",")} were asked` : null;
};

/** Vague requests should ask which day instead of guessing. */
type Case = { id: string; locale: Locale; prompt: string; checks: Check[]; action?: Revision["action"] };

const cases: Case[] = [
  { id: "zh-01 swap a dinner", locale: "zh", prompt: "第3天晚餐换成筑地的寿司", checks: [lengthIs(5), dayMentions(3, ["寿司", "筑地"]), othersUnchanged([3])] },
  { id: "zh-02 add a sight", locale: "zh", prompt: "第2天加上东京塔", checks: [lengthIs(5), dayMentions(2, ["东京塔"]), othersUnchanged([2])] },
  { id: "zh-03 remove a day", locale: "zh", prompt: "删掉第5天，第4天直接返程", checks: [lengthIs(4)] },
  { id: "zh-04 extra day in a city", locale: "zh", prompt: "在东京多待一天", checks: [lengthIs(6), cityDays("东京", 4), cityDays("大阪", 2)] },
  { id: "zh-05 replace a city", locale: "zh", prompt: "把大阪换成京都", checks: [lengthIs(5), noCity("大阪"), cityDays("京都", 2)] },
  { id: "zh-06 lighter day", locale: "zh", prompt: "第2天太累了，少安排一点", checks: [lengthIs(5), fewerActivities(2)] },
  { id: "zh-07 kid friendly", locale: "zh", prompt: "第1天加一个适合小孩的地方", checks: [lengthIs(5), othersUnchanged([1])] },
  { id: "zh-08 shopping last day", locale: "zh", prompt: "最后一天上午安排购物", checks: [lengthIs(5), dayMentions("last", ["购物", "商场", "心斋桥", "百货"])] },
  { id: "zh-09 reverse cities", locale: "zh", prompt: "先去大阪再去东京", checks: [lengthIs(5), firstCity("大阪")] },
  { id: "zh-10 cheaper food", locale: "zh", prompt: "第4天的吃饭便宜一点", checks: [lengthIs(5), othersUnchanged([4])] },
  { id: "en-01 swap a dinner", locale: "en", prompt: "Change dinner on day 2 to a crepe place", checks: [lengthIs(5), dayMentions(2, ["crepe", "crêpe"]), othersUnchanged([2])] },
  { id: "en-02 add a sight", locale: "en", prompt: "Add the Pantheon to day 4", checks: [lengthIs(5), dayMentions(4, ["pantheon"]), othersUnchanged([4])] },
  { id: "en-03 remove a day", locale: "en", prompt: "Remove day 5 and fly home from Rome on day 4", checks: [lengthIs(4)] },
  { id: "en-04 extra day in a city", locale: "en", prompt: "Stay one more day in Rome", checks: [lengthIs(6), cityDays("Rome", 3), cityDays("Paris", 3)] },
  { id: "en-05 replace a city", locale: "en", prompt: "Replace Rome with Florence", checks: [lengthIs(5), noCity("Rome"), cityDays("Florence", 2)] },
  { id: "en-06 lighter day", locale: "en", prompt: "Day 2 is too packed, make it lighter", checks: [lengthIs(5), fewerActivities(2)] },
  { id: "en-07 kid friendly", locale: "en", prompt: "Add something kid-friendly on day 3", checks: [lengthIs(5), othersUnchanged([3])] },
  { id: "en-08 shopping last day", locale: "en", prompt: "Make the morning of the last day a shopping trip", checks: [lengthIs(5), dayMentions("last", ["shop", "market", "boutique", "via del corso"])] },
  { id: "en-09 reverse cities", locale: "en", prompt: "Do Rome first, then Paris", checks: [lengthIs(5), firstCity("Rome")] },
  { id: "en-10 cheaper food", locale: "en", prompt: "Cheaper places to eat on day 1", checks: [lengthIs(5), othersUnchanged([1])] },
  { id: "zh-11 vague shorter trip asks", locale: "zh", prompt: "少玩一天", checks: [], action: "clarify" },
  { id: "en-11 vague shorter trip asks", locale: "en", prompt: "Make the trip one day shorter", checks: [], action: "clarify" },
];

async function revise(testCase: Case): Promise<Revision> {
  const trip = trips[testCase.locale];
  const response = await POST(
    new Request("http://localhost/api/travel/itinerary/revise", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        current_version_id: "live-test",
        user_prompt: testCase.prompt,
        conversation_history: [{ role: "user", content: testCase.prompt }],
        state: trip.state,
        current_itinerary: trip.itinerary,
        active_modules: { selected_flights: [], selected_hotels: [] },
        locale: testCase.locale,
      }),
    })
  );
  const body = (await response.json()) as Revision & { error?: string };
  if (response.status !== 200) throw new Error(`HTTP ${response.status}: ${body.error ?? ""}`);
  return body;
}

function problemsFor(testCase: Case, revision: Revision): string[] {
  const before = trips[testCase.locale].itinerary;
  const problems: string[] = [];
  const expectedAction = testCase.action ?? "revise";
  if (revision.action !== expectedAction) problems.push(`action ${revision.action}, expected ${expectedAction}: ${revision.reply.slice(0, 120)}`);
  if (expectedAction === "clarify") {
    if (testCase.locale === "zh" && !CJK.test(revision.reply)) problems.push(`reply not Chinese: ${revision.reply.slice(0, 80)}`);
    return problems;
  }
  if (!revision.reply.trim()) problems.push("empty reply");
  if (testCase.locale === "zh" && !CJK.test(revision.reply)) problems.push(`reply not Chinese: ${revision.reply.slice(0, 80)}`);
  if (testCase.locale === "en" && CJK.test(JSON.stringify(revision.itinerary) + revision.reply)) problems.push("English plan has Chinese text");
  revision.itinerary.forEach((item, index) => {
    if (item.day !== index + 1) problems.push(`day numbers out of order at ${index + 1}`);
    if (item.activities.length === 0) problems.push(`day ${index + 1} has no activities`);
  });
  // The plan's day counts must follow the revised itinerary.
  const patchDays = revision.state_patch.city_days;
  if (patchDays) {
    const total = Object.values(patchDays).reduce((sum, value) => sum + value, 0);
    if (total !== revision.itinerary.length) problems.push(`city_days ${JSON.stringify(patchDays)} != ${revision.itinerary.length} days`);
  }
  if (revision.state_patch.travel_days !== undefined && revision.state_patch.travel_days !== revision.itinerary.length) {
    problems.push(`travel_days ${revision.state_patch.travel_days} != ${revision.itinerary.length} days`);
  }
  for (const check of testCase.checks) {
    const problem = check(revision, before);
    if (problem) problems.push(problem);
  }
  return problems;
}

describe.runIf(LIVE).concurrent("itinerary revision live (DeepSeek)", () => {
  for (const testCase of cases) {
    it(testCase.id, async () => {
      const revision = await revise(testCase);
      const problems = problemsFor(testCase, revision);
      if (problems.length) {
        console.log(`[${testCase.id}] ${testCase.prompt}\n  ${problems.join("\n  ")}\n  days: ${revision.itinerary.map((item) => `${item.day}:${item.city}`).join(" ")}\n  patch: ${JSON.stringify(revision.state_patch)}`);
      }
      expect(problems).toEqual([]);
    }, 120_000);
  }
});
