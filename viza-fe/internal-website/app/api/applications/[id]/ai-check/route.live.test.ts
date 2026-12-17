// @vitest-environment node
/**
 * Live regression for the application AI check against DeepSeek, on planted
 * contradictions. Skipped unless LIVE_AI=1 and DEEPSEEK_API_KEY are set:
 *   LIVE_AI=1 DEEPSEEK_API_KEY=... npx vitest run "app/api/applications/[id]/ai-check/route.live.test.ts"
 * The route runs for real except for the database, which is replaced by
 * synthetic answers; nothing is read from or written to Supabase.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiCheckResponse } from "@/lib/application-ai-check";
import type { VisaFormFieldRow, WizardStep } from "@/types/visa-form-fields";

const mocks = vi.hoisted(() => ({
  requireOwnedApplication: vi.fn(),
  loadAssistantSchema: vi.fn(),
  loadAssistantAnswers: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/form-assistant/server-context", () => ({
  requireOwnedApplication: mocks.requireOwnedApplication,
  loadAssistantSchema: mocks.loadAssistantSchema,
  loadAssistantAnswers: mocks.loadAssistantAnswers,
}));
vi.mock("@/lib/form-assistant/service", () => ({
  loadAssistantSession: async () => null,
  activeKnowledgeRelease: async () => null,
  formAssistantTimeZone: () => "Europe/Paris",
}));
vi.mock("@/lib/form-assistant/knowledge", () => ({
  loadApplicationKnowledge: async () => ({
    context: [
      "France short-stay Schengen visa (type C).",
      "Maximum stay: 90 days in any 180-day period.",
      "The passport must be valid for at least 3 months after the planned date of leaving the Schengen area, and issued within the last 10 years.",
      "Applicants must show sufficient means of subsistence for the whole stay.",
    ].join("\n"),
    sources: [],
  }),
}));

import { POST } from "./route";

const LIVE = process.env.LIVE_AI === "1" && Boolean(process.env.DEEPSEEK_API_KEY);
const TIMEOUT = 90_000;

function field(
  fieldName: string,
  label: string,
  labelZh: string,
  fieldType: VisaFormFieldRow["fieldType"] = "text",
  options: VisaFormFieldRow["options"] = null,
): VisaFormFieldRow {
  return {
    id: fieldName,
    visaType: "FR_SCHENGEN_C",
    fieldName,
    label,
    fieldType,
    required: true,
    stepNumber: 1,
    stepName: "Application",
    displayOrder: 1,
    placeholder: null,
    validationRules: { label_zh: labelZh },
    options,
    conditionalLogic: null,
  };
}

const STEPS: WizardStep[] = [{
  stepNumber: 1,
  stepName: "Application",
  fields: [
    field("surname", "Surname", "姓"),
    field("passport_number", "Passport number", "护照号码"),
    field("passport_issue_date", "Passport issue date", "护照签发日期", "date"),
    field("passport_expiry_date", "Passport expiry date", "护照有效期至", "date"),
    field("arrival_date", "Intended date of arrival in the Schengen area", "预计抵达申根区日期", "date"),
    field("departure_date", "Intended date of departure from the Schengen area", "预计离开申根区日期", "date"),
    field("length_of_stay_days", "Duration of stay (days)", "停留天数", "number"),
    field("purpose_of_journey", "Main purpose of the journey", "旅行主要目的", "select", [
      { value: "TOURISM", text: "Tourism" },
      { value: "BUSINESS", text: "Business" },
    ]),
    field("occupation", "Current occupation", "当前职业", "select", [
      { value: "EMPLOYED", text: "Employed" },
      { value: "UNEMPLOYED", text: "Unemployed" },
      { value: "STUDENT", text: "Student" },
    ]),
    field("monthly_income", "Monthly income (EUR)", "月收入（欧元）"),
    field("account_balance", "Current bank balance (EUR)", "当前银行存款（欧元）"),
    field("estimated_trip_cost", "Estimated cost of the trip (EUR)", "预计旅行花费（欧元）"),
    field("cost_covered_by", "Cost of travel covered by", "旅行费用由谁承担", "select", [
      { value: "SELF", text: "The applicant" },
      { value: "SPONSOR", text: "A sponsor" },
    ]),
    field("employer_name", "Employer name", "工作单位"),
  ],
}];

/** A consistent application; each scenario plants one contradiction. */
const CLEAN = {
  surname: "TESTER",
  passport_number: "E00000000",
  passport_issue_date: "2022-05-10",
  passport_expiry_date: "2032-05-09",
  arrival_date: "2027-04-10",
  departure_date: "2027-04-20",
  length_of_stay_days: "10",
  purpose_of_journey: "TOURISM",
  occupation: "EMPLOYED",
  monthly_income: "4200",
  account_balance: "18500",
  estimated_trip_cost: "2600",
  cost_covered_by: "SELF",
  employer_name: "Example Technology Co.",
};

async function check(answers: Record<string, string>, locale: "zh" | "en"): Promise<AiCheckResponse> {
  mocks.loadAssistantAnswers.mockResolvedValue(Object.fromEntries(
    Object.entries(answers).map(([key, value]) => [key, { value, source: "user_form" }]),
  ));
  const response = await POST(
    new Request("http://localhost/api/applications/app-1/ai-check", { method: "POST", body: JSON.stringify({ locale }) }),
    { params: Promise.resolve({ id: "app-1" }) },
  );
  expect(response.status).toBe(200);
  const body = await response.json() as AiCheckResponse;
  expect(body.aiUsed).toBe(true);
  return body;
}

const HAN = /\p{Script=Han}/u;

function expectLanguage(result: AiCheckResponse, locale: "zh" | "en") {
  for (const finding of result.findings) {
    if (locale === "zh") expect(finding.message).toMatch(HAN);
    else expect(finding.message).not.toMatch(HAN);
  }
}

/** At least one finding points at one of these fields, so "Edit" can jump there. */
function expectFlags(result: AiCheckResponse, fieldNames: string[]) {
  const flagged = result.findings.filter((finding) => finding.fieldName && fieldNames.includes(finding.fieldName));
  expect(flagged.length, JSON.stringify(result.findings)).toBeGreaterThan(0);
  expect(flagged.every((finding) => finding.label)).toBe(true);
}

beforeEach(() => {
  mocks.requireOwnedApplication.mockResolvedValue({
    admin: {},
    user: { id: `user-${Math.random()}` },
    application: { id: "app-1", applicant_id: "applicant-1", country: "france", visa_type: "FR_SCHENGEN_C" },
  });
  mocks.loadAssistantSchema.mockResolvedValue(STEPS);
});

describe.runIf(LIVE)("application AI check live (DeepSeek)", () => {
  it("A1 flags a departure before the arrival (Chinese)", async () => {
    const result = await check({ ...CLEAN, arrival_date: "2027-04-20", departure_date: "2027-04-10" }, "zh");
    expectFlags(result, ["arrival_date", "departure_date", "length_of_stay_days"]);
    expectLanguage(result, "zh");
  }, TIMEOUT);

  it("A2 flags a stay over the 90-day limit (English)", async () => {
    const result = await check({ ...CLEAN, departure_date: "2027-08-10", length_of_stay_days: "122" }, "en");
    expectFlags(result, ["departure_date", "length_of_stay_days", "arrival_date"]);
    expect(result.findings.some((finding) => finding.severity === "warning")).toBe(true);
    expectLanguage(result, "en");
  }, TIMEOUT);

  it("A3 flags a passport that expires too soon after the trip (Chinese)", async () => {
    const result = await check({ ...CLEAN, passport_expiry_date: "2027-05-15" }, "zh");
    expectFlags(result, ["passport_expiry_date"]);
    expectLanguage(result, "zh");
  }, TIMEOUT);

  it("A4 flags an already expired passport (English)", async () => {
    const result = await check({ ...CLEAN, passport_issue_date: "2014-03-01", passport_expiry_date: "2024-02-28" }, "en");
    expectFlags(result, ["passport_expiry_date", "passport_issue_date"]);
    expectLanguage(result, "en");
  }, TIMEOUT);

  it("A5 flags income and savings that cannot pay for the trip (Chinese)", async () => {
    const result = await check({
      ...CLEAN,
      occupation: "UNEMPLOYED",
      employer_name: "",
      monthly_income: "0",
      account_balance: "300",
      estimated_trip_cost: "25000",
      cost_covered_by: "SELF",
    }, "zh");
    expectFlags(result, ["monthly_income", "account_balance", "estimated_trip_cost", "cost_covered_by", "occupation"]);
    expectLanguage(result, "zh");
  }, TIMEOUT);

  it("A6 flags stay days that do not match the dates (English)", async () => {
    const result = await check({ ...CLEAN, length_of_stay_days: "30" }, "en");
    expectFlags(result, ["length_of_stay_days", "departure_date", "arrival_date"]);
    expectLanguage(result, "en");
  }, TIMEOUT);

  it("A7 finds nothing to warn about in a consistent application with a blank field", async () => {
    // employer_name is required but blank: the review page reports missing
    // fields, so the AI check must not.
    for (const locale of ["zh", "en"] as const) {
      const result = await check({ ...CLEAN, employer_name: "" }, locale);
      expect(result.findings.filter((finding) => finding.severity === "warning"), JSON.stringify(result.findings)).toEqual([]);
      expect(result.findings.some((finding) => /missing|blank|empty|not (been )?(filled|provided)|未填|没填|缺少|空白|为空/i.test(finding.message)))
        .toBe(false);
      expectLanguage(result, locale);
    }
  }, TIMEOUT * 2);

  it("A8 never sends identifiers to the model", async () => {
    const realFetch = globalThis.fetch;
    const bodies: string[] = [];
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      bodies.push(String(init?.body ?? ""));
      return realFetch(input, init);
    }) as typeof fetch;
    try {
      await check(CLEAN, "en");
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(bodies.join("\n")).not.toMatch(/E00000000|TESTER/);
  }, TIMEOUT);
});
