"use client";

import { useEffect, useRef } from "react";

export const CLIENT_IDLE_TIMEOUT_MS = 10 * 60 * 1000;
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
 * Calls onIdle once after `timeoutMs` without pointer, key, wheel, touch or
 * scroll activity. Activity is shared across tabs through localStorage, so a
 * user working in one tab is not signed out by another idle tab.
 */
export function useIdleLogout({
  enabled,
  onIdle,
  timeoutMs = CLIENT_IDLE_TIMEOUT_MS,
}: {
  enabled: boolean;
  onIdle: () => void;
  timeoutMs?: number;
}) {
  const onIdleRef = useRef(onIdle);
  useEffect(() => {
    onIdleRef.current = onIdle;
  }, [onIdle]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let lastActivity = Date.now();
    let lastWrite = lastActivity;
    let fired = false;
    writeSharedActivity(lastActivity);

    const recordActivity = () => {
      lastActivity = Date.now();
      if (lastActivity - lastWrite >= ACTIVITY_WRITE_INTERVAL_MS) {
        lastWrite = lastActivity;
        writeSharedActivity(lastActivity);
      }
    };

    const checkIdle = () => {
      if (fired) {
        return;
      }
      const latest = Math.max(lastActivity, readSharedActivity());
      if (Date.now() - latest >= timeoutMs) {
        fired = true;
        onIdleRef.current();
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        checkIdle();
      }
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
  }, [enabled, timeoutMs]);
}
