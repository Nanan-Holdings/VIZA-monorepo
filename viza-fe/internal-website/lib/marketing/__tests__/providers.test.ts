import { afterEach, describe, expect, it, vi } from "vitest";
import { createZernioPosts } from "../providers/zernio";
import { generateBlogDraft, generateSocialCopy } from "../providers/openrouter";

const original = { ...process.env };

afterEach(() => {
  process.env = { ...original };
  vi.restoreAllMocks();
});

describe("marketing providers fail closed", () => {
  it("does not call Zernio without VIZA-owned configuration", async () => {
    delete process.env.ZERNIO_API_KEY;
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await expect(createZernioPosts({ compositionId: "00000000-0000-4000-8000-000000000000", title: "Test", platforms: ["x"], platformContent: { x: "hello" }, publishNow: true })).rejects.toThrow("ZERNIO_API_KEY");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("requires an explicit OpenRouter model", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    delete process.env.VIZA_MARKETING_OPENROUTER_MODEL;
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await expect(generateBlogDraft("en", "A cautious guide")).rejects.toThrow("VIZA_MARKETING_OPENROUTER_MODEL");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("social caption generation", () => {
  function reply(platformContent: Record<string, string>) {
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ platformContent }) }, finish_reason: "stop" }] }), { status: 200 });
  }

  it("rewrites only the caption that breaks its platform limit", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(reply({ x: "x".repeat(300), linkedin: "A practical LinkedIn post. {url}" }))
      .mockResolvedValueOnce(reply({ x: "Short enough. {url}" }));
    const result = await generateSocialCopy({ brief: "Schengen basics", platforms: ["x", "linkedin"], destinationUrl: "https://viza.ai/visa" });
    expect(result.json.platformContent).toEqual({ x: "Short enough. {url}", linkedin: "A practical LinkedIn post. {url}" });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const repairPrompt = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body)).messages[1].content as string;
    expect(repairPrompt).toContain("- x (");
    expect(repairPrompt).not.toContain("- linkedin (");
  });

  it("tells the model each platform's rules and to use the link placeholder", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(reply({ pinterest: "A pin description." }));
    await generateSocialCopy({ brief: "Schengen basics", platforms: ["pinterest"], destinationUrl: "https://viza.ai/visa" });
    const prompt = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)).messages[1].content as string;
    expect(prompt).toContain("- pinterest:");
    expect(prompt).toContain("Never more than 500 characters");
    expect(prompt).toContain("Write {url} exactly where the link goes");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
