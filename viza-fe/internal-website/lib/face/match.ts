/**
 * Face-match (DOCUP-004) — provider-agnostic facade.
 *
 * Providers, picked via FACE_MATCH_PROVIDER:
 *   - 'deepseek_vision' — DeepSeek vision comparison with JSON output. Opt-in:
 *                         on drawn test faces it misses near-lookalikes, so it
 *                         is not the default until that is decided
 *                         (docs/ai-features-review.md §16)
 *   - 'aws-rekognition' — AWS Rekognition CompareFaces
 *   - 'face-api'        — face-api.js running locally (heavy native dep,
 *                         lazy-loaded only when selected)
 *   - 'openai_vision'   — OpenAI vision comparison with structured JSON
 *   - 'mock'            — deterministic 0.92 score (the default)
 *
 * Returns a normalized score in [0..1] plus any concerns. The result only
 * assists a person: callers never reject on it, they ask for staff review.
 * Every provider call is bounded by FACE_MATCH_TIMEOUT_MS (default 30 s).
 */
import { jsonSchemaInstruction } from "@/lib/ai/deepseek-json";

export type FaceMatchProvider = "aws-rekognition" | "face-api" | "openai_vision" | "deepseek_vision" | "mock";

/** Why a person should look at the two photos, whatever the score. */
export type FaceMatchConcern =
  | "no_face_in_passport"
  | "no_face_in_portrait"
  | "multiple_faces_in_portrait";

export interface FaceMatchResult {
  /** Similarity 0..1 (1 = identical face). */
  score: number;
  provider: FaceMatchProvider;
  concerns?: FaceMatchConcern[];
  /** Provider-side raw payload for forensic logging. */
  raw?: unknown;
}

interface RekognitionShape {
  RekognitionClient: new (cfg: Record<string, unknown>) => {
    send(
      cmd: unknown,
      options?: { abortSignal?: AbortSignal },
    ): Promise<{ FaceMatches?: Array<{ Similarity?: number }> }>;
  };
  CompareFacesCommand: new (input: Record<string, unknown>) => unknown;
}

interface FaceApiShape {
  computeSimilarity(a: Buffer, b: Buffer): Promise<number>;
}

type OpenAIContentPart =
  | { type: "input_text"; text: string }
  | { type: "input_image"; image_url: string; detail: "high" };

interface OpenAIMessageInput {
  role: "system" | "user";
  content: OpenAIContentPart[];
}

interface OpenAIFaceMatchRaw {
  face_detected_in_passport: boolean;
  face_detected_in_portrait: boolean;
  portrait_face_count: number;
  same_person_probability: number;
  reason: string;
}

const OPENAI_FACE_MATCH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "face_detected_in_passport",
    "face_detected_in_portrait",
    "portrait_face_count",
    "same_person_probability",
    "reason",
  ],
  properties: {
    face_detected_in_passport: { type: "boolean" },
    face_detected_in_portrait: { type: "boolean" },
    portrait_face_count: { type: "integer", minimum: 0 },
    same_person_probability: { type: "number", minimum: 0, maximum: 1 },
    reason: { type: "string" },
  },
} as const;

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
const DEFAULT_DEEPSEEK_VISION_MODEL = "deepseek-chat";

export class FaceMatchTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Face match did not answer within ${Math.round(timeoutMs / 1000)} s`);
    this.name = "FaceMatchTimeoutError";
  }
}

function faceMatchTimeoutMs(): number {
  const parsed = Number(process.env.FACE_MATCH_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS;
}

/**
 * Runs one provider call under the deadline. The signal aborts HTTP calls;
 * the race also covers providers that cannot be aborted (local face-api).
 */
async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const timeoutMs = faceMatchTimeoutMs();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new FaceMatchTimeoutError(timeoutMs));
    }, timeoutMs);
  });
  try {
    return await Promise.race([run(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function deepSeekApiKey(): string | null {
  const key = process.env.DEEPSEEK_API_KEY?.trim();
  return key && key !== "your_deepseek_api_key_here" ? key : null;
}

let cachedRek: RekognitionShape | null = null;
let cachedFaceApi: FaceApiShape | null = null;

// Hide the specifier from tsc's module resolver — these are optional
// runtime deps installed only when their provider is selected.
const dynamicRequire: (specifier: string) => Promise<unknown> = (specifier) =>
  new Function("specifier", "return import(specifier)")(specifier) as Promise<unknown>;

async function loadRekognition(): Promise<RekognitionShape> {
  if (cachedRek) return cachedRek;
  cachedRek = (await dynamicRequire("@aws-sdk/client-rekognition")) as RekognitionShape;
  return cachedRek;
}

async function loadFaceApi(): Promise<FaceApiShape> {
  if (cachedFaceApi) return cachedFaceApi;
  cachedFaceApi = (await dynamicRequire("./face-api-runtime")) as FaceApiShape;
  return cachedFaceApi;
}

/** FACE_MATCH_PROVIDER picks the provider; unset or unknown means the mock. */
export function faceMatchProviderName(): FaceMatchProvider {
  const raw = (process.env.FACE_MATCH_PROVIDER?.trim() || "mock").toLowerCase().replace(/-/g, "_");
  if (raw === "aws_rekognition") return "aws-rekognition";
  if (raw === "face_api") return "face-api";
  if (raw === "openai" || raw === "openai_vision") return "openai_vision";
  if (raw === "deepseek" || raw === "deepseek_vision") return "deepseek_vision";
  return "mock";
}

function detectImageMime(bytes: Buffer): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  return "image/jpeg";
}

function buildImagePart(bytes: Buffer): OpenAIContentPart {
  return {
    type: "input_image",
    image_url: `data:${detectImageMime(bytes)};base64,${bytes.toString("base64")}`,
    detail: "high",
  };
}

function extractOutputText(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as { output_text?: unknown; output?: unknown };
  if (typeof record.output_text === "string") return record.output_text;
  if (!Array.isArray(record.output)) return null;
  for (const item of record.output) {
    if (typeof item !== "object" || item === null) continue;
    const content = (item as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (typeof part === "object" && part !== null && typeof (part as { text?: unknown }).text === "string") {
        return (part as { text: string }).text;
      }
    }
  }
  return null;
}

function parseOpenAIFaceMatchRaw(text: string): OpenAIFaceMatchRaw {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("OpenAI face match returned a non-object response");
  }
  const record = parsed as Partial<OpenAIFaceMatchRaw>;
  const faceDetectedInPortrait = record.face_detected_in_portrait === true;
  return {
    face_detected_in_passport: record.face_detected_in_passport === true,
    face_detected_in_portrait: faceDetectedInPortrait,
    portrait_face_count:
      typeof record.portrait_face_count === "number" && Number.isFinite(record.portrait_face_count)
        ? Math.max(0, Math.round(record.portrait_face_count))
        : faceDetectedInPortrait ? 1 : 0,
    same_person_probability:
      typeof record.same_person_probability === "number" && Number.isFinite(record.same_person_probability)
        ? Math.max(0, Math.min(1, record.same_person_probability))
        : 0,
    reason: typeof record.reason === "string" ? record.reason : "No reason returned",
  };
}

function buildOpenAIFaceMatchInput(passportImg: Buffer, applicantImg: Buffer): OpenAIMessageInput[] {
  return [
    {
      role: "system",
      content: [
        {
          type: "input_text",
          text:
            "You compare a face visible on a passport data page with a portrait photo for a Vietnam e-Visa upload gate. " +
            "Your answer only helps a staff member decide; it never rejects anyone on its own. " +
            "Return JSON only. If either image does not contain a visible human face, mark that face_detected flag false and use probability 0. " +
            "Count every human face in the portrait photo in portrait_face_count; a portrait for a visa must show exactly one. " +
            "Judge by stable facial features (face shape, eyes, nose, mouth, ears, marks), not by clothing, hairstyle, background, lighting, expression or image quality. " +
            "Glasses, hair and skin tone are shared by many people and are not evidence of identity. Before scoring, compare proportions one by one: eye spacing relative to face width, face width to height, nose length, mouth width, and any marks; check each mark is really visible in both images. A clear difference in any proportion means a different person, so keep the probability low. " +
            "Do not identify the person; only estimate whether the two visible faces appear to be the same applicant.",
        },
      ],
    },
    {
      role: "user",
      content: [
        {
          type: "input_text",
          text:
            "Image 1 is the passport data page. Image 2 is the portrait photo. " +
            "Return same_person_probability from 0 to 1, both face detection flags and portrait_face_count.",
        },
        buildImagePart(passportImg),
        buildImagePart(applicantImg),
      ],
    },
  ];
}

function concernsFrom(raw: OpenAIFaceMatchRaw): FaceMatchConcern[] {
  const concerns: FaceMatchConcern[] = [];
  if (!raw.face_detected_in_passport) concerns.push("no_face_in_passport");
  if (!raw.face_detected_in_portrait) concerns.push("no_face_in_portrait");
  else if (raw.portrait_face_count > 1) concerns.push("multiple_faces_in_portrait");
  return concerns;
}

function resultFromRaw(raw: OpenAIFaceMatchRaw, provider: FaceMatchProvider): FaceMatchResult {
  const score =
    raw.face_detected_in_passport && raw.face_detected_in_portrait
      ? raw.same_person_probability
      : 0;
  return { score, provider, concerns: concernsFrom(raw), raw };
}

async function compareFacesWithDeepSeek(
  passportImg: Buffer,
  applicantImg: Buffer,
  signal: AbortSignal,
): Promise<FaceMatchResult> {
  const apiKey = deepSeekApiKey();
  if (!apiKey) throw new Error("DeepSeek face match is not configured");

  const baseUrl = (process.env.DEEPSEEK_BASE_URL?.trim() || DEFAULT_DEEPSEEK_BASE_URL).replace(/\/+$/, "");
  const model =
    process.env.FACE_MATCH_DEEPSEEK_MODEL?.trim() ||
    process.env.DEEPSEEK_VISION_MODEL?.trim() ||
    DEFAULT_DEEPSEEK_VISION_MODEL;
  // The same prompt as OpenAI, as chat messages; DeepSeek has no strict
  // schema mode, so the schema goes into the system message.
  const messages = buildOpenAIFaceMatchInput(passportImg, applicantImg).map((message) => {
    if (message.role === "system") {
      const text = message.content.map((part) => (part.type === "input_text" ? part.text : "")).join("\n");
      return { role: "system" as const, content: `${text}\n\n${jsonSchemaInstruction(OPENAI_FACE_MATCH_SCHEMA)}` };
    }
    return {
      role: "user" as const,
      content: message.content.map((part) =>
        part.type === "input_text"
          ? { type: "text" as const, text: part.text }
          : { type: "image_url" as const, image_url: { url: part.image_url } },
      ),
    };
  });

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      max_tokens: 500,
      temperature: 0,
      response_format: { type: "json_object" },
      messages,
    }),
    signal,
  });
  if (!response.ok) {
    throw new Error(`DeepSeek face match failed with HTTP ${response.status}`);
  }
  const body: unknown = await response.json();
  const choices = typeof body === "object" && body !== null ? (body as { choices?: unknown }).choices : null;
  const first: unknown = Array.isArray(choices) ? choices[0] : null;
  const content =
    typeof first === "object" && first !== null
      ? (first as { message?: { content?: unknown } }).message?.content
      : null;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("DeepSeek face match returned no output text");
  }
  return resultFromRaw(parseOpenAIFaceMatchRaw(content), "deepseek_vision");
}

async function compareFacesWithOpenAI(
  passportImg: Buffer,
  applicantImg: Buffer,
  signal: AbortSignal,
): Promise<FaceMatchResult> {
  const apiKey = process.env.FACE_MATCH_OPENAI_API_KEY ?? process.env.OPENAI_API_KEY;
  if (!apiKey || apiKey === "your_openai_api_key_here") {
    throw new Error("OpenAI face match is not configured");
  }

  const model = process.env.FACE_MATCH_OPENAI_MODEL?.trim() || "gpt-4.1-mini";
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      input: buildOpenAIFaceMatchInput(passportImg, applicantImg),
      max_output_tokens: 500,
      text: {
        format: {
          type: "json_schema",
          name: "face_match_result",
          strict: true,
          schema: OPENAI_FACE_MATCH_SCHEMA,
        },
      },
    }),
    signal,
  });

  if (!response.ok) {
    throw new Error(`OpenAI face match failed with HTTP ${response.status}`);
  }

  const responseBody: unknown = await response.json();
  const outputText = extractOutputText(responseBody);
  if (!outputText) throw new Error("OpenAI face match returned no output text");

  return resultFromRaw(parseOpenAIFaceMatchRaw(outputText), "openai_vision");
}

export async function compareFaces(
  passportImg: Buffer,
  applicantImg: Buffer,
): Promise<FaceMatchResult> {
  const provider = faceMatchProviderName();
  if (provider === "mock") {
    return { score: 0.92, provider, concerns: [], raw: { reason: "mock provider — deterministic" } };
  }
  return withTimeout(async (signal) => {
    if (provider === "deepseek_vision") {
      return compareFacesWithDeepSeek(passportImg, applicantImg, signal);
    }
    if (provider === "openai_vision") {
      return compareFacesWithOpenAI(passportImg, applicantImg, signal);
    }
    if (provider === "aws-rekognition") {
      const rek = await loadRekognition();
      const client = new rek.RekognitionClient({
        region: process.env.AWS_REGION || "us-east-1",
      });
      const cmd = new rek.CompareFacesCommand({
        SimilarityThreshold: 0,
        SourceImage: { Bytes: passportImg },
        TargetImage: { Bytes: applicantImg },
      });
      const out = await client.send(cmd, { abortSignal: signal });
      const top = out.FaceMatches?.[0]?.Similarity ?? 0;
      return { score: Math.max(0, Math.min(1, top / 100)), provider, raw: out };
    }
    const faceApi = await loadFaceApi();
    const sim = await faceApi.computeSimilarity(passportImg, applicantImg);
    return { score: Math.max(0, Math.min(1, sim)), provider };
  });
}

export const DEFAULT_FACE_MATCH_THRESHOLD = 0.85;

/**
 * The result never rejects on its own: below the threshold, or with any
 * concern (no face, several faces), a staff member looks at the photos.
 */
export type FaceMatchDecision = "auto_approve" | "staff_review";

export function decideFromScore(score: number, threshold: number = DEFAULT_FACE_MATCH_THRESHOLD): FaceMatchDecision {
  return score >= threshold ? "auto_approve" : "staff_review";
}

export function decideFaceMatch(
  result: Pick<FaceMatchResult, "score" | "concerns">,
  threshold: number = DEFAULT_FACE_MATCH_THRESHOLD,
): FaceMatchDecision {
  if ((result.concerns ?? []).length > 0) return "staff_review";
  return decideFromScore(result.score, threshold);
}
