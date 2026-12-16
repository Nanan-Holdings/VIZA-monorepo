/**
 * Passport Scan Routes
 *
 * POST /api/passport-scan/extract
 *
 * Accepts a base64-encoded passport data-page image and returns the
 * structured fields needed to prefill the simplified-form identity step.
 * The OCR runs on DeepSeek vision (chat completions, JSON mode, schema in the
 * prompt) when DEEPSEEK_API_KEY is set, and otherwise on OpenAI vision with
 * strict JSON-schema output. Either way the result is normalised to the
 * `PassportExtraction` schema below.
 *
 * The caller (Next.js API proxy) is expected to have already verified that
 * the user owns the source image — this route does not enforce auth itself.
 */

import { Router } from "express";
import type OpenAI from "openai";
import {
  createOpenAiClient,
  getTextModel,
  jsonSchemaInstruction,
} from "../utils/openai-client.js";
import { Logger } from "../utils/logger.js";
import {
  ProviderCapacityError,
  runWithProviderCapacity,
} from "../utils/provider-capacity.js";
import { createRequestAbortSignal } from "./request-abort.js";

const logger = new Logger({ serviceName: "PassportScanRoutes" });

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_MODEL =
  process.env.OPENAI_PASSPORT_SCAN_MODEL ||
  process.env.OPENAI_VISION_MODEL ||
  process.env.OPENAI_CHAT_MODEL ||
  process.env.OPENAI_MODEL ||
  "gpt-4o-mini";
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

const PASSPORT_EXTRACT_SCHEMA = {
    type: "object",
    additionalProperties: false,
    properties: {
      surname: { type: "string", description: "Family / last name as printed on the passport, uppercase." },
      givenNames: { type: "string", description: "Given / first names as printed on the passport, uppercase." },
      dob: { type: "string", description: "Date of birth, ISO 8601 (YYYY-MM-DD). Empty string if unreadable." },
      sex: { type: "string", enum: ["Male", "Female", ""], description: "Sex; empty if unreadable." },
      nationality: {
        type: "string",
        description: "Nationality as ISO 3166-1 alpha-3 country code (e.g. CHN, USA, GBR). Empty if unreadable.",
      },
      cityOfBirth: { type: "string", description: "City of birth, if printed." },
      countryOfBirth: {
        type: "string",
        description: "Country of birth as ISO 3166-1 alpha-3 country code, if derivable.",
      },
      passportNumber: { type: "string", description: "Passport number exactly as printed." },
      passportType: {
        type: "string",
        enum: ["Regular", "Official", "Diplomatic", "Permit", "Other"],
        description: "Document type. Default 'Regular' for ordinary passports.",
      },
      issuingCountry: {
        type: "string",
        description: "Country that issued the passport, ISO 3166-1 alpha-3.",
      },
      issuanceCity: { type: "string", description: "City of issuance, if printed." },
      issuanceProvince: { type: "string", description: "State / province of issuance, if printed." },
      issueDate: { type: "string", description: "Issue date, ISO 8601 (YYYY-MM-DD)." },
      expiryDate: { type: "string", description: "Expiry date, ISO 8601 (YYYY-MM-DD)." },
      confidence: {
        type: "string",
        enum: ["high", "medium", "low"],
        description:
          "Overall confidence: high if all major fields read cleanly; medium if 1-2 fields are uncertain; low if more than 2 fields are uncertain or the image is unclear.",
      },
      warnings: {
        type: "array",
        items: { type: "string" },
        description:
          "Optional list of issues, e.g. 'expired', 'unreadable_mrz', 'photo_too_blurry', 'not_a_passport'.",
      },
    },
    required: [
      "surname",
      "givenNames",
      "dob",
      "sex",
      "nationality",
      "cityOfBirth",
      "countryOfBirth",
      "passportNumber",
      "passportType",
      "issuingCountry",
      "issuanceCity",
      "issuanceProvince",
      "issueDate",
      "expiryDate",
      "confidence",
      "warnings",
    ],
  };

const PASSPORT_EXTRACT_PROMPT = `You are a passport data-page OCR engine. The user has uploaded a single image that should be the photo / biographic data page of their passport.

Read every visible field — including the MRZ (machine-readable zone) at the bottom — and return the structured payload. Rules:

- Convert nationalities and countries to ISO 3166-1 alpha-3 codes (e.g. "CHN" not "China", "USA" not "United States"). Use the MRZ codes if the printed name is in a foreign script.
- Dates are ISO 8601 (YYYY-MM-DD). If the year prefix is ambiguous (MRZ uses 2-digit years), use the modern century by checking against the issue/expiry pair.
- Names are uppercase, exactly as printed on the data page.
- Sex is "Male" or "Female". If MRZ shows X / unspecified, leave empty.
- Passport type: "Regular" for ordinary passports (default if unclear), "Official", "Diplomatic", "Permit", or "Other".
- Empty string for any field you cannot read confidently — do not guess.
- Set confidence based on how readable the major fields (name, dob, passport number, dates) were.
- Add a warning if the image does not appear to be a passport, is severely blurry, or the document is expired.`;

type ScanProvider = { name: "deepseek_vision" | "openai_vision"; model: string; client: OpenAI };

/** DeepSeek when its key is set, else OpenAI, else null (not configured). */
export function choosePassportScanProvider(): ScanProvider | null {
  const deepseek = getTextModel();
  if (deepseek) {
    return {
      name: "deepseek_vision",
      client: deepseek.client,
      model: process.env.DEEPSEEK_VISION_MODEL?.trim() || deepseek.model,
    };
  }
  if (OPENAI_API_KEY && OPENAI_API_KEY !== "your_openai_api_key_here") {
    return { name: "openai_vision", client: createOpenAiClient(OPENAI_API_KEY), model: OPENAI_MODEL };
  }
  return null;
}

const STRING_FIELDS = [
  "surname", "givenNames", "dob", "sex", "nationality", "cityOfBirth", "countryOfBirth",
  "passportNumber", "passportType", "issuingCountry", "issuanceCity", "issuanceProvince",
  "issueDate", "expiryDate", "confidence",
] as const;

/**
 * JSON mode does not enforce the schema, so fill every field the frontend
 * reads: strings default to "", enums to a safe value, warnings to [].
 */
export function normalizePassportExtraction(raw: unknown): Record<string, unknown> {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  for (const key of STRING_FIELDS) {
    const value = source[key];
    out[key] = typeof value === "string" ? value.trim() : "";
  }
  if (!["Male", "Female", ""].includes(out.sex as string)) out.sex = "";
  if (!["Regular", "Official", "Diplomatic", "Permit", "Other"].includes(out.passportType as string)) {
    out.passportType = "Regular";
  }
  if (!["high", "medium", "low"].includes(out.confidence as string)) out.confidence = "low";
  out.warnings = Array.isArray(source.warnings)
    ? source.warnings.filter((w): w is string => typeof w === "string").slice(0, 10)
    : [];
  return out;
}

async function requestExtraction(
  provider: ScanProvider,
  imageDataUri: string,
  signal: AbortSignal,
): Promise<string> {
  if (provider.name === "deepseek_vision") {
    const completion = await provider.client.chat.completions.create({
      model: provider.model,
      max_tokens: 1024,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: `${PASSPORT_EXTRACT_PROMPT}\n\n${jsonSchemaInstruction(PASSPORT_EXTRACT_SCHEMA)}` },
        {
          role: "user",
          content: [
            { type: "text", text: "Read this passport data page." },
            { type: "image_url", image_url: { url: imageDataUri } },
          ],
        },
      ],
    }, { signal });
    return completion.choices[0]?.message?.content?.trim() ?? "";
  }
  const response = await provider.client.responses.create({
    model: provider.model,
    max_output_tokens: 1024,
    input: [
      {
        role: "user",
        content: [
          { type: "input_text", text: PASSPORT_EXTRACT_PROMPT },
          { type: "input_image", image_url: imageDataUri, detail: "high" },
        ],
      },
    ],
    text: {
      format: {
        type: "json_schema",
        name: "passport_extraction",
        strict: true,
        schema: PASSPORT_EXTRACT_SCHEMA,
      },
    },
  }, { signal });
  return response.output_text.trim();
}

export const passportScanRouter = Router();

passportScanRouter.post("/extract", async (req, res) => {
  try {
    const provider = choosePassportScanProvider();
    if (!provider) {
      logger.error("ocr_key_missing", new Error("Neither DEEPSEEK_API_KEY nor OPENAI_API_KEY is configured"));
      res.status(500).json({ error: true, message: "OCR service not configured" });
      return;
    }

    const { imageBase64, mediaType } = req.body as {
      imageBase64?: string;
      mediaType?: string;
    };

    if (!imageBase64 || typeof imageBase64 !== "string") {
      res.status(400).json({ error: true, message: "imageBase64 (string) required" });
      return;
    }

    const declaredMedia = (mediaType || "image/jpeg").toLowerCase();
    if (!["image/jpeg", "image/png", "image/webp"].includes(declaredMedia)) {
      res.status(400).json({ error: true, message: "mediaType must be jpeg, png, or webp" });
      return;
    }

    if (imageBase64.length > MAX_IMAGE_BYTES) {
      res.status(413).json({ error: true, message: "Image too large; max ~8MB base64" });
      return;
    }

    const requestSignal = createRequestAbortSignal(req, res);

    const start = Date.now();
    const responseText = await runWithProviderCapacity(
      (signal) => requestExtraction(provider, `data:${declaredMedia};base64,${imageBase64}`, signal),
      requestSignal,
    );

    const elapsedMs = Date.now() - start;

    if (!responseText) {
      logger.error("extract_no_structured_output", new Error("OCR provider did not return structured output"), {
        elapsedMs,
        provider: provider.name,
      });
      res
        .status(502)
        .json({ error: true, message: "Extraction returned no structured result" });
      return;
    }

    const extracted = normalizePassportExtraction(JSON.parse(responseText));

    // Never log the passport number or any value derived from it: the number
    // space is small enough that even a plain hash could be reversed.
    logger.info("passport_extracted", {
      elapsedMs,
      provider: provider.name,
      confidence: extracted.confidence,
      warnings: extracted.warnings,
      hasPassportNumber: !!extracted.passportNumber,
      hasName: !!extracted.surname && !!extracted.givenNames,
      hasDates: !!extracted.dob && !!extracted.expiryDate,
    });

    res.json({ error: false, extracted });
  } catch (error) {
    if (error instanceof ProviderCapacityError) {
      res
        .set("Retry-After", "2")
        .status(503)
        .json({ error: true, message: "OCR service is busy; retry shortly" });
      return;
    }
    logger.error(
      "passport_extract_failed",
      new Error("Passport OCR provider request failed"),
      { errorName: error instanceof Error ? error.name : "UnknownError" },
    );
    res
      .set("Retry-After", "2")
      .status(502)
      .json({ error: true, message: "OCR service is temporarily unavailable; retry shortly" });
  }
});

export default passportScanRouter;
