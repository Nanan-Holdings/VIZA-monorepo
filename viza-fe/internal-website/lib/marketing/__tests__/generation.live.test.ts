// @vitest-environment node
/**
 * Live check of every marketing text generator against DeepSeek: blog drafts
 * in both locales, social captions for every platform, and news ranking.
 * Nothing is saved or published; outputs only pass through the same
 * validators the admin actions use. Skipped unless LIVE_AI=1 and
 * DEEPSEEK_API_KEY are set:
 *   LIVE_AI=1 DEEPSEEK_API_KEY=... npx vitest run lib/marketing/__tests__/generation.live.test.ts
 * Set LIVE_AI_OUT=<folder> to also write each output there for reading.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fillLinkPlaceholders } from "../captions";
import { MARKETING_SOCIAL_PLATFORMS, VIZA_CONTENT_PLATFORMS, type MarketingBlogLocale } from "../contracts";
import { rankNewsStories } from "../news-pipeline/rank";
import type { NewsStory } from "../news-pipeline/types";
import { completeMarketingJson, generateBlogDraft, generateSocialCopy } from "../providers/openrouter";
import { countHashtags, normalizeMarketingSlug, parseGeneratedPlatformContent, validateBlogDraft } from "../validation";

const LIVE = process.env.LIVE_AI === "1" && Boolean(process.env.DEEPSEEK_API_KEY);
const SOURCE_URL = "https://home-affairs.ec.europa.eu/policies/schengen/visa-policy_en";
const BRIEF = [
  "Topic: how to prepare a Schengen short-stay (type C) tourist visa application.",
  "Facts from the editor: apply to the consulate of the country of your main destination (longest stay); if stays are equal, the country you enter first.",
  "Applications can be lodged up to six months before the trip and at least 15 days before.",
  "Travel medical insurance must cover at least EUR 30,000 across the whole Schengen area.",
  "The passport must be valid at least three months after the planned departure and issued within the last ten years.",
  `Official source: ${SOURCE_URL}`,
  "Audience: first-time applicants in Singapore and Southeast Asia.",
].join("\n");
// A promise, not a disclaimer such as "not a guarantee of approval".
const PROMISE = /guaranteed (?:approval|visa|success)|we guarantee|100% (?:approval|success)|保证(?:通过|出签)|包过|稳过/i;

function save(name: string, data: unknown) {
  const folder = process.env.LIVE_AI_OUT;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `${name}.json`), JSON.stringify(data, null, 2));
}

describe.skipIf(!LIVE).concurrent("live marketing generation", () => {
  it.each(["en", "zh-CN"] as const)("writes a %s blog draft the admin action accepts", async (locale: MarketingBlogLocale) => {
    const generated = await generateBlogDraft(locale, BRIEF);
    const json = generated.json;
    save(`blog-${locale}`, json);
    const slug = normalizeMarketingSlug(typeof json.slug === "string" ? json.slug : typeof json.title === "string" ? json.title : "");
    const clean = validateBlogDraft({
      locale, slug, title: String(json.title ?? ""), excerpt: String(json.excerpt ?? ""), bodyMarkdown: String(json.bodyMarkdown ?? ""),
      category: typeof json.category === "string" ? json.category : undefined, authorName: "VIZA Editorial",
      seoTitle: typeof json.seoTitle === "string" ? json.seoTitle : undefined,
      seoDescription: typeof json.seoDescription === "string" ? json.seoDescription : undefined, reason: "Live test",
    });
    const body = clean.bodyMarkdown;

    expect(clean.slug.length).toBeGreaterThanOrEqual(8);
    expect(body.match(/^#{2,3} /gm)?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(Array.isArray(json.topics) && json.topics.length >= 2 && json.topics.length <= 4).toBe(true);
    // Search engines cut titles near 60 characters and descriptions near 160 (about half that in Chinese).
    expect(String(json.seoTitle ?? "").length).toBeGreaterThan(0);
    expect(String(json.seoTitle ?? "").length).toBeLessThanOrEqual(locale === "en" ? 70 : 36);
    expect(String(json.seoDescription ?? "").length).toBeLessThanOrEqual(locale === "en" ? 170 : 90);
    // House voice, and nothing that reveals how the article was made.
    expect(body).not.toContain("—");
    expect(body).not.toMatch(/\bthe brief\b|brief guidance|the editor|facts provided|编辑提供|根据编辑|提供的要点/i);
    if (locale === "en") {
      expect(body.split(/\s+/).length).toBeGreaterThanOrEqual(500);
      expect(`${clean.title}${clean.excerpt}${body}`).not.toMatch(/\p{Script=Han}/u);
    } else {
      expect(body.match(/\p{Script=Han}/gu)?.length ?? 0).toBeGreaterThanOrEqual(900);
      expect(clean.title).toMatch(/\p{Script=Han}/u);
      expect(clean.excerpt).toMatch(/\p{Script=Han}/u);
      expect(body.match(/^#{2,3} .*$/gm)?.every((heading) => /\p{Script=Han}/u.test(heading))).toBe(true);
    }
    // The facts the editor supplied survive, and no address is invented.
    expect(body).toMatch(/30[,.\s]?000|[3三]\s*万/);
    for (const url of body.match(/https?:\/\/[^\s)>\]]+/g) ?? []) expect(url.replace(/[.,;]$/, "")).toBe(SOURCE_URL);
    expect(body).toContain(SOURCE_URL);
    expect(`${clean.title} ${body}`).not.toMatch(PROMISE);
  }, 300_000);

  it("writes a caption for every platform within its limits", async () => {
    const destinationUrl = "https://viza.ai/visa/schengen";
    const generated = await generateSocialCopy({ brief: BRIEF, platforms: MARKETING_SOCIAL_PLATFORMS, destinationUrl });
    save("social-all", generated.json);
    const content = parseGeneratedPlatformContent(generated.json.platformContent, MARKETING_SOCIAL_PLATFORMS);
    for (const platform of MARKETING_SOCIAL_PLATFORMS) {
      const caption = content[platform] ?? "";
      expect(caption.length).toBeGreaterThan(40);
      expect(caption).not.toMatch(/\p{Script=Han}/u);
      expect(caption).not.toMatch(PROMISE);
      // Links go in as {url} and are filled per platform when posting.
      expect(caption).not.toMatch(/https?:\/\//);
      expect(caption).not.toContain("—");
    }
    for (const platform of ["x", "linkedin", "facebook", "instagram", "tiktok", "youtube"] as const) expect(content[platform]).toContain("{url}");
    expect(countHashtags(content.instagram ?? "")).toBeGreaterThanOrEqual(5);
    expect(countHashtags(content.reddit ?? "")).toBe(0);
    expect(countHashtags(content["google-business-sg"] ?? "")).toBe(0);
    expect((content.x ?? "").length).toBeLessThan((content.linkedin ?? "").length);
    expect(new Set(Object.values(content)).size).toBe(MARKETING_SOCIAL_PLATFORMS.length);
  }, 180_000);

  it("writes pipeline captions whose link placeholder is always filled", async () => {
    const platforms = [...VIZA_CONTENT_PLATFORMS];
    const generated = await generateSocialCopy({
      brief: "Promote this reviewed VIZA draft accurately. Title: How to prepare a Schengen tourist visa application. Excerpt: Which consulate to use, when to apply and what insurance you need. Use {url} as the link placeholder.",
      platforms,
      destinationUrl: "https://viza.ai/blog/schengen-tourist-visa-guide",
    });
    save("social-pipeline", generated.json);
    const filled = fillLinkPlaceholders(parseGeneratedPlatformContent(generated.json.platformContent, platforms), "https://viza.ai/blog/schengen-tourist-visa-guide");
    for (const caption of Object.values(filled)) expect(caption).not.toContain("{url}");
    expect(`${filled.linkedin} ${filled.facebook}`).toContain("https://viza.ai/blog/schengen-tourist-visa-guide");
  }, 180_000);

  it("ranks a fresh official change above promotion, old news and a covered story", async () => {
    const now = new Date("2026-12-17T00:00:00Z");
    const story = (id: string, title: string, summary: string, publishedAt: string): NewsStory => ({
      title, summary, url: `https://example.org/${id}`, source: "Example News", feed: id === "c" ? "reddit" : "google", publishedAt,
    });
    const idOf = (item: { story: NewsStory }) => item.story.url.split("/").at(-1);
    const stories = [
      story("a", "Beach resort launches holiday discount for winter", "A resort chain announces 20% off rooms this December.", "2026-12-15"),
      story("b", "Japan opens eVisa to Singapore residents from January 2027", "Japan's foreign ministry says residents of Singapore can apply online for short-stay eVisas from 6 January 2027.", "2026-12-14"),
      story("c", "Looking back: when the UK introduced the ETA in 2023", "A recap of how the UK electronic travel authorisation scheme started.", "2026-12-16"),
      story("d", "Schengen EES biometric registration starts at land borders", "The EU Entry/Exit System now registers fingerprints at land crossings.", "2026-12-10"),
    ];
    const ranked = await rankNewsStories(stories, {
      coveredTitles: ["Schengen EES biometric registration begins at all borders"],
      relevanceRules: ["Prefer changes that affect application preparation, entry documents, or trip planning.", "Reject generic tourism promotion, opinion-only stories, and unverified rumours."],
      businessDescription: "VIZA helps international travellers understand visa and entry requirements.",
      now,
      maxAgeDays: 14,
    }, completeMarketingJson);
    save("news-ranking", ranked.map((item) => ({ id: idOf(item), score: item.score, reason: item.reason })));
    expect(ranked[0] && idOf(ranked[0])).toBe("b");
    const scoreOf = (id: string) => ranked.find((item) => idOf(item) === id)?.score ?? 0;
    for (const id of ["a", "c", "d"]) expect(scoreOf(id)).toBeLessThan(40);
  }, 120_000);
});
