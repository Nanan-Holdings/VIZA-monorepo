import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createPlainTextStreamSanitizer,
  sanitizeAgentPlainText,
  streamChat,
} from "./index.js";

const FALLBACK_EN =
  "I'm sorry, the AI service is not configured yet. Please contact support.";
const FALLBACK_ZH = "抱歉，AI 服务尚未配置。请联系支持团队。";

describe("streamChat configuration fallback", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["English", "en", FALLBACK_EN],
    ["Simplified Chinese", "zh", FALLBACK_ZH],
    ["omitted locale", undefined, FALLBACK_EN],
  ] as const)("returns the %s fallback", async (_name, locale, expected) => {
    vi.stubEnv("OPENAI_API_KEY", "");
    const callbacks = {
      onToken: vi.fn(),
      onComplete: vi.fn().mockResolvedValue(undefined),
      onError: vi.fn(),
    };

    await streamChat(
      [{ role: "user", content: "What visa do I need?" }],
      callbacks,
      undefined,
      undefined,
      locale
    );

    expect(callbacks.onToken).toHaveBeenCalledWith(expected);
    expect(callbacks.onComplete).toHaveBeenCalledWith(expected, []);
    expect(callbacks.onError).not.toHaveBeenCalled();
  });
});

function streamThrough(fragments: string[]): { segments: string[]; text: string } {
  const sanitizer = createPlainTextStreamSanitizer();
  const segments = fragments.map((fragment) => sanitizer.push(fragment)).filter(Boolean);
  const tail = sanitizer.flush();
  if (tail) segments.push(tail);
  return { segments, text: segments.join("") };
}

describe("createPlainTextStreamSanitizer", () => {
  it("never shows a bold marker that is split across fragments", () => {
    const { segments, text } = streamThrough(["你需要 *", "*申根签证", "**，请准备", "材料。"]);
    expect(segments.some((segment) => segment.includes("*"))).toBe(false);
    expect(text).toBe("你需要 申根签证，请准备材料。");
  });

  it("releases text at clause punctuation before the line ends", () => {
    const sanitizer = createPlainTextStreamSanitizer();
    expect(sanitizer.push("日本短期旅游通常需要签证，")).toBe("日本短期旅游通常需要签证，");
    expect(sanitizer.push("具体以官方")).toBe("");
    expect(sanitizer.flush()).toBe("具体以官方");
  });

  it("strips list markers, headings and links like the full sanitizer", () => {
    const raw = "## Steps\n- Fill the [DS-160](https://ceac.state.gov) form.\n- Book an interview.";
    const { text } = streamThrough(raw.match(/.{1,4}/gs) ?? []);
    expect(text).toBe(sanitizeAgentPlainText(raw));
  });

  it("drops leading whitespace before the first visible text", () => {
    const { text } = streamThrough(["\n\n", "  Hello there.", " Next."]);
    expect(text).toBe("Hello there. Next.");
  });
});
