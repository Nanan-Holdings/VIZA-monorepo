/**
 * Deterministic readings of trip facts the travel model tends to get wrong:
 * per-city day counts mistaken for the trip length, and a departure month
 * with no day.
 */

import type { TravelStateOperation } from "@/lib/travel/conversation-state";

const DAY_COUNT_PATTERN = /(?<!月\s*)(?<!\d)(\d+)\s*(?:个\s*)?[-–]?\s*(?:天|日(?![本元])|days?\b)/giu;

/** "Rome for 2" after "Paris for 3 days": the unit is left out of later cities. */
const ELIDED_DAY_COUNT_PATTERN =
  /\bfor\s+(\d+)\b(?!\s*(?:days?|nights?|weeks?|months?|years?|people|persons?|adults?|kids?|children|travell?ers?|rmb|yuan|k\b|%|元|人|天))/giu;

export function statedDayCounts(text: string): number[] {
  const counts = [...text.matchAll(DAY_COUNT_PATTERN)].map((match) =>
    Number.parseInt(match[1], 10)
  );
  if (counts.length === 0) return counts;
  return [
    ...counts,
    ...[...text.matchAll(ELIDED_DAY_COUNT_PATTERN)].map((match) => Number.parseInt(match[1], 10)),
  ];
}

const TOTAL_DAYS_PATTERN =
  /(?:共|一共|总共|总计|\btotal(?:\s+of)?|\bin\s+total)\s*(\d+)\s*(?:个\s*)?[-–]?\s*(?:天|日|days?\b)/iu;

/**
 * The trip length the user stated, or null: the total when they mark one,
 * otherwise the only day count in the message. Several per-city counts
 * without a total say nothing certain about the whole trip.
 */
export function statedTripDays(text: string): number | null {
  const total = text.match(TOTAL_DAYS_PATTERN);
  if (total) return Number.parseInt(total[1], 10);
  const counts = statedDayCounts(text);
  return counts.length === 1 ? counts[0] : null;
}

/**
 * "京都4天大阪3天" gives each city's days, not the trip length. A trip length
 * counts as stated only when it is the one day count in the message, the sum
 * of several, or marked as the total.
 */
export function tripDayCountStated(text: string, value: number | null): boolean {
  if (value === null) return false;
  const counts = statedDayCounts(text);
  if (counts.length === 0) return false;
  if (counts.length === 1) return counts[0] === value;
  return counts.reduce((sum, count) => sum + count, 0) === value || statedTripDays(text) === value;
}

const CHINESE_MONTHS: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12,
};
const ENGLISH_MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];
/** Holidays that start on a fixed date; the trip starts around then. */
const HOLIDAY_MONTHS: Array<[RegExp, number]> = [
  [/五一|劳动节|\bmay\s+day\b/iu, 5],
  [/国庆/u, 10],
  [/元旦/u, 1],
];
const TRAVEL_START_WORD =
  /(?:出发|出行|启程|动身|去|走|玩|旅行|旅游|\b(?:travel(?:l?ing)?|go(?:ing)?|leav(?:e|ing)|depart(?:ing)?|trip|visit(?:ing)?|fly(?:ing)?)\b|\b(?:a|one|\d+)\s+(?:weeks?|days?)\b)/iu;

/**
 * "四月出发" or "in April" names a month without a day. It is kept as a
 * flexible departure in that month (the 1st, or the 15th/25th for 中/底,
 * mid/late), so the planner does not ask again or plan for another month.
 */
export function monthOnlyDepartureDate(text: string, now: Date): string | null {
  if (!TRAVEL_START_WORD.test(text)) return null;
  let month: number | null = null;
  let part = "";
  const holiday = HOLIDAY_MONTHS.find(([pattern]) => pattern.test(text));
  const zh = holiday ? null : text.match(
    /(十[一二]?|[一二三四五六七八九]|1[0-2]|0?[1-9])\s*月(?:份)?\s*(初|上旬|中旬|中|下旬|底|末)?/u
  );
  if (zh && zh.index !== undefined) {
    const after = text.slice(zh.index + zh[0].length);
    // "4月5日" is a full date, handled elsewhere.
    if (!zh[2] && /^\s*(?:\d{1,2}|[一二三四五六七八九十]{1,3})\s*[日号]/u.test(after)) return null;
    month = /^\d+$/u.test(zh[1]) ? Number.parseInt(zh[1], 10) : CHINESE_MONTHS[zh[1]] ?? null;
    part = zh[2] ?? "";
  } else if (holiday) {
    month = holiday[1];
  } else {
    const en = text.match(
      new RegExp(`\\b(?:(early|mid|late)[-\\s]+|(?:in|around|during|next|this)\\s+)(${ENGLISH_MONTHS.join("|")})\\b`, "iu")
    );
    if (en) {
      month = ENGLISH_MONTHS.indexOf(en[2].toLowerCase()) + 1;
      part = (en[1] ?? "").toLowerCase();
    }
  }
  if (!month || month < 1 || month > 12) return null;
  const day = /中|mid/u.test(part) ? 15 : /下旬|底|末|late/u.test(part) ? 25 : 1;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let year = now.getUTCFullYear();
  if (/明年|next\s+year/iu.test(text)) year += 1;
  else if (!/今年|this\s+year/iu.test(text) && Date.UTC(year, month - 1, day) < today) year += 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const PER_PERSON_BUDGET_PATTERN =
  /(?:人均|每人|每个人|一个人|per\s+person|each)\D{0,8}?(\d+(?:\.\d+)?)\s*(万|千|k)?|(\d+(?:\.\d+)?)\s*(万|千|k)?\s*(?:元|块|rmb|人民币)?\s*(?:\/\s*人|每人|一个人|per\s+person|each)/iu;

/** A budget stated per person ("人均8000", "5k per person"), in yuan. */
export function perPersonBudget(text: string): number | null {
  const match = text.match(PER_PERSON_BUDGET_PATTERN);
  if (!match) return null;
  const amount = Number.parseFloat(match[1] ?? match[3]);
  const unit = (match[2] ?? match[4] ?? "").toLowerCase();
  const multiplier = unit === "万" ? 10_000 : unit === "千" || unit === "k" ? 1_000 : 1;
  const value = Math.round(amount * multiplier);
  return Number.isFinite(value) && value > 0 ? value : null;
}

const CHINESE_DIGITS: Record<string, number> = {
  一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

function chineseNumber(value: string): number | null {
  if (/^\d+$/u.test(value)) return Number.parseInt(value, 10);
  if (value === "十") return 10;
  const tens = value.match(/^([一二两三四五六七八九])?十([一二三四五六七八九])?$/u);
  if (tens) return (tens[1] ? CHINESE_DIGITS[tens[1]] : 1) * 10 + (tens[2] ? CHINESE_DIGITS[tens[2]] : 0);
  return value.length === 1 ? CHINESE_DIGITS[value] ?? null : null;
}

/** The number of travellers the message states ("我们两个人", "3 people"), or null. */
const SOLO_TRAVELLER_PATTERN =
  /^(?:就)?(?:我|只有我|就我)(?:一个人|自己|一人)?(?:去)?[。.!！]?$|(?<![\d一二两三四五六七八九十每])一个人(?:去|出行|旅行|旅游)?|独自|\b(?:just|only)\s+me\b|\bsolo\b|\bby\s+myself\b|\bon\s+my\s+own\b|\bjust\s+myself\b/iu;

export function statedTravelerCount(text: string): number | null {
  if (SOLO_TRAVELLER_PATTERN.test(text.trim())) return 1;
  const match = text.match(
    /(?<![每\d一两二三四五六七八九十])(\d+|[一两二三四五六七八九十]{1,3})\s*(?:个\s*)?(?:人(?!民币|均)|位|口人|travell?ers?\b|people\b|persons?\b|adults?\b)/iu
  );
  return match ? chineseNumber(match[1]) : null;
}

/**
 * A trip cannot start in the past. When the user gave no year and the model
 * picked one that makes the date past, move it to the next occurrence.
 */
export function rollPastDepartureDatesForward(
  text: string,
  operations: TravelStateOperation[],
  now = new Date()
): TravelStateOperation[] {
  const today = now.toISOString().slice(0, 10);
  return operations.map((operation) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(operation.valueText ?? "");
    if (
      operation.op !== "set" ||
      operation.path !== "departure_date" ||
      !match ||
      match[0] >= today ||
      text.includes(match[1])
    ) {
      return operation;
    }
    const [, , month, day] = match;
    for (let year = now.getUTCFullYear(); year <= now.getUTCFullYear() + 1; year += 1) {
      const candidate = `${year}-${month}-${day}`;
      const parsed = new Date(`${candidate}T00:00:00Z`);
      if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === candidate && candidate >= today) {
        return { ...operation, valueText: candidate };
      }
    }
    return operation;
  });
}
