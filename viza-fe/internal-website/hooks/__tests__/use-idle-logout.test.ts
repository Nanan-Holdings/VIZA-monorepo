import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import {
  CLIENT_IDLE_TIMEOUT_MS,
  CLIENT_LAST_ACTIVITY_KEY,
  useIdleLogout,
} from "../use-idle-logout";

describe("useIdleLogout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T10:00:00Z"));
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("signs out once after an hour without activity", () => {
    expect(CLIENT_IDLE_TIMEOUT_MS).toBe(60 * 60_000);
    const onIdle = vi.fn();
    renderHook(() => useIdleLogout({ enabled: true, onIdle }));

    vi.advanceTimersByTime(CLIENT_IDLE_TIMEOUT_MS - 30_000);
    expect(onIdle).not.toHaveBeenCalled();

    vi.advanceTimersByTime(60_000);
    expect(onIdle).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(CLIENT_IDLE_TIMEOUT_MS);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it("restarts the countdown on user activity", () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleLogout({ enabled: true, onIdle }));

    const mostOfTimeout = CLIENT_IDLE_TIMEOUT_MS - 2 * 60_000;
    vi.advanceTimersByTime(mostOfTimeout);
    window.dispatchEvent(new KeyboardEvent("keydown"));
    vi.advanceTimersByTime(mostOfTimeout);
    expect(onIdle).not.toHaveBeenCalled();

    vi.advanceTimersByTime(3 * 60_000);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it("counts activity recorded by another tab", () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleLogout({ enabled: true, onIdle }));

    const mostOfTimeout = CLIENT_IDLE_TIMEOUT_MS - 2 * 60_000;
    vi.advanceTimersByTime(mostOfTimeout);
    window.localStorage.setItem(CLIENT_LAST_ACTIVITY_KEY, String(Date.now()));
    vi.advanceTimersByTime(mostOfTimeout);
    expect(onIdle).not.toHaveBeenCalled();
  });

  it("signs out as soon as a tab becomes visible after the limit", () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleLogout({ enabled: true, onIdle }));

    // Background tabs may throttle timers; jump the clock without running them.
    vi.setSystemTime(Date.now() + CLIENT_IDLE_TIMEOUT_MS + 1_000);
    expect(onIdle).not.toHaveBeenCalled();

    document.dispatchEvent(new Event("visibilitychange"));
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it("does nothing when disabled", () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleLogout({ enabled: false, onIdle }));

    vi.advanceTimersByTime(CLIENT_IDLE_TIMEOUT_MS * 2);
    expect(onIdle).not.toHaveBeenCalled();
  });
});
