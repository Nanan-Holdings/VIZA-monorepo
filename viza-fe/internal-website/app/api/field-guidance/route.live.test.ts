// @vitest-environment node
/**
 * The field copilot's two portal paths for ten hard fields, in Chinese and
 * English, with the agent backend unreachable:
 * - direct DeepSeek (skipped unless LIVE_AI=1 and DEEPSEEK_API_KEY are set):
 *     LIVE_AI=1 DEEPSEEK_API_KEY=... npx vitest run app/api/field-guidance/route.live.test.ts
 * - the fixed fallback with no model at all, which always runs.
 * The backend path is covered by `npm run test:field-guidance-copilot` in
 * viza-be/agent-backend (scripts/field-guidance-hard-fields.ts holds the same
 * table).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { type FieldGuidanceResponse } from "@/types/field-guidance";
import { POST } from "./route";

type Locale = "zh" | "en";

interface HardFieldCase {
  id: string;
  visaType: string;
  country: string;
  field: {
    fieldName: string;
    label: string;
    fieldType: "text" | "select" | "radio" | "number";
    required: boolean;
    options?: Array<{ value: string; text: string }>;
  };
  allAnswers?: Record<string, string>;
  question: Record<Locale, string>;
  expect: RegExp;
  forbid?: RegExp;
}

const LIVE = process.env.LIVE_AI === "1" && Boolean(process.env.DEEPSEEK_API_KEY);
const YES_NO = [
  { value: "Y", text: "Yes" },
  { value: "N", text: "No" },
];

const CASES: HardFieldCase[] = [
  {
    id: "H1-issuing-authority",
    visaType: "EU_SCHENGEN_C_SHORT_STAY",
    country: "France",
    field: { fieldName: "passport_issuing_authority", label: "Issuing authority", fieldType: "text", required: true },
    question: {
      zh: "我的护照是在深圳办的，签发机关是填深圳吗？",
      en: "I got my Chinese passport in Shenzhen. Do I write Shenzhen as the issuing authority?",
    },
    expect: /移民管理局|National Immigration Administration|资料页|biodata|printed|护照上/i,
  },
  {
    id: "H2-place-of-issue",
    visaType: "EU_SCHENGEN_C_SHORT_STAY",
    country: "France",
    field: { fieldName: "passport_place_of_issue", label: "Place of issue", fieldType: "text", required: true },
    question: {
      zh: "签发地点是写公安局还是写城市？",
      en: "For place of issue, do I write the police bureau or the city?",
    },
    expect: /城市|省|地点|city|province|place/i,
    forbid: /填(写)?公安局|write the (police|public security) bureau/i,
  },
  {
    id: "H3-given-names",
    visaType: "DS160",
    country: "United States",
    field: { fieldName: "given_names", label: "Given Names", fieldType: "text", required: true },
    allAnswers: { surnames: "ZHANG" },
    question: {
      zh: "我叫张小明，名字这栏写 XIAO MING 还是 XIAOMING？",
      en: "My name is Zhang Xiaoming. Do I write XIAO MING or XIAOMING as given names?",
    },
    expect: /护照|passport|XIAOMING/i,
  },
  {
    id: "H4-previous-refusal",
    visaType: "DS160",
    country: "United States",
    field: {
      fieldName: "previously_refused",
      label: "Have you ever been refused a U.S. Visa, or been refused admission to the United States, or withdrawn your application for admission at the port of entry?",
      fieldType: "radio",
      required: true,
      options: YES_NO,
    },
    question: {
      zh: "我被申根拒签过一次，但没被美国拒过，这题选是吗？",
      en: "I was refused a Schengen visa once but never a US visa. Do I answer Yes here?",
    },
    expect: /否|No\b|美国|U\.?S\.?/i,
  },
  {
    id: "H5-trip-purpose",
    visaType: "EU_SCHENGEN_C_SHORT_STAY",
    country: "France",
    field: {
      fieldName: "main_purpose_of_journey",
      label: "Main purpose of the journey",
      fieldType: "select",
      required: true,
      options: [
        { value: "tourism", text: "Tourism" },
        { value: "business", text: "Business" },
        { value: "visiting_family_friends", text: "Visiting family or friends" },
        { value: "cultural", text: "Cultural" },
        { value: "other", text: "Other" },
      ],
    },
    question: {
      zh: "我去法国参加朋友婚礼，顺便玩几天，选哪个？",
      en: "I'm going to France for a friend's wedding and will sightsee a few days. Which one do I pick?",
    },
    expect: /Visiting family or friends|探亲访友|访友|朋友/i,
  },
  {
    id: "H6-length-of-stay",
    visaType: "UK_STANDARD_VISITOR",
    country: "United Kingdom",
    field: { fieldName: "intended_length_of_stay_days", label: "How many days will you stay in the UK?", fieldType: "number", required: true },
    allAnswers: { arrival_date: "2027-01-10", departure_date: "2027-01-24" },
    question: {
      zh: "我1月10号到、1月24号走，这里填几天？",
      en: "I arrive on 10 January and leave on 24 January. How many days do I put?",
    },
    expect: /14|15/,
  },
  {
    id: "H7-employer-self-employed",
    visaType: "UK_STANDARD_VISITOR",
    country: "United Kingdom",
    field: { fieldName: "employer_name", label: "Employer name", fieldType: "text", required: false },
    allAnswers: { employment_status: "self_employed" },
    question: {
      zh: "我是自由职业者，没有雇主，这栏怎么填？",
      en: "I'm a freelancer with no employer. What do I put here?",
    },
    expect: /自由职业|自雇|个体|自己的|留空|self-employed|freelance|own business|your own|blank/i,
  },
  {
    id: "H8-contact-in-destination",
    visaType: "DS160",
    country: "United States",
    field: { fieldName: "us_contact_organization", label: "Contact Person or Organization in the U.S.", fieldType: "text", required: true },
    question: {
      zh: "我在美国没有认识的人，只住酒店，联系人怎么填？",
      en: "I don't know anyone in the US and I'm staying at a hotel. What do I put as the contact?",
    },
    expect: /酒店|hotel/i,
  },
  {
    id: "H9-trip-payer",
    visaType: "DS160",
    country: "United States",
    field: {
      fieldName: "trip_payer",
      label: "Person/Entity Paying for Your Trip",
      fieldType: "select",
      required: true,
      options: [
        { value: "S", text: "Self" },
        { value: "O", text: "Other Person" },
        { value: "P", text: "Present Employer" },
        { value: "C", text: "Other Company/Organization" },
      ],
    },
    question: {
      zh: "旅费是我爸妈出的，选哪个？",
      en: "My parents are paying for the trip. Which option is it?",
    },
    expect: /Other Person|其他人/i,
  },
  {
    id: "H10-other-names",
    visaType: "DS160",
    country: "United States",
    field: {
      fieldName: "other_names_used",
      label: "Have you ever used other names (i.e., maiden, religious, professional, alias, etc.)?",
      fieldType: "radio",
      required: true,
      options: YES_NO,
    },
    question: {
      zh: "我小时候改过名字，现在护照上是新名字，这题要选是吗？",
      en: "I changed my name as a child and my passport shows the new one. Should I answer Yes?",
    },
    expect: /是|Yes|曾用名|former name|previous name/i,
  },
];

const RUNS = CASES.flatMap((testCase) =>
  (["zh", "en"] as Locale[]).map((locale) => ({ testCase, locale, name: `${testCase.id} ${locale}` })),
);
const CJK = /[㐀-鿿]/g;
const MARKDOWN = /```|\*\*|__|^#{1,6}\s|^\s*[-*]\s/m;

function replyProblems(testCase: HardFieldCase, locale: Locale, reply: string | undefined, expectAi: boolean): string[] {
  const text = reply?.trim() ?? "";
  if (!text) return ["empty reply"];
  const problems: string[] = [];
  if (MARKDOWN.test(text)) problems.push("Markdown");
  if (/示例：\s*[。.]/.test(text)) problems.push("empty examples clause");
  const cjkShare = (text.match(CJK)?.length ?? 0) / Math.max(1, text.replace(/\s/g, "").length);
  if (locale === "zh" && cjkShare < 0.25) problems.push("not Chinese");
  // An English reply may quote the Chinese wording printed on a passport.
  if (locale === "en" && cjkShare > 0.2) problems.push("not English");
  if (text.length > (locale === "zh" ? 400 : 900)) problems.push(`too long (${text.length})`);
  const internalKeys = [testCase.field.fieldName, ...Object.entries(testCase.allAnswers ?? {}).flat()]
    .filter((key) => key.includes("_"));
  const leaked = internalKeys.find((key) => text.includes(key));
  if (leaked) problems.push(`shows internal name ${leaked}`);
  if (expectAi && !testCase.expect.test(text)) problems.push(`misses ${testCase.expect}`);
  if (expectAi && testCase.forbid?.test(text)) problems.push(`says ${testCase.forbid}`);
  return problems;
}

/** The agent backend is down; every other request (DeepSeek) goes through. */
function stubBackendDown() {
  const realFetch = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/api/field-guidance")) throw new Error("backend unavailable");
      return realFetch(input, init);
    }),
  );
}

async function ask(testCase: HardFieldCase, locale: Locale): Promise<FieldGuidanceResponse> {
  const response = await POST(
    new Request("http://localhost/api/field-guidance", {
      method: "POST",
      body: JSON.stringify({
        visaType: testCase.visaType,
        country: testCase.country,
        locale,
        // The panel sends the full form-field row.
        field: {
          id: `field-${testCase.field.fieldName}`,
          visaType: testCase.visaType,
          stepNumber: 1,
          stepName: null,
          displayOrder: 1,
          placeholder: null,
          validationRules: null,
          conditionalLogic: null,
          options: null,
          ...testCase.field,
        },
        answer: "",
        allAnswers: testCase.allAnswers ?? {},
        question: testCase.question[locale],
      }),
    }),
  );
  expect(response.status).toBe(200);
  return (await response.json()) as FieldGuidanceResponse;
}

describe("field copilot, portal direct DeepSeek path (live)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.skipIf(!LIVE).concurrent.each(RUNS)("$name", async ({ testCase, locale }) => {
    stubBackendDown();
    const payload = await ask(testCase, locale);
    if (process.env.PRINT_REPLIES === "1") console.log(`${testCase.id} ${locale}: ${payload.reply}`);
    expect(payload.aiUsed).toBe(true);
    expect(replyProblems(testCase, locale, payload.reply, true)).toEqual([]);
  }, 40_000);
});

describe("field copilot, fixed fallback with no model", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(RUNS)("$name", async ({ testCase, locale }) => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    stubBackendDown();
    const payload = await ask(testCase, locale);
    expect(payload.aiUsed).toBe(false);
    expect(replyProblems(testCase, locale, payload.reply, false)).toEqual([]);
  });
});
