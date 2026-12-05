import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SubmissionStatusStep } from "../SubmissionStatusStep";
import { APPLICANT_CANCELLED_MESSAGE } from "@/lib/official-cancel-message";

vi.mock("next-intl", () => ({ useLocale: () => "zh" }));
vi.mock("../WaitingCard", () => ({
  WaitingCard: () => <div data-testid="waiting-card" />,
}));
vi.mock("../FailureCard", () => ({
  FailureCard: ({ errorMessage }: { errorMessage?: string }) => (
    <div data-testid="failure-card">{errorMessage}</div>
  ),
}));
vi.mock("../OfficialHandoffResultCard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../OfficialHandoffResultCard")>();
  return { ...actual, OfficialHandoffResultCard: () => <div data-testid="handoff-card" /> };
});

const message = APPLICANT_CANCELLED_MESSAGE;

function stubStatus(result: unknown, queueStatus: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        status: "failed",
        stage: "failed",
        progress: 0,
        result,
        error: message,
        message,
        updatedAt: "2026-12-03T00:00:00.000Z",
        applicationStatus: "action_required",
        country: "indonesia",
        visaType: "ID_B1_EVOA",
        queue: { id: "q", status: queueStatus, mode: "live_assisted", provider: "p", currentStage: "cancelled_by_applicant", heartbeatAt: null, fieldFallbacks: [], createdAt: "2026-12-03T00:00:00.000Z", updatedAt: "2026-12-03T00:00:00.000Z" },
      }),
    }),
  );
}

describe("cancelled official submission", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("shows the failure card for a cancelled Indonesia run", async () => {
    const result = { cancelledByApplicant: true };
    stubStatus(result, "id_b1_evoa_live_assisted_cancelled");
    render(
      <SubmissionStatusStep applicationId="a" country="indonesia" visaType="ID_B1_EVOA" status="cancelled" result={result as never} />,
    );
    await waitFor(() => expect(screen.getByTestId("failure-card")).toBeTruthy());
  });

  it("shows the failure card for a cancelled Vietnam handoff", async () => {
    const result = {
      status: "awaiting_applicant_official_submit",
      country: "GENERIC",
      targetCountry: "VN",
      handoffId: "h",
      cancelledByApplicant: true,
    };
    stubStatus(result, "vn_applicant_cancelled");
    render(
      <SubmissionStatusStep applicationId="a" country="vietnam" visaType="VN_E_VISA" status="cancelled" result={result as never} />,
    );
    await waitFor(() => expect(screen.getByTestId("failure-card")).toBeTruthy());
    expect(screen.queryByTestId("handoff-card")).toBeNull();
  });
});
