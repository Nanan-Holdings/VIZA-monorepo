// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  compareFaces,
  decideFaceMatch,
  decideFromScore,
  faceMatchProviderName,
  FaceMatchTimeoutError,
} from "./match";

const PASSPORT = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
const PORTRAIT = Buffer.from([0xff, 0xd8, 0xff, 5, 6, 7]);

function chatReply(payload: unknown, status = 200) {
  return Response.json({ choices: [{ message: { content: JSON.stringify(payload) } }] }, { status });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("face match provider choice", () => {
  it("uses DeepSeek when chosen", () => {
    vi.stubEnv("FACE_MATCH_PROVIDER", "deepseek_vision");
    expect(faceMatchProviderName()).toBe("deepseek_vision");
  });

  it("keeps the mock as the default, even with a DeepSeek key", () => {
    vi.stubEnv("FACE_MATCH_PROVIDER", "");
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test");
    expect(faceMatchProviderName()).toBe("mock");
  });

  it("switches back to the mock on request", () => {
    vi.stubEnv("FACE_MATCH_PROVIDER", "mock");
    expect(faceMatchProviderName()).toBe("mock");
  });
});

describe("DeepSeek face match", () => {
  it("sends both images with the schema and reads the probability", async () => {
    vi.stubEnv("FACE_MATCH_PROVIDER", "deepseek_vision");
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(chatReply({
      face_detected_in_passport: true,
      face_detected_in_portrait: true,
      portrait_face_count: 1,
      same_person_probability: 0.91,
      reason: "same features",
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await compareFaces(PASSPORT, PORTRAIT);

    expect(result).toMatchObject({ provider: "deepseek_vision", score: 0.91, concerns: [] });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.deepseek.com/chat/completions");
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: unknown }> };
    expect(String(body.messages[0].content)).toContain("portrait_face_count");
    const userParts = body.messages[1].content as Array<{ type: string; image_url?: { url: string } }>;
    expect(userParts.filter((part) => part.type === "image_url").map((part) => part.image_url?.url.slice(0, 15)))
      .toEqual(["data:image/png;", "data:image/jpeg"]);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("scores 0 and names the concern when a photo has no face", async () => {
    vi.stubEnv("FACE_MATCH_PROVIDER", "deepseek_vision");
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(chatReply({
      face_detected_in_passport: true,
      face_detected_in_portrait: false,
      portrait_face_count: 0,
      same_person_probability: 0.6,
      reason: "landscape",
    })));

    await expect(compareFaces(PASSPORT, PORTRAIT)).resolves.toMatchObject({ score: 0, concerns: ["no_face_in_portrait"] });
  });

  it("flags a portrait with more than one face", async () => {
    vi.stubEnv("FACE_MATCH_PROVIDER", "deepseek_vision");
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(chatReply({
      face_detected_in_passport: true,
      face_detected_in_portrait: true,
      portrait_face_count: 2,
      same_person_probability: 0.95,
      reason: "left face matches",
    })));

    await expect(compareFaces(PASSPORT, PORTRAIT)).resolves.toMatchObject({
      score: 0.95,
      concerns: ["multiple_faces_in_portrait"],
    });
  });

  it("gives up after FACE_MATCH_TIMEOUT_MS and aborts the request", async () => {
    vi.stubEnv("FACE_MATCH_PROVIDER", "deepseek_vision");
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test");
    vi.stubEnv("FACE_MATCH_TIMEOUT_MS", "50");
    let seenSignal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn<typeof fetch>((_url, init) => {
      seenSignal = init?.signal ?? undefined;
      return new Promise<Response>(() => undefined);
    }));

    await expect(compareFaces(PASSPORT, PORTRAIT)).rejects.toBeInstanceOf(FaceMatchTimeoutError);
    expect(seenSignal?.aborted).toBe(true);
  });

  it("reports an HTTP failure as an error, not as a score", async () => {
    vi.stubEnv("FACE_MATCH_PROVIDER", "deepseek_vision");
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: {} }, { status: 402 })));

    await expect(compareFaces(PASSPORT, PORTRAIT)).rejects.toThrow("HTTP 402");
  });
});

describe("face match decision", () => {
  it("never rejects: a low score or a concern asks for staff review", () => {
    expect(decideFromScore(0.05)).toBe("staff_review");
    expect(decideFromScore(0.9)).toBe("auto_approve");
    expect(decideFaceMatch({ score: 0.97, concerns: ["multiple_faces_in_portrait"] })).toBe("staff_review");
    expect(decideFaceMatch({ score: 0.97, concerns: [] })).toBe("auto_approve");
  });
});
