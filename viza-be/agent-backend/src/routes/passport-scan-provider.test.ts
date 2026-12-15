import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function load() {
  return import("./passport-scan.routes.js");
}

describe("passport scan provider choice", () => {
  it("uses DeepSeek vision when its key is set", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test");
    vi.stubEnv("OPENAI_API_KEY", "oa-test");
    vi.stubEnv("DEEPSEEK_VISION_MODEL", "deepseek-vl-test");
    const { choosePassportScanProvider } = await load();
    expect(choosePassportScanProvider()).toMatchObject({ name: "deepseek_vision", model: "deepseek-vl-test" });
  });

  it("falls back to OpenAI when only its key is set", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "oa-test");
    const { choosePassportScanProvider } = await load();
    expect(choosePassportScanProvider()?.name).toBe("openai_vision");
  });

  it("reports not configured without either key", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    const { choosePassportScanProvider } = await load();
    expect(choosePassportScanProvider()).toBeNull();
  });
});

describe("normalizePassportExtraction", () => {
  it("fills missing fields and clamps enums", async () => {
    const { normalizePassportExtraction } = await load();
    const out = normalizePassportExtraction({
      surname: " ERIKSSON ",
      sex: "F",
      passportType: "ordinary",
      confidence: "very high",
      warnings: ["expired", 3],
    });
    expect(out).toMatchObject({
      surname: "ERIKSSON",
      givenNames: "",
      sex: "",
      passportType: "Regular",
      confidence: "low",
      warnings: ["expired"],
    });
  });

  it("treats a non-object reply as empty", async () => {
    const { normalizePassportExtraction } = await load();
    expect(normalizePassportExtraction("nope")).toMatchObject({ passportNumber: "", warnings: [] });
  });
});
