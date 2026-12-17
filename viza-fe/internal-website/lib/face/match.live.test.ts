// @vitest-environment node
/**
 * Live check of face match on DeepSeek vision. Skipped unless LIVE_AI=1 and
 * DEEPSEEK_API_KEY are set; the provider is chosen here, whatever the default:
 *   LIVE_AI=1 DEEPSEEK_API_KEY=... npx vitest run lib/face/match.live.test.ts
 *
 * Every face is drawn by ./synthetic-faces from a few numbers; no real
 * person's photo is used. Drawn faces are much easier than photos, so this
 * proves the wiring, the prompt and the no-face / several-faces handling,
 * not accuracy on real applicants. Known limit (not asserted here): a drawn
 * near-twin that differs only in eye spacing and nose length still scored
 * 0.90 in two of three runs (docs/ai-features-review.md §16).
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { compareFaces, decideFaceMatch, DEFAULT_FACE_MATCH_THRESHOLD, type FaceMatchResult } from "./match";
import {
  PERSON_A,
  PERSON_B,
  PERSON_C,
  groupPhotoPng,
  noFacePng,
  passportPagePng,
  portraitPng,
  type SyntheticPerson,
  type SyntheticPose,
} from "./synthetic-faces";

const LIVE = process.env.LIVE_AI === "1" && Boolean(process.env.DEEPSEEK_API_KEY);

const PEOPLE: Array<[string, SyntheticPerson]> = [["A", PERSON_A], ["B", PERSON_B], ["C", PERSON_C]];
/** A second photo of the same person: moved, larger, tilted, new background, wider smile. */
const OTHER_PHOTO: SyntheticPose = { dx: 18, dy: -12, scale: 1.12, rotate: 5, background: "#dfe8d8", smile: 24 };

function line(name: string, result: FaceMatchResult): string {
  return `[face-match live] ${name}: score=${result.score.toFixed(2)} concerns=${(result.concerns ?? []).join(",") || "-"} decision=${decideFaceMatch(result)}`;
}

describe.runIf(LIVE)("face match live (DeepSeek vision)", () => {
  beforeAll(() => {
    vi.stubEnv("FACE_MATCH_PROVIDER", "deepseek_vision");
  });

  it("passes the same drawn person and sends every different pair to staff review", async () => {
    const pairs = PEOPLE.flatMap(([passportName, passportPerson]) =>
      PEOPLE.map(([portraitName, portraitPerson]) => ({ passportName, passportPerson, portraitName, portraitPerson })));
    const results = await Promise.all(pairs.map(async (pair) => ({
      ...pair,
      result: await compareFaces(await passportPagePng(pair.passportPerson), await portraitPng(pair.portraitPerson, OTHER_PHOTO)),
    })));

    for (const { passportName, portraitName, result } of results) {
      console.log(line(`passport ${passportName} vs portrait ${portraitName}`, result));
      expect(result.provider).toBe("deepseek_vision");
      expect(result.concerns).toEqual([]);
      if (passportName === portraitName) {
        expect(result.score).toBeGreaterThanOrEqual(DEFAULT_FACE_MATCH_THRESHOLD);
        expect(decideFaceMatch(result)).toBe("auto_approve");
      } else {
        expect(result.score).toBeLessThan(0.5);
        expect(decideFaceMatch(result)).toBe("staff_review");
      }
    }
  }, 180_000);

  it("names a portrait with no face and asks for review", async () => {
    const result = await compareFaces(await passportPagePng(PERSON_A), await noFacePng());
    console.log(line("no face", result));

    expect(result.score).toBe(0);
    expect(result.concerns).toContain("no_face_in_portrait");
    expect(decideFaceMatch(result)).toBe("staff_review");
  }, 90_000);

  it("names a portrait with two faces and asks for review even if one matches", async () => {
    const result = await compareFaces(await passportPagePng(PERSON_A), await groupPhotoPng(PERSON_A, PERSON_B));
    console.log(line("two faces", result));

    expect(result.concerns).toContain("multiple_faces_in_portrait");
    expect(decideFaceMatch(result)).toBe("staff_review");
  }, 90_000);
});
