import OpenAI from "openai";

/**
 * Builds an OpenAI SDK client for OpenAI itself.
 *
 * Only the image features (passport scan) still use OpenAI. Text features use
 * `getTextModel()` below. `OPENAI_BASE_URL` points this client at another
 * OpenAI-compatible provider when set.
 */
export function createOpenAiClient(
  apiKey: string,
  options: { maxRetries?: number; timeout?: number } = {},
): OpenAI {
  const baseURL = process.env.OPENAI_BASE_URL?.trim();
  return new OpenAI({
    apiKey,
    ...options,
    ...(baseURL ? { baseURL } : {}),
  });
}

export type TextModel = { client: OpenAI; model: string };

const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
const DEFAULT_DEEPSEEK_MODEL = "deepseek-chat";

/**
 * The text model every chat and guidance feature uses: DeepSeek through its
 * OpenAI-compatible chat-completions API. Returns null when `DEEPSEEK_API_KEY`
 * is not set, so callers fall back to their deterministic answers.
 * DeepSeek has no Responses API and no strict JSON-schema mode: use
 * `chat.completions` with `response_format: { type: "json_object" }` and put
 * the schema in the system message.
 */
export function getTextModel(
  options: { maxRetries?: number; timeout?: number } = {},
): TextModel | null {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey || apiKey === "your_deepseek_api_key_here") return null;
  return {
    client: new OpenAI({
      apiKey,
      baseURL: process.env.DEEPSEEK_BASE_URL?.trim() || DEFAULT_DEEPSEEK_BASE_URL,
      ...options,
    }),
    model: process.env.DEEPSEEK_MODEL?.trim() || DEFAULT_DEEPSEEK_MODEL,
  };
}

export function jsonSchemaInstruction(schema: Record<string, unknown>): string {
  return `Return exactly one JSON object and nothing else: no Markdown, no code fences. Include every required key, use only the keys the schema allows, and keep the value types it gives. JSON Schema: ${JSON.stringify(schema)}`;
}
