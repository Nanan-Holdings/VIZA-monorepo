import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type Page } from "@playwright/test";
import type { SgacPortalPayload } from "../normalize";
import {
  carrierCodeOption,
  containingOption,
  digitsOnly,
  exactOption,
  fillSgacFormToReview,
  SgacFormFieldError,
  splitPortalDate,
} from "../portal-form";

const FIXTURE_URL = pathToFileURL(path.join(__dirname, "fixtures", "ica-sgac-form.html")).href;

function payload(overrides: Partial<SgacPortalPayload> = {}): SgacPortalPayload {
  return {
    applicationId: "00000000-0000-4000-8000-000000000001",
    fullName: "TEST VIZA",
    passportNumber: "TEST0001",
    passportExpiryDate: "01/01/2030",
    sex: "M",
    dateOfBirth: "01/01/1990",
    nationalityLabel: "CHINESE",
    placeOfBirthLabel: "CHINA",
    residenceCityQuery: "CHINA, BEIJING, BEIJING",
    email: "test@example.com",
    phoneCountryCode: "+86",
    phoneNumber: "138 0000 0000",
    hasUsedDifferentName: false,
    hasHealthSymptoms: false,
    hasYellowFeverTravelHistory: false,
    arrivalDate: "06/12/2026",
    departureDate: "10/12/2026",
    lastCityQuery: "CHINA, BEIJING, BEIJING",
    nextCityQuery: "CHINA, SHANGHAI, SHANGHAI",
    purposeOfTravelLabel: "HOLIDAY/SIGHTSEEING/LEISURE",
    purposeOfTravelRaw: "holiday",
    transport: { mode: "air", airTransportType: "commercial", carrierCodeQuery: "SQ", flightNo: "223", transportNumber: "SQ223" },
    accommodation: { type: "hotel", hotelNameQuery: "Marina Bay Sands" },
    ...overrides,
  };
}

describe("SGAC option and date helpers", () => {
  test("exactOption ignores case and spacing but never picks a near miss", () => {
    assert.equal(exactOption("chinese")(["CHINESE TAIPEI", " CHINESE "]), 1);
    assert.equal(exactOption("86")(["886", "86"]), 1);
    assert.equal(exactOption("CHINA")(["CHINA, BEIJING, BEIJING"]), -1);
  });

  test("carrierCodeOption matches the bracketed airline code", () => {
    assert.equal(carrierCodeOption("tr")(["SINGAPORE AIRLINES (SQ)", "SCOOT (TR)"]), 1);
    assert.equal(carrierCodeOption("SQ")(["AIR CHINA (CA)"]), -1);
  });

  test("containingOption prefers an exact name, then a containing one", () => {
    assert.equal(containingOption("marina bay sands")(["CONRAD SINGAPORE MARINA BAY", "MARINA BAY SANDS"]), 1);
    assert.equal(containingOption("conrad")(["RAFFLES HOTEL", "CONRAD SINGAPORE MARINA BAY"]), 1);
    assert.equal(containingOption("hilton")(["RAFFLES HOTEL"]), -1);
  });

  test("splitPortalDate and digitsOnly", () => {
    assert.deepEqual(splitPortalDate("06/12/2026"), ["06", "12", "2026"]);
    assert.equal(splitPortalDate("2026-12-06"), null);
    assert.equal(digitsOnly("+86 138-0000"), "861380000");
  });
});

describe("SGAC never submits for the applicant", () => {
  const read = (file: string): string => readFileSync(path.join(__dirname, "..", file), "utf8");

  test("runner and form filler have no CAPTCHA solving, declaration ticking or Submit click", () => {
    for (const file of ["runner.ts", "portal-form.ts"]) {
      const source = read(file);
      assert.doesNotMatch(source, /from "\.\.\/captcha"/, `${file} must not import the CAPTCHA solver`);
      assert.doesNotMatch(source, /solveImageCaptcha|solveSecurityVerification|checkReviewDeclaration/, file);
      assert.doesNotMatch(source, /name:\s*\/\^?Submit/i, `${file} must not click ICA's Submit button`);
      assert.doesNotMatch(source, /declaration\w*\.(?:check|click|setChecked)\(/i, `${file} must not tick the declaration`);
      assert.doesNotMatch(source, /hdc_Submission_Declaration"\)\.(?:check|click)/, `${file} must not tick the declaration`);
    }
  });

  test("the run result type can only say it stopped before submit", () => {
    const source = read("runner.ts");
    assert.match(source, /submitted: false;/);
    assert.match(source, /status: "stopped_before_submit";/);
  });
});

// Browser tests run where Playwright's Chromium is installed (CI/cloud); they skip elsewhere.
const browserAvailable = (() => {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();

describe("SGAC form filler against the redesigned-form fixture", { skip: !browserAvailable && "Playwright Chromium not installed" }, () => {
  let browser: Browser;
  before(async () => {
    browser = await chromium.launch({ headless: true });
  });
  after(async () => {
    await browser?.close();
  });

  async function run(p: SgacPortalPayload): Promise<{ page: Page; state: Record<string, unknown> }> {
    const page = await browser.newPage();
    await fillSgacFormToReview(page, p, { url: FIXTURE_URL, timeoutMs: 15_000 });
    const state = await page.evaluate(() => (window as unknown as { __sgac: Record<string, unknown> }).__sgac);
    return { page, state };
  }

  test("air (commercial) + hotel reaches Review with the applicant's answers and leaves submit to them", async () => {
    const { page, state } = await run(payload());
    const answers = state.answers as Record<string, string>;
    assert.equal(state.step, 3);
    assert.equal(state.submitted, false, "Submit must never be clicked");
    assert.equal(state.declarationTicked, false, "the declaration is the applicant's to tick");
    assert.equal(await page.locator("[data-declaration]").isChecked(), false);
    assert.deepEqual(
      {
        arrival: answers.arrival, fullName: answers.fullName, passportNumber: answers.passportNumber,
        expiry: answers.dateOfPassportExpiry, sex: answers.sex, dob: answers.dateOfBirth,
        nationality: answers.nationality, birth: answers.placeOfBirth, residence: answers.placeOfResidence,
        email: answers.emailAddress, cc: answers.countryCode, mobile: answers.mobileNumber,
        last: answers.lastCity, purpose: answers.purposeOfTravel, departure: answers.dateOfDeparture,
        next: answers.nextCity, diffName: answers.diffName, health: answers.health, yf: answers.yellowFever,
        mode: answers.mode, airType: answers.airType, flightCode: answers.flightCode, flightNumber: answers.flightNumber,
        acco: answers.acco, hotel: answers.nameOfHotel,
      },
      {
        arrival: "06/12/2026", fullName: "TEST VIZA", passportNumber: "TEST0001",
        expiry: "01/01/2030", sex: "M", dob: "01/01/1990",
        nationality: "CHINESE", birth: "CHINA", residence: "CHINA, BEIJING, BEIJING",
        email: "test@example.com", cc: "86", mobile: "13800000000",
        last: "CHINA, BEIJING, BEIJING", purpose: "HOLIDAY/SIGHTSEEING/LEISURE", departure: "10/12/2026",
        next: "CHINA, SHANGHAI, SHANGHAI", diffName: "N", health: "No", yf: "No",
        mode: "A", airType: "CA", flightCode: "SINGAPORE AIRLINES (SQ)", flightNumber: "223",
        acco: "H", hotel: "MARINA BAY SANDS",
      },
    );
    await page.close();
  });

  test("land + residential without floor/unit ticks 'Not Applicable'", async () => {
    const { page, state } = await run(payload({
      sex: "F",
      transport: { mode: "land", landTransportType: "bus", transportNumber: "SGX1234" },
      accommodation: { type: "residential", postalCode: "018956", blockNumber: "10", streetName: "BAYFRONT AVENUE" },
    }));
    const answers = state.answers as Record<string, unknown>;
    assert.equal(state.step, 3);
    assert.equal(state.submitted, false);
    assert.equal(answers.sex, "F");
    assert.equal(answers.mode, "L");
    assert.equal(answers.landTransport, "BUS");
    assert.equal(answers.vehicleNumber, "SGX1234", "ICA asks a vehicle number for road vehicles");
    assert.equal(answers.acco, "P");
    assert.equal(answers.postalCode, "018956");
    assert.equal(state.postalLocked, true, "ICA's postal lookup locked the address fields");
    assert.equal(answers.buildingName, "SANDS EXPO AND CONVENTION CENT", "ICA's looked-up address is kept");
    assert.equal(answers.floorNA, true);
    assert.equal(answers.unitNA, true);
    await page.close();
  });

  test("residential with a postal code ICA does not look up fills the address itself", async () => {
    const { page, state } = await run(payload({
      accommodation: { type: "residential", postalCode: "123456", blockNumber: "5", streetName: "TEST STREET", floorNumber: "03", unitNumber: "12" },
    }));
    const answers = state.answers as Record<string, unknown>;
    assert.equal(state.step, 3);
    assert.equal(state.submitted, false);
    assert.equal(state.postalLocked, false);
    assert.deepEqual(
      [answers.postalCode, answers.blockNumber, answers.streetName, answers.floorNumber, answers.unitNumber],
      ["123456", "5", "TEST STREET", "03", "12"],
    );
    await page.close();
  });

  test("sea (ferry) + transit, and yes answers on the health questions", async () => {
    const { page, state } = await run(payload({
      hasHealthSymptoms: true,
      hasYellowFeverTravelHistory: true,
      transport: { mode: "sea", seaTransportType: "ferry", transportNumber: "BATAM FAST 1" },
      accommodation: { type: "others", otherType: "transit" },
    }));
    const answers = state.answers as Record<string, unknown>;
    assert.equal(state.step, 3);
    assert.equal(answers.health, "Yes");
    assert.equal(answers.yellowFever, "Yes");
    assert.equal(answers.mode, "S");
    assert.equal(answers.seaType, "F");
    assert.equal(answers.vesselName, "BATAM FAST 1");
    assert.equal(answers.acco, "TRANSIT");
    await page.close();
  });

  test("an arrival date ICA does not offer stops with a clear, non-retryable reason", async () => {
    const page = await browser.newPage();
    await assert.rejects(
      fillSgacFormToReview(page, payload({ arrivalDate: "20/12/2026" }), { url: FIXTURE_URL, timeoutMs: 15_000 }),
      (error: unknown) => error instanceof SgacFormFieldError && error.code === "sgac_arrival_date_not_offered",
    );
    await page.close();
  });

  test("a hotel ICA does not list stops on that field instead of picking another hotel", async () => {
    const page = await browser.newPage();
    await assert.rejects(
      fillSgacFormToReview(page, payload({ accommodation: { type: "hotel", hotelNameQuery: "Hilton Orchard" } }), {
        url: FIXTURE_URL,
        timeoutMs: 15_000,
      }),
      (error: unknown) => error instanceof SgacFormFieldError && error.code === "sgac_option_not_found" && error.field === "Name of Hotel",
    );
    await page.close();
  });
});
