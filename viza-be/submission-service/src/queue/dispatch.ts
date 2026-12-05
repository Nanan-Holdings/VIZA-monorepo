/**
 * Canonical country dispatch table for the runner_job consumer (QUE-001).
 *
 * Maps a `runner_job.country` value to an async `runOne(applicationId)`
 * handler. The worker's JobHandler (QUE-003) looks up the country here and
 * delegates. Countries without a runner throw `UnsupportedCountryError` so
 * the worker dead-letters cleanly instead of silently dropping a paid order.
 *
 * Result normalization (QUE-005): a runner that halts before government
 * payment/signature resolves to a `halted_before_pay` outcome — the worker
 * treats a normal return as `succeeded`. Retryable portal failures
 * (`blocked`, `anti_bot_gate`) throw `RetryableRunnerError`; applicant-blocking
 * conditions throw `NeedsHumanError`.
 */
import { runLegacy as runVietnamLegacy, runOne as runVietnam } from "../vietnam/runner.js";
import { runIndia, runSriLanka, runCambodia, runLaos, runSouthAfrica } from "../runners/legacy-prefill-adapters.js";
import { runOne as runUs } from "../ceac/runner.js";
import { runOne as runUk } from "../uk/runner.js";
import { runOne as runAu } from "../au/runner.js";
import { runOne as runFrance } from "../france-visas/runner.js";
import { runOne as runEgypt } from "../egypt/runner.js";
import { runOne as runItaly } from "../italy-vfs-cn/runner.js";
import { runOne as runSaudi } from "../sa/runner.js";
import { runOne as runMalaysia } from "../my/runner.js";
import { runOne as runJapan } from "../jp/runner.js";
import { runOne as runKorea } from "../kr/runner.js";
import { runOne as runCanada } from "../ca/runner.js";
import { runOne as runTurkey } from "../tr/runner.js";
import { runOne as runThailand } from "../th/runner.js";
import { runOne as runSingapore } from "../sg/runner.js";
import { runOne as runUae } from "../ae/runner.js";
import { runOne as runTaiwan } from "../tw/runner.js";
import { runArrivalCardPoolFlow } from "./arrival-card-runners.js";
import { runAutomatedPortalPoolFlow } from "./automated-portal-runners.js";
import { runKoreaEformBackground } from "./korea-eform-runner.js";
import { runOne as runPhilippines } from "../ph-etravel/runner-job.js";
import { requirePoolExecutionIdentity } from "./execution-context.js";

// Types + error classes live in the leaf module ./types.js to avoid an
// import cycle (runners import these; dispatch imports runners). Re-exported
// here for back-compat with existing `from "./dispatch.js"` imports.
export {
  UnsupportedCountryError,
  RetryableRunnerError,
  NeedsHumanError,
  type DispatchOutcome,
  type RunOne,
} from "./types.js";
import {
  UnsupportedCountryError,
  RetryableRunnerError,
  NeedsHumanError,
  type DispatchOutcome,
  type RunOne,
} from "./types.js";

/* Dedicated-CanonicalAnswers adapters live in runners/legacy-prefill-adapters.ts (RUN-IN/LK/KH/LA/ZA-001). */

/** Country code that is not yet wired — throws on invocation. */
function unsupported(country: string): RunOne {
  return async () => {
    throw new UnsupportedCountryError(country);
  };
}

/* --------------------------- Dispatch table --------------------------- */

/** The 17 launch countries (canonical codes). */
export const LAUNCH_COUNTRIES = [
  "indonesia",
  "egypt",
  "australia",
  "saudi_arabia",
  "united_kingdom",
  "vietnam",
  "malaysia",
  "japan",
  "united_states",
  "canada",
  "turkey",
  "thailand",
  "singapore",
  "united_arab_emirates",
  "france",
  "italy",
  "india",
  "taiwan",
  "south_korea",
] as const;

export type LaunchCountry = (typeof LAUNCH_COUNTRIES)[number];

/**
 * Country → runOne. Includes the 17 launch countries plus the additional
 * prefill-capable countries that already have runners (Sri Lanka, Cambodia,
 * Laos, South Africa). `united_states`, `united_kingdom`, `france`,
 * `australia` are halt-via-legacy-queue and get real runOne wrappers in
 * QUE-005; `saudi_arabia` and `japan` have no runner yet.
 */
export const DISPATCH: Record<string, RunOne> = {
  // RUN-EG-001: dedicated Egypt fill runner (replaces generic t3 scaffold).
  egypt: (a, j) => runEgypt(a, j),
  // RUN-IT-001: dedicated Italy VFS (CN corridor) runner (replaces generic t3 scaffold).
  italy: (a, j) => runItaly(a, j),
  // RUN-TH-001: dedicated Thailand runner (shared core).
  thailand: (a, j) => runThailand(a, j),
  singapore: (a, j) => runSingapore(a, j),
  // RUN-MY-001: dedicated Malaysia eVISA/MDAC runner (replaces generic t3 scaffold).
  malaysia: (a, j) => runMalaysia(a, j),
  // RUN-TR-001 / RUN-AE-001: dedicated Türkiye + UAE runners (shared core).
  turkey: (a, j) => runTurkey(a, j),
  united_arab_emirates: (a, j) => runUae(a, j),
  // RUN-CA-001: dedicated Canada runner (shared core).
  canada: (a, j) => runCanada(a, j),
  india: (a, j) => runIndia(a, j),
  sri_lanka: (a, j) => runSriLanka(a, j),
  cambodia: (a, j) => runCambodia(a, j),
  laos: (a, j) => runLaos(a, j),
  south_africa: (a, j) => runSouthAfrica(a, j),
  vietnam: (a, j) => runVietnamLegacy(a, j),
  // QUE-005: halt-before-gov-pay countries, wired to their orchestrators.
  united_states: (a, j) => runUs(a, j),
  united_kingdom: (a, j) => runUk(a, j),
  france: (a, j) => runFrance(a, j),
  australia: (a, j) => runAu(a, j),
  // RUN-SA-001: Saudi Arabia e-Visa runner (built from scratch).
  saudi_arabia: (a, j) => runSaudi(a, j),
  // RUN-JP-001: Japan paper-pack runner (paper_ready terminal, no online submit).
  japan: (a, j) => runJapan(a, j),
  // Taiwan Online Entry Permit: canonical runner_job path. The runner fills
  // one keepAlive Browserbase session (solving only the email send-code
  // CAPTCHA), stops with the official final CAPTCHA empty, and opens an
  // official applicant handoff. The applicant clicks "確認資料" themselves;
  // the handoff watcher records submitted only from the official receipt.
  taiwan: (a, j, execution) => runTaiwan(a, j, execution),
  // PH eTravel ordinary arrival: canonical runner_job is deliberately
  // preflight/recovery-first and always keeps official final Submit disabled.
  philippines: (a, j) => runPhilippines(a, j),
  // RUN-KR-001: Korea C-3-9 paper/KVAC readiness result; live e-Form remains gated.
  south_korea: (a, j) => runKorea(a, j),
};

export const POOL_FLOW_COUNTRIES = {
  vn_evisa: "vietnam",
  vn_prearrival: "vietnam",
  sgac: "singapore",
  mdac: "malaysia",
  tdac: "thailand",
  kr_arrival_card: "south_korea",
  kr_eform: "south_korea",
  tw_entry_permit: "taiwan",
  jp_vjw: "japan",
  ke_eta: "kenya",
} as const;

export interface PoolFlowDispatchDependencies {
  runVietnam: RunOne;
  runSingapore: RunOne;
  runTaiwan: RunOne;
  runArrivalCardPoolFlow: typeof runArrivalCardPoolFlow;
  runAutomatedPortalPoolFlow?: typeof runAutomatedPortalPoolFlow;
  runKoreaEformBackground: typeof runKoreaEformBackground;
}

/**
 * Build the shared-pool wrappers with injectable leaf runners. Besides
 * keeping the production table explicit, this gives the queue contract tests
 * a real execution path to prove that the ownership context reaches every
 * pool flow without launching a browser or touching Supabase.
 */
export function createPoolFlowDispatch(
  dependencies: PoolFlowDispatchDependencies = {
    runVietnam,
    runSingapore,
    runTaiwan,
    runArrivalCardPoolFlow,
    runAutomatedPortalPoolFlow,
    runKoreaEformBackground,
  },
): Record<string, RunOne> {
  return {
    vn_evisa: (applicationId, jobId, execution) => {
      const identity = requirePoolExecutionIdentity(execution, jobId, "vn_evisa pool dispatch");
      return dependencies.runVietnam(applicationId, identity.jobId, identity.executionContext);
    },
    vn_prearrival: (applicationId, jobId, execution) => {
      const identity = requirePoolExecutionIdentity(execution, jobId, "vn_prearrival pool dispatch");
      return dependencies.runArrivalCardPoolFlow(
        applicationId,
        identity.jobId,
        "vn_prearrival",
        identity.executionContext,
      );
    },
    sgac: (applicationId, jobId, execution) => {
      const identity = requirePoolExecutionIdentity(execution, jobId, "sgac pool dispatch");
      return dependencies.runSingapore(applicationId, identity.jobId, identity.executionContext);
    },
    mdac: (applicationId, jobId, execution) => {
      const identity = requirePoolExecutionIdentity(execution, jobId, "mdac pool dispatch");
      return dependencies.runArrivalCardPoolFlow(
        applicationId,
        identity.jobId,
        "mdac",
        identity.executionContext,
      );
    },
    tdac: (applicationId, jobId, execution) => {
      const identity = requirePoolExecutionIdentity(execution, jobId, "tdac pool dispatch");
      return dependencies.runArrivalCardPoolFlow(
        applicationId,
        identity.jobId,
        "tdac",
        identity.executionContext,
      );
    },
    kr_arrival_card: (applicationId, jobId, execution) => {
      const identity = requirePoolExecutionIdentity(execution, jobId, "kr_arrival_card pool dispatch");
      return dependencies.runArrivalCardPoolFlow(
        applicationId,
        identity.jobId,
        "kr_arrival_card",
        identity.executionContext,
      );
    },
    kr_eform: (applicationId, jobId, execution) => {
      const identity = requirePoolExecutionIdentity(execution, jobId, "kr_eform pool dispatch");
      return dependencies.runKoreaEformBackground(
        applicationId,
        identity.jobId,
        identity.executionContext,
      );
    },
    tw_entry_permit: (applicationId, jobId, execution) => {
      const identity = requirePoolExecutionIdentity(execution, jobId, "tw_entry_permit pool dispatch");
      return dependencies.runTaiwan(applicationId, identity.jobId, identity.executionContext);
    },
    jp_vjw: (applicationId, jobId, execution) => {
      const identity = requirePoolExecutionIdentity(execution, jobId, "jp_vjw pool dispatch");
      return (dependencies.runAutomatedPortalPoolFlow ?? runAutomatedPortalPoolFlow)(
        applicationId,
        identity.jobId,
        "jp_vjw",
        identity.executionContext,
      );
    },
    ke_eta: (applicationId, jobId, execution) => {
      const identity = requirePoolExecutionIdentity(execution, jobId, "ke_eta pool dispatch");
      return (dependencies.runAutomatedPortalPoolFlow ?? runAutomatedPortalPoolFlow)(
        applicationId,
        identity.jobId,
        "ke_eta",
        identity.executionContext,
      );
    },
  };
}

export const POOL_FLOW_DISPATCH: Record<string, RunOne> = createPoolFlowDispatch();

/**
 * Static routing metadata for tests/observability — which runner backs each
 * country and whether it is live. Kept in sync with DISPATCH by hand.
 */
export const DISPATCH_META: Record<string, { runner: string; implemented: boolean }> = {
  egypt: { runner: "egypt/runner.runOne", implemented: true },
  italy: { runner: "italy-vfs-cn/runner.runOne", implemented: true },
  thailand: { runner: "th/runner.runOne", implemented: true },
  singapore: { runner: "sg/runner.runOne", implemented: true },
  malaysia: { runner: "my/runner.runOne", implemented: true },
  turkey: { runner: "tr/runner.runOne", implemented: true },
  united_arab_emirates: { runner: "ae/runner.runOne", implemented: true },
  canada: { runner: "ca/runner.runOne", implemented: true },
  india: { runner: "runInPrefill", implemented: true },
  sri_lanka: { runner: "runLkPrefill", implemented: true },
  cambodia: { runner: "runKhPrefill", implemented: true },
  laos: { runner: "runLaPrefill", implemented: true },
  south_africa: { runner: "runZaPrefill", implemented: true },
  vietnam: { runner: "vietnam/runner.runOne", implemented: true },
  united_states: { runner: "ceac/runner.runOne", implemented: true },
  united_kingdom: { runner: "uk/runner.runOne", implemented: true },
  france: { runner: "france-visas/runner.runOne", implemented: true },
  australia: { runner: "au/runner.runOne", implemented: true },
  saudi_arabia: { runner: "sa/runner.runOne", implemented: true },
  japan: { runner: "jp/runner.runOne (paper_ready)", implemented: true },
  taiwan: { runner: "tw/runner.runOne", implemented: true },
  philippines: { runner: "ph-etravel/runner-job.runOne (arrival review/recovery only)", implemented: true },
  south_korea: { runner: "kr/runner.runOne (form_ready_for_kvac)", implemented: true },
};

/**
 * Country-code normalization. Maps ISO-ish / alias inputs to the canonical
 * dispatch keys used here and by the portal producer (QUE-004).
 */
export const COUNTRY_ALIASES: Record<string, string> = {
  gb: "united_kingdom",
  uk: "united_kingdom",
  us: "united_states",
  usa: "united_states",
  ae: "united_arab_emirates",
  uae: "united_arab_emirates",
  id: "indonesia",
  eg: "egypt",
  au: "australia",
  sa: "saudi_arabia",
  vn: "vietnam",
  my: "malaysia",
  jp: "japan",
  kr: "south_korea",
  kor: "south_korea",
  korea: "south_korea",
  ca: "canada",
  tr: "turkey",
  th: "thailand",
  sg: "singapore",
  fr: "france",
  it: "italy",
  in: "india",
  lk: "sri_lanka",
  kh: "cambodia",
  la: "laos",
  za: "south_africa",
  tw: "taiwan",
  ph: "philippines",
};

export function normalizeCountry(country: string): string {
  const key = country.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return COUNTRY_ALIASES[key] ?? key;
}

/** Resolve a country to its runOne handler. Throws UnsupportedCountryError. */
export function getRunOne(country: string, flowKey?: string | null): RunOne {
  const key = normalizeCountry(country);
  if (flowKey) {
    const normalizedFlow = flowKey.trim().toLowerCase().replace(/[\s-]+/g, "_");
    const expectedCountry =
      POOL_FLOW_COUNTRIES[normalizedFlow as keyof typeof POOL_FLOW_COUNTRIES];
    const poolRunOne = POOL_FLOW_DISPATCH[normalizedFlow];
    if (!poolRunOne || expectedCountry !== key) {
      throw new UnsupportedCountryError(`${country}/${flowKey}`);
    }
    return poolRunOne;
  }
  const runOne = DISPATCH[key];
  if (!runOne) throw new UnsupportedCountryError(country);
  return runOne;
}
