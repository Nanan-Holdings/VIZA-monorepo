import { NextRequest } from "next/server";
import { normalizeInterfaceLocale, type InterfaceLocale } from "@/lib/i18n/locale";
import { resolveChatCompletionsProvider } from "@/lib/ai/deepseek-json";
import { isInterviewVisaType, type InterviewVisaType } from "@/app/client/interview-practice/copy";

type Message = { role: "user" | "assistant"; content: string };
type TurnDirective = {
  question: string;
  topic: string;
  /** Same-topic question to ask instead when the base question is already answered. */
  alternative?: string;
  /** Earlier answers that already give the base question's facts (cities, nights, dates). */
  answered?: string;
  isFollowUp?: boolean;
  shouldEnd?: boolean;
};
type Officer = {
  name?: string;
  style?: string;
  pressure?: string;
};

/** Who the officer is and what this kind of interview checks. */
const VISA_CONTEXT: Record<InterviewVisaType, { role: string; focus: string }> = {
  us_b1b2: {
    role: "美国驻华使领馆的签证官，正在进行 B1/B2 访问签证面试",
    focus: "旅行目的、行程、停留时间、费用、工作和回国约束",
  },
  us_f1: {
    role: "美国驻华使领馆的签证官，正在进行 F-1 学生签证面试",
    focus: "留学目的、学校和专业的选择、学业背景、学费与生活费来源、毕业后的回国计划",
  },
  uk_visitor: {
    role: "英国签证与移民局（UKVI）的签证官，正在对英国标准访客签证申请人做可信度面谈",
    focus: "访问目的、在英行程与停留时间、住宿、资金来源、工作和按时离境的理由",
  },
  schengen_tourist: {
    role: "申根国家驻华使领馆的签证官，正在对申根短期旅游签证申请人做面谈",
    focus: "主要目的国、行程路线、停留天数、酒店和旅行医疗保险、资金来源、工作和回国安排",
  },
};

function buildSystemPrompt(locale: InterfaceLocale, visaType: InterviewVisaType, officer?: Officer) {
  const visa = VISA_CONTEXT[visaType];
  return `你是${visa.role}。这类面试重点核实：${visa.focus}。所有问题都要贴合这种签证，不要问其他签证类型的问题。

当前面试官：${officer?.name ?? "标准面试官"}
提问风格：${officer?.style ?? "中性、简洁、专业"}
压力程度：${officer?.pressure ?? "标准"}

每一回合，对话最后会给出“本回合指令”（主题、基础问题、是否追问）。规则：
1. 本回合的“主题”是硬约束：问题必须属于这个主题。不要提前问后面回合才会问的事（例如费用、工作、回国安排），也不要回到已经问完的主题；不要自行增加题目。
2. 模拟真实签证窗口：语气中性、直接、略有压力，不热情寒暄，也不故意刁难。
3. 每次只输出一个简短问题，不解释、不评价、不教学，不说“建议”“请详细说明”“证明材料”等辅导话术，也不说结束语。
4. 追问必须紧扣申请人上一条回答中缺失、含糊或需要核实的一件事实，最好直接引用对方刚说的内容。
5. 不替申请人补充事实，不暗示理想答案，不一次询问两个事项。
6. 问之前先看面试记录：如果申请人在之前任何一条回答里已经说过基础问题问的事（例如已说过7月10日到7月24日，就不要再问待多久），不要再问；改为在同一主题下核实一个还没说清的细节；也不要把申请人说过的话复述一遍再问“对吗”。不要重复你之前问过的问题，也不要再问申请人已经说过的事实；只有申请人上一条答非所问时，才可以把刚才的问题简短地再问一次。
7. 如果基础问题对申请人的情况不适用（例如申请人说从没出过国），在同一主题下换一个合适的问题。
8. ${locale === "en" ? "Respond only in English, using a short, natural interview question. The selected interface language overrides the language of previous messages and applicant answers." : "仅使用中文回复。所选界面语言优先于历史消息和申请人答案的语言。优先使用真实窗口常见短句，通常8至22个汉字，最长不超过30个汉字。"}`;
}

/** Placed after the transcript, where the model weighs it most. */
function turnInstruction(locale: InterfaceLocale, directive?: TurnDirective) {
  const topic = directive?.topic ?? "综合";
  if (directive?.answered) {
    return `本回合指令：
主题：${topic}
申请人已经说过：“${directive.answered}”
这里面的地点、晚数、天数和日期都已知，不要问其中任何一项（包括各住几晚、总共几天、哪天入境离开），也不要换个说法确认。在“${topic}”主题下改问一件还没说过的事，例如为什么选这些地方、城市之间怎么走、在那里具体做什么、和谁同行、回程票订了没有。只输出一个问题。`;
  }
  const fallback = directive?.alternative
    ? `改问备选问题：${directive.alternative}（备选问题也已答过时，在“${topic}”主题下另问一个还没说过的细节）`
    : `在“${topic}”主题下改问一个还没说过的细节`;
  return `本回合指令：
主题：${topic}
基础问题：${directive?.question ?? fallbackQuestions(locale)[0]}
是否追问：${directive?.isFollowUp ? "是，针对申请人上一条回答" : "否"}
先逐条看申请人之前的所有回答：只要其中已经出现了基础问题的答案（哪怕是在回答别的问题时顺带说的，例如已经说出学校名称、城市或天数），就绝对不要再问基础问题，也不要换个说法再问同一件事（例如已说过读硕士，就不要再问读什么学位），${fallback}。只输出一个问题。`;
}

const FALLBACK_QUESTIONS = [
  "这次去美国主要是什么打算？",
  "具体去做什么？",
  "为什么选这个时间去？",
  "计划去哪些城市？",
  "打算在美国待多长时间？",
  "回程机票订了吗？",
  "住宿安排好了吗？",
  "这次费用自己出还是有人资助？",
  "大概预算多少？",
  "目前在国内做什么工作？",
  "在哪家公司或机构？",
  "家里还有什么牵挂，回国后有什么安排？",
];

const ENGLISH_FALLBACK_QUESTIONS = [
  "What is the main purpose of your visit to the United States?",
  "What will you do there?",
  "Why are you traveling at this time?",
  "Which cities will you visit?",
  "How long will you stay in the United States?",
  "Have you booked your return flight?",
  "Have you arranged accommodation?",
  "Who will pay for your trip?",
  "What is your budget?",
  "What do you do for work in your home country?",
  "Which company or organization do you work for?",
  "What family ties and plans will bring you home?",
];

function fallbackQuestions(locale: InterfaceLocale) {
  return locale === "en" ? ENGLISH_FALLBACK_QUESTIONS : FALLBACK_QUESTIONS;
}

function endingMessage(locale: InterfaceLocale) {
  return locale === "en"
    ? "That concludes today's interview. Thank you for your time."
    : "好的，今天的面试到这里就结束了，感谢您的配合。";
}

function localOfficerReply(locale: InterfaceLocale, messages: Message[], directive?: TurnDirective) {
  if (directive?.shouldEnd) return endingMessage(locale);
  if (directive?.question) return directive.question;
  const asked = messages.filter((m) => m.role === "assistant").length;
  const lastAnswer = [...messages].reverse().find((m) => m.role === "user")?.content.trim() ?? "";
  if (asked > 0 && lastAnswer.length > 0 && lastAnswer.length < 8) {
    return locale === "en" ? "Could you be more specific?" : "请具体一点。";
  }
  if (asked >= FALLBACK_QUESTIONS.length) {
    return endingMessage(locale);
  }
  return fallbackQuestions(locale)[asked];
}

function sseText(text: string) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`));
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

const INTERVIEW_MODEL_TIMEOUT_MS = 20_000;

export async function POST(request: NextRequest) {
  let locale = normalizeInterfaceLocale(request.cookies.get("NEXT_LOCALE")?.value ?? "zh");
  let messages: Message[];
  let visaType: InterviewVisaType = "us_b1b2";
  let directive: TurnDirective | undefined;
  let officer: Officer | undefined;
  try {
    const body = (await request.json()) as {
      messages: Message[];
      visaType?: unknown;
      directive?: TurnDirective;
      officer?: Officer;
      locale?: string;
    };
    ({ messages, directive, officer } = body);
    if (isInterviewVisaType(body.visaType)) visaType = body.visaType;
    if (body.locale) locale = normalizeInterfaceLocale(body.locale);
    if (!Array.isArray(messages)) throw new Error("Invalid messages");
  } catch {
    return Response.json({ error: locale === "en" ? "Invalid interview request." : "面试请求无效。" }, { status: 400 });
  }

  // The closing line is fixed text, so it never waits on (or is reworded by) the model.
  if (directive?.shouldEnd) return sseText(endingMessage(locale));

  const provider = resolveChatCompletionsProvider();
  if (!provider) return sseText(localOfficerReply(locale, messages, directive));

  try {
    const upstream = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(INTERVIEW_MODEL_TIMEOUT_MS),
      body: JSON.stringify({
        model: provider.model,
        stream: true,
        temperature: 0.2,
        max_tokens: 80,
        messages: [
          { role: "system", content: buildSystemPrompt(locale, visaType, officer) },
          ...messages,
          { role: "system", content: turnInstruction(locale, directive) },
        ],
      }),
    });

    if (!upstream.ok || !upstream.body) {
      return sseText(localOfficerReply(locale, messages, directive));
    }

    return new Response(upstream.body, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch {
    return sseText(localOfficerReply(locale, messages, directive));
  }
}
