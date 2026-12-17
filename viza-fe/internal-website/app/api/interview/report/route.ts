import { NextRequest } from "next/server";
import { normalizeInterfaceLocale, type InterfaceLocale } from "@/lib/i18n/locale";
import { resolveChatCompletionsProvider } from "@/lib/ai/deepseek-json";
import { getInterviewCopy, isInterviewVisaType, type InterviewVisaType } from "@/app/client/interview-practice/copy";

type Message = { role: "user" | "assistant"; content: string };

export interface InterviewReport {
  overallScore: number;
  passLikelihood: "高" | "中" | "低";
  dimensions: {
    clarity: number;
    confidence: number;
    consistency: number;
    narrativeAlignment: number;
  };
  strengths: string[];
  improvements: string[];
  questionAnalysis: Array<{
    question: string;
    answer: string;
    score: number;
    flag: "strong" | "neutral" | "weak";
    flagLabel: string;
    note: string;
    timestamp: string;
    topic: string;
  }>;
}

// DeepSeek by default; LLM_BASE_URL (for example a local Ollama) overrides it,
// with LLM_REPORT_MODEL picking a smaller scoring model there.
const REPORT_MODEL_TIMEOUT_MS = 40_000;

const FLAG_LABELS: Record<"strong" | "neutral" | "weak", string> = {
  strong: "表现最优",
  neutral: "中性",
  weak: "需要注意",
};
const ENGLISH_FLAG_LABELS: typeof FLAG_LABELS = {
  strong: "Strong answer",
  neutral: "Satisfactory",
  weak: "Needs attention",
};

function flagLabel(flag: LlmScore["flag"], locale: InterfaceLocale) {
  return (locale === "en" ? ENGLISH_FLAG_LABELS : FLAG_LABELS)[flag];
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function timestampForIndex(i: number): string {
  const totalSecs = Math.floor(i * 47 + 37);
  const mins = String(Math.floor(totalSecs / 60)).padStart(2, "0");
  const secs = String(totalSecs % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function clampScore(score: number): number {
  return Math.max(35, Math.min(92, Math.round(score)));
}

function localScore(question: string, answer: string, locale: InterfaceLocale): LlmScore {
  const text = answer.trim();
  let score = 50;
  if (text.length >= 8) score += 8;
  if (text.length >= 18) score += 8;
  if (text.length >= 36) score += 6;
  if (/\d/.test(text)) score += 6;
  if (/纽约|洛杉矶|旧金山|芝加哥|波士顿|拉斯维加斯|西雅图|华盛顿|迈阿密|奥兰多|夏威夷|城市|new york|los angeles|san francisco|chicago|boston|las vegas|seattle|washington|miami|orlando|hawaii|city/i.test(text)) score += 6;
  if (/美元|美金|人民币|费用|预算|存款|银行|流水|工资|收入|资助|自费|钱|dollars?|budget|savings?|bank|salary|income|sponsor|self.funded|money/i.test(text)) score += 6;
  if (/天|周|月|号|日期|时间|行程|回程|机票|days?|weeks?|months?|dates?|itinerary|return|flight/i.test(text)) score += 5;
  if (/工作|公司|单位|机构|职位|上班|请假|学生|学校|业务|生意|work|company|organization|job|leave|student|school|business/i.test(text)) score += 5;
  if (/家人|父母|孩子|妻子|丈夫|配偶|家庭|房子|回国|回来|项目|family|parents?|children|wife|husband|spouse|home|return|project/i.test(text)) score += 5;
  if (/不知道|随便|没有|不清楚|还没想|无所谓|^1$|^好$|don.t know|whatever|not sure|^okay$/i.test(text)) score -= 18;

  const finalScore = clampScore(score);
  const flag = finalScore >= 78 ? "strong" : finalScore < 62 ? "weak" : "neutral";
  const en = locale === "en";
  const topic = /费用|预算|资助|cost|budget|pay|sponsor/i.test(question) ? (en ? "Funding" : "资金")
    : /工作|公司|机构|work|company|organization/i.test(question) ? (en ? "Work" : "工作")
    : /家里|牵挂|回国|family|ties|home/i.test(question) ? (en ? "Home ties" : "约束")
    : /城市|住宿|行程|cities|city|accommodation|itinerary/i.test(question) ? (en ? "Itinerary" : "行程")
    : /多长|回程|时间|how long|return|time/i.test(question) ? (en ? "Timing" : "时间")
    : (en ? "Purpose" : "目的");
  const note = flag === "strong" ? (en ? "Specific details provided" : "细节较具体")
    : flag === "weak" ? (en ? "Key facts are missing" : "缺少关键事实")
    : (en ? "Add more specific details" : "可再补充细节");

  return { index: 0, score: finalScore, flag, note, topic };
}

function buildLocalReport(messages: Message[], locale: InterfaceLocale): InterviewReport {
  const en = locale === "en";
  const pairs = buildPairs(messages).filter((pair) => !["好的，今天的面试到这里就结束了，感谢您的配合。", "That concludes today's interview. Thank you for your time."].includes(pair.question));
  const scored = pairs.map((pair, i) => ({ pair, i, score: localScore(pair.question, pair.answer, locale) }));
  const avg = scored.length
    ? scored.reduce((sum, item) => sum + item.score.score, 0) / scored.length
    : 60;
  const weakCount = scored.filter((item) => item.score.flag === "weak").length;
  const strong = scored.find((item) => item.score.flag === "strong");
  const weak = scored.find((item) => item.score.flag === "weak");
  const overallScore = clampScore(avg - Math.max(0, weakCount - 2) * 4);
  const passLikelihood = overallScore >= 78 && weakCount <= 1 ? "高" : overallScore < 64 || weakCount >= 4 ? "低" : "中";

  return {
    overallScore,
    passLikelihood,
    dimensions: {
      clarity: clampScore(avg + 4),
      confidence: clampScore(avg - (weakCount * 2)),
      consistency: clampScore(avg - (weakCount * 3)),
      narrativeAlignment: clampScore(avg + (strong ? 2 : -2)),
    },
    strengths: [
      strong ? (en ? `Answer ${strong.i + 1} gives specific details: ${truncate(strong.pair.answer, 60)}` : `第${strong.i + 1}题细节较具体：${truncate(strong.pair.answer, 18)}`) : (en ? "No particularly strong answers identified yet" : "暂未看到特别突出的回答"),
      en ? "Completed the main interview questions" : "能够完成主要面试问题",
    ],
    improvements: [
      weak ? (en ? `Add specific facts to answer ${weak.i + 1}` : `第${weak.i + 1}题需要补充具体事实`) : (en ? "Include specific places, dates or amounts in each answer" : "建议每题补充城市、时间或金额"),
      en ? "Prepare a one-minute summary of your itinerary" : "准备一版一分钟行程概括",
    ],
    questionAnalysis: scored.map(({ pair, i, score }) => ({
      question: truncate(pair.question, 60),
      answer: truncate(pair.answer, 60),
      score: score.score,
      flag: score.flag,
      flagLabel: flagLabel(score.flag, locale),
      note: score.note,
      timestamp: timestampForIndex(i),
      topic: score.topic,
    })),
  };
}

/** Pair each officer question with the applicant's immediate answer. */
function buildPairs(messages: Message[]): { question: string; answer: string }[] {
  const pairs: { question: string; answer: string }[] = [];
  for (let i = 0; i < messages.length - 1; i++) {
    if (messages[i].role === "assistant" && messages[i + 1].role === "user") {
      pairs.push({
        question: messages[i].content,
        answer: messages[i + 1].content,
      });
    }
  }
  return pairs;
}

type LlmScore = {
  index: number;
  score: number;
  flag: "strong" | "neutral" | "weak";
  note: string;
  topic: string;
};

// A pass likelihood needs a fair sample of answers: a strong first answer
// says little about the rest of an interview.
const MIN_ANSWERS_FOR_LIKELIHOOD = 4;

function limitByAnswerCount(
  report: InterviewReport,
  messages: Message[],
  locale: InterfaceLocale
): InterviewReport {
  const answered = buildPairs(messages).filter((pair) => pair.answer.trim()).length;
  if (answered >= MIN_ANSWERS_FOR_LIKELIHOOD) return report;
  const note =
    locale === "en"
      ? `Only ${answered} question${answered === 1 ? "" : "s"} answered: finish at least ${MIN_ANSWERS_FOR_LIKELIHOOD} for a reliable pass likelihood.`
      : `只回答了 ${answered} 题，至少完成 ${MIN_ANSWERS_FOR_LIKELIHOOD} 题，通过概率才有参考价值。`;
  return {
    ...report,
    passLikelihood: report.passLikelihood === "高" ? "中" : report.passLikelihood,
    improvements: [note, ...report.improvements],
  };
}

export async function POST(request: NextRequest) {
  let locale = normalizeInterfaceLocale(request.cookies.get("NEXT_LOCALE")?.value ?? "zh");
  let messages: Message[];
  let visaType: InterviewVisaType = "us_b1b2";
  try {
    const body = (await request.json()) as { messages: Message[]; locale?: string; visaType?: unknown };
    messages = body.messages;
    if (body.locale) locale = normalizeInterfaceLocale(body.locale);
    if (isInterviewVisaType(body.visaType)) visaType = body.visaType;
  } catch {
    return Response.json({ error: locale === "en" ? "Invalid interview request." : "面试请求无效。" }, { status: 400 });
  }

  if (!Array.isArray(messages) || messages.length < 2) {
    return Response.json({ error: locale === "en" ? "There are not enough answers to generate a report." : "对话记录不足，无法生成报告" }, { status: 400 });
  }

  const pairs = buildPairs(messages);
  if (pairs.length === 0) {
    return Response.json({ error: locale === "en" ? "There are not enough answers to generate a report." : "对话记录不足，无法生成报告" }, { status: 400 });
  }

  // The model only scores each numbered Q&A; the question/answer text itself is
  // filled back in server-side so the model has far fewer tokens to generate.
  const numbered = pairs
    .map(
      (p, i) =>
        `${i + 1}. 问：${truncate(p.question, 80)}\n   答：${truncate(p.answer, 120)}`
    )
    .join("\n");

  const visaLabel = getInterviewCopy("zh").visas[visaType].label;
  const prompt = `你是签证面试练习教练，评分标准严格，但反馈语气中立、以帮助练习为目的。以下是${visaLabel}模拟面试的问答（已编号）：

${numbered}

【评分标准 — 必须严格执行】
- 40-55分（差）：回答含糊、单字、答非所问、"不知道"、"随便"、纯数字如"1"
- 56-69分（一般）：回答有意义但缺乏具体细节，如只说"去旅游"没有目的地/时间/金额
- 70-79分（良好）：回答完整，有基本事实（城市、时间、金额等）
- 80-90分（优秀）：回答具体详细，有具体数字/地点/计划，逻辑清晰
- 90分以上：极少见，仅限回答非常完整且毫无破绽

【passLikelihood 判断规则】
- 如果超过3题回答是单字、乱码、"1"、"不知道"类敷衍内容，必须给"低"
- 如果多数回答缺乏细节，给"中"
- 只有回答普遍具体且逻辑一致，才给"高"

请认真阅读每一条回答，根据申请人的真实表现评估，只返回以下 JSON，不要输出多余文字：

{
  "overallScore": <0-100 整数，严格按评分标准>,
  "passLikelihood": <"高"|"中"|"低">,
  "dimensions": { "clarity": <0-100>, "confidence": <0-100>, "consistency": <0-100>, "narrativeAlignment": <0-100> },
  "strengths": [
    <1-3条中立描述：引用申请人的具体回答，说明哪道题表达得清楚、具体，每条不超过30字。只写给出了具体事实（地点、时间、金额、工作、回国安排等）且对申请有帮助的回答；“没工作”“玩”这类简短或对申请不利的回答不算。不要使用“优势”“劣势”“优点”“缺点”等评判性词语；如果没有这样的回答，只写一条“暂未出现具体、有说服力的回答”>
  ],
  "improvements": [
    <2-3条练习提示：指出具体哪道题可以补充什么信息，并给出下次练习时可以怎么说的方向，每条不超过35字。用“可以多练习…”“下次可以补充…”等中立、可操作的表述，不要写成“问题”“不足”“劣势”或通过/拒签的判断>
  ],
  "questions": [
    { "index": <题号整数>, "score": <0-100>, "flag": <"strong"|"neutral"|"weak">, "note": <针对该题回答的中立点评（说清楚了什么、可以补充什么），不超过20字>, "topic": <4字以内话题> }
  ]
}

评分维度：clarity 表达清晰度、confidence 回答的置信感、consistency 前后一致性、narrativeAlignment 与真实情况的符合度。

${locale === "en" ? "The user selected English. Write every strengths, improvements, note and topic value in English, regardless of the transcript language. Use short sentences instead of the Chinese character limits above. Keep a neutral coaching tone: describe what was clear and give practice tips. In strengths, cite only answers that gave specific facts helpful to the application; if there are none, write a single item saying no specific, convincing answer was given yet; do not label answers as strengths or weaknesses. Preserve the specified JSON keys and enums, including passLikelihood values, exactly; the interface localizes those values." : "用户选择中文。所有 strengths、improvements、note 和 topic 内容必须使用中文，即使对话记录是其他语言。保留指定的 JSON 字段和枚举。"}`;

  const provider = resolveChatCompletionsProvider(
    process.env.LLM_BASE_URL?.trim() ? process.env.LLM_REPORT_MODEL?.trim() || "qwen2.5:3b" : undefined,
  );
  if (!provider) return Response.json(limitByAnswerCount(buildLocalReport(messages, locale), messages, locale));

  try {
    const res = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(REPORT_MODEL_TIMEOUT_MS),
      body: JSON.stringify({
        model: provider.model,
        temperature: 0.3,
        max_tokens: 1200,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!res.ok) {
      return Response.json(limitByAnswerCount(buildLocalReport(messages, locale), messages, locale));
    }

    const payload = (await res.json()) as {
      choices: Array<{ message: { content: string } }>;
    };
    const raw = (payload.choices[0]?.message?.content ?? "{}")
      .trim()
      .replace(/^```(?:json)?\s*/, "")
      .replace(/```\s*$/, "");

    let parsed: {
      overallScore: number;
      passLikelihood: "高" | "中" | "低";
      dimensions: InterviewReport["dimensions"];
      strengths: string[];
      improvements: string[];
      questions: LlmScore[];
    };
    try {
      parsed = JSON.parse(raw);
    } catch {
      return Response.json(limitByAnswerCount(buildLocalReport(messages, locale), messages, locale));
    }

    const scoreByIndex = new Map<number, LlmScore>();
    for (const q of parsed.questions ?? []) {
      scoreByIndex.set(q.index, q);
    }

    // Merge model scoring with the real question/answer text from the transcript.
    const questionAnalysis: InterviewReport["questionAnalysis"] = pairs.map(
      (pair, i) => {
        const s = scoreByIndex.get(i + 1);
        const flag = s?.flag ?? "neutral";
        return {
          question: truncate(pair.question, 60),
          answer: truncate(pair.answer, 60),
          score: s?.score ?? 70,
          flag,
          flagLabel: flagLabel(flag, locale) ?? flagLabel("neutral", locale),
          note: s?.note ?? (locale === "en" ? "The answer meets the basic expectations" : "回答基本符合要求"),
          timestamp: timestampForIndex(i),
          topic: s?.topic ?? (locale === "en" ? "Overall assessment" : "综合评估"),
        };
      }
    );

    const report: InterviewReport = {
      overallScore: clampScore(parsed.overallScore ?? 70),
      passLikelihood: parsed.passLikelihood ?? "中",
      dimensions: parsed.dimensions ?? {
        clarity: 70,
        confidence: 70,
        consistency: 70,
        narrativeAlignment: 70,
      },
      strengths: parsed.strengths ?? [],
      improvements: parsed.improvements ?? [],
      questionAnalysis,
    };

    return Response.json(limitByAnswerCount(report, messages, locale));
  } catch {
    return Response.json(limitByAnswerCount(buildLocalReport(messages, locale), messages, locale));
  }
}
