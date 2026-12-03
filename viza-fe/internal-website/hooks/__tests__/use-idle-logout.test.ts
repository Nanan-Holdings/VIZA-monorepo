import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  CLIENT_IDLE_GRACE_MS,
  CLIENT_IDLE_WARNING_MS,
  CLIENT_LAST_ACTIVITY_KEY,
  useIdleLogout,
} from "../use-idle-logout";
import { useIdleLogoutPause } from "@/lib/client/idle-logout-pause";

const TOTAL_MS = CLIENT_IDLE_WARNING_MS + CLIENT_IDLE_GRACE_MS;

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("useIdleLogout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T10:00:00Z"));
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("warns after 30 idle minutes and signs out once 5 minutes later", () => {
    expect(CLIENT_IDLE_WARNING_MS).toBe(30 * 60_000);
    expect(CLIENT_IDLE_GRACE_MS).toBe(5 * 60_000);
    const onIdle = vi.fn();
    const { result } = renderHook(() => useIdleLogout({ enabled: true, onIdle }));

    advance(CLIENT_IDLE_WARNING_MS - 30_000);
    expect(result.current.warningDeadline).toBeNull();

    advance(60_000);
    expect(result.current.warningDeadline).not.toBeNull();
    expect(onIdle).not.toHaveBeenCalled();

    advance(CLIENT_IDLE_GRACE_MS);
    expect(onIdle).toHaveBeenCalledTimes(1);

    advance(TOTAL_MS);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it("continuing from the warning keeps the session", () => {
    const onIdle = vi.fn();
    const { result } = renderHook(() => useIdleLogout({ enabled: true, onIdle }));

    advance(CLIENT_IDLE_WARNING_MS + 30_000);
    expect(result.current.warningDeadline).not.toBeNull();

    act(() => result.current.stayActive());
    expect(result.current.warningDeadline).toBeNull();

    advance(CLIENT_IDLE_GRACE_MS + 60_000);
    expect(onIdle).not.toHaveBeenCalled();
  });

  it("restarts the countdown on user activity", () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleLogout({ enabled: true, onIdle }));

    const mostOfTimeout = TOTAL_MS - 2 * 60_000;
    advance(mostOfTimeout);
    window.dispatchEvent(new KeyboardEvent("keydown"));
    advance(mostOfTimeout);
    expect(onIdle).not.toHaveBeenCalled();

    advance(3 * 60_000);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it("counts activity recorded by another tab", () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleLogout({ enabled: true, onIdle }));

    const mostOfTimeout = TOTAL_MS - 2 * 60_000;
    advance(mostOfTimeout);
    window.localStorage.setItem(CLIENT_LAST_ACTIVITY_KEY, String(Date.now()));
    advance(mostOfTimeout);
    expect(onIdle).not.toHaveBeenCalled();
  });

  it("never signs out while a page has paused it for a submission", () => {
    const onIdle = vi.fn();
    const pause = renderHook(() => useIdleLogoutPause(true));
    const { result } = renderHook(() => useIdleLogout({ enabled: true, onIdle }));

    advance(TOTAL_MS * 2);
    expect(onIdle).not.toHaveBeenCalled();
    expect(result.current.warningDeadline).toBeNull();

    pause.unmount();
    advance(TOTAL_MS + 30_000);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it("signs out as soon as a tab becomes visible after the limit", () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleLogout({ enabled: true, onIdle }));

    // Background tabs may throttle timers; jump the clock without running them.
    vi.setSystemTime(Date.now() + TOTAL_MS + 1_000);
    expect(onIdle).not.toHaveBeenCalled();

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it("does nothing when disabled", () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleLogout({ enabled: false, onIdle }));

    advance(TOTAL_MS * 2);
    expect(onIdle).not.toHaveBeenCalled();
  });
});
