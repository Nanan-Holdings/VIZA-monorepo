// @vitest-environment node
/**
 * Live check of the passport consistency comparison against the real
 * agent-backend OCR. Skipped unless LIVE_AI=1 and a running backend are given:
 *   LIVE_AI=1 PASSPORT_SCAN_BACKEND_URL=http://localhost:3012 PASSPORT_SCAN_SERVICE_KEY=... \
 *     npx vitest run lib/passport/ocr-consistency.live.test.ts
 * The passport is drawn with an invented holder; no real document is sent.
 */
import { describe, expect, it } from "vitest";
import { HOLDER, passportPage } from "@/app/api/passport-ocr/synthetic-passports";
import { compareTypedWithOcr, type BackendScanExtraction } from "./ocr-consistency";

const BACKEND_URL = process.env.PASSPORT_SCAN_BACKEND_URL?.replace(/\/+$/, "");
const BACKEND_KEY = process.env.PASSPORT_SCAN_SERVICE_KEY?.trim();
const LIVE = process.env.LIVE_AI === "1" && Boolean(BACKEND_URL) && Boolean(BACKEND_KEY);

async function scan(): Promise<BackendScanExtraction> {
  const image = await passportPage();
  const response = await fetch(`${BACKEND_URL}/api/passport-scan/extract`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-viza-service-key": BACKEND_KEY ?? "" },
    body: JSON.stringify({ imageBase64: image.toString("base64"), mediaType: "image/png" }),
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { extracted: BackendScanExtraction }).extracted;
}

const TYPED = {
  surname: "Testerwald",
  given_names: "Maya Lin",
  date_of_birth: HOLDER.dateOfBirth,
  passport_number: HOLDER.passportNumber,
  passport_expiry_date: HOLDER.expiryDate,
};

describe.runIf(LIVE)("passport consistency check live (agent-backend OCR)", () => {
  it("reports no mismatch when the answers match the passport, and finds a wrong one", async () => {
    const extracted = await scan();

    const matching = compareTypedWithOcr("live", TYPED, extracted);
    expect(matching.mismatchCount).toBe(0);
    expect(Object.values(matching.fields).map((entry) => entry.status)).toEqual(Array(5).fill("match"));
    expect(matching.fields.passport_number.source).toBe("mrz");

    const wrong = compareTypedWithOcr("live", { ...TYPED, passport_number: "X47Q20951", date_of_birth: "1991-07-03" }, extracted);
    expect(wrong.mismatchCount).toBe(2);
    expect(wrong.fields.passport_number.status).toBe("mismatch");
    expect(wrong.fields.date_of_birth.status).toBe("mismatch");
  }, 90_000);
});
