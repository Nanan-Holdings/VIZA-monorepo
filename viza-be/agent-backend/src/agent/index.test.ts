import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ageInYears,
  buildSystemPrompt,
  buildTodayInstruction,
  createPlainTextStreamSanitizer,
  resolveReplyLocale,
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
    vi.stubEnv("DEEPSEEK_API_KEY", "");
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

describe("buildSystemPrompt applicant profile", () => {
  it("keeps identifiers out of the model prompt", () => {
    const prompt = buildSystemPrompt({
      profile: {
        full_name: "Test Applicant",
        nationality: "China",
        date_of_birth: "1990-06-15",
        passport_number: "E12345678",
        passport_expiry_date: "2030-01-01",
        email: "applicant@example.test",
        phone: "+65 8000 0000",
      },
      application: null,
    });
    expect(prompt).not.toContain("E12345678");
    expect(prompt).not.toContain("applicant@example.test");
    expect(prompt).not.toContain("1990-06-15");
    expect(prompt).not.toContain("+65 8000 0000");
    expect(prompt).toContain("Passport on file: yes (expires 2030-01-01)");
    expect(prompt).toMatch(/Age: \d+/);
  });

  it("computes whole years and ignores unusable dates", () => {
    const now = new Date("2026-12-15T00:00:00Z");
    expect(ageInYears("1990-12-16", now)).toBe(35);
    expect(ageInYears("1990-12-15", now)).toBe(36);
    expect(ageInYears("not a date", now)).toBeNull();
    expect(ageInYears(null, now)).toBeNull();
  });
});

describe('buildTodayInstruction', () => {
  it("gives the model today's date in Singapore time", () => {
    // 2026-12-16 20:30 UTC is already 12-17 in Singapore.
    const text = buildTodayInstruction(new Date('2026-12-16T20:30:00Z'));
    expect(text).toContain('Today is 2026-12-17 (Thursday)');
    expect(text).toMatch(/never say there is enough time when there is not/);
  });

  it('is part of every system prompt', () => {
    const prompt = buildSystemPrompt({ profile: null, application: null }, '', '', '', 'zh', new Date('2026-12-16T04:00:00Z'));
    expect(prompt).toContain('Today is 2026-12-16 (Wednesday)');
  });
});

describe("resolveReplyLocale", () => {
  it("answers in the language the user wrote in", () => {
    expect(resolveReplyLocale("en", "我要去韩国转机，需要签证吗？")).toBe("zh");
    expect(resolveReplyLocale("zh", "Do I need a visa for the UK?")).toBe("en");
  });

  it("keeps the interface language for mixed or very short messages", () => {
    expect(resolveReplyLocale("zh", "我想apply UK的visitor visa，bank statement要几个月的？")).toBe("zh");
    expect(resolveReplyLocale("en", "Japan visa 要多久 to process?")).toBe("en");
    expect(resolveReplyLocale("zh", "ok")).toBe("zh");
    expect(resolveReplyLocale("en", "好的")).toBe("en");
  });
});
