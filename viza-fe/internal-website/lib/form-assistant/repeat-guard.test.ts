import { describe, expect, it } from "vitest";
import {
  applyRepeatGuard,
  fingerprintAnswers,
  readRepeatGuardState,
  type RepeatBlocker,
} from "./repeat-guard";

const fieldBlocker: RepeatBlocker = {
  kind: "field",
  key: "passport_number",
  label: "Passport number",
  section: "Passport",
};

describe("applyRepeatGuard", () => {
  it("sends the prompt unchanged the first time", () => {
    const result = applyRepeatGuard({
      previous: null,
      prompt: "What is your passport number?",
      answersFingerprint: "a",
      blocker: fieldBlocker,
      locale: "en",
    });
    expect(result.repeated).toBe(false);
    expect(result.message).toBe("What is your passport number?");
    expect(result.state).toMatchObject({ blockerKey: "field:passport_number", counts: {} });
  });

  it("explains the blocker once, then sends a short reminder, while answers stay the same", () => {
    const prompt = "What is your passport number?";
    const first = applyRepeatGuard({ previous: null, prompt, answersFingerprint: "a", blocker: fieldBlocker, locale: "en" });
    const second = applyRepeatGuard({ previous: first.state, prompt, answersFingerprint: "a", blocker: fieldBlocker, locale: "en" });
    expect(second.repeated).toBe(true);
    expect(second.message).toContain("stuck on “Passport number”");
    expect(second.message).toContain("form below (in the “Passport” section)");
    expect(second.state.counts).toEqual({ "field:passport_number": 1 });
    // The stored prompt stays the unguarded question, so the guard holds.
    expect(second.state.lastPrompt).toBe(prompt);

    const third = applyRepeatGuard({ previous: second.state, prompt, answersFingerprint: "a", blocker: fieldBlocker, locale: "en" });
    expect(third.message).toContain("Still waiting on “Passport number”");
    expect(third.state.counts).toEqual({ "field:passport_number": 2 });
  });

  it("resets when the answers changed", () => {
    const prompt = "What is your passport number?";
    const first = applyRepeatGuard({ previous: null, prompt, answersFingerprint: "a", blocker: fieldBlocker, locale: "en" });
    const repeated = applyRepeatGuard({ previous: first.state, prompt, answersFingerprint: "a", blocker: fieldBlocker, locale: "en" });
    const changed = applyRepeatGuard({ previous: repeated.state, prompt, answersFingerprint: "b", blocker: fieldBlocker, locale: "en" });
    expect(changed.repeated).toBe(false);
    expect(changed.message).toBe(prompt);
    expect(changed.state.counts).toEqual({});
  });

  it("does not guard replies with nothing blocking", () => {
    const first = applyRepeatGuard({ previous: null, prompt: "Done.", answersFingerprint: "a", blocker: { kind: "none" }, locale: "en" });
    const second = applyRepeatGuard({ previous: first.state, prompt: "Done.", answersFingerprint: "a", blocker: { kind: "none" }, locale: "en" });
    expect(second.repeated).toBe(false);
    expect(second.message).toBe("Done.");
  });

  it("points to the document upload box in Chinese", () => {
    const blocker: RepeatBlocker = { kind: "documents", labels: ["护照"] };
    const prompt = "仍需上传 1 项必需材料：护照。";
    const first = applyRepeatGuard({ previous: null, prompt, answersFingerprint: "a", blocker, locale: "zh-CN" });
    const second = applyRepeatGuard({ previous: first.state, prompt, answersFingerprint: "a", blocker, locale: "zh-CN" });
    expect(second.message).toContain("材料上传框");
    expect(second.message).toContain("护照");
  });

  it("guards a repeated correction retry", () => {
    const blocker: RepeatBlocker = { kind: "correction", key: "accommodation_name", label: "Hotel" };
    const prompt = "I understand that you want to change “Hotel”…";
    const first = applyRepeatGuard({ previous: null, prompt, answersFingerprint: "a", blocker, locale: "en" });
    const second = applyRepeatGuard({ previous: first.state, prompt, answersFingerprint: "a", blocker, locale: "en" });
    expect(second.message).toContain("change “Hotel” directly in the form below");
  });
});

describe("readRepeatGuardState", () => {
  it("ignores missing or malformed state", () => {
    expect(readRepeatGuardState(null)).toBeNull();
    expect(readRepeatGuardState({ repeatGuard: "x" })).toBeNull();
    expect(readRepeatGuardState({ repeatGuard: { lastPrompt: 1 } })).toBeNull();
  });

  it("keeps only positive numeric counts", () => {
    expect(readRepeatGuardState({
      repeatGuard: {
        lastPrompt: "q",
        answersFingerprint: "a",
        blockerKey: "documents",
        counts: { documents: 2, bad: "x", zero: 0 },
      },
    })).toEqual({ lastPrompt: "q", answersFingerprint: "a", blockerKey: "documents", counts: { documents: 2 } });
  });
});

describe("fingerprintAnswers", () => {
  it("ignores order and blank values", () => {
    expect(fingerprintAnswers({ a: "1", b: "2", c: " " })).toBe(fingerprintAnswers({ b: "2", a: "1" }));
    expect(fingerprintAnswers({ a: "1" })).not.toBe(fingerprintAnswers({ a: "2" }));
  });
});
