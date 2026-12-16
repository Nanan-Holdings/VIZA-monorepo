import "server-only";

/**
 * DeepSeek is the text model for every portal AI feature.
 *
 * DeepSeek has no strict JSON-schema mode, so the schema goes into the system
 * message and each caller keeps validating the result as before.
 */

const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
const DEFAULT_DEEPSEEK_MODEL = "deepseek-chat";
const DEFAULT_TIMEOUT_MS = 30_000;

export type DeepSeekJsonRequest = {
  /** Tag used in logs, for example "field-guidance". */
  feature: string;
  system: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  /** JSON Schema the answer must follow; omit when the prompt already describes it. */
  schema?: Record<string, unknown>;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
};

function deepSeekKey(): string | null {
  const key = process.env.DEEPSEEK_API_KEY?.trim();
  return key && key !== "your_deepseek_api_key_here" ? key : null;
}

export function isDeepSeekConfigured(): boolean {
  return deepSeekKey() !== null;
}

export function deepSeekModelName(): string {
  return process.env.DEEPSEEK_MODEL?.trim() || DEFAULT_DEEPSEEK_MODEL;
}

export function jsonSchemaInstruction(schema: Record<string, unknown>): string {
  return `Return exactly one JSON object and nothing else: no Markdown, no code fences. Include every required key, use only the keys the schema allows, and keep the value types it gives. JSON Schema: ${JSON.stringify(schema)}`;
}

/**
 * Returns the model's JSON text, or null when DeepSeek is not configured or
 * fails. Failures are logged without the request body or the raw provider
 * message, which can echo user data.
 */
export async function generateDeepSeekJson(request: DeepSeekJsonRequest): Promise<string | null> {
  const apiKey = deepSeekKey();
  if (!apiKey) return null;

  const baseUrl = (process.env.DEEPSEEK_BASE_URL?.trim() || DEFAULT_DEEPSEEK_BASE_URL).replace(/\/+$/, "");
  const system = request.schema
    ? `${request.system}\n\n${jsonSchemaInstruction(request.schema)}`
    : `${request.system}\n\nReturn exactly one JSON object and nothing else.`;
  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const startedAt = Date.now();
  const body = JSON.stringify({
    model: deepSeekModelName(),
    max_tokens: request.maxTokens ?? 2_000,
    temperature: request.temperature ?? 0.3,
    response_format: { type: "json_object" },
    messages: [{ role: "system", content: system }, ...request.messages],
  });

  // DeepSeek's JSON mode occasionally answers with empty content; one more
  // attempt almost always succeeds, so retry once while time remains.
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const remainingMs = timeoutMs - (Date.now() - startedAt);
    if (remainingMs < 1_000) break;
    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(remainingMs),
        cache: "no-store",
      });
      if (!response.ok) {
        console.warn(`[${request.feature}] DeepSeek call failed: HTTP ${response.status}`);
        return null;
      }
      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: unknown }; finish_reason?: unknown }>;
      };
      const choice = payload.choices?.[0];
      const content = choice?.message?.content;
      if (typeof content === "string" && content.trim()) {
        console.info(`[${request.feature}] answered by DeepSeek in ${Date.now() - startedAt}ms`);
        return content;
      }
      console.warn(
        `[${request.feature}] DeepSeek returned no content (attempt ${attempt}, finish_reason ${String(choice?.finish_reason ?? "none")})`
      );
    } catch (error) {
      const reason = error instanceof Error && error.name === "TimeoutError" ? "timeout" : "request error";
      console.warn(`[${request.feature}] DeepSeek call failed: ${reason}`);
      return null;
    }
  }
  return null;
}

export type ChatCompletionsProvider = { baseUrl: string; apiKey: string; model: string };

/**
 * OpenAI-compatible chat-completions endpoint for features that stream or
 * build their own request body. LLM_BASE_URL (for example a local Ollama)
 * wins when set; otherwise DeepSeek. Returns null when neither is configured.
 */
export function resolveChatCompletionsProvider(modelOverride?: string): ChatCompletionsProvider | null {
  const customBaseUrl = process.env.LLM_BASE_URL?.trim();
  if (customBaseUrl) {
    return {
      baseUrl: customBaseUrl.replace(/\/+$/, ""),
      apiKey: process.env.LLM_API_KEY?.trim() || "ollama",
      model: modelOverride || process.env.LLM_MODEL?.trim() || "qwen2.5:7b",
    };
  }
  const apiKey = deepSeekKey();
  if (!apiKey) return null;
  return {
    baseUrl: (process.env.DEEPSEEK_BASE_URL?.trim() || DEFAULT_DEEPSEEK_BASE_URL).replace(/\/+$/, ""),
    apiKey,
    model: deepSeekModelName(),
  };
}
