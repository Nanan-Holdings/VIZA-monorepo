import { describe, expect, it } from "vitest";
import {
  clearExampleAnswers,
  isExampleAnswerValue,
  omitExampleAnswers,
} from "./example-answers";

describe("isExampleAnswerValue", () => {
  it.each([
    "+62 812 3456 7890",
    "+63 917 123 4567",
    "+44 20 7946 0958",
    "020 7946 0123",
    "123456789",
    "E12345678",
    "name@example.com",
    "HR@Example.org",
    "email@mail.example.net",
    "  name@example.com  ",
  ])("treats the form sample %s as an example", (value) => {
    expect(isExampleAnswerValue(value)).toBe(true);
  });

  it.each([
    "Zhang",
    "New York",
    "Software Engineer",
    "3 years",
    "+86 138 0013 8000",
    "+65 9123 4568",
    "6123 4567",
    "61234567",
    "EM7429107",
    "e1484122@u.nus.edu",
    "qa.applicant@viza.test",
    "someone@example.cn",
    "2026-12-01",
    "200000",
    "Day 1: Paris. Day 2: Lyon. Day 3: Nice. Day 4: Nice. Day 5: Lyon. Day 6: Paris. Day 7: fly home",
    "Room 1234567, Tower B, 88 Nanjing West Road, Shanghai",
    "",
  ])("keeps the real answer %s", (value) => {
    expect(isExampleAnswerValue(value)).toBe(false);
  });

  it("ignores non-string values", () => {
    expect(isExampleAnswerValue(null)).toBe(false);
    expect(isExampleAnswerValue(1234567)).toBe(false);
  });
});

describe("clearExampleAnswers", () => {
  it("blanks samples, keeps real answers and metadata, and does not mutate", () => {
    const answers = {
      phone_number: "+62 812 3456 7890",
      email_address: "name@example.com",
      surname: "Zhang",
      __meta: "123456789",
    };
    expect(clearExampleAnswers(answers)).toEqual({
      ...answers,
      phone_number: "",
      email_address: "",
    });
    expect(answers.phone_number).toBe("+62 812 3456 7890");
  });

  it("returns the same object when nothing matches", () => {
    const answers = { surname: "Zhang" };
    expect(clearExampleAnswers(answers)).toBe(answers);
  });
});

describe("omitExampleAnswers", () => {
  it("drops sample values", () => {
    expect(
      omitExampleAnswers({ phone: "+62 812 3456 7890", city: "Shanghai" }),
    ).toEqual({ city: "Shanghai" });
  });
});
