import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";

const TW_SRC_DIR = join(process.cwd(), "src", "tw");
const SRC_DIR = join(process.cwd(), "src");

async function readTwSource(file: string): Promise<string> {
  return readFile(join(TW_SRC_DIR, file), "utf8");
}

describe("Taiwan runner compliance boundary", () => {
  it("never solves the official final CAPTCHA or clicks 確認資料 (product policy 2026-11)", async () => {
    const [applySource, indexSource, captchaSource, repairSource, haltRunnerSource] = await Promise.all([
      readTwSource("apply.ts"),
      readTwSource("index.ts"),
      readTwSource("captcha.ts"),
      readTwSource("repair-loop.ts"),
      readFile(join(SRC_DIR, "queue", "halt-runners.ts"), "utf8"),
    ]);
    const runtimeSource = `${applySource}\n${indexSource}\n${captchaSource}\n${repairSource}\n${haltRunnerSource}`;

    assert.doesNotMatch(
      runtimeSource,
      /clickTwFinalSubmit|solveTwCaptchaAndSubmit|solveTwCaptchaForSubmit|solveAndFillTwCaptchaOnce|readReceipt:|mode:\s*"submit"/,
    );
    assert.match(captchaSource, /export async function assertTwFinalCaptchaLeftForApplicant/);
    assert.match(applySource, /assertReadyForApplicant:\s*\(\)\s*=>\s*assertTwFinalCaptchaLeftForApplicant\(page\)/);
    const readyCheck = captchaSource.slice(
      captchaSource.indexOf("export async function assertTwFinalCaptchaLeftForApplicant"),
      captchaSource.indexOf("async function isTwCaptchaBoundaryVisible"),
    );
    assert.doesNotMatch(readyCheck, /solveImageCaptcha|\.fill\(|\.click\(|press/);
    assert.equal(runtimeSource.includes("../captcha/two-captcha"), false);
  });

  it("stops with the final CAPTCHA empty and keeps the Browserbase session only for a handoff", async () => {
    const [applySource, sessionSource] = await Promise.all([readTwSource("apply.ts"), readTwSource("session.ts")]);

    assert.match(applySource, /runTwRepairLoop/);
    assert.match(applySource, /collectTwOfficialValidationIssues\(page\)/);
    assert.match(applySource, /status:\s*"stopped_at_captcha"/);
    assert.match(applySource, /"ready_for_applicant"/);
    assert.match(applySource, /finally\s*{[\s\S]*session\.close\(\)[\s\S]*if \(!applicantHandoff\) await session\.release\(\)/);
    assert.match(sessionSource, /keepAlive:\s*true/);
    assert.match(sessionSource, /prefix:\s*"TW_ENTRY_PERMIT"/);
    // Closing the context would close the page the applicant takes over.
    assert.match(sessionSource, /close: sessionId \? makeDisconnector\(browser\)/);
  });

  it("canonical dispatch metadata exposes Taiwan as a runner_job applicant handoff path", async () => {
    const [registrySource, dispatchSource, runnerSource] = await Promise.all([
      readFile(join(SRC_DIR, "country-submissions", "registry.ts"), "utf8"),
      readFile(join(SRC_DIR, "queue", "dispatch.ts"), "utf8"),
      readTwSource("runner.ts"),
    ]);

    const taiwanRegistryBlock = registrySource.slice(
      registrySource.indexOf('countryCode: "TW"'),
      registrySource.indexOf('countryCode: "KR"'),
    );
    assert.match(taiwanRegistryBlock, /realSubmitAvailable:\s*true/);
    assert.match(taiwanRegistryBlock, /routeStatus:\s*"runner_job_dispatched"/);
    assert.match(taiwanRegistryBlock, /fail-closed official receipt capture/);
    assert.match(taiwanRegistryBlock, /hands the live session to the applicant/);
    assert.match(dispatchSource, /taiwan:\s*\(a,\s*j,\s*execution\)\s*=>\s*runTaiwan\(a,\s*j,\s*execution\)/);
    assert.match(dispatchSource, /official receipt/);
    assert.match(runnerSource, /fillTwEntryPermitApplication/);
  });

  it("uses application email verification by default and gates official login only when a login page appears", async () => {
    const applySource = await readTwSource("apply.ts");
    const authSource = await readTwSource("auth.ts");
    const haltRunnerSource = await readFile(join(SRC_DIR, "queue", "halt-runners.ts"), "utf8");

    assert.match(authSource, /export interface TwOfficialLoginProvider/);
    assert.match(authSource, /export interface TwOfficialLoginOtpProvider/);
    assert.match(authSource, /createTwOfficialLoginOtpProviderFromEnvironment/);
    assert.match(authSource, /export interface TwEmailOtpProvider/);
    assert.match(authSource, /twFailClosedOfficialLoginProvider/);
    assert.doesNotMatch(authSource, /twNoopOfficialLoginProvider|status:\s*"skipped"|authorized_login_skipped/);
    assert.match(applySource, /maybeCompleteOfficialLoginIfPresent/);
    assert.match(applySource, /isTwOfficialLoginPage/);
    assert.match(applySource, /officialLoginProvider\.completeLogin\(page/);
    assert.match(applySource, /otpProvider:\s*officialLoginOtpProvider/);
    assert.match(applySource, /await clickEnterApplication\(page,\s*\{\s*allowEmailVerifyBoundary:\s*true\s*\}\)/);
    assert.ok(
      applySource.indexOf("await clickEnterApplication(page, { allowEmailVerifyBoundary: true })") <
        applySource.indexOf("await acceptTermsModal(page)"),
    );
    assert.match(applySource, /method:\s*"application_email_verification"/);
    assert.match(applySource, /otpProvider\.waitForEmailOtp/);
    assert.match(applySource, /email,\s*sentAfter,\s*timeoutMs/);
    assert.match(applySource, /email_verification:\s*"email"/);
    assert.match(applySource, /email_verification_code:\s*"verifyCode"/);
    assert.match(applySource, /fillTwVerificationEmail/);
    assert.match(applySource, /fillTwVerificationCode/);
    assert.match(applySource, /solveTwEmailCaptchaAndSendCodeWithRetry\(page,\s*\{\s*timeoutMs\s*\}\)/);
    assert.ok(
      applySource.indexOf("await fillTwVerificationEmail(page, email, audit)") <
        applySource.indexOf("solveTwEmailCaptchaAndSendCodeWithRetry(page"),
    );
    assert.ok(
      applySource.indexOf("solveTwEmailCaptchaAndSendCodeWithRetry(page") <
        applySource.indexOf("otpProvider.waitForEmailOtp"),
    );
    assert.match(haltRunnerSource, /officialLoginProvider:\s*createTwOfficialLoginProviderFromEnvironment\(\)/);
    assert.match(haltRunnerSource, /officialLoginOtpProvider:\s*createTwOfficialLoginOtpProviderFromEnvironment\(\)/);
    assert.match(haltRunnerSource, /twApplicationInboxAlias\(applicationId\)/);
    assert.match(haltRunnerSource, /"viza\.it\.com"/);
    assert.doesNotMatch(haltRunnerSource, /haggstorm\.com/);
  });

  it("solves only the email send-code CAPTCHA", async () => {
    const [applySource, captchaSource] = await Promise.all([
      readTwSource("apply.ts"),
      readTwSource("captcha.ts"),
    ]);

    assert.match(captchaSource, /solveTwEmailCaptchaAndSendCodeWithRetry/);
    assert.match(captchaSource, /TW_EMAIL_CAPTCHA_BOUNDARY/);
    assert.match(captchaSource, /input\[name='captchaToken'\]/);
    assert.match(captchaSource, /sendButtonText:\s*"寄送驗證碼"/);
    assert.match(captchaSource, /reportBadCaptcha/);
    assert.match(captchaSource, /status:\s*"wrong_answer"/);
    assert.match(captchaSource, /status:\s*"sent",\s*solve/);
    assert.match(captchaSource, /if \(hasCaptcha\)/);
    assert.doesNotMatch(
      captchaSource.slice(
        captchaSource.indexOf("export async function solveTwEmailCaptchaAndSendCodeOnce"),
        captchaSource.indexOf("Product policy (2026-11): the applicant solves the official final CAPTCHA"),
      ),
      /確認資料|submitButtonText/,
    );
    assert.ok(
      applySource.indexOf("solveTwEmailCaptchaAndSendCodeWithRetry(page") <
        applySource.indexOf("otpProvider.waitForEmailOtp"),
    );
  });

  it("persists only sanitized CAPTCHA-boundary metadata", async () => {
    const metadataSource = await readTwSource("run-metadata.ts");
    const diagnosticsSource = await readTwSource("diagnostics.ts");

    assert.match(metadataSource, /fieldVerification/);
    assert.match(metadataSource, /pageFingerprint/);
    assert.match(metadataSource, /urlPath/);
    assert.doesNotMatch(metadataSource, /inputValue|expectedValue|actualValue|cookie|storageState/i);
    assert.match(diagnosticsSource, /tryCaptureTwMaskedScreenshot/);
    assert.match(diagnosticsSource, /mask:\s*\[/);
  });

  it("guards Taiwan prepare with submitted, active-job, and open-handoff state", async () => {
    const [haltRunnerSource, guardSource] = await Promise.all([
      readFile(join(SRC_DIR, "queue", "halt-runners.ts"), "utf8"),
      readTwSource("prepare-guard.ts"),
    ]);

    assert.match(haltRunnerSource, /requirePoolExecutionIdentity\(execution, jobId, "taiwan runner"\)/);
    assert.match(haltRunnerSource, /prepareTwEntryPermitApplication\(applicationId, \{ currentJobId: identity\.jobId \}\)/);
    assert.match(haltRunnerSource, /\.eq\("application_id", applicationId\)/);
    assert.match(haltRunnerSource, /\.eq\("country", "taiwan"\)/);
    assert.match(haltRunnerSource, /TW_ACTIVE_RUNNER_JOB_STATUSES/);
    assert.match(haltRunnerSource, /\.eq\("handoff_kind", "official_applicant_final_submit"\)/);
    assert.match(guardSource, /result\?\.country === "TW" && result\.status === "submitted"/);
    assert.match(guardSource, /job\.id !== snapshot\.currentJobId/);
    assert.match(guardSource, /activeHandoffs/);
  });

  it("requires both audited VIZA terms authorizations and opens a runner_job handoff", async () => {
    const [haltRunnerSource, consentSource, termsSource, applySource] = await Promise.all([
      readFile(join(SRC_DIR, "queue", "halt-runners.ts"), "utf8"),
      readTwSource("official-terms-consent.ts"),
      readTwSource("terms-modal.ts"),
      readTwSource("apply.ts"),
    ]);

    assert.match(haltRunnerSource, /loadTwOfficialTermsConsent\(identity\.jobId, applicationId\)/);
    assert.match(haltRunnerSource, /applicantHandoff:\s*true/);
    assert.match(haltRunnerSource, /officialTermsConsent/);
    assert.match(haltRunnerSource, /openOfficialApplicantJobHandoff\(supabase/);
    assert.match(haltRunnerSource, /if \(!opened\) await releaseBrowserbaseCloudSession\(handoff\.sessionId\)/);
    assert.match(applySource, /if \(options\.applicantHandoff\) \{[\s\S]*assertTwOfficialTermsConsentAudit/);
    assert.match(applySource, /if \(err instanceof RunnerJobOwnershipLostError\) throw err/);
    assert.match(consentSource, /entryPromptAccepted !== true/);
    assert.match(consentSource, /termsModalAccepted !== true/);
    assert.match(consentSource, /viza_final_confirmation/);
    assert.match(termsSource, /await ensureTermsCheckboxChecked/);
    assert.ok(
      termsSource.indexOf("await ensureTermsCheckboxChecked") <
        termsSource.indexOf("await okButton.click"),
    );
  });

  it("uses the shared official handoff, not the legacy Taiwan handoff runtime", async () => {
    const [sessionSource, indexSource, haltRunnerSource, flyTemplate, deployCountry, secretSync] = await Promise.all([
      readTwSource("session.ts"),
      readTwSource("index.ts"),
      readFile(join(SRC_DIR, "queue", "halt-runners.ts"), "utf8"),
      readFile(join(process.cwd(), "deploy", "fly", "fly.country.toml.template"), "utf8"),
      readFile(join(process.cwd(), "scripts", "fly", "deploy-country.sh"), "utf8"),
      readFile(join(process.cwd(), "scripts", "fly", "sync-runtime-secrets.sh"), "utf8"),
    ]);

    assert.doesNotMatch(indexSource, /registerTwApplicantHandoff|waitForTwApplicantSubmission/);
    assert.doesNotMatch(haltRunnerSource, /open_tw_applicant_handoff|taiwan_applicant_final_submit/);
    assert.doesNotMatch(sessionSource, /handoffTimeoutSeconds/);
    assert.match(sessionSource, /OFFICIAL_HANDOFF_SESSION_TIMEOUT_SECONDS/);
    assert.match(flyTemplate, /TW_ENTRY_PERMIT_BROWSERBASE_ENABLED = "__TW_ENTRY_PERMIT_BROWSERBASE_ENABLED__"/);
    assert.match(deployCountry, /if \[\[ "\$country" == "taiwan" \]\]; then tw_browserbase="true"; fi/);
    const taiwanSecrets = secretSync.slice(
      secretSync.indexOf("taiwan)"),
      secretSync.indexOf("united_states)"),
    );
    assert.match(taiwanSecrets, /BROWSERBASE_API_KEY/);
    assert.match(taiwanSecrets, /TWOCAPTCHA_API_KEY/);
  });

  it("exposes a no-job local pre-submit CLI that never opens a handoff", async () => {
    const [scriptSource, haltRunnerSource] = await Promise.all([
      readFile(join(process.cwd(), "scripts", "run-tw-pre-submit-e2e.ts"), "utf8"),
      readFile(join(SRC_DIR, "queue", "halt-runners.ts"), "utf8"),
    ]);

    assert.match(scriptSource, /prepareTwEntryPermitApplication/);
    assert.match(scriptSource, /fillTwEntryPermitApplication/);
    assert.doesNotMatch(scriptSource, /applicantHandoff/);
    assert.match(scriptSource, /new tw\.TwInboxEmailOtpProvider\(\{\s*markProcessed:\s*false\s*\}\)/);
    assert.doesNotMatch(scriptSource, /runner_job|writeSubmissionResult|insert\(/);
    assert.doesNotMatch(haltRunnerSource, /stopBeforeFinalSubmit/);
    // The dry-run-only bypass must never reach the production runner.
    const runnerBody = haltRunnerSource.slice(
      haltRunnerSource.indexOf("export const runTwHalt"),
      haltRunnerSource.indexOf("export async function prepareTwEntryPermitApplication"),
    );
    assert.doesNotMatch(runnerBody, /localDryRunIgnoreEarlierSubmit/);
    assert.doesNotMatch(scriptSource, /openOfficialApplicantJobHandoff|applicantHandoff:\s*true/);
  });
});
