import { NextRequest } from "next/server";
import { normalizeInterfaceLocale, type InterfaceLocale } from "@/lib/i18n/locale";
import { resolveChatCompletionsProvider } from "@/lib/ai/deepseek-json";

type Message = { role: "user" | "assistant"; content: string };
type ApplicantProfile = {
  purpose?: string;
  cities?: string;
  travelDates?: string;
  duration?: string;
  funding?: string;
  occupation?: string;
  familyTies?: string;
};
type TurnDirective = {
  question: string;
  topic: string;
  isFollowUp?: boolean;
  shouldEnd?: boolean;
};
type Officer = {
  name?: string;
  style?: string;
  pressure?: string;
};

function profileLine(profile?: ApplicantProfile) {
  if (!profile) return "申请人未提供预填资料。";
  const items = [
    ["赴美目的", profile.purpose],
    ["计划城市", profile.cities],
    ["出行时间", profile.travelDates],
    ["停留时间", profile.duration],
    ["费用来源", profile.funding],
    ["工作/身份", profile.occupation],
    ["回国牵挂", profile.familyTies],
  ].filter(([, value]) => value?.trim());
  return items.length
    ? items.map(([label, value]) => `${label}：${value}`).join("\n")
    : "申请人未提供预填资料。";
}

function buildSystemPrompt(locale: InterfaceLocale, profile?: ApplicantProfile, directive?: TurnDirective, officer?: Officer) {
  return `你是美国驻华领事馆签证官，正在进行 B1/B2 签证面试。

申请人预填资料：
${profileLine(profile)}

当前回合指令：
主题：${directive?.topic ?? "综合"}
基础问题：${directive?.question ?? fallbackQuestions(locale)[0]}
（提问前先对照面试记录：申请人已经说过的事实——例如已说“玩10天”就不要再问待多久——不要原样再问，改为核实其中一个细节，例如“10天具体是哪天到哪天？”）
是否追问：${directive?.isFollowUp ? "是" : "否"}
是否结束：${directive?.shouldEnd ? "是" : "否"}

当前面试官：${officer?.name ?? "标准面试官"}
提问风格：${officer?.style ?? "中性、简洁、专业"}
压力程度：${officer?.pressure ?? "标准"}

规则：
1. 严格执行当前回合指令，不自行跳题、增加题目或结束面试（第6条的换问法不算跳题）。
2. 模拟真实签证窗口：语气中性、直接、略有压力，不热情寒暄，也不故意刁难。
3. 每次只输出一个简短问题，不解释、不评价、不教学，不说“建议”“请详细说明”“证明材料”等辅导话术。
4. 主问题可结合预填资料自然表达；追问必须紧扣申请人上一条回答中缺失、含糊或需要核实的一件事实。
5. 不替申请人补充事实，不暗示理想答案，不一次询问两个事项。
6. 先看面试记录：如果申请人之前已经回答了基础问题问的事（例如已说过去纽约、玩10天），不要原样再问；改问同一主题下还没说过的一件事（例如纽约之外还去哪、住在哪里），或核实之前答案里的一处细节。
7. ${locale === "en" ? "Respond only in English, using a short, natural interview question. The selected interface language overrides the language of previous messages, applicant answers and profile data." : "仅使用中文回复。所选界面语言优先于历史消息和申请人答案的语言。优先使用真实窗口常见短句，通常8至22个汉字，最长不超过30个汉字。"}
8. 如果“是否结束”为是，只输出："${endingMessage(locale)}"`;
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
  let profile: ApplicantProfile | undefined;
  let directive: TurnDirective | undefined;
  let officer: Officer | undefined;
  try {
    const body = (await request.json()) as {
      messages: Message[];
      profile?: ApplicantProfile;
      directive?: TurnDirective;
      officer?: Officer;
      locale?: string;
    };
    ({ messages, profile, directive, officer } = body);
    if (body.locale) locale = normalizeInterfaceLocale(body.locale);
    if (!Array.isArray(messages)) throw new Error("Invalid messages");
  } catch {
    return Response.json({ error: locale === "en" ? "Invalid interview request." : "面试请求无效。" }, { status: 400 });
  }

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
          { role: "system", content: buildSystemPrompt(locale, profile, directive, officer) },
          ...messages,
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
