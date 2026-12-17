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

describe("verifyAgainstMrz", () => {
  // ICAO 9303 specimen line 2, expiry moved to 2032 with its check digit recomputed.
  const SPECIMEN_LINE2 = "L898902C36UTO7408122F3204153ZE184226B<<<<<16";
  const now = new Date("2026-12-17T00:00:00Z");

  function extracted(overrides: Record<string, unknown>) {
    return {
      surname: "ERIKSSON",
      givenNames: "ANNA MARIA",
      dob: "1974-08-12",
      sex: "Female",
      passportNumber: "L898902C3",
      expiryDate: "2032-04-15",
      nationality: "UTO",
      confidence: "high",
      warnings: [],
      mrzLine2: SPECIMEN_LINE2,
      ...overrides,
    };
  }

  it("takes verified values from the MRZ and asks for nothing", async () => {
    const { verifyAgainstMrz } = await load();
    const out = verifyAgainstMrz(extracted({ passportNumber: "L8989O2C3", dob: "1974-08-21" }), now);
    expect(out).toMatchObject({
      passportNumber: "L898902C3",
      dob: "1974-08-12",
      expiryDate: "2032-04-15",
      needsReview: [],
      confidence: "high",
    });
    expect(out.warnings).toContain("fields_verified_from_mrz");
  });

  it("keeps the printed value and flags a field whose check digit fails", async () => {
    const { verifyAgainstMrz } = await load();
    // Passport number check digit changed from 6 to 7.
    const line2 = `${SPECIMEN_LINE2.slice(0, 9)}7${SPECIMEN_LINE2.slice(10)}`;
    const out = verifyAgainstMrz(extracted({ mrzLine2: line2, passportNumber: "L898902C3" }), now);
    expect(out.passportNumber).toBe("L898902C3");
    expect(out.needsReview).toEqual(["passportNumber"]);
    expect(out.warnings).toContain("mrz_check_failed_passport_number");
    expect(out.warnings).not.toContain("fields_verified_from_mrz");
    expect(out.confidence).toBe("medium");
  });

  it("flags every checked field when the MRZ line is shifted or cut", async () => {
    const { verifyAgainstMrz } = await load();
    const out = verifyAgainstMrz(extracted({ mrzLine2: "L898902C3UTO7408122F3204153" }), now);
    expect(out.needsReview).toEqual(["passportNumber", "dob", "expiryDate"]);
    expect(out.dob).toBe("1974-08-12");
  });

  it("notes when no MRZ was read", async () => {
    const { verifyAgainstMrz } = await load();
    const out = verifyAgainstMrz(extracted({ mrzLine2: "" }), now);
    expect(out.warnings).toEqual(["mrz_not_read"]);
  });

  it("recognises a reply that says the image is not a passport", async () => {
    const { normalizePassportExtraction, isNotAPassport } = await load();
    expect(isNotAPassport(normalizePassportExtraction({ documentTypeSeen: "no_document" }))).toBe(true);
    expect(isNotAPassport(normalizePassportExtraction({ documentTypeSeen: "passport" }))).toBe(false);
    expect(isNotAPassport(normalizePassportExtraction({}))).toBe(false);
  });
});
