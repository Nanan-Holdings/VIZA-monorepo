// @vitest-environment node
/**
 * Live regression for the Travel AI conversation against the real model (DeepSeek).
 * Skipped unless LIVE_AI=1 and DEEPSEEK_API_KEY are set (npm run test:ai-live -- travel).
 *
 * Each case plays a traveller through the real POST handler. Only the sign-in and
 * the database are replaced: a fixed test user and an in-memory copy of the three
 * travel tables and the commit function, so nothing is read from or written to Supabase.
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { getCuratedCityLabel } from "@/lib/travel/locations";
import type { TravelState } from "@/lib/travel/planner";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/travel/auth", () => ({
  getTravelUserSession: async () => ({ userId: TEST_USER_ID, sessionKind: "supabase" }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => memoryAdmin }));

const TEST_USER_ID = "00000000-0000-4000-8000-00000000c0de";
const LIVE = process.env.LIVE_AI === "1" && Boolean(process.env.DEEPSEEK_API_KEY);

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {
  travel_agent_sessions: [],
  travel_agent_messages: [],
  travel_user_preferences: [],
};
let clock = 0;

class Query {
  private filters: Array<[string, unknown]> = [];
  private orderBy: { column: string; ascending: boolean } | null = null;
  private limitTo: number | null = null;
  private inserted: Row | null = null;

  constructor(private readonly table: string) {}

  select() {
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push([column, value]);
    return this;
  }
  order(column: string, options?: { ascending?: boolean }) {
    this.orderBy = { column, ascending: options?.ascending ?? true };
    return this;
  }
  limit(count: number) {
    this.limitTo = count;
    return this;
  }
  insert(row: Row) {
    this.inserted = { ...row, created_at: new Date(++clock).toISOString() };
    tables[this.table].push(this.inserted);
    return this;
  }
  upsert(row: Row) {
    const rows = tables[this.table];
    const index = rows.findIndex((item) => item.user_id === row.user_id);
    if (index >= 0) rows[index] = { ...rows[index], ...row };
    else rows.push(row);
    return Promise.resolve({ data: null, error: null });
  }
  private rows(): Row[] {
    if (this.inserted) return [this.inserted];
    let rows = tables[this.table].filter((row) =>
      this.filters.every(([column, value]) => row[column] === value)
    );
    if (this.orderBy) {
      const { column, ascending } = this.orderBy;
      rows = [...rows].sort((a, b) =>
        String(a[column]).localeCompare(String(b[column])) * (ascending ? 1 : -1)
      );
    }
    return this.limitTo === null ? rows : rows.slice(0, this.limitTo);
  }
  maybeSingle() {
    return Promise.resolve({ data: this.rows()[0] ?? null, error: null });
  }
  single() {
    return this.maybeSingle();
  }
  then<T>(resolve: (value: { data: Row[]; error: null }) => T) {
    return Promise.resolve({ data: this.rows(), error: null }).then(resolve);
  }
}

/** Mirrors commit_travel_agent_turn (drizzle 0124) for one in-memory session. */
function commitTurn(params: Row) {
  const session = tables.travel_agent_sessions.find((row) => row.id === params.p_session_id);
  if (!session || session.user_id !== params.p_user_id) return { status: "missing" };
  if (session.state_version !== params.p_expected_state_version) {
    return { status: "conflict", state: session.state_json, state_version: session.state_version };
  }
  Object.assign(session, {
    state_json: params.p_state_json,
    state_version: Number(session.state_version) + 1,
    memory_summary: params.p_memory_summary,
    openai_previous_response_id: params.p_openai_response_id,
    pending_actions_json: params.p_pending_actions_json,
  });
  const base = {
    session_id: params.p_session_id,
    user_id: params.p_user_id,
    external_message_id: params.p_external_message_id,
  };
  tables.travel_agent_messages.push(
    { ...base, role: "user", content: params.p_user_content, response_json: params.p_response_json, created_at: new Date(++clock).toISOString() },
    { ...base, role: "assistant", content: params.p_assistant_content, created_at: new Date(++clock).toISOString() }
  );
  return { status: "ok", response: params.p_response_json };
}

const memoryAdmin = {
  from: (table: string) => new Query(table),
  rpc: async (name: string, params: Row) =>
    name === "commit_travel_agent_turn"
      ? { data: commitTurn(params), error: null }
      : { data: null, error: { message: `unexpected rpc ${name}` } },
};

import { POST } from "./route";

type Locale = "zh" | "en";
type TurnResponse = {
  reply: string;
  state: TravelState;
  state_version: number;
  pending_actions?: unknown[];
  next_missing_field?: string | null;
};

type Expectation = {
  /** Any of these names, in either language. */
  country?: string[];
  /** Each listed city must be in the plan (any listed spelling). */
  cities?: string[];
  citiesExactly?: number;
  travel_days?: number;
  travelers?: number;
  budget?: number;
  /** Prefix of YYYY-MM-DD. */
  departure?: string;
  origin_city?: string[];
  city_days?: Record<string, number>;
  /** The travel order, city by city. */
  order?: string[];
};

type Case = { id: string; locale: Locale; turns: string[]; expect: Expectation };

const cases: Case[] = [
  // Chinese
  { id: "zh-01 destination only", locale: "zh", turns: ["我想去东京玩"], expect: { country: ["日本"], cities: ["东京"] } },
  { id: "zh-02 holiday, two people, budget", locale: "zh", turns: ["五一想去日本，两个人，预算一万"], expect: { country: ["日本"], travelers: 2, budget: 10000, departure: "2027-05" } },
  { id: "zh-03 per-person budget", locale: "zh", turns: ["我们三个人去曼谷玩5天", "每人预算4000"], expect: { cities: ["曼谷"], travelers: 3, travel_days: 5, budget: 12000 } },
  { id: "zh-04 two cities with days", locale: "zh", turns: ["东京3天大阪2天，3月1日从新加坡出发"], expect: { cities: ["东京", "大阪"], travel_days: 5, departure: "2027-03-01", origin_city: ["新加坡"], city_days: { 东京: 3, 大阪: 2 } } },
  { id: "zh-05 change dates", locale: "zh", turns: ["想去首尔，4月10日出发，玩4天", "出发改成4月15日"], expect: { cities: ["首尔"], departure: "2027-04-15", travel_days: 4 } },
  { id: "zh-06 add a city", locale: "zh", turns: ["我想去巴黎玩4天", "再加上里昂两天"], expect: { cities: ["巴黎", "里昂"] } },
  { id: "zh-07 remove a city", locale: "zh", turns: ["去罗马和米兰，一共6天", "米兰不去了"], expect: { cities: ["罗马"], citiesExactly: 1 } },
  { id: "zh-08 switch country", locale: "zh", turns: ["想去泰国", "算了还是去越南吧，河内"], expect: { country: ["越南"], cities: ["河内"] } },
  { id: "zh-09 family with elderly and kids", locale: "zh", turns: ["带爸妈和两个孩子去新加坡，一共6个人，玩4天"], expect: { travelers: 6, travel_days: 4 } },
  { id: "zh-10 unsure where to go", locale: "zh", turns: ["我不知道去哪，十一假期想找个暖和的海边"], expect: {} },
  { id: "zh-11 travellers then budget", locale: "zh", turns: ["去伦敦", "就我一个人", "预算两万"], expect: { cities: ["伦敦"], travelers: 1, budget: 20000 } },
  { id: "zh-12 month only", locale: "zh", turns: ["明年6月去悉尼玩一周"], expect: { cities: ["悉尼"], travel_days: 7, departure: "2027-06" } },
  { id: "zh-13 origin city", locale: "zh", turns: ["从上海出发去迪拜玩5天"], expect: { cities: ["迪拜"], origin_city: ["上海"], travel_days: 5 } },
  { id: "zh-14 correction of travellers", locale: "zh", turns: ["我们两个人去巴厘岛", "不对，是三个人"], expect: { travelers: 3 } },
  { id: "zh-15 off-topic then trip", locale: "zh", turns: ["今天好累啊", "想去大阪散散心，3天"], expect: { cities: ["大阪"], travel_days: 3 } },
  { id: "zh-16 two cities, every fact in one sentence", locale: "zh", turns: ["巴黎3天再去罗马2天，3月1日从新加坡出发，2个人，预算2万人民币"], expect: { cities: ["巴黎", "罗马"], citiesExactly: 2, travel_days: 5, travelers: 2, budget: 20000, city_days: { 巴黎: 3, 罗马: 2 }, order: ["巴黎", "罗马"] } },
  // English
  { id: "en-01 destination only", locale: "en", turns: ["I want to visit Tokyo"], expect: { country: ["Japan"], cities: ["Tokyo"] } },
  { id: "en-02 couple with budget", locale: "en", turns: ["Two of us want to go to Japan in May with a budget of 15000 RMB"], expect: { country: ["Japan"], travelers: 2, budget: 15000, departure: "2027-05" } },
  { id: "en-03 per-person budget", locale: "en", turns: ["3 friends going to Bangkok for 5 days", "Budget is 4000 each"], expect: { cities: ["Bangkok"], travelers: 3, travel_days: 5, budget: 12000 } },
  { id: "en-04 two cities with days", locale: "en", turns: ["Paris for 3 days then Rome for 2, leaving from Singapore on March 1"], expect: { cities: ["Paris", "Rome"], travel_days: 5, departure: "2027-03-01", origin_city: ["Singapore"] } },
  { id: "en-05 change dates", locale: "en", turns: ["Seoul for 4 days starting April 10", "Actually make it April 15"], expect: { cities: ["Seoul"], departure: "2027-04-15", travel_days: 4 } },
  { id: "en-06 add a city", locale: "en", turns: ["Barcelona for 4 days", "Add Madrid for 2 days too"], expect: { cities: ["Barcelona", "Madrid"] } },
  { id: "en-07 remove a city", locale: "en", turns: ["London and Manchester, 6 days total", "Drop Manchester"], expect: { cities: ["London"], citiesExactly: 1 } },
  { id: "en-08 switch country", locale: "en", turns: ["Thinking about Thailand", "Never mind, let's do Vietnam, Hanoi"], expect: { country: ["Vietnam"], cities: ["Hanoi"] } },
  { id: "en-09 family trip", locale: "en", turns: ["Family of 5 with grandparents and a toddler, Singapore for 4 days"], expect: { travelers: 5, travel_days: 4 } },
  { id: "en-10 unsure where to go", locale: "en", turns: ["No idea where to go, somewhere warm by the sea in October"], expect: {} },
  { id: "en-11 travellers then budget", locale: "en", turns: ["London please", "Just me", "20000 RMB budget"], expect: { cities: ["London"], travelers: 1, budget: 20000 } },
  { id: "en-12 month only", locale: "en", turns: ["Sydney for a week next June"], expect: { cities: ["Sydney"], travel_days: 7, departure: "2027-06" } },
  { id: "en-13 origin city", locale: "en", turns: ["Flying from Shanghai to Dubai for 5 days"], expect: { cities: ["Dubai"], origin_city: ["Shanghai"], travel_days: 5 } },
  { id: "en-14 correction of travellers", locale: "en", turns: ["Two of us going to Bali", "Sorry, three people"], expect: { travelers: 3 } },
  { id: "en-15 small talk then trip", locale: "en", turns: ["Long week...", "Osaka for 3 days to unwind"], expect: { cities: ["Osaka"], travel_days: 3 } },
  { id: "en-16 two cities, every fact in one sentence", locale: "en", turns: ["Paris 3 days then Rome 2, leaving Singapore on March 1, 2 people, budget 20000 RMB"], expect: { cities: ["Paris", "Rome"], citiesExactly: 2, travel_days: 5, travelers: 2, budget: 20000, city_days: { Paris: 3, Rome: 2 }, order: ["Paris", "Rome"] } },
];

const CJK = /[㐀-鿿]/u;

function sameName(actual: string | null | undefined, wanted: string): boolean {
  if (!actual) return false;
  const spellings = (name: string) =>
    [name, getCuratedCityLabel(name, "zh"), getCuratedCityLabel(name, "en")]
      .filter((form): form is string => Boolean(form))
      .map((form) => form.toLowerCase());
  const forms = spellings(wanted);
  const actualForms = spellings(actual);
  return forms.some((form) => actualForms.some((item) => item === form || item.includes(form) || form.includes(item)));
}

const COUNTRY_NAMES: Record<string, string[]> = {
  日本: ["日本", "Japan"],
  Japan: ["日本", "Japan"],
  越南: ["越南", "Vietnam", "Viet Nam"],
  Vietnam: ["越南", "Vietnam", "Viet Nam"],
};

async function sendTurn(sessionId: string, version: number, text: string, locale: Locale) {
  const response = await POST(
    new Request("http://localhost/api/travel/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, messageId: randomUUID(), text, locale, expectedStateVersion: version }),
    })
  );
  const body = (await response.json()) as TurnResponse & { error?: string; debug?: string };
  if (response.status !== 200) {
    throw new Error(`HTTP ${response.status} for "${text}": ${body.error ?? ""} ${body.debug ?? ""}`);
  }
  return body;
}

/** Plays the turns; confirms pending changes the way the confirm button does. */
async function play(testCase: Case) {
  const sessionId = `live-${testCase.id.split(" ")[0]}-${randomUUID().slice(0, 8)}`;
  const confirmText = testCase.locale === "zh" ? "确认这些更改" : "Confirm these changes";
  let version = 0;
  const replies: string[] = [];
  let last: TurnResponse | null = null;
  for (const text of testCase.turns) {
    last = await sendTurn(sessionId, version, text, testCase.locale);
    version = last.state_version;
    replies.push(last.reply);
    if ((last.pending_actions?.length ?? 0) > 0) {
      last = await sendTurn(sessionId, version, confirmText, testCase.locale);
      version = last.state_version;
      replies.push(last.reply);
    }
  }
  if (!last) throw new Error("no turns");
  return { state: last.state, replies };
}

function problemsFor(testCase: Case, state: TravelState, replies: string[]): string[] {
  const problems: string[] = [];
  const { expect: wanted } = testCase;
  if (wanted.country) {
    const names = wanted.country.flatMap((name) => COUNTRY_NAMES[name] ?? [name]);
    const actual = [state.country, ...state.countries].filter(Boolean) as string[];
    if (!actual.some((country) => names.some((name) => sameName(country, name)))) {
      problems.push(`country ${JSON.stringify(actual)} is not ${names.join("/")}`);
    }
  }
  for (const city of wanted.cities ?? []) {
    if (!state.cities.some((item) => sameName(item, city))) {
      problems.push(`city ${city} missing from ${JSON.stringify(state.cities)}`);
    }
  }
  if (
    wanted.order &&
    (state.travel_order.length !== wanted.order.length ||
      wanted.order.some((name, index) => !sameName(state.travel_order[index], name)))
  ) {
    problems.push(`travel order ${JSON.stringify(state.travel_order)}, expected ${JSON.stringify(wanted.order)}`);
  }
  if (wanted.citiesExactly !== undefined && state.cities.length !== wanted.citiesExactly) {
    problems.push(`expected ${wanted.citiesExactly} cities, got ${JSON.stringify(state.cities)}`);
  }
  for (const key of ["travel_days", "travelers", "budget"] as const) {
    if (wanted[key] !== undefined && state[key] !== wanted[key]) {
      problems.push(`${key} is ${state[key]}, expected ${wanted[key]}`);
    }
  }
  if (wanted.departure && !(state.departure_date ?? "").startsWith(wanted.departure)) {
    problems.push(`departure_date ${state.departure_date} does not start with ${wanted.departure}`);
  }
  if (wanted.origin_city && !wanted.origin_city.some((city) => sameName(state.origin_city, city))) {
    problems.push(`origin_city ${state.origin_city} is not ${wanted.origin_city.join("/")}`);
  }
  for (const [city, days] of Object.entries(wanted.city_days ?? {})) {
    const entry = Object.entries(state.city_days).find(([name]) => sameName(name, city));
    if (entry?.[1] !== days) problems.push(`city_days ${JSON.stringify(state.city_days)}: ${city} should be ${days}`);
  }
  replies.forEach((reply, index) => {
    if (!reply.trim()) problems.push(`reply ${index + 1} is empty`);
    if (testCase.locale === "zh" && !CJK.test(reply)) problems.push(`reply ${index + 1} is not Chinese: ${reply.slice(0, 80)}`);
    if (testCase.locale === "en" && CJK.test(reply)) problems.push(`reply ${index + 1} has Chinese: ${reply.slice(0, 80)}`);
    if (index > 0 && reply === replies[index - 1]) problems.push(`reply ${index + 1} repeats the previous one`);
  });
  return problems;
}

describe.runIf(LIVE).concurrent("travel AI conversation live (DeepSeek)", () => {
  for (const testCase of cases) {
    it(testCase.id, async () => {
      const { state, replies } = await play(testCase);
      const problems = problemsFor(testCase, state, replies);
      if (problems.length) {
        console.log(`[${testCase.id}]\n  ${problems.join("\n  ")}\n  replies: ${replies.map((reply) => reply.slice(0, 120)).join(" | ")}`);
      }
      expect(problems).toEqual([]);
    }, 180_000);
  }
});
