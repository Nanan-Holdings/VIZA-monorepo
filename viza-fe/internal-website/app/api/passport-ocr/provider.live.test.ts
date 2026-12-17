// @vitest-environment node
/**
 * Live checks of passport OCR against DeepSeek vision. Skipped unless LIVE_AI=1
 * and DEEPSEEK_API_KEY are set:
 *   LIVE_AI=1 DEEPSEEK_API_KEY=... npx vitest run app/api/passport-ocr/provider.live.test.ts
 *
 * The cross-check of the two entry points also needs a running agent-backend:
 *   PASSPORT_SCAN_BACKEND_URL=http://localhost:3012 PASSPORT_SCAN_SERVICE_KEY=...
 *
 * Every image is drawn here: the ICAO 9303 specimen (published sample data,
 * expiry moved to 2032, check digits recomputed) and an invented holder with
 * a drawn face. No real person's document is ever sent.
 */
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { extractPassportOcr } from "./provider";
import type { PassportOcrProviderResult } from "./types";
import {
  HOLDER,
  glare,
  leftHalf,
  lowResolution,
  passportPage,
  receipt,
  tilted,
  topHalf,
} from "./synthetic-passports";
import { noFacePng } from "@/lib/face/synthetic-faces";

const LIVE = process.env.LIVE_AI === "1" && Boolean(process.env.DEEPSEEK_API_KEY);
const BACKEND_URL = process.env.PASSPORT_SCAN_BACKEND_URL?.replace(/\/+$/, "");
const BACKEND_KEY = process.env.PASSPORT_SCAN_SERVICE_KEY?.trim();

const LINES = [
  "PASSPORT    Type P    Code UTO    Passport No. L898902C3",
  "Surname: ERIKSSON",
  "Given names: ANNA MARIA",
  "Nationality: UTOPIAN    Sex: F",
  "Date of birth: 12 AUG 1974    Place of birth: ZENITH",
  "Date of issue: 16 APR 2007    Date of expiry: 15 APR 2032",
];
const MRZ = [
  "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
  "L898902C36UTO7408122F3204153ZE184226B<<<<<16",
];

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function specimenPassportPng(): Promise<Buffer> {
  const text = [...LINES, "", ...MRZ]
    .map((line, index) => `<text x="30" y="${50 + index * 42}" font-family="Consolas, 'Courier New', monospace" font-size="${index >= LINES.length ? 28 : 24}">${escapeXml(line)}</text>`)
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="980" height="420"><rect width="100%" height="100%" fill="#f4f1e8"/>${text}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

function mimeOf(bytes: Buffer): "image/png" | "image/jpeg" {
  return bytes[0] === 0xff ? "image/jpeg" : "image/png";
}

async function read(bytes: Buffer): Promise<PassportOcrProviderResult> {
  return extractPassportOcr({ bytes, filename: "synthetic", mimeType: mimeOf(bytes) });
}

const CHECKED = [
  { field: "passportNumber", expected: HOLDER.passportNumber, warning: "mrz_check_failed_passport_number" },
  { field: "dateOfBirth", expected: HOLDER.dateOfBirth, warning: "mrz_check_failed_date_of_birth" },
  { field: "expiryDate", expected: HOLDER.expiryDate, warning: "mrz_check_failed_expiry_date" },
] as const;

/**
 * The safety rule: a checked field is either right, or the applicant is
 * asked to confirm it. Returns the fields that are wrong without a flag.
 */
function silentlyWrong(result: PassportOcrProviderResult): string[] {
  const nothingVerified = result.warnings.includes("mrz_not_read");
  return CHECKED
    .filter(({ field, expected, warning }) => {
      const value = result.fields[field].value;
      if (value === expected) return false;
      return !(nothingVerified || result.warnings.includes(warning));
    })
    .map(({ field }) => field);
}

function summary(name: string, result: PassportOcrProviderResult): string {
  const values = CHECKED.map(({ field }) => `${field}=${result.fields[field].value ?? "∅"}`).join(" ");
  return `[passport-ocr live] ${name}: readable=${result.isReadable} ${values} warnings=${result.warnings.join(",")}`;
}

describe.runIf(LIVE)("passport OCR live (DeepSeek vision)", () => {
  it("reads the ICAO specimen passport and verifies it against the MRZ", async () => {
    const result = await read(await specimenPassportPng());

    expect(result.provider).toBe("deepseek_vision");
    expect(result.isReadable).toBe(true);
    expect(result.fields.passportNumber.value).toBe("L898902C3");
    expect(result.fields.surname.value).toBe("ERIKSSON");
    expect(result.fields.dateOfBirth.value).toBe("1974-08-12");
    expect(result.fields.expiryDate.value).toBe("2032-04-15");
  }, 90_000);

  it("reads a clean synthetic passport and verifies every checked field", async () => {
    const result = await read(await passportPage());
    console.log(summary("normal", result));

    expect(result.isReadable).toBe(true);
    expect(result.fields.surname.value).toBe(HOLDER.surname);
    expect(result.fields.passportNumber.value).toBe(HOLDER.passportNumber);
    expect(result.fields.dateOfBirth.value).toBe(HOLDER.dateOfBirth);
    expect(result.fields.expiryDate.value).toBe(HOLDER.expiryDate);
    expect(result.warnings).toContain("fields_verified_from_mrz");
  }, 90_000);

  it("asks for confirmation of a field whose printed MRZ check digit is wrong", async () => {
    const result = await read(await passportPage({ wrongPassportCheckDigit: true }));
    console.log(summary("wrong check digit", result));

    expect(result.isReadable).toBe(true);
    expect(result.warnings).toContain("mrz_check_failed_passport_number");
    expect(result.fields.passportNumber.confidence).toBeLessThanOrEqual(0.5);
    expect(silentlyWrong(result)).toEqual([]);
  }, 90_000);

  it.each([
    ["tilted", tilted],
    ["glare", glare],
    ["low resolution", lowResolution],
    ["left part only", leftHalf],
    ["top half only", topHalf],
  ] as const)("never returns a wrong checked field without a flag: %s", async (name, transform) => {
    const result = await read(await transform(await passportPage()));
    console.log(summary(name, result));

    if (result.isReadable) expect(silentlyWrong(result)).toEqual([]);
    else expect(result.warnings).toEqual(["document_unreadable"]);
  }, 120_000);

  it.each([
    ["a shop receipt", receipt],
    ["a landscape photo", noFacePng],
  ] as const)("says clearly that %s is not a passport", async (name, draw) => {
    const result = await read(await draw());
    console.log(summary(name, result));

    expect(result.isReadable).toBe(false);
    expect(result.warnings).toEqual(["not_identity_document"]);
  }, 90_000);
});

interface BackendScan {
  status: number;
  code?: string;
  extracted?: Record<string, unknown>;
}

async function scanOnBackend(bytes: Buffer): Promise<BackendScan> {
  const response = await fetch(`${BACKEND_URL}/api/passport-scan/extract`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-viza-service-key": BACKEND_KEY ?? "" },
    body: JSON.stringify({ imageBase64: bytes.toString("base64"), mediaType: mimeOf(bytes) }),
  });
  const body = (await response.json()) as { code?: string; extracted?: Record<string, unknown> };
  return { status: response.status, code: body.code, extracted: body.extracted };
}

const BACKEND_REVIEW_NAMES: Record<string, string> = {
  passportNumber: "mrz_check_failed_passport_number",
  dob: "mrz_check_failed_date_of_birth",
  expiryDate: "mrz_check_failed_expiry_date",
};

function portalReviewSet(result: PassportOcrProviderResult): string[] {
  return result.warnings.filter((warning) => warning.startsWith("mrz_check_failed_")).sort();
}

function backendReviewSet(extracted: Record<string, unknown>): string[] {
  return ((extracted.needsReview as string[] | undefined) ?? []).map((field) => BACKEND_REVIEW_NAMES[field]).sort();
}

describe.runIf(LIVE && Boolean(BACKEND_URL) && Boolean(BACKEND_KEY))(
  "portal /api/passport-ocr and backend /api/passport-scan/extract agree",
  () => {
    it.each([
      ["normal", () => passportPage()],
      ["tilted", async () => tilted(await passportPage())],
      ["wrong check digit", () => passportPage({ wrongPassportCheckDigit: true })],
    ] as const)("%s", async (name, draw) => {
      const image = await draw();
      const [portal, backend] = await Promise.all([read(image), scanOnBackend(image)]);
      console.log(summary(`${name} (portal)`, portal));
      console.log(`[passport-ocr live] ${name} (backend): status=${backend.status} passportNumber=${String(backend.extracted?.passportNumber)} dob=${String(backend.extracted?.dob)} expiry=${String(backend.extracted?.expiryDate)} needsReview=${JSON.stringify(backend.extracted?.needsReview)}`);

      expect(backend.status).toBe(200);
      const extracted = backend.extracted ?? {};
      expect(backendReviewSet(extracted)).toEqual(portalReviewSet(portal));
      expect(extracted.surname).toBe(portal.fields.surname.value);
      expect(extracted.passportNumber).toBe(portal.fields.passportNumber.value);
      expect(extracted.dob).toBe(portal.fields.dateOfBirth.value);
      expect(extracted.expiryDate).toBe(portal.fields.expiryDate.value);
    }, 120_000);

    it("both refuse a receipt as not a passport", async () => {
      const image = await receipt();
      const [portal, backend] = await Promise.all([read(image), scanOnBackend(image)]);

      expect(portal.warnings).toEqual(["not_identity_document"]);
      expect(backend).toMatchObject({ status: 422, code: "not_a_passport" });
    }, 90_000);
  },
);
