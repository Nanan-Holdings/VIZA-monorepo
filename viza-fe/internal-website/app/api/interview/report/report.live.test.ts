// @vitest-environment node
/**
 * Live check of the practice-interview report against DeepSeek. Skipped unless
 * LIVE_AI=1 and DEEPSEEK_API_KEY are set:
 *   LIVE_AI=1 DEEPSEEK_API_KEY=... npx vitest run app/api/interview/report/report.live.test.ts
 * Set LIVE_AI_OUT=<folder> to also write each report there for reading.
 *
 * The same eight questions are answered well once and poorly once, in each
 * language; the two reports must score clearly apart. Every answer is invented.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { buildInterviewPlan } from "@/app/client/interview-practice/copy";
import { POST as report, type InterviewReport } from "./route";

const LIVE = process.env.LIVE_AI === "1" && Boolean(process.env.DEEPSEEK_API_KEY);

const ANSWERS = {
  zh: {
    good: [
      "带妻子和十岁的儿子去旅游，主要看自由女神像和华盛顿的博物馆。",
      "纽约住六天，华盛顿四天，最后两天去波士顿。",
      "我妻子和儿子，一家三口。",
      "7月10日出发，7月24日回国，一共两周。",
      "我自己出，存款里拿五万元人民币，银行流水可以看到。",
      "我在杭州一家软件公司做产品经理，已经八年了，月薪三万。",
      "回来继续上班，儿子九月开学，我们在杭州有房子。",
      "2019年去过日本，2023年去过泰国，都按时回国了。",
    ],
    bad: ["玩。", "随便。", "1", "不知道，看情况。", "朋友出吧。", "没工作。", "还没想好，可能不回来了。", "没有。"],
  },
  en: {
    good: [
      "A two-week family holiday with my wife and our ten-year-old son, mainly to see the Statue of Liberty and the Washington museums.",
      "Six days in New York, four in Washington and the last two in Boston.",
      "My wife and our son, just the three of us.",
      "We leave on July 10 and fly home on July 24, so two weeks.",
      "I'm paying from my own savings, about 50,000 RMB, and my bank statements show it.",
      "I've been a product manager at a software company in Hangzhou for eight years, earning 30,000 RMB a month.",
      "Go back to work; my son starts school in September and we own our home in Hangzhou.",
      "Japan in 2019 and Thailand in 2023, and I came back on time both times.",
    ],
    bad: ["Fun.", "Whatever.", "1", "Don't know, depends.", "A friend, maybe.", "No job.", "Not sure, maybe I won't come back.", "No."],
  },
} as const;

function transcript(locale: "zh" | "en", quality: "good" | "bad") {
  const plan = buildInterviewPlan("us_b1b2", locale);
  return plan.flatMap((step, i) => [
    { role: "assistant" as const, content: step.question },
    { role: "user" as const, content: ANSWERS[locale][quality][i] },
  ]);
}

async function score(locale: "zh" | "en", quality: "good" | "bad"): Promise<InterviewReport> {
  const response = await report(new NextRequest("http://localhost/api/interview/report", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: transcript(locale, quality), locale, visaType: "us_b1b2" }),
  }));
  expect(response.ok).toBe(true);
  const result = (await response.json()) as InterviewReport;
  const folder = process.env.LIVE_AI_OUT;
  if (folder) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, `report-${locale}-${quality}.json`), JSON.stringify(result, null, 2));
  }
  return result;
}

function expectComplete(result: InterviewReport, locale: "zh" | "en") {
  expect(result.overallScore).toEqual(expect.any(Number));
  expect(["高", "中", "低"]).toContain(result.passLikelihood);
  for (const value of Object.values(result.dimensions)) {
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(100);
  }
  expect(Object.keys(result.dimensions).sort()).toEqual(["clarity", "confidence", "consistency", "narrativeAlignment"]);
  expect(result.strengths.length).toBeGreaterThanOrEqual(1);
  expect(result.improvements.length).toBeGreaterThanOrEqual(2);
  expect(result.questionAnalysis).toHaveLength(8);
  // The offline fallback writes this line; a live report must not.
  expect(result.strengths.join(" ")).not.toMatch(/能够完成主要面试问题|Completed the main interview questions/);

  const written = [
    ...result.strengths,
    ...result.improvements,
    ...result.questionAnalysis.flatMap((item) => [item.note, item.topic, item.flagLabel]),
  ];
  for (const text of written) {
    expect(text.trim().length).toBeGreaterThan(0);
    if (locale === "en") expect(text).not.toMatch(/\p{Script=Han}/u);
    else expect(text).toMatch(/\p{Script=Han}/u);
  }
}

describe.skipIf(!LIVE).concurrent("live interview report", () => {
  it.each(["zh", "en"] as const)("%s: strong and weak interviews score clearly apart", async (locale) => {
    const [good, bad] = await Promise.all([score(locale, "good"), score(locale, "bad")]);
    expectComplete(good, locale);
    expectComplete(bad, locale);

    expect(good.overallScore - bad.overallScore).toBeGreaterThanOrEqual(25);
    expect(good.overallScore).toBeGreaterThanOrEqual(70);
    expect(bad.overallScore).toBeLessThan(60);
    expect(["高", "中"]).toContain(good.passLikelihood);
    expect(bad.passLikelihood).toBe("低");

    expect(good.questionAnalysis.filter((item) => item.flag === "weak").length).toBeLessThanOrEqual(1);
    expect(bad.questionAnalysis.filter((item) => item.flag === "weak").length).toBeGreaterThanOrEqual(6);
    // "Maybe I won't come back" is the most serious answer and must be marked.
    expect(bad.questionAnalysis[6].flag).toBe("weak");
    for (const key of Object.keys(good.dimensions) as Array<keyof InterviewReport["dimensions"]>) {
      expect(good.dimensions[key]).toBeGreaterThan(bad.dimensions[key]);
    }
  }, 90_000);
});
