import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WaitingCard } from "../WaitingCard";

const smoothProgress = vi.hoisted(() => ({ serverProgress: [] as number[] }));

vi.mock("next-intl", () => ({ useLocale: () => "en" }));
vi.mock("@/hooks/use-smooth-progress", () => ({
  useSmoothProgress: ({ serverProgress }: { serverProgress: number }) => {
    smoothProgress.serverProgress.push(serverProgress);
    return { displayedProgress: serverProgress, isVisuallyComplete: false };
  },
}));

describe("WaitingCard DS-160 checkpoints", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    smoothProgress.serverProgress = [];
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("names the CEAC page, estimates time left, and says leaving is safe", () => {
    render(
      <WaitingCard status="running" stage="filling_form" serverProgress={42} visaType="B1_B2" queueStage="ceac_page:passport" />,
    );
    expect(screen.getByText(/Filling: Passport \(step \d+ of \d+\)/)).toBeTruthy();
    expect(screen.getByText(/About \d+ min left/)).toBeTruthy();
    expect(screen.getByText(/You can close or leave this page/)).toBeTruthy();
  });

  it("creeps slowly from the checkpoint but never reaches the next one", async () => {
    render(
      <WaitingCard status="running" stage="filling_form" serverProgress={42} visaType="B1_B2" queueStage="ceac_page:passport" />,
    );
    expect(smoothProgress.serverProgress.at(-1)).toBe(42);

    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(smoothProgress.serverProgress.at(-1)).toBe(44);

    await act(async () => { await vi.advanceTimersByTimeAsync(30 * 60_000); });
    expect(smoothProgress.serverProgress.at(-1)).toBe(46);
  });

  it("shows the same time notes for every visa, arrival cards included", () => {
    render(
      <WaitingCard
        status="running"
        country="PH"
        visaType="PH_ETRAVEL_ARRIVAL_CARD"
        queueStage="ph_step:form_step_5"
        startedAt={new Date(Date.now() - 125_000).toISOString()}
      />,
    );
    expect(screen.getByText(/Filling: Declaration page 5/)).toBeTruthy();
    expect(screen.getByText(/Running for 2 min 5 s/)).toBeTruthy();
    expect(screen.getByText(/the whole run usually takes 8–15 minutes/)).toBeTruthy();
    expect(screen.getByText(/You can close or leave this page/)).toBeTruthy();
  });

  it("keeps a stalled run on the progress card with a no-update note, not a failure", () => {
    render(
      <WaitingCard
        status="stalled"
        country="SG"
        visaType="SG_ARRIVAL_CARD"
        queueStage="sgac_step:sgac_visit"
      />,
    );
    expect(screen.getByText(/Submitting your application/)).toBeTruthy();
    expect(screen.getByText(/has not updated for a while; still waiting for the result/)).toBeTruthy();
    expect(screen.queryByText(/failed|did not complete/i)).toBeNull();
    expect(smoothProgress.serverProgress.at(-1)).toBe(55);
  });

  it("does not move the bar on a timer before the first checkpoint", () => {
    render(<WaitingCard status="running" serverProgress={88} country="MY" visaType="MY_MDAC_ARRIVAL_CARD" />);
    act(() => {
      vi.advanceTimersByTime(120_000);
    });
    expect(smoothProgress.serverProgress.at(-1)).toBeLessThanOrEqual(9);
  });
});

describe("WaitingCard France-Visas checkpoints", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    smoothProgress.serverProgress = [];
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("names the France-Visas step and estimates the shorter France run", () => {
    render(
      <WaitingCard
        status="running"
        stage="filling_form"
        serverProgress={10}
        country="france"
        visaType="EU_SCHENGEN_C_SHORT_STAY"
        queueStage="fv_stage:step2"
      />,
    );
    expect(screen.getByText(/Filling: Your information \(step \d+ of \d+\)/)).toBeTruthy();
    expect(screen.getByText(/the whole run usually takes 2–5 minutes/)).toBeTruthy();
    expect(smoothProgress.serverProgress.at(-1)).toBe(44);
  });

  it("names the UKVI page section and estimates the UK run", () => {
    render(
      <WaitingCard
        status="running"
        stage="filling_form"
        serverProgress={10}
        country="united_kingdom"
        visaType="UK_STANDARD_VISITOR"
        queueStage="uk_page:travelDocumentIssueDetails"
      />,
    );
    expect(screen.getByText(/Filling: Passport and nationality \(step \d+ of \d+\)/)).toBeTruthy();
    expect(screen.getByText(/the whole run usually takes 3–6 minutes/)).toBeTruthy();
    expect(smoothProgress.serverProgress.at(-1)).toBe(36);
  });

  it("keeps the start checkpoint for France stages it does not know", () => {
    render(
      <WaitingCard
        status="running"
        stage="filling_form"
        serverProgress={50}
        country="france"
        visaType="EU_SCHENGEN_C_SHORT_STAY"
        queueStage="normalizing_answers"
      />,
    );
    expect(screen.queryByText(/Filling:/)).toBeNull();
    expect(screen.getByText(/the whole run usually takes 2–5 minutes/)).toBeTruthy();
    expect(smoothProgress.serverProgress.at(-1)).toBeLessThanOrEqual(9);
  });
});
