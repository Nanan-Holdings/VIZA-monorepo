import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SUBMISSION_STATUS_REQUEST_TIMEOUT_MS,
  SubmissionStatusStep,
} from "../SubmissionStatusStep";

vi.mock("next-intl", () => ({
  useLocale: () => "zh",
}));

// The polling contract is independent of the animated progress UI. Keeping the
// card inert makes timer assertions cover only the status request effect.
vi.mock("../WaitingCard", () => ({
  WaitingCard: ({
    status,
    message,
    error,
  }: {
    status?: string;
    message?: string | null;
    error?: string | null;
  }) => (
    <div data-testid="waiting-card" data-status={status}>
      <span data-testid="waiting-message">{message ?? ""}</span>
      <span data-testid="waiting-error">{error ?? ""}</span>
    </div>
  ),
}));

vi.mock("../UsResultCard", () => ({
  UsResultCard: () => <div data-testid="us-result-card" />,
}));

vi.mock("../UkResultCard", () => ({
  UkResultCard: ({ onContinue }: { onContinue?: () => void | Promise<void> }) => (
    <div data-testid="uk-result-card">
      <button type="button" onClick={() => void onContinue?.()}>
        continue uk
      </button>
    </div>
  ),
}));

type Snapshot = {
  status: string;
  stage: string;
  progress: number;
  result: unknown;
  error: string | null;
  message: string;
  updatedAt: string;
  applicationStatus: string;
  country: string;
  visaType: string;
  queue: {
    id: string;
    status: string;
    mode: string;
    provider: string;
    currentStage: string;
    heartbeatAt: string;
    fieldFallbacks: unknown[];
    createdAt: string;
    updatedAt: string;
  } | null;
};

function createSnapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    status: "running",
    stage: "filling_form",
    progress: 50,
    result: null,
    error: null,
    message: "The worker is filling the official form.",
    updatedAt: "2026-09-08T00:00:00.000Z",
    applicationStatus: "processing",
    country: "france",
    visaType: "FR_SCHENGEN_C_SHORT_STAY",
    queue: null,
    ...overrides,
  };
}

function createQueue(overrides: Partial<NonNullable<Snapshot["queue"]>> = {}) {
  return {
    id: "queue-1",
    status: "processing",
    mode: "live_assisted",
    provider: "france_visas_live",
    currentStage: "filling_form",
    heartbeatAt: "2026-09-08T00:00:00.000Z",
    fieldFallbacks: [],
    createdAt: "2026-09-08T00:00:00.000Z",
    updatedAt: "2026-09-08T00:00:00.000Z",
    ...overrides,
  };
}

function createResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function responseWithHangingBody(): Response {
  return {
    ok: true,
    status: 200,
    json: () => new Promise<never>(() => undefined),
  } as unknown as Response;
}

function statusRequestCount(fetchMock: ReturnType<typeof vi.fn>): number {
  return fetchMock.mock.calls.filter(([input]) =>
    String(input).endsWith("/submission-status"),
  ).length;
}

async function flushEffects() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function advanceAndFlush(milliseconds: number) {
  await act(async () => {
    vi.advanceTimersByTime(milliseconds);
    await Promise.resolve();
    await Promise.resolve();
  });
}

function setVisibility(value: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value,
  });
}

function renderActiveSubmission() {
  return render(
    <SubmissionStatusStep
      applicationId="application-id"
      country="france"
      visaType="FR_SCHENGEN_C_SHORT_STAY"
      status="waiting"
      result={null}
    />,
  );
}

describe("SubmissionStatusStep status polling", () => {
  afterEach(() => {
    cleanup();
    Reflect.deleteProperty(document, "visibilityState");
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("backs off unchanged successful snapshots at 5, 10, 20, then 30 seconds", async () => {
    vi.useFakeTimers();
    const snapshot = createSnapshot();
    const fetchMock = vi.fn().mockResolvedValue(createResponse(snapshot));
    vi.stubGlobal("fetch", fetchMock);

    renderActiveSubmission();
    await flushEffects();
    expect(statusRequestCount(fetchMock)).toBe(1);

    for (const [delay, expectedCalls] of [
      [5_000, 2],
      [10_000, 3],
      [20_000, 4],
      [30_000, 5],
    ] as const) {
      await advanceAndFlush(delay);
      expect(statusRequestCount(fetchMock)).toBe(expectedCalls);
    }

    await advanceAndFlush(29_999);
    expect(statusRequestCount(fetchMock)).toBe(5);
    await advanceAndFlush(1);
    expect(statusRequestCount(fetchMock)).toBe(6);
  });

  const resetCases: Array<[string, (snapshot: Snapshot) => Snapshot]> = [
    ["status", (snapshot) => ({ ...snapshot, status: "queued" })],
    ["stage", (snapshot) => ({ ...snapshot, stage: "submitting_form" })],
    ["progress", (snapshot) => ({ ...snapshot, progress: 51 })],
    ["message", (snapshot) => ({ ...snapshot, message: "A new worker stage started." })],
    ["result", (snapshot) => ({ ...snapshot, result: { marker: "new-result" } })],
    ["error", (snapshot) => ({ ...snapshot, error: "temporary provider warning" })],
    ["applicationStatus", (snapshot) => ({ ...snapshot, applicationStatus: "waiting" })],
    ["country", (snapshot) => ({ ...snapshot, country: "germany" })],
    ["visaType", (snapshot) => ({ ...snapshot, visaType: "DE_SCHENGEN_C_SHORT_STAY" })],
    ["queue identity", (snapshot) => ({ ...snapshot, queue: createQueue({ id: "queue-2" }) })],
    ["queue status", (snapshot) => ({ ...snapshot, queue: createQueue({ status: "done" }) })],
    ["queue mode", (snapshot) => ({ ...snapshot, queue: createQueue({ mode: "dry_run" }) })],
    ["queue provider", (snapshot) => ({ ...snapshot, queue: createQueue({ provider: "other_provider" }) })],
    ["queue currentStage", (snapshot) => ({ ...snapshot, queue: createQueue({ currentStage: "confirming_result" }) })],
    ["queue fieldFallbacks", (snapshot) => ({ ...snapshot, queue: createQueue({ fieldFallbacks: ["field_a"] }) })],
  ];

  for (const [label, mutate] of resetCases) {
    it(`resets the next poll to five seconds when ${label} changes`, async () => {
      vi.useFakeTimers();
      const initial = createSnapshot({ queue: createQueue() });
      const changedSnapshot = mutate(initial);
      let returnChangedSnapshot = false;
      const fetchMock = vi.fn().mockImplementation(() => {
        return Promise.resolve(
          createResponse(returnChangedSnapshot ? changedSnapshot : initial),
        );
      });
      vi.stubGlobal("fetch", fetchMock);

      renderActiveSubmission();
      await flushEffects();
      expect(statusRequestCount(fetchMock)).toBeGreaterThanOrEqual(1);

      // Warm the adaptive backoff before changing the snapshot. This keeps the
      // assertion meaningful even while the component's first queue snapshot
      // is being adopted by the effect.
      await advanceAndFlush(5_000);
      await advanceAndFlush(10_000);
      const callsBeforeChange = statusRequestCount(fetchMock);
      expect(callsBeforeChange).toBeGreaterThanOrEqual(3);

      // The first response after the warm-up is the changed snapshot. Keep the
      // sequence explicit so the test proves a 5-second reset after a stable
      // 20-second interval, instead of passing on the initial 5-second delay.
      returnChangedSnapshot = true;

      await advanceAndFlush(20_000);
      expect(statusRequestCount(fetchMock)).toBe(callsBeforeChange + 1);
      await advanceAndFlush(4_999);
      expect(statusRequestCount(fetchMock)).toBe(callsBeforeChange + 1);
      await advanceAndFlush(1);
      expect(statusRequestCount(fetchMock)).toBe(callsBeforeChange + 2);
    });
  }

  it("does not reset stable backoff for heartbeat and updated timestamp changes alone", async () => {
    vi.useFakeTimers();
    const initial = createSnapshot({ queue: createQueue() });
    const timestampOnly = createSnapshot({
      updatedAt: "2026-09-08T00:00:01.000Z",
      queue: createQueue({
        heartbeatAt: "2026-09-08T00:00:01.000Z",
        updatedAt: "2026-09-08T00:00:01.000Z",
      }),
    });
    let changed = false;
    const fetchMock = vi.fn().mockImplementation(() => {
      const body = changed ? timestampOnly : initial;
      return Promise.resolve(createResponse(body));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderActiveSubmission();
    await flushEffects();
    await advanceAndFlush(5_000);
    await advanceAndFlush(10_000);
    const callsBeforeTimestampChange = statusRequestCount(fetchMock);
    changed = true;
    await advanceAndFlush(20_000);
    expect(statusRequestCount(fetchMock)).toBe(callsBeforeTimestampChange + 1);
    await advanceAndFlush(29_999);
    expect(statusRequestCount(fetchMock)).toBe(callsBeforeTimestampChange + 1);
    await advanceAndFlush(1);
    expect(statusRequestCount(fetchMock)).toBe(callsBeforeTimestampChange + 2);
  });

  it("does not start status requests while hidden and refreshes immediately on visibility resume", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(createResponse(createSnapshot()));
    vi.stubGlobal("fetch", fetchMock);
    setVisibility("visible");

    renderActiveSubmission();
    await flushEffects();
    expect(statusRequestCount(fetchMock)).toBe(1);

    setVisibility("hidden");
    await advanceAndFlush(60_000);
    expect(statusRequestCount(fetchMock)).toBe(1);

    setVisibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await flushEffects();
    expect(statusRequestCount(fetchMock)).toBe(2);

    // The timer that was pending before the tab resumed must be cleared; it
    // must not cause a second request one millisecond later.
    await advanceAndFlush(1);
    expect(statusRequestCount(fetchMock)).toBe(2);
  });

  it("keeps one request in flight at a time", async () => {
    vi.useFakeTimers();
    let resolveRequest: ((response: unknown) => void) | undefined;
    const fetchMock = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderActiveSubmission();
    expect(statusRequestCount(fetchMock)).toBe(1);
    await advanceAndFlush(60_000);
    expect(statusRequestCount(fetchMock)).toBe(1);

    resolveRequest?.(createResponse(createSnapshot()));
    await flushEffects();
    await advanceAndFlush(5_000);
    expect(statusRequestCount(fetchMock)).toBe(2);
    await advanceAndFlush(60_000);
    expect(statusRequestCount(fetchMock)).toBe(2);
  });

  it("retries after a hung status request times out", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) =>
      Promise.resolve(responseWithHangingBody()),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderActiveSubmission();
    await flushEffects();
    expect(statusRequestCount(fetchMock)).toBe(1);

    await advanceAndFlush(SUBMISSION_STATUS_REQUEST_TIMEOUT_MS);
    expect(statusRequestCount(fetchMock)).toBe(1);

    await advanceAndFlush(5_000);
    expect(statusRequestCount(fetchMock)).toBe(2);
  });

  it("coalesces a visibility resume behind an in-flight request and refreshes after it settles", async () => {
    vi.useFakeTimers();
    const resolvers: Array<(response: unknown) => void> = [];
    const fetchMock = vi.fn(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderActiveSubmission();
    expect(statusRequestCount(fetchMock)).toBe(1);

    setVisibility("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    setVisibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await flushEffects();
    expect(statusRequestCount(fetchMock)).toBe(1);

    resolvers.shift()?.(createResponse(createSnapshot()));
    await flushEffects();
    expect(statusRequestCount(fetchMock)).toBe(2);

    // The immediate refresh is now the only in-flight request; the resumed
    // tab must not create another request while it remains unresolved.
    await advanceAndFlush(60_000);
    expect(statusRequestCount(fetchMock)).toBe(2);
  });

  it("aborts the pending request on unmount and does not schedule another one", async () => {
    vi.useFakeTimers();
    let abortCount = 0;
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          abortCount += 1;
          reject(new DOMException("Aborted", "AbortError"));
        });
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const view = renderActiveSubmission();
    expect(statusRequestCount(fetchMock)).toBe(1);
    view.unmount();
    await flushEffects();
    await advanceAndFlush(60_000);

    expect(abortCount).toBe(1);
    expect(statusRequestCount(fetchMock)).toBe(1);
  });

  it("keeps authentication failure stopped across visibility changes", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(createResponse({ error: "Not authenticated" }, 401));
    vi.stubGlobal("fetch", fetchMock);

    renderActiveSubmission();
    await flushEffects();
    expect(statusRequestCount(fetchMock)).toBe(1);

    setVisibility("hidden");
    await advanceAndFlush(30_000);
    setVisibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await flushEffects();
    await advanceAndFlush(30_000);

    expect(statusRequestCount(fetchMock)).toBe(1);
  });

  it("hides a previous terminal error while the server props already show an active retry", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(() => new Promise(() => undefined));
    vi.stubGlobal("fetch", fetchMock);
    const staleResult = {
      country: "US",
      status: "stopped_at_sign",
      applicationId: "stale-application",
      surnameFirst5: "STALE",
      yearOfBirth: 2000,
      securityQuestion: "",
      embassyOrConsulate: "BEJ",
      retrievalUrl: "https://example.test/retrieve",
      error: "TimeoutError: waiting for locator during the official form fill",
    } as unknown as Parameters<typeof SubmissionStatusStep>[0]["result"];

    render(
      <SubmissionStatusStep
        applicationId="application-id"
        country="united_states"
        visaType="DS160"
        status="processing"
        result={staleResult}
      />,
    );
    await flushEffects();

    expect(screen.getByTestId("waiting-card")).toHaveAttribute("data-status", "running");
    expect(screen.getByTestId("waiting-message")).not.toHaveTextContent(/官网填写步骤超时/u);
    expect(screen.getByTestId("waiting-message")).not.toHaveTextContent(/请稍后重试/u);
    expect(screen.getByTestId("waiting-error")).toHaveTextContent("");
  });

  it("notifies the parent only for a successful polled DS-160 result, not an active queued result", async () => {
    vi.useFakeTimers();
    const successfulResult = {
      country: "US",
      status: "submitted",
      applicationId: "AA00TEST01",
    };
    let responseBody = createSnapshot({
      status: "queued",
      stage: "preparing",
      progress: 12,
      result: successfulResult,
      applicationStatus: "processing",
      country: "united_states",
      visaType: "DS160",
    });
    const onSubmissionResult = vi.fn();
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(createResponse(responseBody)),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="application-id"
        country="united_states"
        visaType="DS160"
        status="waiting"
        result={null}
        onSubmissionResult={onSubmissionResult}
      />,
    );
    await flushEffects();
    expect(onSubmissionResult).not.toHaveBeenCalled();

    responseBody = createSnapshot({
      status: "completed",
      stage: "completed",
      progress: 100,
      result: successfulResult,
      applicationStatus: "submitted",
      country: "united_states",
      visaType: "DS160",
    });
    await advanceAndFlush(5_000);

    expect(onSubmissionResult).toHaveBeenCalledTimes(1);
    expect(onSubmissionResult).toHaveBeenCalledWith({
      status: "submitted",
      result: successfulResult,
    });
  });

  it("uses the UK parent continuation once and keeps the old result hidden while the new queue starts", async () => {
    const onResubmit = vi.fn().mockResolvedValue(undefined);
    let resolveStatus: ((response: unknown) => void) | null = null;
    const fetchMock = vi.fn().mockImplementation(() => new Promise((resolve) => {
      resolveStatus = resolve;
    }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="application-id"
        country="united_kingdom"
        visaType="UK_STANDARD_VISITOR"
        status="needs_attention"
        result={{
          country: "UK",
          status: "needs_attention",
          checkpoint: "form_incomplete",
          prefillProgress: { pagesFilled: 3, pagesSkipped: 0, totalPages: 10 },
        }}
        onResubmit={onResubmit}
      />,
    );

    expect(screen.getByTestId("uk-result-card")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "continue uk" }));

    await waitFor(() => expect(onResubmit).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("retry-submission"))).toBe(false);

    await act(async () => {
      resolveStatus?.(createResponse({
        status: "completed",
        stage: "completed",
        progress: 100,
        result: {
          country: "UK",
          status: "needs_attention",
          checkpoint: "form_incomplete",
          prefillProgress: { pagesFilled: 3, pagesSkipped: 0, totalPages: 10 },
        },
        error: null,
        message: "old attempt",
        updatedAt: "2026-09-08T00:00:00.000Z",
        applicationStatus: "needs_attention",
        country: "united_kingdom",
        visaType: "UK_STANDARD_VISITOR",
        queue: null,
      }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId("waiting-card")).toHaveAttribute("data-status", "queued");
    expect(screen.queryByTestId("uk-result-card")).not.toBeInTheDocument();
  });

  it("does not accept an old terminal UK queue by id alone, then accepts the new active queue", async () => {
    vi.useFakeTimers();
    setVisibility("visible");
    const onResubmit = vi.fn().mockResolvedValue(undefined);
    const ukResult = {
      country: "UK" as const,
      status: "needs_attention" as const,
      checkpoint: "form_incomplete" as const,
      prefillProgress: { pagesFilled: 3, pagesSkipped: 0, totalPages: 10 },
    };
    const oldTerminal = createSnapshot({
      status: "completed",
      stage: "completed",
      progress: 100,
      result: ukResult,
      message: "old terminal attempt",
      applicationStatus: "needs_attention",
      country: "united_kingdom",
      visaType: "UK_STANDARD_VISITOR",
      queue: createQueue({
        id: "old-uk-queue",
        status: "completed",
        provider: "uk_visas_live",
        currentStage: "completed",
        createdAt: "2026-09-08T00:00:00.000Z",
        updatedAt: "2026-09-08T00:00:01.000Z",
      }),
    });
    const newActive = createSnapshot({
      status: "queued",
      stage: "preparing",
      progress: 12,
      result: null,
      message: "new queue",
      applicationStatus: "waiting",
      country: "united_kingdom",
      visaType: "UK_STANDARD_VISITOR",
      queue: createQueue({
        id: "new-uk-queue",
        status: "pending",
        provider: "uk_visas_live",
        currentStage: "preparing",
        createdAt: new Date(Date.now() + 2_000).toISOString(),
      }),
    });
    const responses = [oldTerminal, oldTerminal, newActive];
    let responseIndex = 0;
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(createResponse(responses[Math.min(responseIndex++, responses.length - 1)])),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="application-id"
        country="united_kingdom"
        visaType="UK_STANDARD_VISITOR"
        status="needs_attention"
        result={ukResult}
        onResubmit={onResubmit}
      />,
    );
    await flushEffects();
    expect(screen.getByTestId("uk-result-card")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "continue uk" }));
    await flushEffects();
    expect(onResubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("waiting-card")).toHaveAttribute("data-status", "queued");
    expect(screen.queryByTestId("uk-result-card")).not.toBeInTheDocument();

    await advanceAndFlush(5_000);
    expect(responseIndex).toBeGreaterThanOrEqual(3);
    expect(screen.getByTestId("waiting-card")).toHaveAttribute("data-status", "queued");
    expect(screen.getByTestId("waiting-message")).toHaveTextContent("new queue");
    expect(screen.queryByTestId("uk-result-card")).not.toBeInTheDocument();
  });
});

describe("SubmissionStatusStep France resubmit", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("offers no resubmit while a France-Visas run is in flight", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      createResponse(createSnapshot({ visaType: "EU_SCHENGEN_C_SHORT_STAY", queue: createQueue({ currentStage: "fv_stage:step2" }) })),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="application-id"
        country="france"
        visaType="EU_SCHENGEN_C_SHORT_STAY"
        status="waiting"
        result={null}
      />,
    );
    await flushEffects();

    expect(screen.getByTestId("waiting-card")).toBeTruthy();
    expect(screen.queryByText("再次提交申请")).toBeNull();
    expect(screen.queryByText("重新提交 France-Visas 申请")).toBeNull();
  });
});
