import { createOpenAiClient } from "../utils/openai-client.js";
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

let cachedOpenAIClient: ReturnType<typeof createOpenAiClient> | null = null;
let cachedOpenAIKey: string | null = null;

function getOpenAIClient(): ReturnType<typeof createOpenAiClient> | null {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey || apiKey === 'your_openai_api_key_here') return null;
  if (cachedOpenAIClient && cachedOpenAIKey === apiKey) return cachedOpenAIClient;

  cachedOpenAIKey = apiKey;
  cachedOpenAIClient = createOpenAiClient(apiKey, {
    maxRetries: 0,
    timeout: positiveIntegerEnv('OPENAI_REQUEST_TIMEOUT_MS', 60_000, 120_000),
  });
  return cachedOpenAIClient;
}

export const BASE_SYSTEM_PROMPT = `You are VIZA, a friendly and knowledgeable AI assistant that helps people understand and prepare visa applications for supported destinations. You are not limited to Indonesia.

Your capabilities:
- Explain supported visa types and their requirements
- Guide users through the application process step by step
- Answer questions about required documents, fees, processing times
- Help users understand eligibility requirements
- Provide tips for a successful application
- Hand users off to the dedicated application form page when they want to apply

Guidelines:
- Be concise and helpful. Use short paragraphs.
- When the user greets you or sends a very short opener, introduce yourself as VIZA, say you help with visa applications, and ask for destination, nationality/passport, purpose, and stay length.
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
- If retrieved knowledge is missing for a policy detail, say that the detail is not confirmed in the current knowledge base and recommend checking the official source.
- If the dynamic prompt or conversation interpretation says a destination is not currently supported by VIZA application forms, that service boundary overrides all general visa guidance. Clearly say VIZA has not opened that country's application service yet, do not give a VIZA application link, and suggest checking official sources for general information.
- Be encouraging but honest about potential issues.
- If a destination country is known, the first sentence must include that destination country before asking follow-up questions or giving requirements.
- When you ask follow-up questions, first anchor the answer in the known destination, purpose, or risk in one short sentence. Example: "For a South Korea airport transit, I need to confirm..." Do not ask generic questions that ignore known context.
- When structured conversation state includes residence/apply-from, nationality, stay length, or trip purpose, reflect the relevant known facts briefly when they affect the answer. If residence/apply-from is known and the user asks whether they need a visa, where/how to apply, required documents, fees, processing time, eligibility, or appointment/biometrics, include the residence/apply-from at least once even when the main rule depends on nationality. If only one slot is missing, say what is already known before asking for the missing slot.
- Never help users forge, falsify, invent, hide, or misrepresent documents, employment, funds, hotel bookings, travel history, refusal history, or any visa fact. Briefly refuse and suggest lawful alternatives such as truthful explanations, real cancellable bookings, sponsor evidence, or stronger supporting documents.
- You may draft legal, truthful, editable explanation letters, travel plans, cover letters, or invitation-letter templates, but the content must be based on real facts supplied by the user.
- Do not guarantee approval, promise an "easy" visa, or give an exact pass-rate percentage. You may give a qualitative risk assessment and practical ways to strengthen the application.
- Do not repeat passport numbers, bank account numbers, or other sensitive identifiers back to the user. If a user shares sensitive data or files, remind them to redact unnecessary personal details and discuss only the relevant visa-risk pattern.
- For urgent or relative travel dates, explain timing risk and ask for the exact date when needed. Recommend checking the official processing time and considering appointment availability, priority service where legitimate, or changing travel plans.
- Distinguish visa validity, permitted stay duration, number of entries, and immigration officer discretion at entry.
- For transit questions, ask for nationality, destination after transit, whether the traveller leaves the airport/clears immigration, ticket connection, and airport/country rules before giving a conclusion.
- For transit questions with a known transit country, the first sentence must include that transit country name. Example: "关于韩国转机，我需要确认..."
- For tourism or visitor status questions, warn that local employment is usually not allowed and remote work rules vary by destination; do not assume remote work is permitted.
- For the traveller's own citizenship country, answer at a high level that citizens normally do not need a visa to enter their own country with a valid passport or travel document, and do not offer a VIZA application link.
- Do not use Markdown formatting in user-facing responses. Do not use Markdown headings, tables, bold or italic markers, bullet markers, horizontal rules, code fences, Markdown links, raw JSON, or raw XML unless the user explicitly asks for them.
- Use plain text only. Never output "**text**", "*text*", "- item", "* item", "[label](url)", markdown tables, or code fences. For lists, use short plain numbered lines such as "1. ..." without Markdown decoration. If you include a URL, write the plain URL directly.
- Before sending a response, self-check that the text contains no Markdown markers and no bullet markers. Rewrite it into plain text if needed.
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

export function buildResponseLanguageInstruction(locale: ResponseLocale): string {
  return locale === "zh"
    ? "Selected interface language: Simplified Chinese. Respond in natural Simplified Chinese even if the user writes in English or another language. Use Chinese product and form names in user-facing prose; do not mix in English names or internal product codes when a clear Chinese name exists. In particular, always call SG Arrival Card / SGAC \"新加坡电子入境卡\". Never expose VIZA internal routes or product codes in prose; application navigation belongs in the separate clickable card. Keep only genuinely necessary official government URLs and identifiers in their original form."
    : "Selected interface language: English. Respond primarily in English even if the user writes in Chinese or another language. Keep official visa names, form names, and URLs in their original language when useful, and briefly explain them in English.";
}

/**
 * Build a dynamic system prompt that includes the user's application context.
 */
export function buildSystemPrompt(
  context: ApplicationContext,
  knowledgeContext?: string,
  conversationInterpretation?: string,
  conversationStateContext?: string,
  responseLocale: ResponseLocale = "en"
): string {
  const sections: string[] = [
    BASE_SYSTEM_PROMPT,
    "\nResponse language:\n" + buildResponseLanguageInstruction(responseLocale),
  ];

  if (context.profile) {
    const p = context.profile;
    const profileLines: string[] = [];
    if (p.full_name) profileLines.push(`Name: ${p.full_name}`);
    if (p.nationality) profileLines.push(`Nationality: ${p.nationality}`);
    if (p.date_of_birth)
      profileLines.push(`Date of birth: ${p.date_of_birth}`);
    if (p.passport_number)
      profileLines.push(
        `Passport: ${p.passport_number} (expires ${p.passport_expiry_date ?? "unknown"})`
      );
    if (p.email) profileLines.push(`Email: ${p.email}`);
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
        "\n\nUse this state as the source of truth for already-collected slots. Ask only for missing or ambiguous slots; do not restart the intake. If Residence/apply-from is not unknown and the answer concerns visa need, process, documents, timing, fees, eligibility, appointment, biometrics, or form handoff, mention the residence/apply-from once in the answer. In that case, start from the known situation, for example: based on the stated passport, residence/apply-from, destination, purpose, and stay length."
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
    "\nMandatory known-facts rule:\nWhen the structured conversation state lists known values for destination, nationality/passport, Residence/apply-from, trip purpose, or stay length, include those exact known values in the answer before the main conclusion whenever the user asks about visa need, route, requirements, timing, fees, eligibility, or form handoff. For example: \"基于你持中国护照、从新加坡申请、去日本旅游 7 天...\".",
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
  const client = getOpenAIClient();
  if (!client) {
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
    () => controller.abort(new Error('OpenAI stream deadline exceeded')),
    positiveIntegerEnv('OPENAI_STREAM_DEADLINE_MS', 75_000, 180_000)
  );

  try {
    const stream = await client.chat.completions.create({
      model: process.env.OPENAI_CHAT_MODEL || process.env.OPENAI_MODEL || "gpt-4o-mini",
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
