// @vitest-environment node
/**
 * Live check of passport OCR against DeepSeek vision. Skipped unless LIVE_AI=1
 * and DEEPSEEK_API_KEY are set:
 *   LIVE_AI=1 DEEPSEEK_API_KEY=... npx vitest run app/api/passport-ocr/provider.live.test.ts
 * The image is drawn here from the ICAO 9303 specimen passport, which is
 * published sample data (expiry moved to 2032, check digits recomputed),
 * so no real person's document is ever sent.
 */
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { extractPassportOcr } from "./provider";

const LIVE = process.env.LIVE_AI === "1" && Boolean(process.env.DEEPSEEK_API_KEY);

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

describe.runIf(LIVE)("passport OCR live (DeepSeek vision)", () => {
  it("reads the specimen passport and verifies it against the MRZ", async () => {
    const result = await extractPassportOcr({
      bytes: await specimenPassportPng(),
      filename: "specimen.png",
      mimeType: "image/png",
    });

    expect(result.provider).toBe("deepseek_vision");
    expect(result.isReadable).toBe(true);
    expect(result.fields.passportNumber.value).toBe("L898902C3");
    expect(result.fields.surname.value).toBe("ERIKSSON");
    expect(result.fields.dateOfBirth.value).toBe("1974-08-12");
    expect(result.fields.expiryDate.value).toBe("2032-04-15");
  }, 90_000);
});
