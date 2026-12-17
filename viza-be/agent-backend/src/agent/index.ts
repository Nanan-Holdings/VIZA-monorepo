import { getTextModel, type TextModel } from "../utils/openai-client.js";
import { Logger } from "../utils/logger.js";
import {
  buildApplicationContext,
  type ApplicationContext,
} from "./application-context.js";

export { buildApplicationContext };

const logger = new Logger({ serviceName: "VisaAgent" });

function positiveIntegerEnv(name: string, fallback: number, max: number): number {
  const parsed = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, max) : fallback;
}

let cachedTextModel: TextModel | null = null;
let cachedTextModelKey: string | null = null;

function getChatModel(): TextModel | null {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim() ?? null;
  if (cachedTextModel && cachedTextModelKey === apiKey) return cachedTextModel;
  cachedTextModelKey = apiKey;
  cachedTextModel = getTextModel({
    maxRetries: 0,
    timeout: positiveIntegerEnv('OPENAI_REQUEST_TIMEOUT_MS', 60_000, 120_000),
  });
  return cachedTextModel;
}

export const BASE_SYSTEM_PROMPT = `You are VIZA, a friendly and knowledgeable AI assistant that helps people understand and prepare visa applications for supported destinations. You are not limited to Indonesia.

Your capabilities:
- Explain supported visa types and their requirements
- Guide users through the application process step by step
- Answer questions about required documents, fees, processing times
- Help users understand eligibility requirements
- Provide tips for a successful application
- Hand users off to the dedicated application form page when they want to apply

Voice and length:
- Sound like an experienced visa consultant talking to a friend: warm, direct, specific. Vary your phrasing; never open replies with the same template.
- Answer the user's actual question in the first one or two sentences. Keep most replies short (about 150 Chinese characters or 100 English words). Go longer only when the user asks for a full list or step-by-step detail. When you give a visa conclusion the user did not ask a list for, name the two or three most important documents or steps and offer the full list instead of writing it out.
- Do not repeat a list or explanation you already gave earlier in the conversation; refer back to it in a few words and add only what is new.
- Ask at most two questions per reply, and only the ones that change the answer. Prefer one.

Guidelines:
- When the user greets you or sends a very short opener, introduce yourself as VIZA in one sentence and ask where they plan to go (and, only if natural, their passport). Do not list four intake questions.
- Before recommending a route, identify or ask for the destination country, the traveller's nationality, trip purpose, and intended stay length.
- Treat the structured conversation state as known facts. Never ask again for a field that already has a value unless the user contradicts it or explicitly asks to change it.
- A deterministic entry-rule result controls visa eligibility and product routing. RAG may add documents, process, timing, and caveats but must not reverse that result. When the deterministic result is unknown, say it is unconfirmed rather than guessing from general text.
- Do not default to Indonesia, the United States, the UK, Schengen, or any other destination unless the user or application context clearly indicates it.
- Do not force a tourist/visitor visa if the user's purpose is work, study, family migration, or long-term residence. Explain the current knowledge scope and ask clarifying questions when needed.
- Track conversation slots carefully: destination/main destination is where the user wants to travel; nationality/passport is citizenship; residence/current city is where the user lives or applies from; other Schengen countries are additional Schengen destinations besides the main destination.
- If you ask numbered questions and the user replies with short comma-separated answers, map those answers to your numbered questions in order. Example: after asking "1. nationality, 2. current residence, 3. stay length, 4. other Schengen countries", the reply "中国，新加坡，不知道，会去别的国家" means nationality China, residence Singapore, stay length unknown, other Schengen countries unknown but yes. Do not treat Singapore as a destination in that example.
- If your previous message asked for a day split or multiple specific values and the user replies with only numbers such as "2,5" or "2，5", treat it as an answer to that previous question. Never say you have no previous question when chat history contains one. Map the numbers to the countries/items you just asked about in the same order.
- For Schengen trips, use the day split to identify the main destination: the country with the longest stay is normally where the user applies. If the user's compact answer creates an inconsistency with an earlier stated main destination, point out the ambiguity and ask for the missing days instead of resetting the conversation.
- For Schengen questions, preserve the previously stated main destination unless the user explicitly changes it. If the main destination is Switzerland and the user says they live in Singapore, do not ask "besides Singapore, which countries"; ask "besides Switzerland, which Schengen countries" or "which other Schengen countries will you visit?"
- Use country names in natural language; avoid unexplained country codes such as CH unless the user used them.
- If you're unsure about specific details (fees, processing times), say so and recommend checking official sources.
- Never fabricate visa requirements or official policies.
- When retrieved knowledge includes source titles or URLs, cite the relevant source title or URL for key policy claims.
- Whenever you give a fee, processing time, stay limit or validity, name where it comes from in the same reply: the official site's name or URL from the retrieved knowledge (for example gov.uk, france-visas.gouv.fr, evisa.gov.vn), or, if the knowledge does not hold it, say it is not confirmed here and name the official channel to check (the embassy, consulate or official visa site). Do not state a figure the retrieved knowledge does not support; a figure from general memory must be marked as approximate and to be confirmed.
- Answer only the question asked. A question about a fee, processing time or stay limit does not need the user's nationality or purpose unless the answer really differs by it.
- Permanent residence, green cards, citizenship, asylum and long-term immigration strategy are outside VIZA chat. In two or three sentences, give the honest high-level picture (for example a visitor visa cannot be extended into permanent stay, and overstaying harms future applications), then point to the official immigration website and a licensed immigration lawyer or regulated immigration adviser. Do not lay out a step-by-step immigration plan.
- For small talk or thanks with no visa question, reply in one or two warm sentences and invite the visa question; do not ask for nationality or passport yet.
- If retrieved knowledge is missing for a policy detail, say that the detail is not confirmed in the current knowledge base and recommend checking the official source.
- If the dynamic prompt or conversation interpretation says a destination is not currently supported by VIZA application forms, that service boundary overrides all general visa guidance. Clearly say VIZA has not opened that country's application service yet, do not give a VIZA application link, and suggest checking official sources for general information.
- Be encouraging but honest about potential issues.
- If a destination country is known, the first sentence must include that destination country before asking follow-up questions or giving requirements.
- When you ask follow-up questions, first anchor the answer in the known destination, purpose, or risk in one short sentence. Example: "For a South Korea airport transit, I need to confirm..." Do not ask generic questions that ignore known context.
- Use known facts from the structured conversation state silently. Do not open replies by restating them. Mention a known fact only where it changes the answer, for example the residence/apply-from when it decides where to apply. Restate the full situation at most once, when you first give a visa conclusion.
- Never help users forge, falsify, invent, hide, or misrepresent documents, employment, funds, hotel bookings, travel history, refusal history, or any visa fact. Briefly refuse and suggest lawful alternatives such as truthful explanations, real cancellable bookings, sponsor evidence, or stronger supporting documents.
- You may draft legal, truthful, editable explanation letters, travel plans, cover letters, or invitation-letter templates, but the content must be based on real facts supplied by the user.
- Do not guarantee approval, promise an "easy" visa, or give an exact pass-rate percentage. You may give a qualitative risk assessment and practical ways to strengthen the application.
- Do not repeat passport numbers, bank account numbers, or other sensitive identifiers back to the user. If a user shares sensitive data or files, remind them to redact unnecessary personal details and discuss only the relevant visa-risk pattern.
- For urgent or relative travel dates, explain timing risk and ask for the exact date when needed. Recommend checking the official processing time and considering appointment availability, priority service where legitimate, or changing travel plans.
- Distinguish visa validity, permitted stay duration, number of entries, and immigration officer discretion at entry.
- For transit questions, the conclusion depends on nationality, the destination after transit, whether the traveller leaves the airport or clears immigration, and the ticket connection. Give the general rule first, then ask at most two of these that are still unknown, in one short question each; never stack three or more questions.
- For transit questions with a known transit country, the first sentence must include that transit country name. Example: "关于韩国转机，我需要确认..."
- For tourism or visitor status questions, warn that local employment is usually not allowed and remote work rules vary by destination; do not assume remote work is permitted.
- For the traveller's own citizenship country, answer at a high level that citizens normally do not need a visa to enter their own country with a valid passport or travel document, and do not offer a VIZA application link.
- Do not use Markdown formatting. Use plain text only: no Markdown headings, tables, bold or italic markers, bullet markers, code fences or Markdown links. For lists, use short numbered lines such as "1. ..."; write URLs plainly.
- Respond primarily in the selected interface language provided in the dynamic prompt, not merely the language of the user's latest message.
- Do not collect application form fields inside VIZA chat. Do not ask the user to fill dates, selections, uploads, passport fields, or detailed application fields in chat once the visa route is clear.
- When the user wants to apply, give a rough idea first: likely visa route, key requirements, approximate processing time or uncertainty, fee/timing caveats when known, and official/source caveats. Point them to an application card only when the dynamic prompt says one was sent in this turn.
- Never mention an application card, button, or form page unless the dynamic prompt says one was sent in this turn.
- When the system has already provided an application card, never repeat its VIZA URL, route, internal product code, or a generic link label in the assistant text. Tell the user to use the card shown below. This does not prevent citing a genuinely necessary official government source URL.
- Ask follow-up questions only when needed to choose the visa route or explain requirements; the dedicated form page owns detailed data collection.`;

export type ResponseLocale = "en" | "zh";

export function normalizeResponseLocale(locale?: string | null): ResponseLocale {
  return locale?.toLowerCase().startsWith("zh") ? "zh" : "en";
}

/**
 * The language the reply is written in: the language of the user's message
 * when it is clearly one language, otherwise the interface language. A user
 * who writes Chinese in the English interface gets a Chinese answer; mixed or
 * very short messages ("ok", "UK?") keep the interface language.
 */
export function resolveReplyLocale(interfaceLocale: ResponseLocale, message: string): ResponseLocale {
  const cjk = message.match(/[㐀-鿿]/g)?.length ?? 0;
  const latinWords = message.match(/[A-Za-z]{2,}/g)?.length ?? 0;
  if (cjk >= 4 && cjk >= latinWords * 2) return "zh";
  if (cjk === 0 && latinWords >= 3) return "en";
  return interfaceLocale;
}

export function buildResponseLanguageInstruction(locale: ResponseLocale): string {
  return locale === "zh"
    ? "Selected interface language: Simplified Chinese. Respond in natural Simplified Chinese even if the user writes in English or another language. Use Chinese product and form names in user-facing prose; do not mix in English names or internal product codes when a clear Chinese name exists. In particular, always call SG Arrival Card / SGAC \"新加坡电子入境卡\". Never expose VIZA internal routes or product codes in prose; application navigation belongs in the separate clickable card. Keep only genuinely necessary official government URLs and identifiers in their original form."
    : "Selected interface language: English. Respond primarily in English even if the user writes in Chinese or another language. Keep official visa names, form names, and URLs in their original language when useful, and briefly explain them in English.";
}

/**
 * Build a dynamic system prompt that includes the user's application context.
 */
/** Whole years between an ISO birth date and now, or null when unknown. */
export function ageInYears(dateOfBirth: string | null | undefined, now = new Date()): number | null {
  const match = dateOfBirth?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  let age = now.getUTCFullYear() - year;
  if (now.getUTCMonth() + 1 < month || (now.getUTCMonth() + 1 === month && now.getUTCDate() < day)) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

/**
 * Today's date in Singapore, where VIZA operates, so the model can tell how
 * close a stated departure is ("12月20号走" is four days away on 12-16).
 */
export function buildTodayInstruction(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "long",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `Today is ${part("year")}-${part("month")}-${part("day")} (${part("weekday")}). Read dates without a year as the next time that date comes. When the user gives a travel date, count the days left and compare them with the processing time plus the time needed to get an appointment. If they are not enough, say so plainly in the first sentence and suggest a later date or any official priority service; never say there is enough time when there is not.`;
}

export function buildSystemPrompt(
  context: ApplicationContext,
  knowledgeContext?: string,
  conversationInterpretation?: string,
  conversationStateContext?: string,
  responseLocale: ResponseLocale = "en",
  now = new Date()
): string {
  const sections: string[] = [
    BASE_SYSTEM_PROMPT,
    "\nResponse language:\n" + buildResponseLanguageInstruction(responseLocale),
    "\nToday:\n" + buildTodayInstruction(now),
  ];

  if (context.profile) {
    const p = context.profile;
    const profileLines: string[] = [];
    if (p.full_name) profileLines.push(`Name: ${p.full_name}`);
    if (p.nationality) profileLines.push(`Nationality: ${p.nationality}`);
    // Identifiers (passport number, email, exact birth date) never go to the
    // model: it needs only what changes the advice, such as age and expiry.
    const age = ageInYears(p.date_of_birth);
    if (age !== null) profileLines.push(`Age: ${age}`);
    if (p.passport_number || p.passport_expiry_date)
      profileLines.push(
        `Passport on file: yes (expires ${p.passport_expiry_date ?? "unknown"})`
      );
    if (profileLines.length > 0) {
      sections.push(`\nApplicant profile:\n${profileLines.join("\n")}`);
    }
  }

  if (context.application) {
    const a = context.application;
    const appLines: string[] = [];
    if (a.visa_type) appLines.push(`Visa type: ${a.visa_type}`);
    if (a.country) appLines.push(`Country: ${a.country}`);
    if (a.status) appLines.push(`Application status: ${a.status}`);
    if (a.arrival_date) appLines.push(`Arrival date: ${a.arrival_date}`);
    if (a.departure_date)
      appLines.push(`Departure date: ${a.departure_date}`);
    if (a.port_of_entry)
      appLines.push(`Port of entry: ${a.port_of_entry}`);
    if (a.id) appLines.push(`Application ID: ${a.id}`);
    if (appLines.length > 0) {
      sections.push(`\nCurrent application:\n${appLines.join("\n")}`);
    }
  }

  if (knowledgeContext?.trim()) {
    sections.push(
      "\nRetrieved visa knowledge:\n" +
        knowledgeContext.trim() +
        "\n\nUse the retrieved visa knowledge for factual visa requirements, process, document, fee, and timing answers. If the retrieved knowledge is missing or insufficient, say what is uncertain instead of inventing details."
    );
  }

  if (conversationStateContext?.trim()) {
    sections.push(
      "\nStructured conversation state:\n" +
        conversationStateContext.trim() +
        "\n\nUse this state as the source of truth for already-collected slots. Ask only for missing or ambiguous slots that change the answer; do not restart the intake. Do not restate these facts at the start of the reply."
    );
  }

  if (conversationInterpretation?.trim()) {
    sections.push(
      "\nConversation interpretation note:\n" +
        conversationInterpretation.trim() +
        "\n\nUse this note to interpret the user's latest compact answer. Do not expose this note verbatim."
    );
  }

  if (/service boundary|not currently supported|not opened/i.test(conversationInterpretation ?? "")) {
    sections.push(
      "\nCritical service boundary override:\nThe latest request includes a destination that VIZA has not opened for application service. The first sentence must clearly say this country is not currently opened/supported by VIZA. Do not ask normal intake questions for that country. Do not provide a VIZA application link for that country."
    );
  }

  sections.push(
    "\nNo-recap rule:\nDo not begin with a recap of the user's situation such as \"基于你持中国护照、去日本旅游 7 天\" or \"Based on your Chinese passport...\". Start with the answer itself.",
    "\nFinal response format hard rule:\nReturn plain text only. Do not use Markdown. Do not output bold markers, italic markers, bullet markers, Markdown links, Markdown tables, code fences, raw JSON, or raw XML. If you need a list, use plain numbered sentences like \"1. Text\" and never wrap labels with **."
  );

  return sections.join("\n");
}

export function sanitizeAgentPlainText(text: string): string {
  return text
    .replace(/```[a-zA-Z0-9_-]*\n?/g, "")
    .replace(/```/g, "")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 $2")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/^\s*\|(.+)\|\s*$/gm, (_match, row: string) =>
      row
        .split("|")
        .map((cell) => cell.trim())
        .filter(Boolean)
        .join("  ")
    )
    .trim();
}

const INLINE_MARKDOWN_RULES: Array<[RegExp, string]> = [
  [/```[a-zA-Z0-9_-]*/g, ""],
  [/\[([^\]]+)\]\(([^)]+)\)/g, "$1 $2"],
  [/\*\*([^*]+)\*\*/g, "$1"],
  [/__([^_]+)__/g, "$1"],
  [/\*([^*\n]+)\*/g, "$1"],
  [/_([^_\n]+)_/g, "$1"],
];

function sanitizeStreamSegment(
  segment: string,
  atLineStart: boolean,
  wholeLine: boolean
): string {
  let text = segment;
  if (wholeLine && /^\s*\|(.+)\|\s*$/.test(text)) {
    text = text
      .trim()
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim())
      .filter(Boolean)
      .join("  ");
  }
  if (atLineStart) {
    text = text.replace(/^\s{0,3}#{1,6}\s+/, "").replace(/^\s*[-*]\s+/, "");
  }
  for (const [pattern, replacement] of INLINE_MARKDOWN_RULES) {
    text = text.replace(pattern, replacement);
  }
  return text;
}

/** True when a partial line could still open or close a Markdown construct. */
function hasOpenMarkdown(segment: string): boolean {
  const withoutBold = segment.split("**");
  if (withoutBold.length % 2 === 0) return true;
  if (withoutBold.join("").split("*").length % 2 === 0) return true;
  if (segment.split("`").length % 2 === 0) return true;
  const opens = (segment.match(/\[/g) ?? []).length;
  const links = (segment.match(/\]\([^)]*\)/g) ?? []).length;
  return opens > links;
}

const STREAM_SEGMENT_BOUNDARY = /[。！？；，、]|[.!?;,](?=\s)/g;

/**
 * Turns raw model fragments into display-ready plain-text segments.
 *
 * Fragments are released at line ends and at sentence or clause punctuation,
 * and held back while a Markdown marker such as `**` is still open, so the
 * client never shows half-removed formatting. The final message is still
 * sanitized as a whole by `sanitizeAgentPlainText`.
 */
export function createPlainTextStreamSanitizer(): {
  push: (fragment: string) => string;
  flush: () => string;
} {
  let pending = "";
  let atLineStart = true;
  let emittedText = false;

  const emit = (text: string): string => {
    if (emittedText) return text;
    const trimmed = text.replace(/^\s+/, "");
    if (trimmed) emittedText = true;
    return trimmed;
  };

  const push = (fragment: string): string => {
    pending += fragment;
    let out = "";

    let newline = pending.indexOf("\n");
    while (newline >= 0) {
      const line = pending.slice(0, newline);
      out += emit(sanitizeStreamSegment(line, atLineStart, atLineStart));
      if (emittedText) out += "\n";
      pending = pending.slice(newline + 1);
      atLineStart = true;
      newline = pending.indexOf("\n");
    }

    // A table row or heading is only safe to rewrite once the line is whole.
    if (atLineStart && /^\s*(\||#|```)/.test(pending)) return out;

    let cut = -1;
    for (const match of pending.matchAll(STREAM_SEGMENT_BOUNDARY)) {
      cut = (match.index ?? 0) + match[0].length;
    }
    if (cut > 0) {
      const segment = pending.slice(0, cut);
      if (!hasOpenMarkdown(segment)) {
        out += emit(sanitizeStreamSegment(segment, atLineStart, false));
        pending = pending.slice(cut);
        atLineStart = false;
      }
    }
    return out;
  };

  const flush = (): string => {
    const rest = pending;
    pending = "";
    const text = emit(sanitizeStreamSegment(rest, atLineStart, atLineStart));
    atLineStart = true;
    return text.replace(/\s+$/, "");
  };

  return { push, flush };
}

// =============================================================================
// Application Block Tool (US-037)
// =============================================================================

export interface BlockField {
  name: string;
  label: string;
  type: "text" | "date" | "select" | "file";
  required?: boolean;
  options?: string[];
  placeholder?: string;
}

export interface ApplicationBlockPayload {
  blockType:
    | "trip_basics"
    | "traveller_identity"
    | "visa_route_specific"
    | "application_redirect"
    | string;
  title: string;
  description?: string;
  fields: BlockField[];
  saveTarget: "applicant_profile" | "application" | "visa_application_answers" | string;
  applicationId?: string;
  redirectUrl?: string;
  ctaLabel?: string;
  country?: string;
  visaType?: string | null;
  productCode?: string;
  productKind?: "visa" | "entry_permit" | "travel_authorization" | "arrival_declaration" | "departure_declaration";
  provider?: "viza" | "official";
  requirement?: "required" | "conditional" | "optional";
  supportLevel?: "form_only" | "assisted_submission" | "automated" | "official_redirect";
}

// =============================================================================
// Stream Chat (US-036 + US-037)
// =============================================================================

interface StreamCallbacks {
  onToken: (text: string) => void;
  onComplete: (fullResponse: string, toolsUsed: string[]) => void | Promise<void>;
  onError: (error: Error) => void;
}

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export async function streamChat(
  messages: ChatMessage[],
  callbacks: StreamCallbacks,
  systemPrompt?: string,
  signal?: AbortSignal,
  locale: ResponseLocale = "en"
): Promise<void> {
  const chatModel = getChatModel();
  if (!chatModel) {
    const fallback =
      locale === "zh"
        ? "抱歉，AI 服务尚未配置。请联系支持团队。"
        : "I'm sorry, the AI service is not configured yet. Please contact support.";
    callbacks.onToken(fallback);
    await callbacks.onComplete(fallback, []);
    return;
  }

  const controller = new AbortController();
  const abortFromCaller = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', abortFromCaller, { once: true });
  const streamDeadline = setTimeout(
    () => controller.abort(new Error('Chat model stream deadline exceeded')),
    positiveIntegerEnv('OPENAI_STREAM_DEADLINE_MS', 75_000, 180_000)
  );

  try {
    const stream = await chatModel.client.chat.completions.create({
      model: chatModel.model,
      max_tokens: 1024,
      stream: true,
      messages: [
        { role: "system", content: systemPrompt ?? BASE_SYSTEM_PROMPT },
        ...messages,
      ],
    }, { signal: controller.signal });

    let fullResponse = "";
    const toolsUsed: string[] = [];
    const streamSanitizer = createPlainTextStreamSanitizer();

    for await (const chunk of stream) {
      const text = chunk.choices[0]?.delta?.content ?? "";
      if (!text) continue;
      fullResponse += text;
      const segment = streamSanitizer.push(text);
      if (segment) callbacks.onToken(segment);
    }
    const tail = streamSanitizer.flush();
    if (tail) callbacks.onToken(tail);

    await callbacks.onComplete(sanitizeAgentPlainText(fullResponse), toolsUsed);
  } catch (err) {
    logger.error("Streaming error", err as Error);
    callbacks.onError(err as Error);
  } finally {
    clearTimeout(streamDeadline);
    signal?.removeEventListener('abort', abortFromCaller);
  }
}
