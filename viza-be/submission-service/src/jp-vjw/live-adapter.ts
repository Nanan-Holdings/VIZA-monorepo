import { reportRunProgress } from "../run-progress.js";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { solveCaptcha } from "../captcha/index.js";
import type { RunnerExecutionContext } from "../queue/execution-context.js";
import {
  markJpVjwAccountRegistered,
  type PreparedJpVjwAccount,
} from "./account.js";
import { JpVjwPortalError } from "./errors.js";
import {
  resolveJpVjwOccupationCode,
  type JpVjwPortalPayload,
  type JpVjwYesNo,
} from "./normalize.js";
import {
  JP_VJW_ACCOUNT_CREATED_NAME,
  JP_VJW_AGREE_DISPLAY_QR_NAME,
  JP_VJW_BACK_TO_ENTRY_PROCEDURE_NAME,
  JP_VJW_CONFIRM_ENTERED_DETAILS_NAME,
  JP_VJW_CREATE_ACCOUNT_NAME,
  JP_VJW_DECLARATION_COMPLETE_NAME,
  isJpVjwDeclarationRegistered,
  JP_VJW_GO_TO_LOGIN_NAME,
  JP_VJW_JAPANESE_PASSPORT_QUESTION,
  JP_VJW_MANUAL_PASSPORT_NAME,
  JP_VJW_MFA_NO_NAME,
  JP_VJW_NEXT_NAME,
  JP_VJW_OPTIONAL_MFA_HEADING,
  JP_VJW_OPTIONAL_MFA_QUESTION,
  JP_VJW_IMMIGRATION_CUSTOMS_ACTION_NAME,
  JP_VJW_PROFILE_COMPLETE_NAME,
  JP_VJW_NEW_TRIP_NAME,
  JP_VJW_NO_COPY_TRIP_NAME,
  JP_VJW_REENTRY_PERMISSION_QUESTION,
  JP_VJW_TAX_FREE_QR_QUESTION,
  JP_VJW_TO_ENTRY_PROCEDURE_NAME,
  JP_VJW_TRIP_REGISTERED_NAME,
  JP_VJW_YOUR_DETAILS_NAME,
  JP_VJW_QR_ACTION_NAME,
} from "./selectors.js";

const OFFICIAL_ROOT = "https://www.vjw.digital.go.jp/";
const ROUTE_TIMEOUT_MS = 30_000;

export interface JpVjwManagedInbox {
  waitForVerification: (options: {
    applicantId: string;
    alias: string;
    since: string;
  }) => Promise<{ url?: string; code?: string }>;
}

export interface JpVjwLiveAdapterContext {
  page: Page;
  payload: JpVjwPortalPayload;
  account: PreparedJpVjwAccount;
  applicantId: string;
  inbox: JpVjwManagedInbox;
  logs: string[];
  screenshots: string[];
  qrCodes: string[];
  executionContext?: RunnerExecutionContext;
}

export interface JpVjwLiveAdapterResult {
  portalUrl: string;
  referenceNumber: null;
  submittedAt: string;
  qrArtifactPath: string;
  bodyText: string;
}

type HcaptchaBrowserWindow = typeof window & {
  __vizaHcaptchaOptions?: Record<string, unknown>;
  hcaptcha?: Record<string, unknown>;
};

function currentRoute(page: Page): string {
  return new URL(page.url()).hash.toLowerCase();
}

function normalizeOptionText(value: string): string {
  return value.normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "").toUpperCase();
}

async function capturePage(context: JpVjwLiveAdapterContext, name: string): Promise<string> {
  reportRunProgress(name);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "viza-jp-vjw-live-"));
  const filePath = path.join(directory, `${name}-${Date.now()}.png`);
  const dateVariants = [context.payload.dateOfBirth, context.payload.passportExpiryDate]
    .flatMap((value) => [value, value.replace(/-/gu, "/")]);
  const privateValues = [
    context.payload.passportNumber,
    context.payload.surname,
    context.payload.givenNames,
    context.payload.residenceCity,
    context.payload.accommodationName,
    context.payload.accommodationAddress,
    context.payload.accommodationPhone,
    ...dateVariants,
  ].map((value) => value.trim()).filter((value) => value.length >= 2);
  await context.page.screenshot({
    path: filePath,
    fullPage: true,
    mask: [
      context.page.locator("input, select, textarea"),
      context.page.getByText(/\b\d{4}\/\d{2}\/\d{2}\b/u),
      ...privateValues.map((value) => context.page.getByText(
        new RegExp(value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "iu"),
      )),
    ],
    maskColor: "#6b7280",
  });
  context.screenshots.push(filePath);
  return filePath;
}

async function fail(
  context: JpVjwLiveAdapterContext,
  code: string,
  message: string,
): Promise<never> {
  await capturePage(context, code).catch(() => undefined);
  throw new JpVjwPortalError(message, {
    code,
    screenshotPaths: context.screenshots,
    logs: context.logs,
  });
}

async function installHcaptchaCallbackCapture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const browserWindow = window as HcaptchaBrowserWindow;
    let captured: Record<string, unknown> | undefined;
    Object.defineProperty(browserWindow, "hcaptcha", {
      configurable: true,
      get: () => captured,
      set: (rawValue: unknown) => {
        if (!rawValue || typeof rawValue !== "object") {
          captured = undefined;
          return;
        }
        const value = rawValue as Record<string, unknown>;
        if (typeof value.render === "function" && value.__vizaWrapped !== true) {
          const originalRender = value.render.bind(value) as (
            container: unknown,
            options: Record<string, unknown>,
          ) => unknown;
          value.render = (container: unknown, options: Record<string, unknown>) => {
            browserWindow.__vizaHcaptchaOptions = options;
            return originalRender(container, options);
          };
          value.__vizaWrapped = true;
        }
        captured = value;
      },
    });
  });
}

async function solveRegistrationHcaptcha(context: JpVjwLiveAdapterContext): Promise<void> {
  const iframe = context.page.locator("iframe[src*='hcaptcha.com/captcha']").first();
  const src = await iframe.getAttribute("src").catch(() => null);
  const siteKey = src ? new URL(src).hash.match(/(?:^|&)sitekey=([^&]+)/u)?.[1] : null;
  if (!siteKey) {
    return await fail(context, "jp_vjw_hcaptcha_sitekey_missing", "Visit Japan Web hCaptcha site key was not readable.");
  }
  const solved = await solveCaptcha({
    type: "hcaptcha",
    siteKey: decodeURIComponent(siteKey),
    pageUrl: context.page.url(),
  });
  const callbackInvoked = await context.page.evaluate((token) => {
    const browserWindow = window as HcaptchaBrowserWindow;
    for (const element of Array.from(document.querySelectorAll(
      "textarea[name='h-captcha-response'], textarea[name='g-recaptcha-response']",
    ))) {
      const response = element as HTMLTextAreaElement;
      response.value = token;
      response.dispatchEvent(new Event("input", { bubbles: true }));
      response.dispatchEvent(new Event("change", { bubbles: true }));
    }
    const callback = browserWindow.__vizaHcaptchaOptions?.callback;
    if (typeof callback !== "function") return false;
    callback(token);
    return true;
  }, solved.text);
  if (!callbackInvoked) {
    await fail(context, "jp_vjw_hcaptcha_callback_missing", "Visit Japan Web hCaptcha callback was not captured.");
  }
  context.logs.push(`jpvjw_hcaptcha_solved solve_id=${solved.solveId}`);
}

async function waitForRoute(context: JpVjwLiveAdapterContext, routes: string[]): Promise<string> {
  try {
    await context.page.waitForFunction(
      (expected) => expected.some((route) => window.location.hash.toLowerCase().includes(route)),
      routes.map((route) => route.toLowerCase()),
      { timeout: ROUTE_TIMEOUT_MS },
    );
  } catch {
    await fail(
      context,
      "jp_vjw_unexpected_route",
      `Visit Japan Web did not reach the expected route (${routes.join(" or ")}).`,
    );
  }
  return currentRoute(context.page);
}

async function navigateRoute(context: JpVjwLiveAdapterContext, route: string): Promise<void> {
  context.executionContext?.assertOwned();
  await context.page.evaluate((target) => {
    window.location.hash = `#/${target}`;
  }, route);
  await waitForRoute(context, [route]);
  await context.page.locator("main").waitFor({ state: "visible", timeout: ROUTE_TIMEOUT_MS });
}

async function primaryButton(page: Page): Promise<Locator> {
  const selectors = [
    "form#form input[type='submit']",
    "form#form button[type='submit']",
    "footer .button-primary",
    "input.button-primary",
    "button.button-primary",
  ];
  for (const selector of selectors) {
    const candidate = page.locator(selector).filter({ visible: true }).last();
    if (await candidate.count()) return candidate;
  }
  return page.getByRole("button", { name: /下一步|登记|提交|确认|Next|Register|Submit|Confirm/i }).last();
}

async function clickPrimary(context: JpVjwLiveAdapterContext, owned = false): Promise<void> {
  if (owned) context.executionContext?.assertOwned();
  const button = await primaryButton(context.page);
  await button.scrollIntoViewIfNeeded();
  if (await button.isDisabled().catch(() => false)) {
    await fail(context, "jp_vjw_primary_action_disabled", "Visit Japan Web primary action remained disabled.");
  }
  await button.click();
}

async function fillControl(context: JpVjwLiveAdapterContext, name: string, value: string): Promise<void> {
  const control = context.page.locator(`[formcontrolname='${name}']`).first();
  if (!(await control.count())) {
    await fail(context, "jp_vjw_control_missing", `Visit Japan Web control ${name} was not found.`);
  }
  await control.fill(value);
}

export async function fillJpVjwVerificationCode(page: Page, code: string): Promise<boolean> {
  if (!/^\d{6}$/u.test(code)) return false;
  const otpInputs = page.locator("ng-otp-input input");
  if ((await otpInputs.count()) !== 6) return false;

  // ng-otp-input keeps its own Angular state and advances focus from one box
  // to the next on keyboard events. locator.fill() updates the visible DOM
  // value, but the production widget can still report every box as required.
  await otpInputs.first().click();
  await page.keyboard.type(code, { delay: 75 });

  let entered = await otpInputs.evaluateAll((inputs) =>
    inputs.map((input) => (input as HTMLInputElement).value).join(""),
  );
  if (entered !== code) {
    for (let index = 0; index < 6; index += 1) {
      const input = otpInputs.nth(index);
      await input.click();
      await input.press("ControlOrMeta+A");
      await input.press(code[index]);
    }
    entered = await otpInputs.evaluateAll((inputs) =>
      inputs.map((input) => (input as HTMLInputElement).value).join(""),
    );
  }
  await otpInputs.last().press("Tab");
  return entered === code;
}

async function selectNative(
  context: JpVjwLiveAdapterContext,
  name: string,
  wanted: string,
  aliases: string[] = [],
): Promise<void> {
  const select = context.page.locator(`select[formcontrolname='${name}']`).first();
  if (!(await select.count())) {
    await fail(context, "jp_vjw_select_missing", `Visit Japan Web select ${name} was not found.`);
  }
  let optionValue: string | null = null;
  for (let attempt = 0; attempt < 40 && optionValue === null; attempt += 1) {
    const options = await select.locator("option").evaluateAll((elements) =>
      elements.map((element) => ({
        label: element.textContent ?? "",
        value: (element as HTMLOptionElement).value,
      })),
    );
    optionValue = resolveJpVjwNativeOptionValue(options, [wanted, ...aliases]);
    if (optionValue === null) await context.page.waitForTimeout(250);
  }
  if (!optionValue) {
    await fail(context, "jp_vjw_option_not_found", `Visit Japan Web option for ${name} could not be resolved.`);
  }
  // VJW visually replaces several native selects while retaining the hidden
  // select as the Angular form control. selectOption still dispatches the
  // native input/change events when forced against that official control.
  await select.selectOption(optionValue, { force: true });
  const selectedValue = await select.inputValue().catch(() => "");
  if (selectedValue !== optionValue) {
    await fail(context, "jp_vjw_option_selection_unconfirmed", `Visit Japan Web select ${name} did not accept the resolved official option.`);
  }
}

export function resolveJpVjwNativeOptionValue(
  options: Array<{ label: string; value: string }>,
  candidates: string[],
): string | null {
  const normalizedCandidates = candidates.map(normalizeOptionText).filter(Boolean);
  if (normalizedCandidates.length === 0) return null;
  const usable = options.filter((option) => {
    const label = normalizeOptionText(option.label);
    const value = normalizeOptionText(option.value);
    // The VJW placeholder is rendered as "-" with an empty value. Without
    // this guard candidate.includes("") would make it shadow every real item.
    return Boolean(label || value);
  });

  // Prefer exact official value/label matches. A select can contain labels
  // with shared prefixes, so a fuzzy match is only safe when it is unique.
  const exactMatches = usable.filter((option) => {
    const label = normalizeOptionText(option.label);
    const value = normalizeOptionText(option.value);
    return normalizedCandidates.some((candidate) => candidate === value || candidate === label);
  });
  const exactValues = new Set(exactMatches.map((option) => option.value));
  if (exactValues.size === 1) return exactMatches[0]?.value ?? null;
  if (exactValues.size > 1) return null;

  const fuzzyMatches = usable.filter((option) => {
    const label = normalizeOptionText(option.label);
    return normalizedCandidates.some((candidate) =>
      (label.length > 0 && label.includes(candidate)) ||
      (label.length > 0 && candidate.includes(label)),
    );
  });
  return fuzzyMatches.length === 1 ? fuzzyMatches[0]?.value ?? null : null;
}

async function setRadio(
  context: JpVjwLiveAdapterContext,
  name: string,
  answer: JpVjwYesNo,
): Promise<void> {
  let inputs = context.page.locator(`[formname='${name}'] input[type='radio']`);
  if ((await inputs.count()) < 2) {
    inputs = context.page.locator(`input[type='radio'][formcontrolname='${name}']`);
  }
  if ((await inputs.count()) < 2) {
    await fail(context, "jp_vjw_radio_missing", `Visit Japan Web radio ${name} was not found.`);
  }
  const input = inputs.nth(answer === "yes" ? 0 : 1);
  const id = await input.getAttribute("id");
  const label = id ? context.page.locator(`label[for='${id}']`).first() : null;
  if (label && await label.count()) await label.click();
  else await input.click({ force: true });
}

async function fillDateParts(
  context: JpVjwLiveAdapterContext,
  prefix: "dateOfBirth" | "dateOfExpiry",
  isoDate: string,
): Promise<void> {
  const [year, month, day] = isoDate.split("-");
  await selectNative(context, `${prefix}Year`, year);
  await selectNative(context, `${prefix}Month`, month, [String(Number(month))]);
  await selectNative(context, `${prefix}Day`, day, [String(Number(day))]);
}

function occupationCode(context: JpVjwLiveAdapterContext): string {
  const code = resolveJpVjwOccupationCode(context.payload.occupation);
  if (code) return code;
  throw new JpVjwPortalError(
    "Visit Japan Web occupation is not an allowed official option.",
    {
      code: "jp_vjw_occupation_not_allowed",
      screenshotPaths: context.screenshots,
      logs: context.logs,
    },
  );
}

function sexAliases(value: string): string[] {
  return /^m(?:ale)?$/iu.test(value) ? ["男", "Male", "M"] : /^f(?:emale)?$/iu.test(value) ? ["女", "Female", "F"] : ["其他", "Other"];
}

type AutocompleteOutcome = "selected" | "advanced";

export async function chooseJpVjwAutocomplete(
  context: JpVjwLiveAdapterContext,
  input: Locator,
  wanted: string,
  label: string,
): Promise<AutocompleteOutcome> {
  const routeBeforeInput = currentRoute(context.page);
  await input.fill(wanted);
  await context.page.waitForTimeout(250);
  const wantedNormalized = normalizeOptionText(wanted);
  const initialValue = normalizeOptionText(await input.inputValue().catch(() => ""));
  const initialNext = await primaryButton(context.page);
  // The current planned-entry form also accepts a free-text embarkation point.
  // Treat that as accepted only when the official form enables its own Next
  // action; pressing Enter here would submit the page rather than choose an
  // autocomplete candidate.
  if (
    initialValue &&
    (initialValue.includes(wantedNormalized) || wantedNormalized.includes(initialValue)) &&
    !(await initialNext.isDisabled().catch(() => true))
  ) return "selected";

  const options = context.page.locator([
    "mat-option",
    "[role='option']",
    "ngb-typeahead-window .dropdown-item",
    ".autocomplete-items > *",
    ".autocomplete-list > *",
    "ul[role='listbox'] li",
    ".cdk-overlay-container li",
  ].join(", ")).filter({ visible: true });
  await options.first().waitFor({ state: "visible", timeout: 10_000 }).catch(() => undefined);
  const count = await options.count();
  for (let index = 0; index < count; index += 1) {
    const option = options.nth(index);
    const text = normalizeOptionText(await option.innerText().catch(() => ""));
    if (text && (text.includes(wantedNormalized) || wantedNormalized.includes(text))) {
      await option.click();
      return "selected";
    }
  }
  if (count === 1) {
    await options.first().click();
    return "selected";
  }
  // The current VJW autocomplete exposes its candidates to keyboard users
  // even when the popup no longer carries role=option. Select the official
  // highlighted candidate, then require the completed form to accept it.
  await input.press("ArrowDown");
  await input.press("Enter");
  await context.page.waitForTimeout(250);
  if (
    currentRoute(context.page) !== routeBeforeInput ||
    !(await input.isVisible().catch(() => false))
  ) return "advanced";
  const selectedValue = normalizeOptionText(await input.inputValue().catch(() => ""));
  const next = await primaryButton(context.page);
  if (
    selectedValue &&
    (selectedValue.includes(wantedNormalized) || wantedNormalized.includes(selectedValue)) &&
    !(await next.isDisabled().catch(() => true))
  ) return "selected";
  return fail(context, "jp_vjw_autocomplete_option_missing", `Visit Japan Web ${label} option could not be resolved.`);
}

async function registerAccount(context: JpVjwLiveAdapterContext): Promise<void> {
  const page = context.page;
  const create = page.getByRole("button", { name: JP_VJW_CREATE_ACCOUNT_NAME }).first();
  if (!(await create.isVisible().catch(() => false))) {
    await fail(context, "jp_vjw_create_account_missing", "Visit Japan Web create-account action was not visible.");
  }
  await create.click();
  await waitForRoute(context, ["vjwplo004"]);
  for (const name of [/同意.*使用协议|Agree.*Terms/i, /同意.*隐私政策|Agree.*Privacy/i]) {
    const checkbox = page.getByRole("checkbox", { name }).first();
    const checkboxId = await checkbox.getAttribute("id");
    const label = checkboxId ? page.locator(`label[for='${checkboxId}']`).first() : null;
    if (label && await label.count()) await label.click();
    else await checkbox.check({ force: true });
  }
  await clickPrimary(context);
  await waitForRoute(context, ["vjwplo002"]);
  await fillControl(context, "tmpEmail", context.account.email);
  await fillControl(context, "password", context.account.password);
  await fillControl(context, "passwordConfirm", context.account.password);
  await solveRegistrationHcaptcha(context);
  const sentAt = new Date().toISOString();
  await clickPrimary(context, true);
  await waitForRoute(context, ["vjwplo003"]);
  const verification = await context.inbox.waitForVerification({
    applicantId: context.applicantId,
    alias: context.account.email,
    since: sentAt,
  });
  if (!verification.code || !/^\d{6}$/u.test(verification.code)) {
    return await fail(context, "jp_vjw_verification_code_missing", "Visit Japan Web six-digit verification code was not received.");
  }
  const otpInputs = page.locator("ng-otp-input input");
  if ((await otpInputs.count()) !== 6) {
    return await fail(context, "jp_vjw_verification_inputs_missing", "Visit Japan Web six-digit verification inputs were not found.");
  }
  if (!(await fillJpVjwVerificationCode(page, verification.code))) {
    return await fail(context, "jp_vjw_verification_input_rejected", "Visit Japan Web did not accept the six-digit verification code input.");
  }
  await clickPrimary(context, true);
  const completedMessage = page.getByText(JP_VJW_ACCOUNT_CREATED_NAME).first();
  await completedMessage.waitFor({ state: "visible", timeout: ROUTE_TIMEOUT_MS }).catch(async () => {
    await fail(context, "jp_vjw_account_verification_failed", "Visit Japan Web did not confirm account creation.");
  });
  const loginScreenButton = page.getByRole("button", { name: JP_VJW_GO_TO_LOGIN_NAME }).first();
  if (!(await loginScreenButton.isVisible().catch(() => false))) {
    return await fail(context, "jp_vjw_login_screen_action_missing", "Visit Japan Web account creation succeeded, but the login-screen action was not visible.");
  }
  await loginScreenButton.click();
  await waitForRoute(context, ["vjwplo001"]);
  await markJpVjwAccountRegistered({
    applicantId: context.applicantId,
    applicationId: context.payload.applicationId,
    correlationId: context.payload.applicationId,
  });
  context.logs.push("jpvjw_account_registered");
}

async function tryLogin(context: JpVjwLiveAdapterContext): Promise<boolean> {
  if (!currentRoute(context.page).includes("vjwplo001")) return true;
  await fillControl(context, "email", context.account.email).catch(async () => {
    const email = context.page.locator("input[type='email']").first();
    await email.fill(context.account.email);
  });
  await fillControl(context, "password", context.account.password);
  await clickPrimary(context, true);
  await context.page.waitForTimeout(2_500);
  return !currentRoute(context.page).includes("vjwplo001");
}

async function skipOptionalMfa(context: JpVjwLiveAdapterContext): Promise<void> {
  const heading = context.page.getByText(JP_VJW_OPTIONAL_MFA_HEADING).first();
  const question = context.page.getByText(JP_VJW_OPTIONAL_MFA_QUESTION).first();
  const dashboard = context.page.getByText(JP_VJW_YOUR_DETAILS_NAME).first();
  let landing: "mfa" | "dashboard" | null = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const bodyText = await context.page.locator("body").innerText().catch(() => "");
    const questionVisible = await question.isVisible().catch(() => false);
    const hasVisibleMfaCopy = questionVisible && await heading.isVisible().catch(() => false);
    const hasCurrentMfaCopy =
      JP_VJW_OPTIONAL_MFA_HEADING.test(bodyText) && JP_VJW_OPTIONAL_MFA_QUESTION.test(bodyText);
    if (hasVisibleMfaCopy || hasCurrentMfaCopy) {
      landing = "mfa";
      break;
    }
    if (await dashboard.isVisible().catch(() => false)) {
      landing = "dashboard";
      break;
    }
    await context.page.waitForTimeout(250);
  }
  if (landing !== "mfa") return;

  // The MFA page can finish an asynchronous transition after its heading was
  // observed. Never let a stale MFA decision select a later profile radio.
  const currentBodyText = await context.page.locator("body").innerText().catch(() => "");
  const stillOnMfa =
    JP_VJW_OPTIONAL_MFA_HEADING.test(currentBodyText) &&
    JP_VJW_OPTIONAL_MFA_QUESTION.test(currentBodyText);
  if (!stillOnMfa) return;

  const no = context.page.getByRole("radio", { name: JP_VJW_MFA_NO_NAME }).first();
  if (!(await no.isVisible().catch(() => false))) {
    return await fail(context, "jp_vjw_optional_mfa_no_missing", "Visit Japan Web optional MFA opt-out was not visible.");
  }
  const noId = await no.getAttribute("id");
  const noLabel = noId ? context.page.locator(`label[for='${noId}']`).first() : null;
  if (noLabel && await noLabel.isVisible().catch(() => false)) await noLabel.click();
  else await no.check({ force: true });
  if (!(await no.isChecked().catch(() => false))) {
    return await fail(context, "jp_vjw_optional_mfa_no_unchecked", "Visit Japan Web optional MFA opt-out did not remain selected.");
  }
  await clickPrimary(context, true);
  await dashboard
    .waitFor({ state: "visible", timeout: ROUTE_TIMEOUT_MS })
    .catch(async () => {
      await fail(context, "jp_vjw_optional_mfa_exit_failed", "Visit Japan Web did not leave the optional MFA setup page.");
    });
  context.logs.push("jpvjw_optional_mfa_skipped");
}

async function ensureAuthenticated(context: JpVjwLiveAdapterContext): Promise<void> {
  await installHcaptchaCallbackCapture(context.page);
  await context.page.goto(OFFICIAL_ROOT, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await context.page.locator("main").waitFor({ state: "visible", timeout: ROUTE_TIMEOUT_MS });
  if (!currentRoute(context.page).includes("vjwplo001")) return;
  if (context.account.reuseExistingAccount && await tryLogin(context)) {
    if (context.account.registrationState !== "registered") {
      await markJpVjwAccountRegistered({
        applicantId: context.applicantId,
        applicationId: context.payload.applicationId,
        correlationId: context.payload.applicationId,
      });
    }
    await skipOptionalMfa(context);
    context.logs.push("jpvjw_account_login_reused");
    return;
  }
  if (context.account.reuseExistingAccount) {
    await context.page.goto(OFFICIAL_ROOT, { waitUntil: "domcontentloaded", timeout: 60_000 });
  }
  await registerAccount(context);
  if (currentRoute(context.page).includes("vjwplo001") && !(await tryLogin(context))) {
    await fail(context, "jp_vjw_login_failed", "Visit Japan Web rejected the managed account login.");
  }
  await skipOptionalMfa(context);
  context.logs.push("jpvjw_authenticated");
}

async function openProfileRegistration(context: JpVjwLiveAdapterContext): Promise<void> {
  const profileControl = context.page.locator("[formcontrolname='hasJapanesePassport']").first();
  const profileQuestion = context.page.getByText(JP_VJW_JAPANESE_PASSPORT_QUESTION).first();
  if (
    await profileControl.isVisible().catch(() => false) ||
    await profileQuestion.isVisible().catch(() => false)
  ) return;

  let action = context.page.getByRole("button", { name: JP_VJW_YOUR_DETAILS_NAME }).first();
  if (!(await action.isVisible().catch(() => false))) {
    action = context.page.getByText(JP_VJW_YOUR_DETAILS_NAME).first();
  }
  if (!(await action.isVisible().catch(() => false))) {
    return await fail(context, "jp_vjw_profile_entry_missing", "Visit Japan Web user-details action was not visible.");
  }
  await action.click();
  await context.page.waitForFunction(
    (pattern) => new RegExp(pattern, "i").test(document.body.innerText),
    JP_VJW_JAPANESE_PASSPORT_QUESTION.source,
    { timeout: ROUTE_TIMEOUT_MS },
  ).catch(async () => {
    await fail(context, "jp_vjw_profile_form_missing", "Visit Japan Web did not open the user-details form.");
  });
}

async function visibleRadios(page: Page): Promise<Locator[]> {
  const radios = page.locator("input[type='radio']");
  const visible: Locator[] = [];
  for (let index = 0; index < await radios.count(); index += 1) {
    const radio = radios.nth(index);
    if (await radio.isVisible().catch(() => false)) visible.push(radio);
  }
  return visible;
}

async function selectRadioInput(context: JpVjwLiveAdapterContext, input: Locator): Promise<void> {
  const id = await input.getAttribute("id");
  const label = id ? context.page.locator(`label[for='${id}']`).first() : null;
  if (label && await label.isVisible().catch(() => false)) await label.click();
  else await input.click({ force: true });
  if (!(await input.isChecked().catch(() => false))) {
    await fail(context, "jp_vjw_profile_radio_unchecked", "Visit Japan Web did not retain the selected profile answer.");
  }
}

async function answerProfileBooleanPage(
  context: JpVjwLiveAdapterContext,
  controlName: string,
  question: RegExp,
): Promise<boolean> {
  const bodyText = await context.page.locator("body").innerText().catch(() => "");
  if (!question.test(bodyText)) return false;

  let radios = context.page.locator(`[formname='${controlName}'] input[type='radio']`);
  if ((await radios.count()) < 2) {
    radios = context.page.locator(`input[type='radio'][formcontrolname='${controlName}']`);
  }
  if ((await radios.count()) >= 2) {
    await selectRadioInput(context, radios.nth(1));
    return true;
  }

  const unnamedRadios = await visibleRadios(context.page);
  if (unnamedRadios.length !== 2) {
    await fail(
      context,
      "jp_vjw_profile_radio_missing",
      `Visit Japan Web profile question ${controlName} did not expose one unambiguous yes/no group.`,
    );
  }
  await selectRadioInput(context, unnamedRadios[1]);
  return true;
}

async function completeProfileCategoryPages(context: JpVjwLiveAdapterContext): Promise<void> {
  const questions = [
    { controlName: "hasJapanesePassport", question: JP_VJW_JAPANESE_PASSPORT_QUESTION },
    { controlName: "hasReentryPermission", question: JP_VJW_REENTRY_PERMISSION_QUESTION },
    { controlName: "isTaxExemptionEnabled", question: JP_VJW_TAX_FREE_QR_QUESTION },
  ];
  for (let pageNumber = 0; pageNumber < questions.length; pageNumber += 1) {
    const before = await context.page.locator("body").innerText().catch(() => "");
    let answered = false;
    for (const item of questions) {
      answered = await answerProfileBooleanPage(context, item.controlName, item.question) || answered;
    }
    if (!answered) return;
    await clickPrimary(context);
    await context.page.waitForFunction(
      (previous) => document.body.innerText !== previous,
      before,
      { timeout: ROUTE_TIMEOUT_MS },
    ).catch(async () => {
      await fail(context, "jp_vjw_profile_page_not_advanced", "Visit Japan Web did not advance the profile category page.");
    });
  }
}

async function selectManualPassportEntry(context: JpVjwLiveAdapterContext): Promise<void> {
  let manual = context.page.getByRole("radio", { name: JP_VJW_MANUAL_PASSPORT_NAME }).first();
  if (!(await manual.isVisible().catch(() => false))) {
    const methods = context.page.locator("input[type='radio'][formcontrolname='regType']");
    if ((await methods.count()) >= 2) manual = methods.nth(1);
  }
  if (!(await manual.isVisible().catch(() => false))) {
    const methods = await visibleRadios(context.page);
    if (methods.length === 2) manual = methods[1];
  }
  if (!(await manual.isVisible().catch(() => false))) {
    await fail(context, "jp_vjw_manual_passport_option_missing", "Manual passport entry option was not found.");
  }
  await selectRadioInput(context, manual);
  await clickPrimary(context);
  await context.page.locator("[formcontrolname='passportNumber']").first()
    .waitFor({ state: "visible", timeout: ROUTE_TIMEOUT_MS })
    .catch(async () => {
      await fail(context, "jp_vjw_passport_details_form_missing", "Visit Japan Web did not open the passport details form.");
    });
}

async function registerProfile(context: JpVjwLiveAdapterContext): Promise<void> {
  await openProfileRegistration(context);
  const existingProfileText = await context.page.locator("body").innerText().catch(() => "");
  if (
    JP_VJW_CONFIRM_ENTERED_DETAILS_NAME.test(existingProfileText) &&
    JP_VJW_JAPANESE_PASSPORT_QUESTION.test(existingProfileText) &&
    (await visibleRadios(context.page)).length === 0
  ) {
    context.logs.push("jpvjw_profile_registered_reused");
    return;
  }
  await completeProfileCategoryPages(context);
  await selectManualPassportEntry(context);
  await fillControl(context, "passportNumber", context.payload.passportNumber.toUpperCase());
  await fillControl(context, "familyName", context.payload.surname.toUpperCase());
  await fillControl(context, "givenName", context.payload.givenNames.toUpperCase());
  await selectNative(context, "nationality", context.payload.nationality, ["CHN", "China", "中国"]);
  await fillDateParts(context, "dateOfBirth", context.payload.dateOfBirth);
  const optionalProfileSex = context.page.locator("select[formcontrolname='sex']").first();
  if (context.payload.sex && await optionalProfileSex.count()) {
    await selectNative(context, "sex", context.payload.sex, sexAliases(context.payload.sex));
  }
  await fillDateParts(context, "dateOfExpiry", context.payload.passportExpiryDate);
  const optionalOccupation = context.page.locator("select[formcontrolname='occupation']").first();
  if (await optionalOccupation.count()) await selectNative(context, "occupation", occupationCode(context));
  const profileCountry = context.page.locator("input[formcontrolname='countryName']").first();
  if (await profileCountry.count()) await profileCountry.fill(context.payload.residenceCountry.toUpperCase());
  const profileCity = context.page.locator("input[formcontrolname='cityName']").first();
  if (await profileCity.count()) await profileCity.fill(context.payload.residenceCity.toUpperCase());
  await clickPrimary(context, true);
  const next = await waitForRoute(context, ["vjwppr008", "vjwppr009"]);
  if (next.includes("vjwppr008")) {
    await clickPrimary(context);
    await waitForRoute(context, ["vjwppr009"]);
  }
  await clickPrimary(context, true);
  await context.page.waitForFunction(
    (pattern) => Boolean(document.querySelector("app-vjwppr010")) || new RegExp(pattern, "i").test(document.body.innerText),
    JP_VJW_PROFILE_COMPLETE_NAME.source,
    { timeout: ROUTE_TIMEOUT_MS },
  ).catch(async () => {
    await fail(context, "jp_vjw_profile_save_unconfirmed", "Visit Japan Web did not confirm the traveller profile save.");
  });
  context.logs.push("jpvjw_profile_registered");
}

async function fillJapanAddress(context: JpVjwLiveAdapterContext, route: "vjwpti002" | "vjwpic021"): Promise<void> {
  const postalControl = route === "vjwpti002" ? "postalCode" : "postalCode";
  if (context.payload.accommodationPostalCode) {
    await fillControl(context, postalControl, context.payload.accommodationPostalCode.replace(/-/gu, ""));
    const autoButton = context.page.getByRole("button", { name: /邮政编码.*自动|郵便番号.*自動|postal code/i }).first();
    if (await autoButton.isVisible().catch(() => false)) {
      await autoButton.click();
      await context.page.waitForTimeout(600);
    }
  }
  await selectNative(context, "prefecture", context.payload.accommodationPrefecture);
  await selectNative(context, "city", context.payload.accommodationCity);
  await fillControl(context, "address", context.payload.accommodationAddress.toUpperCase());
  const nameControl = route === "vjwpti002" ? "placeOfStay" : "optionalAddress";
  await fillControl(context, nameControl, context.payload.accommodationName.toUpperCase());
  const phoneControl = route === "vjwpti002" ? "telephoneNumberInJapan" : "telephone";
  await fillControl(context, phoneControl, context.payload.accommodationPhone.replace(/[^0-9]/gu, ""));
}

async function openExistingTrip(context: JpVjwLiveAdapterContext, title: string): Promise<boolean> {
  const titleLink = context.page.getByText(title, { exact: true }).first();
  if (!(await titleLink.isVisible().catch(() => false))) return false;
  await titleLink.click();
  await waitForRoute(context, ["vjwpti006"]);
  context.logs.push("jpvjw_existing_trip_reused");
  return true;
}

export async function openJpVjwQrView(
  context: JpVjwLiveAdapterContext,
  action: Locator,
): Promise<void> {
  if (!(await action.isVisible().catch(() => false))) {
    await fail(context, "jp_vjw_qr_action_missing", "Visit Japan Web QR action was not visible.");
  }
  const sourceRoute = currentRoute(context.page);
  if (!sourceRoute.includes("vjwpti006") && !sourceRoute.includes("vjwpic022")) {
    await fail(context, "jp_vjw_qr_action_unexpected_route", "Visit Japan Web QR action appeared on an unexpected route.");
  }

  context.executionContext?.assertOwned();
  const clickedNormally = await action.click({ timeout: 3_000 })
    .then(() => true)
    .catch(() => false);
  if (!clickedNormally) {
    await action.evaluate((element) => (element as HTMLElement).click()).catch(async () => {
      await fail(context, "jp_vjw_qr_action_blocked", "Visit Japan Web QR action could not be activated.");
    });
    context.logs.push("jpvjw_qr_action_dom_fallback");
  }
  await context.page.waitForTimeout(250);
  if (!currentRoute(context.page).includes("vjwpic026")) {
    const agreeAndDisplay = context.page.getByRole("button", { name: JP_VJW_AGREE_DISPLAY_QR_NAME }).first();
    const guideVisible = await agreeAndDisplay.waitFor({ state: "visible", timeout: 3_000 })
      .then(() => true)
      .catch(() => false);
    if (guideVisible && !currentRoute(context.page).includes("vjwpic026")) {
      context.executionContext?.assertOwned();
      await agreeAndDisplay.click();
      context.logs.push("jpvjw_qr_procedure_guide_confirmed");
    }
  }
  await waitForRoute(context, ["vjwpic026"]);
}

async function openNewTripRegistration(context: JpVjwLiveAdapterContext): Promise<void> {
  const titleControl = context.page.locator("[formcontrolname='travelTitle']").first();
  if (await titleControl.isVisible().catch(() => false)) return;

  let action = context.page.getByRole("button", { name: JP_VJW_NEW_TRIP_NAME }).first();
  if (!(await action.isVisible().catch(() => false))) {
    action = context.page.getByText(JP_VJW_NEW_TRIP_NAME).first();
  }
  if (!(await action.isVisible().catch(() => false))) {
    await fail(context, "jp_vjw_new_trip_action_missing", "Visit Japan Web new planned entry/return action was not visible.");
  }
  await action.click();
  await context.page.waitForTimeout(500);

  const noCopy = context.page.getByRole("radio", { name: JP_VJW_NO_COPY_TRIP_NAME }).first();
  if (await noCopy.isVisible().catch(() => false)) {
    await selectRadioInput(context, noCopy);
    await clickPrimary(context);
  }
  await titleControl.waitFor({ state: "visible", timeout: ROUTE_TIMEOUT_MS }).catch(async () => {
    await fail(context, "jp_vjw_trip_form_missing", "Visit Japan Web did not open the planned entry/return form.");
  });
}

async function registerTrip(context: JpVjwLiveAdapterContext, title: string): Promise<void> {
  await openNewTripRegistration(context);
  await fillControl(context, "travelTitle", title);
  await fillControl(context, "arrivalSheduleDate", context.payload.arrivalDate);
  const airlineCode = context.payload.arrivalAirline.trim().toUpperCase().match(/^[A-Z0-9]{2}/u)?.[0]
    ?? context.payload.arrivalAirline.trim();
  await selectNative(context, "airlineCompany", airlineCode, [context.payload.arrivalAirline]);
  await fillControl(context, "flightNumber", context.payload.flightNumber);
  const departure = context.page.locator("#textboxDeparture").first();
  if (!(await departure.count())) await fail(context, "jp_vjw_departure_autocomplete_missing", "Departure-point autocomplete was not found.");
  const departureOutcome = await chooseJpVjwAutocomplete(
    context,
    departure,
    context.payload.departureCityOrPort.toUpperCase(),
    "departure point",
  );
  if (departureOutcome === "selected") await clickPrimary(context);
  await waitForRoute(context, ["vjwpti002"]);
  await fillJapanAddress(context, "vjwpti002");
  await clickPrimary(context);
  await waitForRoute(context, ["vjwpti004"]);
  await clickPrimary(context, true);

  const confirmationHeading = context.page.getByText(JP_VJW_TRIP_REGISTERED_NAME).first();
  const toProcedureButton = context.page.getByRole("button", { name: JP_VJW_TO_ENTRY_PROCEDURE_NAME }).first();
  const deadline = Date.now() + ROUTE_TIMEOUT_MS;
  let confirmation: "modal" | "legacy" | "dashboard" | null = null;
  while (Date.now() < deadline) {
    const route = currentRoute(context.page);
    if (route.includes("vjwpti006")) {
      confirmation = "dashboard";
      break;
    }
    if (
      route.includes("vjwpti005")
      && await context.page.locator("app-vjwpti005").first().isVisible().catch(() => false)
    ) {
      confirmation = "legacy";
      break;
    }
    if (
      await confirmationHeading.isVisible().catch(() => false)
      && await toProcedureButton.isVisible().catch(() => false)
    ) {
      confirmation = "modal";
      break;
    }
    await context.page.waitForTimeout(200);
  }

  if (!confirmation) {
    await fail(context, "jp_vjw_trip_save_unconfirmed", "Visit Japan Web did not confirm the trip save.");
  }
  if (confirmation === "modal") {
    context.executionContext?.assertOwned();
    await toProcedureButton.click();
    await waitForRoute(context, ["vjwpti006"]);
    context.logs.push("jpvjw_trip_registered_modal_confirmed");
  } else if (confirmation === "legacy") {
    await navigateRoute(context, "vjwpti006");
    context.logs.push("jpvjw_trip_registered_legacy_confirmed");
  } else {
    context.logs.push("jpvjw_trip_registered_dashboard_confirmed");
  }
  context.logs.push("jpvjw_trip_registered");
}

export async function clickImmigrationAndCustoms(context: JpVjwLiveAdapterContext): Promise<void> {
  const action = context.page.getByRole("button", { name: JP_VJW_IMMIGRATION_CUSTOMS_ACTION_NAME }).first();
  if (!(await action.isVisible().catch(() => false))) {
    await fail(context, "jp_vjw_immigration_customs_action_missing", "Immigration and customs action was not visible on the trip dashboard.");
  }
  await action.click();
  await context.page.waitForTimeout(250);
  if (!currentRoute(context.page).includes("vjwpic004")) {
    const introNext = context.page.getByRole("button", { name: JP_VJW_NEXT_NAME }).first();
    const introVisible = await introNext.waitFor({ state: "visible", timeout: 3_000 })
      .then(() => true)
      .catch(() => false);
    if (introVisible && !currentRoute(context.page).includes("vjwpic004")) {
      context.executionContext?.assertOwned();
      await introNext.click();
      context.logs.push("jpvjw_immigration_customs_intro_confirmed");
    }
  }
  await waitForRoute(context, ["vjwpic004"]);
}

export async function confirmJpVjwDeclarationSave(context: JpVjwLiveAdapterContext): Promise<void> {
  const completionHeading = context.page.getByText(JP_VJW_DECLARATION_COMPLETE_NAME).first();
  const backToProcedure = context.page.getByRole("button", { name: JP_VJW_BACK_TO_ENTRY_PROCEDURE_NAME }).first();
  const deadline = Date.now() + ROUTE_TIMEOUT_MS;
  let confirmation: "modal" | "legacy" | "dashboard" | null = null;
  while (Date.now() < deadline) {
    const route = currentRoute(context.page);
    if (route.includes("vjwpti006")) {
      confirmation = "dashboard";
      break;
    }
    if (
      route.includes("vjwpic022")
      && await context.page.locator("app-vjwpic022").first().isVisible().catch(() => false)
    ) {
      confirmation = "legacy";
      break;
    }
    if (
      await completionHeading.isVisible().catch(() => false)
      && await backToProcedure.isVisible().catch(() => false)
    ) {
      confirmation = "modal";
      break;
    }
    await context.page.waitForTimeout(200);
  }

  if (!confirmation) {
    await fail(context, "jp_vjw_definitive_save_unconfirmed", "Visit Japan Web did not confirm the definitive declaration save.");
  }
  if (confirmation === "modal") {
    context.executionContext?.assertOwned();
    await backToProcedure.click();
    await waitForRoute(context, ["vjwpti006"]);
    context.logs.push("jpvjw_declaration_registered_modal_confirmed");
  } else if (confirmation === "legacy") {
    context.logs.push("jpvjw_declaration_registered_legacy_confirmed");
  } else {
    context.logs.push("jpvjw_declaration_registered_dashboard_confirmed");
  }
}

function assertSupportedCustomsPath(context: JpVjwLiveAdapterContext): void {
  const values = Object.entries(context.payload.customsAnswers)
    .filter(([key]) => key !== "declarationConfirmed")
    .map(([, value]) => value);
  if (values.some((value) => value === "yes")) {
    throw new JpVjwPortalError(
      "Visit Japan Web affirmative customs detail branches require additional item-level answers.",
      {
        code: "jp_vjw_affirmative_customs_details_required",
        screenshotPaths: context.screenshots,
        logs: context.logs,
      },
    );
  }
}

async function completeImmigrationAndCustoms(context: JpVjwLiveAdapterContext): Promise<string> {
  assertSupportedCustomsPath(context);
  await selectNative(context, "occupation", occupationCode(context));
  await fillControl(context, "countryName", context.payload.residenceCountry.toUpperCase());
  await fillControl(context, "cityName", context.payload.residenceCity.toUpperCase());
  await fillControl(context, "immigrationDate", context.payload.arrivalDate);
  await fillControl(context, "flightNo", `${context.payload.arrivalAirline}${context.payload.flightNumber}`.replace(/\s+/gu, ""));
  const departure = context.page.locator("#textboxDeparture").first();
  const departureOutcome = await chooseJpVjwAutocomplete(
    context,
    departure,
    context.payload.departureCityOrPort.toUpperCase(),
    "departure point",
  );
  if (departureOutcome === "selected") await clickPrimary(context);
  const afterBasic = await waitForRoute(context, ["vjwpic021", "vjwpic043"]);
  if (afterBasic.includes("vjwpic043")) {
    await setRadio(context, "answer", "no");
    await clickPrimary(context);
    await waitForRoute(context, ["vjwpic021"]);
  }
  await fillJapanAddress(context, "vjwpic021");
  await clickPrimary(context);
  await waitForRoute(context, ["vjwpic005"]);
  await selectNative(context, "purposeOfTravel", context.payload.purposeOfVisit, ["0", "Tourism", "旅游"]);
  const years = context.page.locator("[formcontrolname='durationStayYears']").first();
  if (await years.count()) await years.fill("0");
  const months = context.page.locator("[formcontrolname='durationStayMonths']").first();
  if (await months.count()) await months.fill("0");
  await fillControl(context, "durationStayDays", String(context.payload.plannedStayDays));
  await clickPrimary(context);
  await waitForRoute(context, ["vjwpic006"]);
  await setRadio(context, "question01", context.payload.immigrationAnswers.hasBeenDeported);
  await setRadio(context, "question02", context.payload.immigrationAnswers.hasCriminalRecord);
  await setRadio(context, "question03", context.payload.immigrationAnswers.hasControlledSubstancesOrWeapons);
  await clickPrimary(context);
  await waitForRoute(context, ["vjwpic009"]);
  const pages: Array<{ route: string; control: string; answer: JpVjwYesNo; next: string }> = [
    { route: "vjwpic009", control: "answer", answer: context.payload.customsAnswers.hasProhibitedGoods, next: "vjwpic010" },
    { route: "vjwpic010", control: "answer", answer: context.payload.customsAnswers.hasRestrictedGoods, next: "vjwpic011" },
    { route: "vjwpic011", control: "answer", answer: context.payload.customsAnswers.hasGoldOrGoldProducts, next: "vjwpic012" },
    { route: "vjwpic012", control: "answer", answer: context.payload.customsAnswers.hasDutiableGoods, next: "vjwpic046" },
  ];
  for (const step of pages) {
    if (!currentRoute(context.page).includes(step.route)) await waitForRoute(context, [step.route]);
    await setRadio(context, step.control, step.answer);
    await clickPrimary(context);
    await waitForRoute(context, [step.next]);
  }
  await setRadio(context, "answer01", context.payload.customsAnswers.hasCommercialGoods);
  await setRadio(context, "answer02", context.payload.customsAnswers.hasGoodsForOtherPerson);
  await setRadio(context, "answer03", context.payload.customsAnswers.hasCashOrValuablesOverThreshold);
  await setRadio(context, "answer04", context.payload.customsAnswers.hasUnaccompaniedBaggage);
  await clickPrimary(context);
  await waitForRoute(context, ["vjwpic019"]);
  const confirmation = context.page.locator("input[formcontrolname='confirmChk']").first();
  if (!(await confirmation.count())) await fail(context, "jp_vjw_final_confirmation_missing", "Final Visit Japan Web declaration confirmation was not found.");
  const confirmationId = await confirmation.getAttribute("id");
  const confirmationLabel = confirmationId ? context.page.locator(`label[for='${confirmationId}']`).first() : null;
  if (confirmationLabel && await confirmationLabel.count()) await confirmationLabel.click();
  else await confirmation.check({ force: true });
  context.executionContext?.assertOwned();
  const submittedAt = new Date().toISOString();
  await clickPrimary(context, true);
  await confirmJpVjwDeclarationSave(context);
  let qrAction = context.page.getByRole("button", { name: JP_VJW_QR_ACTION_NAME }).first();
  if (!(await qrAction.isVisible().catch(() => false))) {
    qrAction = context.page.getByText(JP_VJW_QR_ACTION_NAME).first();
  }
  await openJpVjwQrView(context, qrAction);
  return submittedAt;
}

async function captureQr(context: JpVjwLiveAdapterContext): Promise<string> {
  const qr = context.page.locator("qrcode img, .viewer-qrcode img, .qrcode img").first();
  await qr.waitFor({ state: "visible", timeout: ROUTE_TIMEOUT_MS }).catch(async () => {
    await fail(context, "jp_vjw_qr_element_missing", "Official Visit Japan Web QR element was not visible.");
  });
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "viza-jp-vjw-qr-"));
  const filePath = path.join(directory, `official-qr-${Date.now()}.png`);
  await qr.screenshot({ path: filePath });
  context.qrCodes.push(filePath);
  return filePath;
}

export async function submitJpVjwLive(context: JpVjwLiveAdapterContext): Promise<JpVjwLiveAdapterResult> {
  context.executionContext?.assertOwned();
  await ensureAuthenticated(context);
  const title = `VIZA-${context.payload.applicationId.slice(0, 8).toUpperCase()}`;
  const existingTrip = await openExistingTrip(context, title);
  if (!existingTrip) {
    await registerProfile(context);
    await navigateRoute(context, "vjwpco001");
    if (!(await openExistingTrip(context, title))) await registerTrip(context, title);
  }
  const existingQr = context.page.getByRole("button", { name: JP_VJW_QR_ACTION_NAME }).first();
  const declarationAction = context.page.getByRole("button", { name: JP_VJW_IMMIGRATION_CUSTOMS_ACTION_NAME }).first();
  const declarationStatus = await declarationAction.innerText().catch(() => "");
  let submittedAt = new Date().toISOString();
  if (
    await existingQr.isVisible().catch(() => false)
    && isJpVjwDeclarationRegistered(declarationStatus)
  ) {
    await openJpVjwQrView(context, existingQr);
    context.logs.push("jpvjw_existing_official_qr_reused");
  } else {
    await clickImmigrationAndCustoms(context);
    submittedAt = await completeImmigrationAndCustoms(context);
  }
  const qrArtifactPath = await captureQr(context);
  const bodyText = (await context.page.locator("body").innerText()).replace(/\s+/gu, " ").trim().slice(0, 2_000);
  context.logs.push("jpvjw_official_qr_captured");
  return {
    portalUrl: context.page.url(),
    referenceNumber: null,
    submittedAt,
    qrArtifactPath,
    bodyText,
  };
}
