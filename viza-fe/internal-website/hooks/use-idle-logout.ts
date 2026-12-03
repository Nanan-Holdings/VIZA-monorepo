"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isIdleLogoutPaused } from "@/lib/client/idle-logout-pause";

/** Idle time before the "still there?" warning appears. */
export const CLIENT_IDLE_WARNING_MS = 30 * 60 * 1000;
/** Time the warning stays up before the user is signed out. */
export const CLIENT_IDLE_GRACE_MS = 5 * 60 * 1000;
export const CLIENT_LAST_ACTIVITY_KEY = "viza-client-last-activity";

const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;
const ACTIVITY_WRITE_INTERVAL_MS = 5_000;
const IDLE_CHECK_INTERVAL_MS = 15_000;

function readSharedActivity(): number {
  try {
    const value = Number(window.localStorage.getItem(CLIENT_LAST_ACTIVITY_KEY));
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function writeSharedActivity(timestamp: number) {
  try {
    window.localStorage.setItem(CLIENT_LAST_ACTIVITY_KEY, String(timestamp));
  } catch {
    // Storage can be blocked; this tab still tracks its own activity.
  }
}

/**
 * After `warningMs` without pointer, key, wheel, touch or scroll activity this
 * returns a `warningDeadline`; the caller shows a "continue or sign out"
 * prompt. Without activity for `graceMs` more, `onIdle` is called once.
 * Activity is shared across tabs through localStorage, so a user working in
 * one tab is not signed out by another idle tab. While a page has paused the
 * sign-out (see useIdleLogoutPause) the user counts as active.
 */
export function useIdleLogout({
  enabled,
  onIdle,
  warningMs = CLIENT_IDLE_WARNING_MS,
  graceMs = CLIENT_IDLE_GRACE_MS,
}: {
  enabled: boolean;
  onIdle: () => void;
  warningMs?: number;
  graceMs?: number;
}) {
  const onIdleRef = useRef(onIdle);
  const lastActivityRef = useRef(0);
  const [warningDeadline, setWarningDeadline] = useState<number | null>(null);

  useEffect(() => {
    onIdleRef.current = onIdle;
  }, [onIdle]);

  const stayActive = useCallback(() => {
    const now = Date.now();
    lastActivityRef.current = now;
    writeSharedActivity(now);
    setWarningDeadline(null);
  }, []);

  useEffect(() => {
    if (!enabled) {
      setWarningDeadline(null);
      return;
    }

    lastActivityRef.current = Date.now();
    let lastWrite = lastActivityRef.current;
    let fired = false;
    writeSharedActivity(lastActivityRef.current);

    const recordActivity = () => {
      const now = Date.now();
      lastActivityRef.current = now;
      if (now - lastWrite >= ACTIVITY_WRITE_INTERVAL_MS) {
        lastWrite = now;
        writeSharedActivity(now);
      }
    };

    const checkIdle = () => {
      if (fired) return;
      if (isIdleLogoutPaused()) {
        recordActivity();
        setWarningDeadline(null);
        return;
      }
      const latest = Math.max(lastActivityRef.current, readSharedActivity());
      const idleFor = Date.now() - latest;
      if (idleFor >= warningMs + graceMs) {
        fired = true;
        setWarningDeadline(null);
        onIdleRef.current();
        return;
      }
      setWarningDeadline(idleFor >= warningMs ? latest + warningMs + graceMs : null);
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") checkIdle();
    };

    for (const eventName of ACTIVITY_EVENTS) {
      window.addEventListener(eventName, recordActivity, { passive: true, capture: true });
    }
    document.addEventListener("visibilitychange", handleVisibility);
    const intervalId = window.setInterval(checkIdle, IDLE_CHECK_INTERVAL_MS);

    return () => {
      for (const eventName of ACTIVITY_EVENTS) {
        window.removeEventListener(eventName, recordActivity, { capture: true });
      }
      document.removeEventListener("visibilitychange", handleVisibility);
      window.clearInterval(intervalId);
    };
  }, [enabled, warningMs, graceMs]);

  return { warningDeadline, stayActive };
}
