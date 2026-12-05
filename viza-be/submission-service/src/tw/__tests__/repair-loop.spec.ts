import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "@playwright/test";

import {
  runTwRepairLoop,
  type TwOfficialValidationIssue,
  type TwRepairOperation,
} from "../repair-loop";
import {
  TwFieldVerificationError,
  TwFileUploadError,
  TwOfficialValidationError,
  TwUnexpectedPageError,
} from "../errors";
import { twFillByNameStrict } from "../fillers";

let browser: Browser;

before(async () => {
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
});

async function newPage(): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent("<!doctype html><form><input name='captchaToken'><button>確認資料</button></form>");
  return page;
}

function operation(
  fieldKey: string,
  controlName: string,
  run: () => Promise<void>,
  kind: TwRepairOperation["kind"] = "text",
): TwRepairOperation {
  return { fieldKey, controlName, kind, run };
}

describe("Taiwan same-session repair loop (stops for the applicant)", () => {
  it("is ready for the applicant after one valid pass and never submits", async () => {
    const page = await newPage();
    const calls: string[] = [];
    try {
      const result = await runTwRepairLoop({
        page,
        operations: [operation("name_chinese", "traveller.chineseName", async () => { calls.push("name"); })],
        validate: async () => [],
        assertReadyForApplicant: async () => { calls.push("ready-check"); },
      });
      assert.equal(result.status, "ready_for_applicant");
      assert.equal(result.rounds, 1);
      assert.deepEqual(calls, ["name", "ready-check"]);
    } finally {
      await page.close();
    }
  });

  it("does not run the ready check while validation issues remain", async () => {
    const page = await newPage();
    let runs = 0;
    let readyChecks = 0;
    try {
      const result = await runTwRepairLoop({
        page,
        operations: [operation("kin_father_name", "kinships[0].chineseName", async () => { runs += 1; })],
        validate: async () =>
          runs === 1
            ? [{ fieldKey: "kin_father_name", controlName: "kinships[0].chineseName", errorType: "official_required" }]
            : [],
        assertReadyForApplicant: async () => { readyChecks += 1; },
      });
      assert.equal(result.status, "ready_for_applicant");
      assert.equal(result.rounds, 2);
      assert.equal(runs, 2);
      assert.equal(readyChecks, 1);
    } finally {
      await page.close();
    }
  });

  it("ignores the empty final CAPTCHA as a validation issue", async () => {
    const page = await newPage();
    try {
      const result = await runTwRepairLoop({
        page,
        operations: [operation("name_chinese", "traveller.chineseName", async () => undefined)],
        validate: async (): Promise<TwOfficialValidationIssue[]> => [{ errorType: "captcha" }],
        assertReadyForApplicant: async () => undefined,
      });
      assert.equal(result.status, "ready_for_applicant");
      assert.equal(result.rounds, 1);
    } finally {
      await page.close();
    }
  });

  it("fails closed on an official format error", async () => {
    const page = await newPage();
    try {
      await assert.rejects(
        () => runTwRepairLoop({
          page,
          operations: [operation("company_name", "careersInformations[0].unitTitle", async () => undefined)],
          validate: async () => [{
            fieldKey: "company_name",
            controlName: "careersInformations[0].unitTitle",
            errorType: "official_invalid",
          }],
          assertReadyForApplicant: async () => undefined,
        }),
        (error) => error instanceof TwOfficialValidationError && error.validationKeys.includes("company_name"),
      );
    } finally {
      await page.close();
    }
  });

  it("continues after a missing control and repairs it", async () => {
    const page = await newPage();
    let first = true;
    const calls: string[] = [];
    try {
      const result = await runTwRepairLoop({
        page,
        operations: [
          operation("name_chinese", "traveller.chineseName", async () => {
            calls.push("name");
            if (first) {
              first = false;
              throw new TwFieldVerificationError("name_chinese", "text control not found", {
                details: { controlName: "traveller.chineseName", kind: "text" },
              });
            }
          }),
          operation("passport_number", "traveller.passportNo", async () => { calls.push("passport"); }),
        ],
        validate: async () => [],
        assertReadyForApplicant: async () => { calls.push("ready-check"); },
      });
      assert.equal(result.rounds, 2);
      assert.deepEqual(calls, ["name", "passport", "name", "ready-check"]);
    } finally {
      await page.close();
    }
  });

  it("waits through a delayed dependent dropdown by repairing the same select operation", async () => {
    const page = await newPage();
    let ready = false;
    let runs = 0;
    try {
      const result = await runTwRepairLoop({
        page,
        operations: [operation("embassy_office", "overseaOfficeId", async () => {
          runs += 1;
          if (!ready) {
            ready = true;
            throw new TwFieldVerificationError("embassy_office", "select control not available", {
              details: { controlName: "overseaOfficeId", kind: "select" },
            });
          }
        }, "select")],
        validate: async () => [],
        assertReadyForApplicant: async () => undefined,
      });
      assert.equal(result.rounds, 2);
      assert.equal(runs, 2);
    } finally {
      await page.close();
    }
  });

  it("repairs an upload verification failure", async () => {
    const page = await newPage();
    let runs = 0;
    try {
      const result = await runTwRepairLoop({
        page,
        operations: [operation("photo", "documents[0].attachs[0]", async () => {
          runs += 1;
          if (runs === 1) {
            throw new TwFileUploadError("photo", "uploaded file is not present in the official page file input", {
              details: { controlName: "documents[0].attachs[0]", kind: "file" },
            });
          }
        }, "file")],
        validate: async () => [],
        assertReadyForApplicant: async () => undefined,
      });
      assert.equal(result.rounds, 2);
      assert.equal(runs, 2);
    } finally {
      await page.close();
    }
  });

  it("propagates a failed ready check (final CAPTCHA missing or filled)", async () => {
    const page = await newPage();
    try {
      await assert.rejects(
        () => runTwRepairLoop({
          page,
          operations: [operation("name_chinese", "traveller.chineseName", async () => undefined)],
          validate: async () => [],
          assertReadyForApplicant: async () => {
            throw new TwUnexpectedPageError("Taiwan official final CAPTCHA input is not empty");
          },
        }),
        (error) => error instanceof TwUnexpectedPageError && /not empty/.test(error.message),
      );
    } finally {
      await page.close();
    }
  });

  it("fails after three repair rounds that never become ready", async () => {
    const page = await newPage();
    try {
      await assert.rejects(
        () => runTwRepairLoop({
          page,
          operations: [operation("name_chinese", "traveller.chineseName", async () => undefined)],
          validate: async () => [{ fieldKey: "name_chinese", controlName: "traveller.chineseName", errorType: "official_required" }],
          assertReadyForApplicant: async () => undefined,
          maxRounds: 3,
        }),
        (error) => error instanceof TwUnexpectedPageError && /exhausted/.test(error.message),
      );
    } finally {
      await page.close();
    }
  });

  it("treats bad VIZA values and missing local files as integrity fatal", async () => {
    const page = await newPage();
    try {
      await assert.rejects(
        () => runTwRepairLoop({
          page,
          operations: [
            operation("name_chinese", "traveller.chineseName", async () => {
              throw new TwFieldVerificationError("name_chinese", "missing required VIZA value", {
                details: { controlName: "traveller.chineseName", kind: "text" },
              });
            }),
            operation("photo", "documents[0].attachs[0]", async () => {
              throw new TwFileUploadError("photo", "missing required local file", {
                details: { controlName: "documents[0].attachs[0]", kind: "file" },
              });
            }, "file"),
          ],
          validate: async () => [],
          assertReadyForApplicant: async () => undefined,
        }),
        (error) => error instanceof TwUnexpectedPageError && /integrity-fatal/.test(error.message),
      );
    } finally {
      await page.close();
    }
  });

  it("stops at once when a value is longer than the official input allows", async () => {
    const page = await browser.newPage();
    let runs = 0;
    try {
      await page.setContent("<!doctype html><form><input name='traveller.road' maxlength='20'></form>");
      await assert.rejects(
        () => runTwRepairLoop({
          page,
          operations: [
            operation("tw_contact_road", "traveller.road", async () => {
              runs += 1;
              await twFillByNameStrict(page, "tw_contact_road", "traveller.road", "Section 1, Zhongxiao East Road", []);
            }),
          ],
          validate: async () => [],
          assertReadyForApplicant: async () => undefined,
        }),
        (error) =>
          error instanceof TwUnexpectedPageError &&
          /integrity-fatal/.test(error.message) &&
          /tw_contact_road:traveller\.road:exceeds_official_limit/.test(error.message) &&
          !/Zhongxiao/.test(JSON.stringify(error)),
      );
      assert.equal(runs, 1);
      assert.equal(await page.inputValue("input[name='traveller.road']"), "");
    } finally {
      await page.close();
    }
  });
});
