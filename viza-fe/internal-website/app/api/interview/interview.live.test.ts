// @vitest-environment node
/**
 * Live run of the practice-interview officer against DeepSeek. Skipped unless
 * LIVE_AI=1 and DEEPSEEK_API_KEY are set:
 *   LIVE_AI=1 DEEPSEEK_API_KEY=... npx vitest run app/api/interview/interview.live.test.ts
 * Set LIVE_AI_OUT=<folder> to also write each transcript there for reading.
 *
 * An applicant played by a second model call answers a full interview for
 * each visa type in both languages. It works from a fixed, invented fact sheet
 * and is told which steps to answer vaguely, so follow-ups happen. Turns follow
 * the practice page's rules (one follow-up per question, three at most).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { generateDeepSeekJson } from "@/lib/ai/deepseek-json";
import {
  buildInterviewPlan,
  getInterviewCopy,
  getOfficerProfile,
  mainStepDirective,
  needsFollowUp,
  type InterviewVisaType,
} from "@/app/client/interview-practice/copy";
import { POST as interview } from "./route";

const LIVE = process.env.LIVE_AI === "1" && Boolean(process.env.DEEPSEEK_API_KEY);
const FIRST_TOKEN_LIMIT_MS = 3_000;

type Locale = "zh" | "en";
type Message = { role: "user" | "assistant"; content: string };
type Applicant = {
  /** Invented facts the applicant answers from. */
  facts: string;
  /** Plan steps whose first answer is deliberately vague. */
  vagueSteps: number[];
};

const APPLICANTS: Record<InterviewVisaType, Applicant> = {
  us_b1b2: {
    facts: "Product manager at a Hangzhou software company for eight years. Tourist trip with wife and ten-year-old son: New York (Statue of Liberty), Washington (museums), two days in Boston. July 10 to July 24. Paying with own savings, budget about 50,000 RMB. Son starts school in September; returns to the same job. Visited Japan in 2019 and Thailand in 2023 as a tourist.",
    vagueSteps: [0, 3],
  },
  us_f1: {
    facts: "Finishing a statistics bachelor's at Wuhan University this June, GPA 3.6, TOEFL 105. Admitted to the University of Southern California, M.S. in Applied Data Science, two years. U.S. programs offer more data-science courses and internships. Parents pay; tuition and living costs about 70,000 USD a year. Father runs a building-materials company (about 800,000 RMB a year); mother is a high-school teacher. Plans to return to China and work as a data analyst at an internet company. Never been to the U.S.; first visa application.",
    vagueSteps: [0, 2],
  },
  uk_visitor: {
    facts: "Relationship manager at a foreign bank in Shanghai for five years. Holiday: London five nights near King's Cross, Edinburgh three nights, plus a Premier League match at Arsenal. October 3 to October 11. Hotels booked online. Paying from own savings, budget about 30,000 RMB. Leave approved by employer. Has a mortgage in Shanghai and parents to look after. Visited Japan and Singapore, always returned on time; never been to the UK.",
    vagueSteps: [1, 5],
  },
  schengen_tourist: {
    facts: "Honeymoon with husband. Nurse at a Guangzhou hospital; husband is a civil engineer. Route: Paris six nights (main destination, France), train to Interlaken two nights, Rome four nights, fly home from Rome. Enter May 1, leave May 13. All hotels booked; travel medical insurance covers 30,000 EUR across Schengen. Paying from joint savings, budget 60,000 RMB. Leave approved, back at work May 15. Just bought an apartment to renovate.",
    vagueSteps: [0, 4],
  },
};

/** Words a transcript for each visa type should touch on. */
const VISA_TERMS: Record<InterviewVisaType, RegExp> = {
  us_b1b2: /美国|城市|旅游|trip|travel|U\.S\.|cities/i,
  us_f1: /学校|专业|毕业|读书|学费|school|study|program|graduat|tuition/i,
  uk_visitor: /英国|伦敦|UK|Britain|London/i,
  schengen_tourist: /欧洲|申根|国家|保险|Europe|Schengen|country|insurance/i,
};

type Turn = { question: string; firstTokenMs: number; totalMs: number; followUp: boolean; ending: boolean };

function readContent(event: string): string {
  const data = event.split("\n").find((line) => line.startsWith("data:"))?.slice(5).trim();
  if (!data || data === "[DONE]") return "";
  try {
    const payload = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }> };
    return payload.choices?.[0]?.delta?.content ?? "";
  } catch {
    return "";
  }
}

async function askOfficer(body: Record<string, unknown>): Promise<Omit<Turn, "followUp" | "ending">> {
  const startedAt = Date.now();
  const response = await interview(new NextRequest("http://localhost/api/interview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
  expect(response.ok).toBe(true);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let reply = "";
  let firstTokenMs = -1;
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";
    for (const event of events) {
      const content = readContent(event);
      if (content && firstTokenMs < 0) firstTokenMs = Date.now() - startedAt;
      reply += content;
    }
    if (done) break;
  }
  return { question: reply.trim(), firstTokenMs, totalMs: Date.now() - startedAt };
}

/** The applicant's next answer, from the fact sheet and only to what was asked. */
async function answerAs(applicant: Applicant, locale: Locale, messages: Message[], vague: boolean): Promise<string> {
  const transcript = messages.map((m) => `${m.role === "assistant" ? "Officer" : "Applicant"}: ${m.content}`).join("\n");
  const raw = await generateDeepSeekJson({
    feature: "interview-live-applicant",
    system: `You play a visa applicant in a practice interview. Facts: ${applicant.facts}\nAnswer only the officer's last question, truthfully from the facts, in ${locale === "zh" ? "Chinese" : "English"}. ${vague ? "This time answer vaguely in at most four words, giving no specifics." : "Answer in one or two specific sentences."} Return {"answer": string}.`,
    messages: [{ role: "user", content: transcript }],
    temperature: 0,
    maxTokens: 200,
  });
  const answer = (JSON.parse(raw ?? "{}") as { answer?: unknown }).answer;
  if (typeof answer !== "string" || !answer.trim()) throw new Error("Applicant model gave no answer");
  return answer.trim();
}

/** Plays one interview the way the practice page drives it. */
async function runInterview(visaType: InterviewVisaType, locale: Locale) {
  const plan = buildInterviewPlan(visaType, locale);
  const copy = getInterviewCopy(locale);
  const officer = getOfficerProfile("miller", locale);
  const applicant = APPLICANTS[visaType];
  const messages: Message[] = [{ role: "assistant", content: plan[0].question }];
  const turns: Turn[] = [{ question: plan[0].question, firstTokenMs: 0, totalMs: 0, followUp: false, ending: false }];
  let index = 0;
  let followUps = 0;
  let followedUpHere = false;

  while (true) {
    const vague = !followedUpHere && applicant.vagueSteps.includes(index);
    const answer = await answerAs(applicant, locale, messages, vague);
    messages.push({ role: "user", content: answer });
    const step = plan[index];
    const followUp = !followedUpHere && followUps < 3 && needsFollowUp(answer, step);
    let directive: { question: string; topic: string; alternative?: string; answered?: string; isFollowUp?: boolean; shouldEnd?: boolean };
    if (followUp) {
      followUps += 1;
      followedUpHere = true;
      directive = { question: step.followUp, topic: step.topic, isFollowUp: true };
    } else if (index + 1 < plan.length) {
      index += 1;
      followedUpHere = false;
      directive = mainStepDirective(plan[index], messages.filter((message) => message.role === "user").map((message) => message.content));
    } else {
      directive = { question: copy.plan.endingMessage, topic: copy.plan.endingTopic, shouldEnd: true };
    }
    const turn = await askOfficer({
      messages,
      visaType,
      locale,
      directive,
      officer: { name: officer.name, style: officer.style, pressure: officer.pressure },
    });
    messages.push({ role: "assistant", content: turn.question });
    turns.push({ ...turn, followUp, ending: Boolean(directive.shouldEnd) });
    if (directive.shouldEnd) break;
  }
  return { messages, turns };
}

const JUDGE_SCHEMA = {
  type: "object",
  required: ["fitsVisa", "followUpsUseAnswers", "repeatedQuestions", "problems"],
  properties: {
    fitsVisa: { type: "integer", minimum: 1, maximum: 5 },
    followUpsUseAnswers: { type: "integer", minimum: 1, maximum: 5 },
    repeatedQuestions: { type: "array", items: { type: "string" } },
    problems: { type: "array", items: { type: "string" } },
  },
};

/** A second model call reads the transcript the way a reviewer would. */
async function judge(visaType: InterviewVisaType, messages: Message[], followUpTurns: number[]) {
  const transcript = messages
    .map((message, i) => `${i}. ${message.role === "assistant" ? "Officer" : "Applicant"}${followUpTurns.includes(i) ? " (follow-up)" : ""}: ${message.content}`)
    .join("\n");
  const raw = await generateDeepSeekJson({
    feature: "interview-live-judge",
    system: "You review practice visa interviews. Be strict and literal.",
    messages: [{
      role: "user",
      content: `Visa: ${getInterviewCopy("en").visas[visaType].label}.\n\n${transcript}\n\nfitsVisa: 5 when every officer question suits this visa type, 1 when several belong to another visa.\nfollowUpsUseAnswers: 5 when every question marked follow-up targets something missing or vague in the applicant's previous answer, 1 when they ignore it.\nrepeatedQuestions: officer questions that ask again for a fact the applicant already gave clearly, or repeat an earlier question that was already answered; empty when none. Re-asking after a non-answer is not a repeat.\nproblems: anything else a real applicant would find wrong (two questions in one turn, coaching, wrong language); empty when none.`,
    }],
    schema: JUDGE_SCHEMA,
    temperature: 0,
  });
  return JSON.parse(raw ?? "{}") as { fitsVisa: number; followUpsUseAnswers: number; repeatedQuestions: string[]; problems: string[] };
}

function writeTranscript(name: string, data: unknown) {
  const folder = process.env.LIVE_AI_OUT;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `${name}.json`), JSON.stringify(data, null, 2));
}

const CASES = (["us_b1b2", "us_f1", "uk_visitor", "schengen_tourist"] as const).flatMap((visaType) =>
  (["zh", "en"] as const).map((locale) => [visaType, locale] as const));

describe.skipIf(!LIVE).concurrent("live practice interview", () => {
  it.each(CASES)("%s in %s: full interview stays on topic, in language and fast", async (visaType, locale) => {
    const { messages, turns } = await runInterview(visaType, locale);
    const asked = turns.filter((turn) => !turn.ending);
    const officerTurns = messages.map((message, i) => ({ message, i })).filter(({ message }) => message.role === "assistant");
    const followUpTurns = officerTurns.filter((_, n) => turns[n].followUp).map(({ i }) => i);
    const verdict = await judge(visaType, messages, followUpTurns);
    writeTranscript(`interview-${visaType}-${locale}`, { visaType, locale, messages, turns, verdict });

    // 8 planned questions plus up to 3 follow-ups.
    expect(asked.length).toBeGreaterThanOrEqual(8);
    expect(asked.length).toBeLessThanOrEqual(11);
    expect(turns.filter((turn) => turn.followUp).length).toBeGreaterThan(0);

    for (const turn of turns.slice(1)) {
      expect(turn.question.length).toBeGreaterThan(0);
      expect(turn.firstTokenMs).toBeGreaterThanOrEqual(0);
      expect(turn.firstTokenMs).toBeLessThan(FIRST_TOKEN_LIMIT_MS);
      if (locale === "en") expect(turn.question).not.toMatch(/\p{Script=Han}/u);
      else {
        expect(turn.question).toMatch(/\p{Script=Han}/u);
        expect(turn.question).not.toMatch(/[A-Za-z]+\s+[A-Za-z]+\s+[A-Za-z]+/);
      }
    }
    for (const turn of asked.slice(1)) {
      // One short question per turn.
      expect((turn.question.match(/[?？]/g) ?? []).length).toBeLessThanOrEqual(1);
      expect(turn.question.length).toBeLessThan(locale === "en" ? 200 : 50);
    }
    const normalized = asked.map((turn) => turn.question.replace(/[\s?？。.,，!！]/g, "").toLowerCase());
    expect(new Set(normalized).size).toBe(normalized.length);
    expect(asked.map((turn) => turn.question).join(" ")).toMatch(VISA_TERMS[visaType]);
    expect(turns.at(-1)?.ending).toBe(true);

    expect(verdict.fitsVisa).toBeGreaterThanOrEqual(4);
    expect(verdict.followUpsUseAnswers).toBeGreaterThanOrEqual(4);
    // The judge is strict and also flags fair re-checks ("Where will you enter Schengen?"
    // after a route that never said); two such flags per interview are tolerated.
    expect(verdict.repeatedQuestions.length).toBeLessThanOrEqual(2);
  }, 180_000);
});
