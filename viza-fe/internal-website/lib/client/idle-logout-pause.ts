"use client";

import { useEffect } from "react";

/**
 * Pages raise this while slow work is running on the user's behalf (a visa
 * submission can take many minutes), so the idle sign-out never interrupts it.
 */
let pauseCount = 0;

export function isIdleLogoutPaused(): boolean {
  return pauseCount > 0;
}

export function useIdleLogoutPause(active: boolean) {
  useEffect(() => {
    if (!active) return;
    pauseCount += 1;
    return () => {
      pauseCount = Math.max(0, pauseCount - 1);
    };
  }, [active]);
}
