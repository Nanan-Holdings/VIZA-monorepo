import { generateDeepSeekJson } from "@/lib/ai/deepseek-json";
import {
  AI_CHECK_SCHEMA,
  buildAiCheckAnswers,
  buildAiCheckSystemPrompt,
  buildAiCheckUserMessage,
  parseAiCheckFindings,
  type AiCheckResponse,
} from "@/lib/application-ai-check";
import { loadApplicationKnowledge } from "@/lib/form-assistant/knowledge";
import { consumeFormAssistantRateLimit } from "@/lib/form-assistant/rate-limit";
import {
  loadAssistantAnswers,
  loadAssistantSchema,
  requireOwnedApplication,
} from "@/lib/form-assistant/server-context";
import {
  activeKnowledgeRelease,
  formAssistantTimeZone,
  loadAssistantSession,
} from "@/lib/form-assistant/service";
import { isChineseLocale } from "@/lib/i18n/locale";

export const runtime = "nodejs";

/**
 * Advisory AI check of the applicant's own answers. Read-only: it never writes
 * answers or sessions, and its findings never block submission.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const owned = await requireOwnedApplication(id, { allowSuccessfulSubmission: true });
  if ("error" in owned) return Response.json({ error: owned.error }, { status: owned.status });
  if (!consumeFormAssistantRateLimit(`ai-check:${owned.user.id}`, { limit: 6, windowMs: 60_000 })) {
    return Response.json({ error: "Too many checks. Please wait a minute." }, { status: 429 });
  }

  const body = await request.json().catch(() => ({})) as { locale?: unknown };
  const locale = typeof body.locale === "string" && isChineseLocale(body.locale) ? "zh" : "en";
  const { country, visa_type: visaType, applicant_id: applicantId } = owned.application;

  try {
    const [steps, answerRows, session] = await Promise.all([
      loadAssistantSchema(owned.admin, country, visaType),
      loadAssistantAnswers(owned.admin, id, { applicantId, authUserId: owned.user.id }),
      loadAssistantSession(owned.admin, id),
    ]);
    const answers = buildAiCheckAnswers(
      steps,
      Object.fromEntries(Object.entries(answerRows).map(([key, row]) => [key, row.value])),
      locale,
    );
    if (answers.length === 0) {
      return Response.json({ findings: [], aiUsed: false } satisfies AiCheckResponse);
    }

    const releaseKey = session?.knowledge_release_key
      ?? (await activeKnowledgeRelease(owned.admin, country, visaType))?.release_key
      ?? null;
    const knowledge = await loadApplicationKnowledge({ admin: owned.admin, releaseKey, country, visaType });
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: formAssistantTimeZone(country, visaType),
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    const raw = await generateDeepSeekJson({
      feature: "application-ai-check",
      system: buildAiCheckSystemPrompt(locale),
      messages: [{
        role: "user",
        content: buildAiCheckUserMessage({ country, visaType, today, knowledge: knowledge.context, answers }),
      }],
      schema: AI_CHECK_SCHEMA,
      maxTokens: 1_200,
      temperature: 0.1,
      timeoutMs: 45_000,
    });
    if (raw === null) {
      return Response.json({ findings: [], aiUsed: false } satisfies AiCheckResponse);
    }
    return Response.json({ findings: parseAiCheckFindings(raw, answers), aiUsed: true } satisfies AiCheckResponse);
  } catch (error) {
    console.error("[application-ai-check] failed", error instanceof Error ? error.message : "unknown error");
    return Response.json({ findings: [], aiUsed: false } satisfies AiCheckResponse);
  }
}
