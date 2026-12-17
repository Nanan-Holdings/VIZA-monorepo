import { LINK_PLACEHOLDER } from "../captions";
import type { MarketingBlogLocale, MarketingSocialPlatform } from "../contracts";
import { assertSocialCaption, socialCaptionLimit, socialHashtagLimit } from "../validation";

export class MarketingProviderConfigError extends Error {}

export type MarketingTextProvider = "deepseek" | "openrouter";

function openRouterConfig() {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  const model = process.env.VIZA_MARKETING_OPENROUTER_MODEL?.trim();
  if (!apiKey) throw new MarketingProviderConfigError("OPENROUTER_API_KEY is not configured");
  if (!model) throw new MarketingProviderConfigError("VIZA_MARKETING_OPENROUTER_MODEL is not configured");
  return { apiKey, model };
}

function deepSeekConfig() {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) throw new MarketingProviderConfigError("DEEPSEEK_API_KEY is not configured");
  return { apiKey, model: process.env.VIZA_MARKETING_DEEPSEEK_MODEL?.trim() || "deepseek-chat" };
}

export function contentGenerationReadiness(): { connected: boolean; provider: MarketingTextProvider | null; model: string | null } {
  if (process.env.DEEPSEEK_API_KEY?.trim()) {
    const { model } = deepSeekConfig();
    return { connected: true, provider: "deepseek", model };
  }
  if (process.env.OPENROUTER_API_KEY?.trim() && process.env.VIZA_MARKETING_OPENROUTER_MODEL?.trim()) {
    const { model } = openRouterConfig();
    return { connected: true, provider: "openrouter", model };
  }
  return { connected: false, provider: null, model: null };
}

function extractJson(value: string): Record<string, unknown> {
  const cleaned = value.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const parsed: unknown = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Provider returned invalid JSON");
  return parsed as Record<string, unknown>;
}

async function generateWithOpenRouter(system: string, prompt: string, grounded: boolean): Promise<{ json: Record<string, unknown>; model: string; provider: MarketingTextProvider }> {
  const { apiKey, model } = openRouterConfig();
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "X-Title": "VIZA Marketing Operations" },
    body: JSON.stringify({ model, temperature: 0.5, response_format: { type: "json_object" }, ...(grounded ? { tools: [{ type: "openrouter:web_search", parameters: { max_total_results: 8 } }] } : {}), messages: [{ role: "system", content: system }, { role: "user", content: prompt }] }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error(`OpenRouter request failed (${response.status})`);
  const body = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
  const content = body.choices?.[0]?.message?.content;
  if (!content) throw new Error("OpenRouter returned no content");
  return { json: extractJson(content), model, provider: "openrouter" };
}

async function generateWithDeepSeek(system: string, prompt: string): Promise<{ json: Record<string, unknown>; model: string; provider: MarketingTextProvider }> {
  const { apiKey, model } = deepSeekConfig();
  /* One retry for a busy or rate-limited API (the 15 Oct 2026 run was lost to
     a single 503). Both attempts share the original 280 s budget, so the
     route's 300 s limit still holds. */
  const deadline = Date.now() + 280_000;
  let response: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    response = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        max_tokens: 8_192,
        temperature: 0.5,
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
      }),
      signal: AbortSignal.timeout(Math.max(1_000, deadline - Date.now())),
    });
    if (attempt === 0 && [429, 500, 502, 503, 504].includes(response.status) && deadline - Date.now() > 120_000) {
      await response.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      continue;
    }
    break;
  }
  if (!response) throw new Error("DeepSeek request was not sent");
  const raw = await response.text();
  if (!response.ok) throw new Error(`DeepSeek request failed (${response.status})`);
  const body = JSON.parse(raw) as { choices?: Array<{ message?: { content?: string }; finish_reason?: string }> };
  const choice = body.choices?.[0];
  const content = choice?.message?.content;
  if (!content) throw new Error("DeepSeek returned no content");
  if (choice?.finish_reason === "length") throw new Error("DeepSeek response was truncated");
  return { json: extractJson(content), model, provider: "deepseek" };
}

async function generate(system: string, prompt: string, grounded = false): Promise<{ json: Record<string, unknown>; model: string; provider: MarketingTextProvider }> {
  if (process.env.DEEPSEEK_API_KEY?.trim()) return generateWithDeepSeek(system, prompt);
  return generateWithOpenRouter(system, prompt, grounded);
}

export async function completeMarketingJson(system: string, prompt: string): Promise<Record<string, unknown>> {
  return (await generate(system, prompt)).json;
}

const BLOG_SHAPE: Record<MarketingBlogLocale, { language: string; length: string; seo: string; sources: string }> = {
  en: {
    language: "English",
    length: "700 to 1,200 words",
    seo: "seoTitle at most 60 characters; seoDescription 120 to 155 characters",
    sources: "Sources",
  },
  "zh-CN": {
    language: "Simplified Chinese",
    length: "1,500 to 2,500 Chinese characters",
    seo: "seoTitle at most 30 Chinese characters; seoDescription 60 to 80 Chinese characters",
    sources: "参考来源",
  },
};

export async function generateBlogDraft(locale: MarketingBlogLocale, brief: string) {
  const shape = BLOG_SHAPE[locale];
  return generate(
    `You are VIZA's visa and travel editorial assistant. Write only factual, cautious content in ${shape.language}, in a calm, practical voice: no em dashes, no invented urgency, no promises of approval or processing times. Never invent official requirements; explicitly direct readers to official sources when facts may change. Return JSON only.`,
    `Create a publish-ready blog draft from this brief: ${brief}\nUse only facts supplied in the brief or stable, non-specific editorial guidance. Do not claim to have verified a changing visa requirement; instead label it as subject to official confirmation and direct readers to official sources. The article is read by the public: state the facts directly in VIZA's own voice and never refer to where they came from, so no "the brief", "the editor", "the facts provided" or "these instructions" (Chinese: no 编辑、要点、资料提供). Length: ${shape.length} of body text, organised under ## section headings with short paragraphs. Every heading and label is in ${shape.language}. End with a "${shape.sources}" section listing only URLs supplied in the brief, and include no other URLs. Return keys: slug, title, excerpt (one or two sentences), bodyMarkdown, category, topics (array of 2-4 short topics), seoKeyword, seoTitle, seoDescription (${shape.seo}). Prefer a relevant measured keyword option in the brief. If none fits, write a useful keyword without claiming any search volume. The slug must be lowercase ASCII kebab-case in English words, even for a Chinese article.`,
    true,
  );
}

/* What each network expects. Lengths are in words, which the model keeps to
   far better than character counts; the character limit in validation.ts is
   still the hard rule, and a caption over it sinks the whole generation. */
const PLATFORM_STYLE: Record<MarketingSocialPlatform, string> = {
  x: "one key point in at most 30 words including the link, 1-2 hashtags",
  "google-business-sg": "a Google Business Profile update for Singapore: plain and local, 70-130 words, no hashtags, no link (the post button carries it)",
  instagram: "a hook in the first line, short lines, 60-160 words, the link placeholder, then 5-10 relevant hashtags at the end",
  linkedin: "professional and practical, 100-200 words in short paragraphs, the link placeholder, up to 3 hashtags at the end",
  facebook: "friendly and clear, 50-120 words, the link placeholder, at most 2 hashtags",
  pinterest: "a keyword-rich pin description of 35-60 words, no hashtags",
  reddit: "a helpful, non-promotional post body in plain prose, 70-180 words, no hashtags or emoji, mentioning VIZA at most once",
  tiktok: "a short video caption of at most 35 words: a hook, the link placeholder and 3-5 hashtags",
  youtube: "a Shorts description of at most 120 words: a one-line summary, 2-4 short lines, the link placeholder and 3 hashtags",
};

function platformRules(platforms: readonly MarketingSocialPlatform[]): string {
  return platforms.map((platform) => {
    const hashtags = socialHashtagLimit(platform);
    return `- ${platform}: ${PLATFORM_STYLE[platform]}. Never more than ${socialCaptionLimit(platform)} characters${hashtags ? ` or ${hashtags} hashtags` : ""}.`;
  }).join("\n");
}

/** Captions that would be refused, with the reason, keyed by platform. */
function brokenCaptions(content: unknown, platforms: readonly MarketingSocialPlatform[]): Partial<Record<MarketingSocialPlatform, string>> {
  if (!content || typeof content !== "object" || Array.isArray(content)) return {};
  const captions = content as Record<string, unknown>;
  const broken: Partial<Record<MarketingSocialPlatform, string>> = {};
  for (const platform of platforms) {
    const caption = captions[platform];
    if (typeof caption !== "string") continue;
    try {
      assertSocialCaption(platform, caption.trim());
    } catch (error) {
      broken[platform] = error instanceof Error ? error.message : "over the limit";
    }
  }
  return broken;
}

export async function generateSocialCopy(input: { brief: string; platforms: readonly MarketingSocialPlatform[]; destinationUrl?: string }) {
  const system = "You are VIZA's social editor. Produce concise, accurate copy written natively for each platform, not one text pasted everywhere, in a calm, practical voice with no em dashes and no invented urgency. Never claim guaranteed visa outcomes. Return JSON only and do not include credentials or account identifiers.";
  const link = input.destinationUrl
    ? `Write ${LINK_PLACEHOLDER} exactly where the link goes; it is replaced per platform when posting (Instagram and TikTok show "Link in bio", Pinterest drops it). Never type the destination address or any other URL yourself.`
    : "There is no link: do not include any URL or link placeholder.";
  const generated = await generate(
    system,
    `Brief: ${input.brief}\nPlatforms: ${input.platforms.join(", ")}\nDestination: ${input.destinationUrl ?? "none"}\n${link}\nWrite in English unless the brief asks for another language.\nPlatform rules:\n${platformRules(input.platforms)}\nReturn an object with a platformContent object keyed exactly by each requested platform. Every platform value must be one plain caption string, not an object or array.`,
  );
  // One repair pass for captions that would be refused, so a single long caption does not sink the rest.
  const broken = brokenCaptions(generated.json.platformContent, input.platforms);
  const brokenPlatforms = Object.keys(broken) as MarketingSocialPlatform[];
  if (!brokenPlatforms.length) return generated;
  const content = generated.json.platformContent as Record<string, unknown>;
  const repaired = await generate(
    system,
    `Rewrite only these captions so they meet their limits, keeping the facts, the language and any ${LINK_PLACEHOLDER}. Cut each to about two thirds of its current length:\n${brokenPlatforms.map((platform) => `- ${platform} (${broken[platform]}; now ${String(content[platform]).length} characters): ${String(content[platform])}`).join("\n")}\nPlatform rules:\n${platformRules(brokenPlatforms)}\nReturn {"platformContent": {...}} with exactly these platforms.`,
  );
  const fixed = repaired.json.platformContent;
  const merged = fixed && typeof fixed === "object" && !Array.isArray(fixed) ? { ...content, ...(fixed as Record<string, unknown>) } : content;
  return { ...generated, json: { ...generated.json, platformContent: merged } };
}
