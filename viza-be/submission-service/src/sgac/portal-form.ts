import type { Page } from "@playwright/test";
import type { SgacPortalPayload } from "./normalize";

/**
 * Fills ICA's redesigned SG Arrival Card visitor form (Angular Material, live
 * since Nov 2026) from Traveller Details through Visit Details and stops on
 * the Review page. It never ticks the declaration and never presses Submit:
 * the applicant reviews and submits the official card themselves.
 *
 * Mapped from read-only inventories of the live form on 2026-12-04. Radio
 * group names are renumbered whenever the form re-renders, so radios are
 * found by their question text and value, never by group name.
 */

export const SGAC_FORM_IDS = {
  fullName: "traveller-0-input-fullName",
  passportNumber: "traveller-0-input-passportNumber",
  passportExpiry: "traveller-0-input-dateOfPassportExpiry",
  dateOfBirth: "traveller-0-input-dateOfBirth",
  nationality: "traveller-0-input-nationality",
  placeOfBirth: "traveller-0-input-placeOfBirth",
  placeOfResidence: "traveller-0-input-placeOfResidence",
  email: "traveller-0-input-emailAddress",
  countryCode: "traveller-0-input-countryCode",
  mobileNumber: "traveller-0-input-mobileNumber",
  lastCity: "traveller-0-input-lastCity",
  purposeOfTravel: "traveller-0-input-purposeOfTravel",
  departureDate: "traveller-0-input-dateOfDeparture",
  nextCity: "traveller-0-input-nextCity",
  flightCode: "traveller-0-input-flightCode",
  flightNumber: "traveller-0-input-flightNumber",
  carrierName: "traveller-0-input-carrierName",
  landTransport: "traveller-0-input-landTransport",
  vehicleNumber: "traveller-0-input-vehicleNumber",
  cruiseName: "traveller-0-input-cruiseName",
  vesselName: "traveller-0-input-vesselName",
  hotelName: "traveller-0-input-nameOfHotel",
  postalCode: "traveller-0-input-postalCode",
  blockNumber: "traveller-0-input-blockNumber",
  streetName: "traveller-0-input-streetName",
  buildingName: "traveller-0-input-buildingName",
  floorNumber: "traveller-0-input-floorNumber",
  unitNumber: "traveller-0-input-unitNumber",
} as const;

const QUESTIONS = {
  arrivalDate: /Date of Arrival/i,
  sex: /Sex as indicated in Passport/i,
  differentName: /passport under different name/i,
  healthSymptoms: /shortness of breath/i,
  yellowFever: /Africa or Latin America|yellow fever/i,
  modeOfTravel: /Mode of Travel/i,
  modeOfTransport: /Mode of Transport/i,
  accommodation: /Type of Accommodation/i,
  floorNumber: /Floor Number/i,
  unitNumber: /Unit Number/i,
} as const;

const ACTION_TIMEOUT_MS = 15_000;
const OPTION_WAIT_MS = 8_000;

/** A form answer the official portal could not accept. Not fixed by retrying. */
export class SgacFormFieldError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly field: string,
  ) {
    super(message);
    this.name = "SgacFormFieldError";
  }
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim().toUpperCase();
}

/** Picks the official option for a combobox query; -1 when none fits. */
export type SgacOptionChooser = (options: readonly string[]) => number;

export function exactOption(query: string): SgacOptionChooser {
  const wanted = normalizeText(query);
  return (options) => options.findIndex((option) => normalizeText(option) === wanted);
}

/** Airline options read "SINGAPORE AIRLINES (SQ)"; match on the bracketed code. */
export function carrierCodeOption(code: string): SgacOptionChooser {
  const wanted = normalizeText(code);
  return (options) => {
    const exact = options.findIndex((option) => normalizeText(option) === wanted);
    if (exact >= 0) return exact;
    return options.findIndex((option) => normalizeText(option).endsWith(`(${wanted})`));
  };
}

/** Free-text names (hotels, cruises): exact match first, then the first option containing the query. */
export function containingOption(query: string): SgacOptionChooser {
  const wanted = normalizeText(query);
  return (options) => {
    const exact = options.findIndex((option) => normalizeText(option) === wanted);
    if (exact >= 0) return exact;
    return options.findIndex((option) => normalizeText(option).includes(wanted));
  };
}

export function digitsOnly(value: string): string {
  return value.replace(/\D+/g, "");
}

/** "DD/MM/YYYY" -> ["DD", "MM", "YYYY"], or null when the payload date is malformed. */
export function splitPortalDate(value: string): [string, string, string] | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  return match ? [match[1], match[2], match[3]] : null;
}

export type SgacSeaType = NonNullable<Extract<SgacPortalPayload["transport"], { mode: "sea" }>["seaTransportType"]>;

export const SGAC_SEA_TYPE_VALUES: Record<SgacSeaType, string> = {
  cruise: "CR",
  commercial_vessel: "V",
  ferry: "F",
  private_craft: "PC",
};

/**
 * Returns the id of the radio with `value` whose closest enclosing block
 * mentions `question`. Comparing block sizes keeps nested questions apart
 * (e.g. the health and yellow-fever Yes/No pairs).
 */
async function radioIdForQuestion(page: Page, question: RegExp, value: string): Promise<string | null> {
  return page.evaluate(
    ({ source, flags, wanted }) => {
      const pattern = new RegExp(source, flags);
      let best: { id: string; size: number } | null = null;
      for (const input of Array.from(document.querySelectorAll<HTMLInputElement>('input[type="radio"]'))) {
        if (input.value !== wanted || !input.id) continue;
        let node: HTMLElement | null = input.parentElement;
        while (node && !pattern.test(node.innerText || "")) node = node.parentElement;
        if (!node) continue;
        const size = (node.innerText || "").length;
        if (!best || size < best.size) best = { id: input.id, size };
      }
      return best?.id ?? null;
    },
    { source: question.source, flags: question.flags, wanted: value },
  );
}

async function checkboxIdForQuestion(page: Page, question: RegExp): Promise<string | null> {
  return page.evaluate(
    ({ source, flags }) => {
      const pattern = new RegExp(source, flags);
      let best: { id: string; size: number } | null = null;
      for (const input of Array.from(document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))) {
        if (!input.id) continue;
        let node: HTMLElement | null = input.parentElement;
        while (node && !pattern.test(node.innerText || "")) node = node.parentElement;
        if (!node) continue;
        const size = (node.innerText || "").length;
        if (!best || size < best.size) best = { id: input.id, size };
      }
      return best?.id ?? null;
    },
    { source: question.source, flags: question.flags },
  );
}

async function clickById(page: Page, id: string): Promise<void> {
  const input = page.locator(`[id="${id}"]`);
  await page
    .locator(`label[for="${id}"]`)
    .click({ timeout: ACTION_TIMEOUT_MS })
    .catch(async () => input.check({ force: true, timeout: ACTION_TIMEOUT_MS }));
}

export async function answerRadio(page: Page, field: string, question: RegExp, value: string): Promise<void> {
  const id = await radioIdForQuestion(page, question, value);
  if (!id) {
    throw new SgacFormFieldError(`${field}: the official form has no '${value}' choice`, "sgac_choice_not_found", field);
  }
  await clickById(page, id);
  // Follow-up questions render after a choice and the radios may be rebuilt
  // with new ids, so look the choice up again before checking it held.
  await page.waitForTimeout(600);
  const settledId = await radioIdForQuestion(page, question, value);
  const held = settledId ? await page.locator(`[id="${settledId}"]`).isChecked().catch(() => false) : false;
  if (!held) {
    throw new SgacFormFieldError(`${field}: choice '${value}' did not stay selected`, "sgac_choice_not_selected", field);
  }
}

export async function fillText(page: Page, field: string, id: string, value: string): Promise<void> {
  const input = page.locator(`#${id}`);
  await input.click({ timeout: ACTION_TIMEOUT_MS });
  await input.fill(value, { timeout: ACTION_TIMEOUT_MS });
  const actual = await input.inputValue().catch(() => "");
  if (normalizeText(actual) !== normalizeText(value)) {
    throw new SgacFormFieldError(`${field}: the official form kept '${actual}' instead of the answer`, "sgac_field_not_accepted", field);
  }
}

/**
 * Date inputs are three segments (DAY, MONTH, YEAR) that move focus on their
 * own, inside an app-date-input that also holds a hidden datepicker (#id).
 * Typing like a person works; filling each segment directly times out.
 */
export async function fillDate(page: Page, field: string, groupId: string, value: string): Promise<void> {
  const parts = splitPortalDate(value);
  if (!parts) throw new SgacFormFieldError(`${field}: '${value}' is not a DD/MM/YYYY date`, "sgac_invalid_date", field);
  const group = page.locator("app-date-input").filter({ has: page.locator(`#${groupId}`) }).first();
  const segments = group.locator("app-text-input input");
  const day = group.locator('app-text-input[segmenttype="dd"] input').first();
  await day.scrollIntoViewIfNeeded({ timeout: ACTION_TIMEOUT_MS });
  const current = await segments.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
  if (current.some(Boolean)) {
    for (let index = 0; index < current.length; index += 1) {
      await segments.nth(index).click({ timeout: ACTION_TIMEOUT_MS });
      await page.keyboard.press("End");
      for (let i = 0; i < 4; i += 1) await page.keyboard.press("Backspace");
    }
  }
  await day.click({ timeout: ACTION_TIMEOUT_MS });
  await page.keyboard.type(parts.join(""), { delay: 80 });
  await page.keyboard.press("Tab");
  const values = await segments.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
  if (values.join("/") !== parts.join("/")) {
    throw new SgacFormFieldError(`${field}: the official form shows ${values.join("/")} instead of ${value}`, "sgac_field_not_accepted", field);
  }
}

async function chooseVisibleOption(page: Page, field: string, choose: SgacOptionChooser, query: string): Promise<void> {
  const options = page.locator("mat-option, [role='option']");
  const deadline = Date.now() + OPTION_WAIT_MS;
  let texts: string[] = [];
  // The list filters as the query is typed: wait until a fitting option shows.
  for (;;) {
    texts = (await options.allInnerTexts().catch(() => [])).map((text) => text.trim());
    const index = choose(texts);
    if (index >= 0) {
      await options.nth(index).click({ timeout: ACTION_TIMEOUT_MS });
      return;
    }
    if (Date.now() >= deadline) break;
    await page.waitForTimeout(300);
  }
  await page.keyboard.press("Escape").catch(() => undefined);
  throw new SgacFormFieldError(
    `${field}: no official option matches '${query}' (saw ${JSON.stringify(texts.slice(0, 5))})`,
    "sgac_option_not_found",
    field,
  );
}

/** Searchable comboboxes: type the query, then click the official option. */
export async function fillCombobox(
  page: Page,
  field: string,
  id: string,
  query: string,
  choose: SgacOptionChooser = exactOption(query),
): Promise<void> {
  const input = page.locator(`#${id}`);
  await input.click({ timeout: ACTION_TIMEOUT_MS });
  await input.fill(query, { timeout: ACTION_TIMEOUT_MS });
  await chooseVisibleOption(page, field, choose, query);
}

/** mat-select dropdowns (no typing): open, then click the official option. */
export async function fillSelect(page: Page, field: string, id: string, label: string): Promise<void> {
  await page.locator(`#${id}`).click({ timeout: ACTION_TIMEOUT_MS });
  await chooseVisibleOption(page, field, exactOption(label), label);
}

async function visibleFieldErrors(page: Page): Promise<string[]> {
  const texts = await page
    .locator("mat-error, .mat-mdc-form-field-error, [role='alert']")
    .allInnerTexts()
    .catch(() => [] as string[]);
  return Array.from(new Set(texts.map((text) => text.replace(/\s+/g, " ").trim()).filter(Boolean)));
}

async function pressNext(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Next$/i }).last().click({ timeout: ACTION_TIMEOUT_MS });
}

/** Opens the visitor form ("I am a Visitor" > "Fill in Manually"). */
export async function openSgacVisitorForm(page: Page, url: string, timeoutMs: number): Promise<void> {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  const fullName = page.locator(`#${SGAC_FORM_IDS.fullName}`);
  const manual = page
    .locator("div", { hasText: /I am a Visitor/i })
    .filter({ has: page.getByRole("button", { name: /Fill in Manually/i }) })
    .last()
    .getByRole("button", { name: /Fill in Manually/i })
    .first();
  const opened = await Promise.race([
    fullName.waitFor({ state: "visible", timeout: 45_000 }).then(() => "form" as const),
    manual.waitFor({ state: "visible", timeout: 45_000 }).then(() => "choice" as const),
  ]).catch(() => null);
  if (opened === "choice") await manual.click({ timeout: 30_000 });
  await fullName.waitFor({ state: "visible", timeout: 45_000 });
}

/** Step 1 "Traveller Details": identity, contact, trip dates/cities and declarations. */
export async function fillSgacTravellerDetails(page: Page, payload: SgacPortalPayload): Promise<void> {
  const ids = SGAC_FORM_IDS;
  await answerRadio(page, "Date of Arrival", QUESTIONS.arrivalDate, payload.arrivalDate).catch((error: unknown) => {
    if (error instanceof SgacFormFieldError && error.code === "sgac_choice_not_found") {
      throw new SgacFormFieldError(
        `Date of Arrival ${payload.arrivalDate} is not one of the dates ICA offers today (only arrivals within 3 days can be submitted)`,
        "sgac_arrival_date_not_offered",
        "Date of Arrival",
      );
    }
    throw error;
  });
  await fillText(page, "Full Name", ids.fullName, payload.fullName);
  await fillText(page, "Passport Number", ids.passportNumber, payload.passportNumber);
  await fillDate(page, "Date of Passport Expiry", ids.passportExpiry, payload.passportExpiryDate);
  await answerRadio(page, "Sex", QUESTIONS.sex, payload.sex);
  await fillDate(page, "Date of Birth", ids.dateOfBirth, payload.dateOfBirth);
  await fillCombobox(page, "Nationality/Citizenship", ids.nationality, payload.nationalityLabel);
  await fillCombobox(page, "Country/Place of Birth", ids.placeOfBirth, payload.placeOfBirthLabel);
  await fillCombobox(page, "Place of Residence", ids.placeOfResidence, payload.residenceCityQuery);
  await fillText(page, "Email Address", ids.email, payload.email);
  const countryCode = digitsOnly(payload.phoneCountryCode);
  await fillCombobox(page, "Country Code", ids.countryCode, countryCode);
  await fillText(page, "Mobile Number", ids.mobileNumber, digitsOnly(payload.phoneNumber));
  await fillCombobox(page, "Last City/Port of Embarkation", ids.lastCity, payload.lastCityQuery);
  await fillCombobox(page, "Purpose of Travel", ids.purposeOfTravel, payload.purposeOfTravelLabel);
  await fillDate(page, "Date of Departure", ids.departureDate, payload.departureDate);
  await fillCombobox(page, "Next City/Port of Disembarkation", ids.nextCity, payload.nextCityQuery);
  await answerRadio(page, "Different-name passport", QUESTIONS.differentName, payload.hasUsedDifferentName ? "Y" : "N");
  await answerRadio(page, "Health symptoms", QUESTIONS.healthSymptoms, payload.hasHealthSymptoms ? "Yes" : "No");
  await answerRadio(page, "Yellow fever countries", QUESTIONS.yellowFever, payload.hasYellowFeverTravelHistory ? "Yes" : "No");
}

async function fillTransport(page: Page, payload: SgacPortalPayload): Promise<void> {
  const ids = SGAC_FORM_IDS;
  const transport = payload.transport;
  if (transport.mode === "air") {
    await answerRadio(page, "Mode of Travel", QUESTIONS.modeOfTravel, "A");
    if (transport.airTransportType === "commercial") {
      await answerRadio(page, "Mode of Transport", QUESTIONS.modeOfTransport, "CA");
      const code = transport.carrierCodeQuery ?? "";
      await fillCombobox(page, "Flight Code", ids.flightCode, code, carrierCodeOption(code));
      await fillText(page, "Flight Number", ids.flightNumber, transport.flightNo ?? "");
      return;
    }
    await answerRadio(page, "Mode of Transport", QUESTIONS.modeOfTransport, "PA");
    const carrier = [transport.carrierName, transport.transportNumber].filter(Boolean).join(" ").trim();
    await fillText(page, "Carrier Name/Flight Number", ids.carrierName, carrier || transport.transportNumber);
    return;
  }
  if (transport.mode === "land") {
    await answerRadio(page, "Mode of Travel", QUESTIONS.modeOfTravel, "L");
    await fillSelect(page, "Mode of Transport", ids.landTransport, (transport.landTransportType ?? "").replace(/_/g, " "));
    // ICA then asks a Vehicle Number for road vehicles (BUS/CAR/...), not for RAIL (live, Dec 2026).
    await page.waitForTimeout(600);
    if (await page.locator(`#${ids.vehicleNumber}`).isVisible().catch(() => false)) {
      await fillText(page, "Vehicle Number", ids.vehicleNumber, transport.transportNumber);
    }
    return;
  }
  await answerRadio(page, "Mode of Travel", QUESTIONS.modeOfTravel, "S");
  const seaType = transport.seaTransportType ?? "cruise";
  await answerRadio(page, "Mode of Transport", QUESTIONS.modeOfTransport, SGAC_SEA_TYPE_VALUES[seaType]);
  if (seaType === "cruise") {
    await fillCombobox(page, "Cruise Name", ids.cruiseName, transport.transportNumber, containingOption(transport.transportNumber));
    return;
  }
  await fillText(page, "Vessel Name", ids.vesselName, transport.transportNumber);
}

const POSTAL_LOOKUP_WAIT_MS = 6_000;

/** Waits until ICA's postal-code lookup has locked the address fields, or gives up quietly. */
async function waitForPostalLookup(page: Page): Promise<void> {
  await page
    .waitForFunction(
      (id) => (document.getElementById(id) as HTMLInputElement | null)?.disabled === true,
      SGAC_FORM_IDS.blockNumber,
      { timeout: POSTAL_LOOKUP_WAIT_MS },
    )
    .catch(() => undefined);
}

/** Address fields ICA filled and locked from the postal code keep ICA's value. */
async function fillAddressText(page: Page, field: string, id: string, value: string, required: boolean): Promise<void> {
  const input = page.locator(`#${id}`);
  if (await input.isDisabled().catch(() => false)) {
    const official = (await input.inputValue().catch(() => "")).trim();
    if (required && !official) {
      throw new SgacFormFieldError(`${field}: the official form locked this field empty after the postal code lookup`, "sgac_field_not_accepted", field);
    }
    return;
  }
  if (value) await fillText(page, field, id, value);
}

async function fillAccommodation(page: Page, payload: SgacPortalPayload): Promise<void> {
  const ids = SGAC_FORM_IDS;
  const accommodation = payload.accommodation;
  if (accommodation.type === "hotel") {
    await answerRadio(page, "Type of Accommodation", QUESTIONS.accommodation, "H");
    await fillCombobox(page, "Name of Hotel", ids.hotelName, accommodation.hotelNameQuery, containingOption(accommodation.hotelNameQuery));
    return;
  }
  if (accommodation.type === "others") {
    await answerRadio(page, "Type of Accommodation", QUESTIONS.accommodation, accommodation.otherType === "day_trip" ? "DAY_TRIP" : "TRANSIT");
    return;
  }
  await answerRadio(page, "Type of Accommodation", QUESTIONS.accommodation, "P");
  await fillText(page, "Postal Code", ids.postalCode, accommodation.postalCode);
  // Leaving the field makes ICA look the postal code up. For a known code it
  // fills Block/Street/Building itself and disables them (live, Dec 2026);
  // those official values stay. Unknown codes leave the fields for us to fill.
  await page.keyboard.press("Tab");
  await waitForPostalLookup(page);
  await fillAddressText(page, "Block Number", ids.blockNumber, accommodation.blockNumber, true);
  await fillAddressText(page, "Street Name", ids.streetName, accommodation.streetName, true);
  await fillAddressText(page, "Building Name", ids.buildingName, accommodation.buildingName ?? "", false);
  for (const [field, value, id, question] of [
    ["Floor Number", accommodation.floorNumber, ids.floorNumber, QUESTIONS.floorNumber],
    ["Unit Number", accommodation.unitNumber, ids.unitNumber, QUESTIONS.unitNumber],
  ] as const) {
    if (value) {
      await fillText(page, field, id, value);
      continue;
    }
    const checkboxId = await checkboxIdForQuestion(page, question);
    if (checkboxId) {
      const checkbox = page.locator(`[id="${checkboxId}"]`);
      if (!(await checkbox.isChecked().catch(() => false))) await clickById(page, checkboxId);
    }
  }
}

/** Step 2 "Visit Details": transport and accommodation. */
export async function fillSgacVisitDetails(page: Page, payload: SgacPortalPayload): Promise<void> {
  await fillTransport(page, payload);
  await fillAccommodation(page, payload);
}

/** True when the Review step shows (declaration + Submit, no step-2 questions). */
export async function isSgacReviewPage(page: Page): Promise<boolean> {
  const body = await page.locator("body").innerText({ timeout: 5_000 }).catch(() => "");
  if (!/Please review your details/i.test(body)) return false;
  if (!/I have read and agreed to the declaration/i.test(body)) return false;
  return !(await page.locator(`input[type="radio"][value="H"]`).first().isVisible().catch(() => false));
}

async function goNext(page: Page, stepName: string, reached: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  await pressNext(page);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await reached()) return;
    await page.waitForTimeout(500);
  }
  const errors = await visibleFieldErrors(page);
  throw new SgacFormFieldError(
    errors.length
      ? `ICA did not accept ${stepName}: ${errors.slice(0, 8).join("; ")}`
      : `ICA did not move past ${stepName} within ${Math.round(timeoutMs / 1000)}s`,
    errors.length ? "sgac_step_rejected" : "sgac_step_not_advanced",
    stepName,
  );
}

/**
 * Fills both steps and stops on Review. The declaration checkbox and the
 * Submit button are left for the applicant.
 */
export async function fillSgacFormToReview(
  page: Page,
  payload: SgacPortalPayload,
  options: { url: string; timeoutMs?: number; onStep?: (step: "traveller" | "visit" | "review") => Promise<void> | void },
): Promise<void> {
  const stepTimeoutMs = 30_000;
  await openSgacVisitorForm(page, options.url, options.timeoutMs ?? 60_000);
  await fillSgacTravellerDetails(page, payload);
  await options.onStep?.("traveller");
  await goNext(
    page,
    "Traveller Details",
    async () => page.locator(`input[type="radio"][value="A"]`).first().isVisible().catch(() => false),
    stepTimeoutMs,
  );
  await fillSgacVisitDetails(page, payload);
  await options.onStep?.("visit");
  await goNext(page, "Visit Details", () => isSgacReviewPage(page), stepTimeoutMs);
  await options.onStep?.("review");
}
