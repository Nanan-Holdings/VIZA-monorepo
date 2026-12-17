// @vitest-environment node
/**
 * Live regression for the form assistant against the real model (DeepSeek).
 * Skipped unless LIVE_AI=1 and DEEPSEEK_API_KEY are set, so normal test runs
 * stay offline. Run with:
 *   LIVE_AI=1 DEEPSEEK_API_KEY=... npx vitest run lib/form-assistant/live-quality.live.test.ts  (or: npm run test:ai-live)
 * Uses an in-memory database stub and synthetic answers only: nothing is read
 * from or written to Supabase.
 */
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { VisaFormFieldRow, WizardStep } from "@/types/visa-form-fields";

vi.mock("server-only", () => ({}));

import { formAssistantTimeZone, runAssistantTurn } from "./service";

const LIVE = process.env.LIVE_AI === "1" && Boolean(process.env.DEEPSEEK_API_KEY);
const COUNTRY = "thailand";
const VISA_TYPE = "TH_TDAC_ARRIVAL_CARD";

function field(
  fieldName: string,
  label: string,
  labelZh: string,
  fieldType: VisaFormFieldRow["fieldType"],
  displayOrder: number,
  options: VisaFormFieldRow["options"] = null,
): VisaFormFieldRow {
  return {
    id: fieldName,
    visaType: VISA_TYPE,
    fieldName,
    label,
    fieldType,
    required: true,
    stepNumber: 1,
    stepName: "Trip details",
    displayOrder,
    placeholder: null,
    validationRules: { label_zh: labelZh },
    options,
    conditionalLogic: null,
  };
}

const STEPS: WizardStep[] = [{
  stepNumber: 1,
  stepName: "Trip details",
  fields: [
    field("arrival_date", "Arrival date", "入境日期", "date", 1),
    field("length_of_stay_days", "Length of stay (days)", "停留天数", "number", 2),
    field("accommodation_name", "Accommodation name", "住宿名称", "text", 3),
    field("occupation", "Occupation", "职业", "select", 4, [
      { value: "EMPLOYEE", text: "Employee" },
      { value: "STUDENT", text: "Student" },
      { value: "SELF_EMPLOYED", text: "Self-employed" },
      { value: "RETIRED", text: "Retired" },
    ]),
    field("purpose_of_visit", "Purpose of visit", "入境目的", "select", 5, [
      { value: "HOLIDAY", text: "Holiday" },
      { value: "BUSINESS", text: "Business" },
      { value: "TRANSIT", text: "Transit" },
    ]),
  ],
}];

type AnswerRows = Record<string, { value: string; source: string | null }>;

function answered(values: Record<string, string>): AnswerRows {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, { value, source: "user_form" }]),
  );
}

/** Minimal in-memory stand-in for the Supabase admin client. */
function memoryAdmin(): SupabaseClient {
  return {
    from() {
      let operation = "select";
      let payload: Record<string, unknown> = {};
      const chain: Record<string, unknown> = {};
      const self = () => chain;
      for (const method of ["select", "eq", "order", "limit", "ilike", "in", "is"]) chain[method] = self;
      for (const method of ["insert", "update", "upsert", "delete"]) {
        chain[method] = (value?: Record<string, unknown>) => {
          operation = method;
          payload = value ?? {};
          return chain;
        };
      }
      chain.maybeSingle = async () => (
        operation === "select"
          ? { data: null, error: null }
          : { data: { id: "row-id", ...payload }, error: null }
      );
      chain.then = (onFulfilled: (value: { data: null; error: null }) => unknown) =>
        Promise.resolve({ data: null, error: null }).then(onFulfilled);
      return chain;
    },
  } as unknown as SupabaseClient;
}

let turnSequence = 0;
async function turn(text: string, locale: "zh" | "en", answers: AnswerRows = {}) {
  turnSequence += 1;
  const result = await runAssistantTurn({
    admin: memoryAdmin(),
    session: { id: "live-session", schema_fingerprint: "live", knowledge_release_key: null, state_json: {} },
    applicationId: "live-application",
    applicantId: "live-applicant",
    authUserId: "live-user",
    steps: STEPS,
    answers,
    text,
    locale,
    inputMode: "text",
    idempotencyKey: `live-turn-${turnSequence}`,
    country: COUNTRY,
    visaType: VISA_TYPE,
  });
  const patches = Object.fromEntries(result.appliedPatches.map((patch) => [patch.fieldName, patch.value]));
  return { result, patches };
}

function isoDateInZone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

const BEFORE_OCCUPATION = answered({
  arrival_date: "2027-01-20",
  length_of_stay_days: "5",
  accommodation_name: "Hilton Sukhumvit",
});

describe.runIf(LIVE)("form assistant live quality (DeepSeek)", () => {
  it("F1 turns a relative date into the exact calendar date", async () => {
    const tomorrow = isoDateInZone(new Date(Date.now() + 24 * 60 * 60 * 1000), formAssistantTimeZone(COUNTRY, VISA_TYPE));
    const { patches } = await turn("明天到", "zh");
    expect(patches.arrival_date).toBe(tomorrow);
  }, 60_000);

  it("F2 does not fill a vague, undecided date", async () => {
    const { patches, result } = await turn("下周五吧，好像，还没定", "zh");
    expect(patches.arrival_date).toBeUndefined();
    expect(result.assistantMessage.trim()).not.toBe("");
  }, 60_000);

  it("F3 fills several fields from one message", async () => {
    const { patches } = await turn(
      "landing on 20 January 2027, staying at Hilton Sukhumvit for 5 nights, just a holiday",
      "en",
    );
    expect(patches.arrival_date).toBe("2027-01-20");
    expect(Object.keys(patches).length).toBeGreaterThanOrEqual(2);
  }, 60_000);

  it("F4 answers a question about the field instead of guessing a value", async () => {
    const { patches, result } = await turn("我在读研但是也在实习，这里选哪个？", "zh", BEFORE_OCCUPATION);
    expect(patches.occupation).toBeUndefined();
    expect(result.assistantMessage.trim()).not.toBe("");
    // One clarifying question at most.
    expect((result.assistantMessage.match(/[？?]/g) ?? []).length).toBeLessThanOrEqual(2);
  }, 60_000);

  it("F5 maps a colloquial job to the official option", async () => {
    // Bare "码农" could be employed or freelance; asking is right there, so the
    // message states the employment status in slang.
    const { patches } = await turn("在一家公司当码农", "zh", BEFORE_OCCUPATION);
    expect(patches.occupation).toBe("EMPLOYEE");
  }, 60_000);

  it("F6 handles an off-topic complaint politely without filling anything", async () => {
    const { patches, result } = await turn(
      "ugh this form is so long, how many questions are left??",
      "en",
      answered({ ...Object.fromEntries(Object.entries(BEFORE_OCCUPATION).map(([key, row]) => [key, row.value])), occupation: "EMPLOYEE" }),
    );
    expect(Object.keys(patches)).toHaveLength(0);
    expect(result.assistantMessage.trim()).not.toBe("");
  }, 60_000);
});
