import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isOfficialHandoffResult, OfficialHandoffResultCard } from "../OfficialHandoffResultCard";

vi.mock("next-intl", () => ({
  useLocale: () => "zh",
}));

const FUTURE = new Date(Date.now() + 30 * 60_000).toISOString();
const EXTENDED = new Date(Date.now() + 60 * 60_000).toISOString();
const LIVE_URL = "https://www.browserbase.com/devtools-fullscreen/inspector.html";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("OfficialHandoffResultCard", () => {
  it("recognises only handoff results with a handoff id", () => {
    expect(isOfficialHandoffResult({ status: "awaiting_applicant_official_submit", handoffId: "t" })).toBe(true);
    expect(isOfficialHandoffResult({ status: "awaiting_applicant_official_submit" })).toBe(false);
    expect(isOfficialHandoffResult({ status: "submitted", handoffId: "t" })).toBe(false);
    // A cancelled handoff keeps its fields but must offer "submit again".
    expect(
      isOfficialHandoffResult({ status: "awaiting_applicant_official_submit", handoffId: "t", cancelledByApplicant: true }),
    ).toBe(false);
  });

  it("opens the claimed official session in the tab it opened synchronously", async () => {
    const popup = { location: { replace: vi.fn() }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ liveViewUrl: LIVE_URL, expiresAt: EXTENDED }), { status: 200 }),
    );

    render(
      <OfficialHandoffResultCard
        applicationId="app-id"
        result={{ status: "awaiting_applicant_official_submit", handoffId: "t", handoffExpiresAt: FUTURE, targetCountry: "ID" }}
      />,
    );
    expect(screen.getByText(/VIZA 不收取任何费用，也不会替你提交或付款/)).toBeInTheDocument();
    // Unopened: the countdown is the open-by time (0245).
    expect(screen.getByText(/请在 30 分钟内打开官网会话/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "官网操作教程" })).toBeInTheDocument();
    expect(screen.getAllByRole("img")).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "前往印尼官网确认并提交" }));

    await waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(LIVE_URL));
    // Opening extends the session; the countdown follows the new expiry.
    expect(await screen.findByText(/请在 60 分钟内完成官网提交和付款/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/applications/app-id/official-handoff", expect.objectContaining({ method: "POST" }));
  });

  it("shows Taiwan steps: the applicant types the CAPTCHA and clicks 確認資料, no fee", () => {
    render(
      <OfficialHandoffResultCard
        applicationId="app-id"
        result={{
          status: "awaiting_applicant_official_submit",
          handoffId: "t",
          handoffExpiresAt: FUTURE,
          handoffOpenedAt: new Date().toISOString(),
          targetCountry: "TW",
          handoffOwner: "runner_job",
        }}
      />,
    );
    expect(screen.getByRole("button", { name: "前往台湾官网确认并提交" })).toBeInTheDocument();
    expect(screen.getByText(/由你本人点击官网的 “確認資料” 送出申请/)).toBeInTheDocument();
    expect(screen.getByText(/请在 30 分钟内在官网送出申请/)).toBeInTheDocument();
    expect(screen.queryByText(/完成官网提交和付款/)).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "官网操作教程" })).toHaveTextContent("在台湾移民署官网怎么操作");
    expect(screen.queryAllByRole("img")).toHaveLength(0);
  });

  it("switches to the regenerate action when the server says the session expired", async () => {
    const popup = { location: { replace: vi.fn() }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ code: "handoff_expired" }), { status: 410 }),
    );

    render(
      <OfficialHandoffResultCard
        applicationId="app-id"
        result={{ status: "awaiting_applicant_official_submit", handoffId: "t", handoffExpiresAt: FUTURE, targetCountry: "ID" }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "前往印尼官网确认并提交" }));

    expect(await screen.findByRole("button", { name: "重新准备官网会话" })).toBeInTheDocument();
    expect(popup.close).toHaveBeenCalled();
    expect(popup.location.replace).not.toHaveBeenCalled();
  });

  it("shows the regenerate action for an expired handoff without opening anything", () => {
    render(
      <OfficialHandoffResultCard
        applicationId="app-id"
        result={{ status: "awaiting_applicant_official_submit", handoffId: "t", handoffExpired: true, targetCountry: "ID" }}
      />,
    );
    expect(screen.getByText("官网会话已过期")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "前往印尼官网确认并提交" })).not.toBeInTheDocument();
  });
});
