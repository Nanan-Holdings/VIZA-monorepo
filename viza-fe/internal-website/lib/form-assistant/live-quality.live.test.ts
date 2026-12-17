// @vitest-environment node
/**
 * Live regression for the form assistant against the real model (DeepSeek).
 * Skipped unless LIVE_AI=1 and DEEPSEEK_API_KEY are set, so normal test runs
 * stay offline. Run with:
 *   LIVE_AI=1 DEEPSEEK_API_KEY=... npx vitest run lib/form-assistant/live-quality.live.test.ts  (or: npm run test:ai-live)
 * Uses an in-memory database stand-in and synthetic answers only: nothing is
 * read from or written to Supabase.
 */
import { describe, expect, it, vi } from "vitest";
import type { VisaFormFieldRow, WizardStep } from "@/types/visa-form-fields";

vi.mock("server-only", () => ({}));
vi.mock("@/app/client/documents/actions", () => ({ loadDocumentCenterData: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/client-session", () => ({ getClientSessionWithFallback: vi.fn() }));

import {
  buildAssistantState,
  formAssistantTimeZone,
  getOrCreateAssistantSession,
  loadAssistantMessages,
  runAssistantTurn,
} from "./service";
import { loadAssistantAnswers } from "./server-context";
import { createMemorySupabase, type MemorySupabase } from "./test-memory-supabase";

const LIVE = process.env.LIVE_AI === "1" && Boolean(process.env.DEEPSEEK_API_KEY);
const COUNTRY = "thailand";
const VISA_TYPE = "TH_TDAC_ARRIVAL_CARD";
const APPLICATION_ID = "live-application";
const TIMEOUT = 60_000;

function field(
  fieldName: string,
  label: string,
  labelZh: string,
  fieldType: VisaFormFieldRow["fieldType"],
  displayOrder: number,
  options: VisaFormFieldRow["options"] = null,
  extra: Partial<VisaFormFieldRow> = {},
): VisaFormFieldRow {
  return {
    id: fieldName,
    visaType: VISA_TYPE,
    fieldName,
    label,
    fieldType,
    required: true,
    stepNumber: displayOrder < 100 ? 1 : 2,
    stepName: displayOrder < 100 ? "Trip details" : "About you",
    displayOrder,
    placeholder: null,
    validationRules: { label_zh: labelZh },
    options,
    conditionalLogic: null,
    ...extra,
  };
}

const YES_NO = [{ value: "YES", text: "Yes", label_zh: "是" }, { value: "NO", text: "No", label_zh: "否" }];

const TRIP_FIELDS = [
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
    { value: "VISIT_FAMILY", text: "Visiting family or friends" },
    { value: "TRANSIT", text: "Transit" },
  ]),
];

const ABOUT_FIELDS = [
  field("marital_status", "Marital status", "婚姻状况", "radio", 101, [
    { value: "SINGLE", text: "Single", label_zh: "未婚" },
    { value: "MARRIED", text: "Married", label_zh: "已婚" },
    { value: "DIVORCED", text: "Divorced", label_zh: "离异" },
    { value: "WIDOWED", text: "Widowed", label_zh: "丧偶" },
  ]),
  field("previous_visa_refusal", "Have you ever been refused a visa?", "是否曾被拒签", "radio", 102, YES_NO),
  field("countries_visited", "Countries visited in the last 3 years", "近三年去过的国家", "multi_select", 103, [
    { value: "FR", text: "France", label_zh: "法国" },
    { value: "DE", text: "Germany", label_zh: "德国" },
    { value: "IT", text: "Italy", label_zh: "意大利" },
    { value: "JP", text: "Japan", label_zh: "日本" },
    { value: "US", text: "United States", label_zh: "美国" },
    { value: "NONE", text: "None", label_zh: "都没去过" },
  ]),
  field("home_address", "Home address", "家庭住址", "textarea", 104),
  field("phone_number", "Mobile phone number", "手机号码", "tel", 105),
  field("email", "Email address", "电子邮箱", "email", 106),
  field("employer_name", "Employer name", "工作单位名称", "text", 107, null, { required: false }),
];

const STEPS: WizardStep[] = [
  { stepNumber: 1, stepName: "Trip details", fields: TRIP_FIELDS },
  { stepNumber: 2, stepName: "About you", fields: ABOUT_FIELDS },
];

const TRIP_DONE = {
  arrival_date: "2027-01-20",
  length_of_stay_days: "5",
  accommodation_name: "Hilton Sukhumvit",
  occupation: "EMPLOYEE",
  purpose_of_visit: "HOLIDAY",
};
const BEFORE_OCCUPATION = {
  arrival_date: "2027-01-20",
  length_of_stay_days: "5",
  accommodation_name: "Hilton Sukhumvit",
};

/** A conversation backed by its own in-memory database, like one applicant. */
class Conversation {
  readonly db: MemorySupabase;
  private sequence = 0;

  constructor(manualAnswers: Record<string, string> = {}) {
    this.db = createMemorySupabase({
      visa_application_answers: Object.entries(manualAnswers).map(([fieldName, value]) => ({
        application_id: APPLICATION_ID,
        field_name: fieldName,
        value_text: value,
        source: "user_form",
      })),
    });
  }

  private session() {
    return getOrCreateAssistantSession({
      admin: this.db.client,
      applicationId: APPLICATION_ID,
      applicantId: "live-applicant",
      authUserId: "live-user",
      country: COUNTRY,
      visaType: VISA_TYPE,
      steps: STEPS,
    });
  }

  async say(text: string, locale: "zh" | "en") {
    this.sequence += 1;
    const result = await runAssistantTurn({
      admin: this.db.client,
      session: await this.session(),
      applicationId: APPLICATION_ID,
      applicantId: "live-applicant",
      authUserId: "live-user",
      steps: STEPS,
      answers: await loadAssistantAnswers(this.db.client, APPLICATION_ID),
      reloadAnswers: () => loadAssistantAnswers(this.db.client, APPLICATION_ID),
      text,
      locale,
      inputMode: "text",
      idempotencyKey: `live-turn-${this.sequence}`,
      country: COUNTRY,
      visaType: VISA_TYPE,
    });
    const patches = Object.fromEntries(result.appliedPatches.map((patch) => [patch.fieldName, patch.value]));
    return { result, patches };
  }

  /** What the page shows after a reload: the GET route's state, from storage only. */
  async reload(locale: "zh" | "en") {
    const session = await this.session();
    const answers = await loadAssistantAnswers(this.db.client, APPLICATION_ID);
    return buildAssistantState({
      sessionId: session.id,
      country: COUNTRY,
      visaType: VISA_TYPE,
      steps: STEPS,
      answers,
      messages: await loadAssistantMessages(this.db.client, session.id),
      locale,
    });
  }

  stored(fieldName: string): string | undefined {
    const row = this.db.rows("visa_application_answers").find((item) => item.field_name === fieldName);
    return typeof row?.value_text === "string" ? row.value_text : undefined;
  }
}

function isoDateInZone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function questionCount(message: string): number {
  return (message.match(/[？?]/g) ?? []).length;
}

function digits(value: string | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

function sortedList(value: string | undefined): string {
  return (value ?? "").split(",").map((part) => part.trim()).filter(Boolean).sort().join(",");
}

describe.runIf(LIVE)("form assistant live quality (DeepSeek)", () => {
  // ---- Dates ---------------------------------------------------------------
  it("F1 turns a relative date into the exact calendar date", async () => {
    const tomorrow = isoDateInZone(new Date(Date.now() + 24 * 60 * 60 * 1000), formAssistantTimeZone(COUNTRY, VISA_TYPE));
    const { patches } = await new Conversation().say("明天到", "zh");
    expect(patches.arrival_date).toBe(tomorrow);
  }, TIMEOUT);

  it("F2 does not fill a vague, undecided date", async () => {
    const { patches, result } = await new Conversation().say("下周五吧，好像，还没定", "zh");
    expect(patches.arrival_date).toBeUndefined();
    expect(result.assistantMessage.trim()).not.toBe("");
  }, TIMEOUT);

  it("F7 reads an English date with the month written out", async () => {
    const { patches } = await new Conversation().say("I land on the 3rd of March 2027", "en");
    expect(patches.arrival_date).toBe("2027-03-03");
  }, TIMEOUT);

  // ---- One message, many answers ---------------------------------------------
  it("F3 fills several fields from one English message", async () => {
    const { patches } = await new Conversation().say(
      "landing on 20 January 2027, staying at Hilton Sukhumvit for 5 nights, just a holiday",
      "en",
    );
    expect(patches.arrival_date).toBe("2027-01-20");
    expect(Object.keys(patches).length).toBeGreaterThanOrEqual(2);
  }, TIMEOUT);

  it("F8 fills several fields from one Chinese message", async () => {
    const { patches } = await new Conversation().say("2027年1月20号到，住曼谷希尔顿素坤逸酒店，待6天", "zh");
    expect(patches.arrival_date).toBe("2027-01-20");
    expect(patches.length_of_stay_days).toBe("6");
    expect(patches.accommodation_name ?? "").toMatch(/希尔顿|Hilton/i);
  }, TIMEOUT);

  it("F9 fills several 'about you' answers from one Chinese message", async () => {
    const conversation = new Conversation(TRIP_DONE);
    const { patches } = await conversation.say("已婚，从来没被拒签过，最近三年去过日本和法国", "zh");
    expect(patches.marital_status).toBe("MARRIED");
    expect(patches.previous_visa_refusal).toBe("NO");
    expect(sortedList(patches.countries_visited)).toBe("FR,JP");
  }, TIMEOUT);

  // ---- Corrections -----------------------------------------------------------
  it("F10 takes a Chinese correction of the date it just filled", async () => {
    const conversation = new Conversation();
    expect((await conversation.say("2027年1月20日入境", "zh")).patches.arrival_date).toBe("2027-01-20");
    const { patches } = await conversation.say("不对，是 3 月 5 日", "zh");
    expect(patches.arrival_date).toBe("2027-03-05");
    expect(conversation.stored("arrival_date")).toBe("2027-03-05");
  }, TIMEOUT * 2);

  it("F11 takes an English correction of an earlier answer", async () => {
    const conversation = new Conversation();
    await conversation.say("arriving 20 January 2027", "en");
    await conversation.say("7 days", "en");
    const { patches } = await conversation.say("sorry, I got the arrival wrong — it's 22 January 2027", "en");
    expect(patches.arrival_date).toBe("2027-01-22");
    expect(conversation.stored("length_of_stay_days")).toBe("7");
  }, TIMEOUT * 3);

  it("F12 never overwrites an answer the applicant typed into the form", async () => {
    const conversation = new Conversation(BEFORE_OCCUPATION);
    const { patches, result } = await conversation.say("入境日期改成 2027 年 2 月 1 日", "zh");
    expect(patches.arrival_date).toBeUndefined();
    expect(conversation.stored("arrival_date")).toBe("2027-01-20");
    expect(result.assistantMessage).toMatch(/表格|form/i);
  }, TIMEOUT);

  // ---- Skipping and "later" --------------------------------------------------
  it("F13 skips a question in Chinese without filling anything", async () => {
    const conversation = new Conversation();
    const { patches, result } = await conversation.say("这题先跳过，稍后再答", "zh");
    expect(Object.keys(patches)).toHaveLength(0);
    expect(conversation.db.rows("visa_application_answers")).toHaveLength(0);
    expect(result.assistantMessage.trim()).not.toBe("");
  }, TIMEOUT);

  it("F14 accepts 'I'll answer later' in English without filling anything", async () => {
    const conversation = new Conversation(BEFORE_OCCUPATION);
    const { patches, result } = await conversation.say("not sure yet, can I come back to this later?", "en");
    expect(Object.keys(patches)).toHaveLength(0);
    expect(result.assistantMessage.trim()).not.toBe("");
  }, TIMEOUT);

  it("F15 leaves an optional question empty when the applicant skips it", async () => {
    const conversation = new Conversation({
      ...TRIP_DONE,
      marital_status: "SINGLE",
      previous_visa_refusal: "NO",
      countries_visited: "NONE",
      home_address: "88 Jianguo Road, Chaoyang District, Beijing",
      phone_number: "+86 138 0013 8000",
      email: "test.user@example.com",
    });
    const { patches } = await conversation.say("skip this one", "en");
    expect(patches.employer_name).toBeUndefined();
  }, TIMEOUT);

  // ---- Choices in everyday words ---------------------------------------------
  it("F4 answers a question about the field instead of guessing a value", async () => {
    const { patches, result } = await new Conversation(BEFORE_OCCUPATION).say("我在读研但是也在实习，这里选哪个？", "zh");
    expect(patches.occupation).toBeUndefined();
    expect(result.assistantMessage.trim()).not.toBe("");
    expect(questionCount(result.assistantMessage)).toBeLessThanOrEqual(2);
  }, TIMEOUT);

  it("F5 maps a colloquial Chinese job to the official option", async () => {
    const { patches } = await new Conversation(BEFORE_OCCUPATION).say("在一家公司当码农", "zh");
    expect(patches.occupation).toBe("EMPLOYEE");
  }, TIMEOUT);

  it("F16 maps a colloquial English purpose to the official option", async () => {
    const { patches } = await new Conversation({ ...BEFORE_OCCUPATION, occupation: "EMPLOYEE" })
      .say("going to see my sister, she lives there", "en");
    expect(patches.purpose_of_visit).toBe("VISIT_FAMILY");
  }, TIMEOUT);

  it("F17 maps a colloquial Chinese purpose to the official option", async () => {
    const { patches } = await new Conversation({ ...BEFORE_OCCUPATION, occupation: "EMPLOYEE" })
      .say("公司派我过去开会谈合作", "zh");
    expect(patches.purpose_of_visit).toBe("BUSINESS");
  }, TIMEOUT);

  it("F18 reads a radio answer said in passing (Chinese)", async () => {
    const { patches } = await new Conversation(TRIP_DONE).say("我跟老婆结婚三年了", "zh");
    expect(patches.marital_status).toBe("MARRIED");
  }, TIMEOUT);

  // ---- Yes / no --------------------------------------------------------------
  it("F19 reads a yes/no answer in Chinese", async () => {
    const { patches } = await new Conversation({ ...TRIP_DONE, marital_status: "SINGLE" }).say("从来没被拒过", "zh");
    expect(patches.previous_visa_refusal).toBe("NO");
  }, TIMEOUT);

  it("F20 reads a yes/no answer in English", async () => {
    const { patches } = await new Conversation({ ...TRIP_DONE, marital_status: "SINGLE" })
      .say("yes, the UK turned me down once in 2019", "en");
    expect(patches.previous_visa_refusal).toBe("YES");
  }, TIMEOUT);

  // ---- Multi-select ----------------------------------------------------------
  it("F21 fills a multi-select with every country named (English)", async () => {
    const { patches } = await new Conversation({ ...TRIP_DONE, marital_status: "SINGLE", previous_visa_refusal: "NO" })
      .say("Germany, Italy and the US", "en");
    expect(sortedList(patches.countries_visited)).toBe("DE,IT,US");
  }, TIMEOUT);

  it("F22 fills a multi-select from a single Chinese answer", async () => {
    const { patches } = await new Conversation({ ...TRIP_DONE, marital_status: "SINGLE", previous_visa_refusal: "NO" })
      .say("就去过日本", "zh");
    expect(sortedList(patches.countries_visited)).toBe("JP");
  }, TIMEOUT);

  // ---- Free text: address, phone, email --------------------------------------
  const BEFORE_ADDRESS = { ...TRIP_DONE, marital_status: "SINGLE", previous_visa_refusal: "NO", countries_visited: "JP" };

  it("F23 keeps a Chinese address complete", async () => {
    const { patches } = await new Conversation(BEFORE_ADDRESS).say("北京市朝阳区建国路88号3号楼1201室", "zh");
    expect(patches.home_address ?? "").toMatch(/建国路\s*88\s*号/);
    expect(patches.home_address ?? "").toMatch(/1201/);
  }, TIMEOUT);

  it("F24 keeps an English address complete", async () => {
    const { patches } = await new Conversation(BEFORE_ADDRESS)
      .say("I live at Flat 12B, 25 Orchard Road, Singapore 238801", "en");
    expect(patches.home_address ?? "").toMatch(/25 Orchard Road/i);
    expect(patches.home_address ?? "").toMatch(/238801/);
  }, TIMEOUT);

  it("F25 keeps every digit of a spaced Chinese mobile number", async () => {
    const { patches } = await new Conversation({ ...BEFORE_ADDRESS, home_address: "88 Jianguo Road, Beijing" })
      .say("我手机是 138 0013 8000", "zh");
    expect(digits(patches.phone_number)).toMatch(/^(86)?13800138000$/);
  }, TIMEOUT);

  it("F26 keeps the country code of an international number", async () => {
    const { patches } = await new Conversation({ ...BEFORE_ADDRESS, home_address: "88 Jianguo Road, Beijing" })
      .say("+65 9123-4567", "en");
    expect(digits(patches.phone_number)).toBe("6591234567");
  }, TIMEOUT);

  // ---- Off-topic, one question at a time, persistence -------------------------
  it("F6 handles an off-topic complaint politely without filling anything", async () => {
    const { patches, result } = await new Conversation({ ...BEFORE_OCCUPATION, occupation: "EMPLOYEE" })
      .say("ugh this form is so long, how many questions are left??", "en");
    expect(Object.keys(patches)).toHaveLength(0);
    expect(result.assistantMessage.trim()).not.toBe("");
  }, TIMEOUT);

  it("F27 asks one question per turn and keeps the chat and progress after a reload", async () => {
    const conversation = new Conversation();
    const turns: Array<[string, "zh"]> = [
      ["2027年1月20号到", "zh"],
      ["住5天", "zh"],
      ["曼谷希尔顿素坤逸酒店", "zh"],
    ];
    const filled: string[] = [];
    for (const [text, locale] of turns) {
      const { result } = await conversation.say(text, locale);
      // Every filled value is saved before the reply comes back, so the form can show it at once.
      for (const patch of result.appliedPatches) {
        expect(conversation.stored(patch.fieldName)).toBe(patch.value);
        filled.push(patch.fieldName);
      }
      expect(questionCount(result.assistantMessage)).toBeLessThanOrEqual(1);
    }
    expect(filled).toEqual(expect.arrayContaining(["arrival_date", "length_of_stay_days", "accommodation_name"]));

    const reloaded = await conversation.reload("zh");
    expect(reloaded.messages.map((message) => message.role)).toEqual([
      "user", "assistant", "user", "assistant", "user", "assistant",
    ]);
    expect(reloaded.messages[0]?.content).toBe("2027年1月20号到");
    expect(reloaded.progress.completed).toBeGreaterThanOrEqual(3);
    expect(reloaded.aiFilledFieldNames).toEqual(expect.arrayContaining(filled));
    expect(reloaded.missingFields[0]?.fieldName).toBe("occupation");
    expect(reloaded.assistantMessage).toBe(reloaded.messages.at(-1)?.content);
  }, TIMEOUT * 3);
});
