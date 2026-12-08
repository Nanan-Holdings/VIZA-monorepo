"use client";

/**
 * Shared plumbing for the client-side A/B tests in this folder (applyReassure,
 * visaCtaFree, homeHeroOrder): the same read-then-expose shape written once.
 * Copied from GrooveSheet's lib/experiments/clientFlag.ts, with the PostHog
 * instance taken from components/PostHogAnalytics.tsx.
 *
 *   readClientVariant    the visitor's variant from the flags posthog-js
 *                        already holds, with no event. null when they have
 *                        none (flags blocked, offline, flag off, PostHog not
 *                        started on this host): they get control and stay out
 *                        of the analysis.
 *   subscribeClientFlags call back when PostHog exists and its flags have
 *                        loaded (and again if they reload).
 *   exposeClientVariant  record the exposure by reading the flag for real, so
 *                        posthog-js sends `$feature_flag_called` and its own
 *                        `$experiment_exposure`. Once per flag per page load.
 *
 * QA override: `?vz_exp=<flag>:<variant>` on any URL shows that variant for
 * the rest of the tab's session (kept in sessionStorage) and sends NO
 * exposure, so looking at a variant never lands in the results.
 * `?vz_exp=off` clears it.
 */
import { getPostHogClient, whenPostHogReady } from "@/components/PostHogAnalytics";

const FORCE_PARAM = "vz_exp";
const FORCE_KEY = "vz_exp_force";

function forcedVariants(): Record<string, string> {
  if (typeof window === "undefined") return {};
  let stored: Record<string, string> = {};
  try {
    stored = JSON.parse(window.sessionStorage.getItem(FORCE_KEY) || "{}") || {};
  } catch {
    stored = {};
  }
  try {
    const param = new URLSearchParams(window.location.search).get(FORCE_PARAM);
    if (param) {
      if (param === "off") stored = {};
      else {
        const [flag, variant] = param.split(":");
        if (flag && variant) stored = { ...stored, [flag]: variant };
      }
      window.sessionStorage.setItem(FORCE_KEY, JSON.stringify(stored));
    }
  } catch {
    /* storage blocked: the URL still works for this page */
  }
  return stored;
}

/** The QA override for this flag, when a valid one is set. */
export function forcedVariant<V extends string>(flag: string, isVariant: (v: unknown) => v is V): V | null {
  const value = forcedVariants()[flag];
  return isVariant(value) ? value : null;
}

/** The visitor's variant, or null. Never sends an event, never throws. */
export function readClientVariant<V extends string>(flag: string, isVariant: (v: unknown) => v is V): V | null {
  const forced = forcedVariant(flag, isVariant);
  if (forced) return forced;
  try {
    const client = getPostHogClient();
    if (typeof window === "undefined" || !client || !client.__loaded) return null;
    const value = client.getFeatureFlag(flag, { send_event: false });
    return isVariant(value) ? value : null;
  } catch {
    return null;
  }
}

/** Run `callback` once PostHog is up and whenever its flags (re)load. Returns an unsubscribe. */
export function subscribeClientFlags(callback: () => void): () => void {
  let stopFlags: (() => void) | undefined;
  const stopReady = whenPostHogReady((instance) => {
    try {
      stopFlags = instance.onFeatureFlags(callback);
    } catch {
      /* measurement is best-effort */
    }
  });
  return () => {
    stopReady();
    stopFlags?.();
  };
}

const exposed = new Set<string>();

/**
 * Record that the visitor has now seen their variant (or, in control, the
 * moment they would have). Skipped under the QA override.
 */
export function exposeClientVariant<V extends string>(flag: string, isVariant: (v: unknown) => v is V): void {
  if (exposed.has(flag)) return;
  if (forcedVariant(flag, isVariant)) return;
  exposed.add(flag);
  try {
    getPostHogClient()?.getFeatureFlag(flag);
  } catch {
    /* measurement is best-effort */
  }
}
