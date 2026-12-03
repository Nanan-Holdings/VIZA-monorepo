import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DigitalArrivalCardSubmissionResult,
  JpVisitJapanWebSubmissionResult,
  SubmissionResult,
} from "@/lib/submission-result";
import {
  DigitalArrivalCardResultCard,
  SubmissionStatusStep,
  userFacingSubmissionRuntimeMessage,
} from "../SubmissionStatusStep";
import { FailureCard } from "../FailureCard";
import { localizeProgressMessage, WaitingCard } from "../WaitingCard";
import { AutomatedOnlineResultCard } from "../AutomatedOnlineResultCard";

vi.mock("next-intl", () => ({
  useLocale: () => "zh",
  useTranslations: () => Object.assign((key: string) => key, { has: () => true }),
}));

vi.mock("@/app/actions/client-application-status", () => ({
  getClientApplicationStatus: vi.fn(async () => null),
}));

describe("DigitalArrivalCardResultCard", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const successfulJapanResult: JpVisitJapanWebSubmissionResult = {
    country: "JP",
    visaType: "JP_VISIT_JAPAN_WEB",
    status: "qr_ready",
    mode: "live_assisted",
    provider: "jp_visit_japan_web_live",
    applicationId: "jp-application-id",
    submitted: true,
    qrReady: true,
    referenceNumber: null,
    submittedAt: "2026-08-27T00:00:00.000Z",
    portalUrl: "https://www.vjw.digital.go.jp/",
    portalResponseSummary: "Official Visit Japan Web QR evidence captured.",
    artifacts: {
      screenshots: [],
      qrCodes: ["applications/japan/official-qr.png"],
      logs: [],
      traces: [],
    },
  };

  it("offers a new Visit Japan Web form through the shared arrival-card draft endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ error: "Could not create a new Visit Japan Web application" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<AutomatedOnlineResultCard result={successfulJapanResult} />);
    fireEvent.click(screen.getByRole("button", { name: "再次填写" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/applications/jp-application-id/arrival-card-new-application",
        expect.objectContaining({
          method: "POST",
          signal: expect.any(AbortSignal),
        }),
      );
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not create a new Visit Japan Web application",
    );
  });

  it("restores the Visit Japan Web action when draft creation times out", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_url: string, options?: RequestInit) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<AutomatedOnlineResultCard result={successfulJapanResult} />);
    const startAgainButton = screen.getByRole("button", { name: "再次填写" });
    fireEvent.click(startAgainButton);
    expect(startAgainButton).toBeDisabled();

    await act(async () => {
      vi.advanceTimersByTime(15_000);
      await Promise.resolve();
    });

    expect(startAgainButton).toBeEnabled();
    expect(screen.getByRole("alert")).toHaveTextContent("无法创建新的日本申报表。");
  });

  it("shows the official QR code directly with a separate download action", () => {
    render(<AutomatedOnlineResultCard result={successfulJapanResult} />);

    const qrCode = screen.getByRole("img", { name: "日本官方二维码" });
    expect(qrCode).toHaveAttribute(
      "src",
      "/api/applications/jp-application-id/submission-artifact?path=applications%2Fjapan%2Fofficial-qr.png&inline=1&download=visit-japan-web-jp-application-id.png",
    );
    expect(screen.getByRole("link", { name: "下载二维码" })).toHaveAttribute(
      "href",
      "/api/applications/jp-application-id/submission-artifact?path=applications%2Fjapan%2Fofficial-qr.png&download=visit-japan-web-jp-application-id.png",
    );
    expect(screen.queryByText("查看官方二维码")).not.toBeInTheDocument();
    expect(screen.queryByText(/日本官方线上入境与海关申报服务免费/)).not.toBeInTheDocument();
  });

  it("keeps the owner-only Visit Japan Web login visible and copies both values", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        email: "application@viza.it.com",
        password: "TestPassword2!",
        portalUrl: "https://www.vjw.digital.go.jp/",
        revealedAt: "2026-08-27T00:00:00.000Z",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<AutomatedOnlineResultCard result={successfulJapanResult} />);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "查看官网登录信息" }));

    expect(await screen.findByText("application@viza.it.com")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/applications/jp-application-id/jp-vjw-portal-credentials",
      { method: "POST", cache: "no-store" },
    );
    expect(screen.queryByText("TestPassword2!")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "显示密码" }));
    expect(screen.getByText("TestPassword2!")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "复制账号" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("application@viza.it.com"));
    expect(screen.getByRole("button", { name: "已复制账号" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "复制密码" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("TestPassword2!"));
    expect(screen.getByRole("button", { name: "已复制密码" })).toBeInTheDocument();

    vi.useFakeTimers();
    act(() => vi.advanceTimersByTime(61_000));
    act(() => window.dispatchEvent(new Event("blur")));
    expect(screen.getByText("application@viza.it.com")).toBeInTheDocument();
    expect(screen.getByText("TestPassword2!")).toBeInTheDocument();
    expect(screen.queryByText(/60 秒后/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "隐藏官网登录信息" }));
    expect(screen.queryByText("application@viza.it.com")).not.toBeInTheDocument();
    expect(screen.queryByText("TestPassword2!")).not.toBeInTheDocument();
  });

  it("localizes raw loading stages for the Chinese interface", () => {
    expect(localizeProgressMessage("Current stage: payment_authorized.", true)).toBe(
      "接下来需要支付官方费用。VIZA 顾问会通过邮件把官方付款链接发给你，你在官方网站付款即可。",
    );
    expect(localizeProgressMessage("Current stage: future_runner_stage.", true)).toBe(
      "云端任务正在处理，页面会自动更新。",
    );
    expect(localizeProgressMessage("Current stage: payment_authorized.", false)).toBe(
      "The official fee is next. Your VIZA consultant will email you the official payment link; you pay on the official site.",
    );
    expect(
      localizeProgressMessage("Fly worker resumed with a future runtime message.", true),
    ).toBe("云端任务正在处理，页面会自动更新。");
    expect(localizeProgressMessage("云端任务正在继续。", true)).toBe("云端任务正在继续。");
  });

  it("completes the three loading phases gradually without following an early backend stage", () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <WaitingCard
        applicationId="app-monotonic-stage"
        persistenceKey="submission-run:queue-monotonic-stage"
        progressCycleKey="queue-monotonic-stage"
        status="running"
        stage="payment_handoff"
        serverProgress={88}
        message="Fly 云端已到达官方付款阶段，正在等待支付结果或银行验证。"
      />,
    );

    const phaseItem = (label: string) =>
      screen
        .getAllByText(label)
        .find((element) => element.closest("ol"))
        ?.closest("li");

    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "0",
    );

    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "5",
    );
    expect(phaseItem("正在校验英文版答案")).toHaveClass("border-brand-500");
    expect(phaseItem("正在填写官网表单")).not.toHaveClass("border-brand-500");
    expect(phaseItem("正在等待检查点或结果")).not.toHaveClass("border-brand-500");
    expect(screen.getByText("正在整理并校验官网所需的英文答案。")).toBeInTheDocument();
    expect(
      screen.queryByText("Fly 云端已到达官方付款阶段，正在等待支付结果或银行验证。"),
    ).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(24_000);
    });
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "35",
    );
    expect(phaseItem("正在校验英文版答案")).toHaveClass("border-brand-200");
    expect(phaseItem("正在填写官网表单")).toHaveClass("border-brand-500");
    expect(phaseItem("正在等待检查点或结果")).not.toHaveClass("border-brand-500");
    expect(screen.getByText("正在填写官网表单。")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(26_400);
    });
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "68",
    );
    expect(phaseItem("正在校验英文版答案")).toHaveClass("border-brand-200");
    expect(phaseItem("正在填写官网表单")).toHaveClass("border-brand-200");
    expect(phaseItem("正在等待检查点或结果")).toHaveClass("border-brand-500");
    expect(
      screen.getByText("接下来需要支付官方费用。VIZA 顾问会通过邮件把官方付款链接发给你，你在官方网站付款即可。"),
    ).toBeInTheDocument();

    rerender(
      <WaitingCard
        applicationId="app-monotonic-stage"
        persistenceKey="submission-run:queue-monotonic-stage"
        progressCycleKey="queue-monotonic-stage"
        status="running"
        stage="preparing"
        serverProgress={12}
        message="正在准备官网填写任务。"
      />,
    );

    expect(phaseItem("正在等待检查点或结果")).toHaveClass("border-brand-500");
    expect(phaseItem("正在校验英文版答案")).toHaveClass("border-brand-200");
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "68",
    );
    expect(screen.getByText("正在等待官网检查点或最终结果。")).toBeInTheDocument();
  });

  it("restores Vietnam submission progress after the status card remounts", async () => {
    vi.useFakeTimers();
    const persistenceKey = "submission-run:vn-remount-queue";
    window.sessionStorage.removeItem(`viza:smooth-progress:${persistenceKey}`);
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        status: "running",
        stage: "filling_form",
        progress: 55,
        result: null,
        error: null,
        message: "Current stage: filling_form.",
        updatedAt: new Date().toISOString(),
        applicationStatus: "waiting",
        country: "vietnam",
        visaType: "evisa_tourism",
        queue: {
          id: "vn-remount-queue",
          status: "vn_live_assisted_processing",
          mode: "live_assisted",
          provider: "vietnam_evisa_live",
          currentStage: "filling_form",
        },
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const props = {
      applicationId: "vn-remount-application",
      country: "vietnam",
      visaType: "evisa_tourism",
      status: "waiting" as const,
      result: null,
    };
    const first = render(<SubmissionStatusStep {...props} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "5",
    );
    expect(window.sessionStorage.getItem(`viza:smooth-progress:${persistenceKey}`)).toBe("5");

    first.unmount();
    render(<SubmissionStatusStep {...props} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "5",
    );
    window.sessionStorage.removeItem(`viza:smooth-progress:${persistenceKey}`);
  });

  it("keeps first-submit progress when the optimistic status card remounts before a queue id arrives", () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_url: string, options?: RequestInit) =>
      new Promise<never>((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const props = {
      applicationId: "first-submit-progress-application",
      country: "france",
      visaType: "FR_SCHENGEN_C_SHORT_STAY",
      status: "waiting" as const,
      result: null,
    };
    const view = render(<SubmissionStatusStep {...props} submissionStarting />);

    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "5",
    );

    view.rerender(<SubmissionStatusStep {...props} submissionStarting={false} />);
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "5",
    );

    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "6",
    );
  });

  it("keeps progress when the queue arrives with a stale lower server value", async () => {
    vi.useFakeTimers();
    let statusCall = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (!url.endsWith("/submission-status")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ account: null }),
        };
      }

      statusCall += 1;
      const body = statusCall === 1
        ? {
            status: "queued",
            stage: "preparing",
            progress: 0,
            result: null,
            error: null,
            message: "The submission is queued.",
            updatedAt: "2026-09-28T00:00:00.000Z",
            applicationStatus: "waiting",
            country: "france",
            visaType: "FR_SCHENGEN_C_SHORT_STAY",
            queue: null,
          }
        : {
            status: "running",
            stage: "filling_form",
            progress: 0,
            result: null,
            error: null,
            message: "The runner is filling the official portal form.",
            updatedAt: "2026-09-28T00:00:01.000Z",
            applicationStatus: "waiting",
            country: "france",
            visaType: "FR_SCHENGEN_C_SHORT_STAY",
            queue: {
              id: "queue-arrival-stale-progress",
              status: "processing",
              mode: "live_assisted",
              provider: "france_visas_live",
              currentStage: "filling_form",
            },
          };
      return {
        ok: true,
        status: 200,
        json: async () => body,
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const props = {
      applicationId: "queue-arrival-progress-application",
      country: "france",
      visaType: "FR_SCHENGEN_C_SHORT_STAY",
      status: "waiting" as const,
      result: null,
    };
    const view = render(<SubmissionStatusStep {...props} submissionStarting />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "5",
    );

    view.rerender(<SubmissionStatusStep {...props} submissionStarting={false} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(statusCall).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "5",
    );
  });

  it("starts a fresh cycle for a new parent submission after a prior cycle progressed", () => {
    vi.useFakeTimers();
    const applicationId = "explicit-cycle-reset-application";
    const fetchMock = vi.fn((_url: string, options?: RequestInit) =>
      new Promise<never>((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const props = {
      applicationId,
      country: "france",
      visaType: "FR_SCHENGEN_C_SHORT_STAY",
      status: "waiting" as const,
      result: null,
    };
    const view = render(<SubmissionStatusStep {...props} submissionStarting />);
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "5",
    );

    view.rerender(<SubmissionStatusStep {...props} submissionStarting={false} />);
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "5",
    );

    const oldCycleStorageKey = Array.from({ length: window.sessionStorage.length }, (_, index) =>
      window.sessionStorage.key(index),
    ).find((key): key is string =>
      key !== null &&
      key.startsWith("viza:smooth-progress:progress-cycle:submit:") &&
      key.includes(applicationId),
    );
    expect(oldCycleStorageKey).toBeDefined();
    if (oldCycleStorageKey) window.sessionStorage.setItem(oldCycleStorageKey, "88");

    view.rerender(<SubmissionStatusStep {...props} submissionStarting />);
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "0",
    );

    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "5",
    );

    view.rerender(<SubmissionStatusStep {...props} submissionStarting={false} />);
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toHaveAttribute(
      "aria-valuenow",
      "5",
    );

    const cycleStorageKeys = Array.from({ length: window.sessionStorage.length }, (_, index) =>
      window.sessionStorage.key(index),
    ).filter((key): key is string =>
      key !== null &&
      key.startsWith("viza:smooth-progress:progress-cycle:submit:") &&
      key.includes(applicationId),
    );
    for (const key of cycleStorageKeys) window.sessionStorage.removeItem(key);
  });

  it("renders a legacy Vietnam payment checkpoint as needs attention without payment controls", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/official-fee/status")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ paymentQueued: false }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: "running",
          stage: "preparing",
          progress: 12,
          result: null,
          error: null,
          message: "Current stage: payment_authorized.",
          updatedAt: new Date().toISOString(),
          applicationStatus: "waiting",
          country: "vietnam",
          visaType: "evisa_tourism",
          queue: {
            id: "new-vietnam-payment-queue",
            status: "vn_cloud_live_pending",
            mode: "live_assisted",
            provider: "vietnam_evisa_live",
            currentStage: "payment_authorized",
          },
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="vn-payment-application"
        country="vietnam"
        visaType="evisa_tourism"
        status="action_required"
        result={{
          country: "VN",
          status: "stopped_at_pay",
          mode: "live_assisted",
          provider: "vietnam_evisa_live",
          portalUrl: "https://evisa.gov.vn/e-visa/foreigners",
          checkpoint: "payment_page_visible",
          manualAction: {
            type: "payment_required",
            status: "open",
            instructions: "Authorize payment to continue.",
          },
        }}
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getAllByText("需要处理")).toHaveLength(2);
    expect(
      screen.getByText("接下来需要支付官方费用。VIZA 顾问会通过邮件把官方付款链接和下一步发给你。"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "开始自动付款" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重新开始并自动付款" })).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes("/official-fee/")),
    ).toBe(false);
  });

  it("does not hide portal field-selection errors as browser launch failures", () => {
    const fieldError =
      "Official Vietnam e-Visa portal rejected this value: playwright_selection_not_confirmed for nationality";

    expect(userFacingSubmissionRuntimeMessage(fieldError, true)).toBe(fieldError);
    expect(
      userFacingSubmissionRuntimeMessage(
        "browserType.launch: Failed to launch chromium because the executable is missing",
        true,
      ),
    ).toContain("云端浏览器启动失败");
  });

  it("classifies Playwright form timeouts and closed pages without leaking diagnostics", () => {
    const timeoutMessage =
      'locator("#education-state").setChecked: Timeout 30000ms exceeded\nCall log:\n  - waiting for locator("#education-state")';

    const localizedTimeout = userFacingSubmissionRuntimeMessage(timeoutMessage, true);
    expect(localizedTimeout).toContain("官网填写步骤超时");
    expect(localizedTimeout).not.toContain("云端浏览器启动失败");
    expect(localizedTimeout).not.toContain("Call log:");
    expect(localizedTimeout).not.toContain("#education-state");

    expect(
      userFacingSubmissionRuntimeMessage(
        "Target page, context or browser has been closed while filling the official form.",
        true,
      ),
    ).toContain("与官网页面的连接中断");
  });

  it("keeps database/schema-cache failures out of the official form-timeout message", () => {
    const message = userFacingSubmissionRuntimeMessage(
      "Could not query the database for the schema cache. Retrying after database connection timed out.",
      true,
    );

    expect(message).toBe("VIZA 数据服务暂时不可用，申请结果尚未确认。请稍后查看状态。");
    expect(message).not.toContain("官网填写步骤超时");
    render(<FailureCard errorMessage={message} />);
    expect(screen.getByText(message!)).toBeInTheDocument();
  });

  it.each([
    "DS-160 audit evidence storage deadline expired.",
    "DS-160 audit evidence storage remained unavailable after bounded retries.",
  ])("classifies DS-160 audit storage failures as data-service errors: %s", (rawMessage) => {
    const message = userFacingSubmissionRuntimeMessage(rawMessage, true);

    expect(message).toBe("VIZA 数据服务暂时不可用，申请结果尚未确认。请稍后查看状态。");
    expect(message).not.toContain("官网填写步骤超时");
  });

  it("describes official photo-service failures without claiming the photo was rejected", () => {
    const message = "Automatic DS-160 submission stopped because the official photo step failed: Upload Photo flow did not return to CEAC within 90000ms (currently at [redacted-url])";
    const localized = userFacingSubmissionRuntimeMessage(message, true);
    expect(localized).toContain("官网照片上传服务未能完成处理");
    expect(localized).toContain("此错误不代表照片不合格");
    expect(localized).not.toContain("云端浏览器启动失败");
    expect(localized).not.toContain("redacted-url");
    expect(userFacingSubmissionRuntimeMessage("IdentixPhotoServiceError: official photo service returned an error", false))
      .toContain("has not been submitted");
    expect(userFacingSubmissionRuntimeMessage("The official Identix photo service returned an error page.", true))
      .toContain("此错误不代表照片不合格");
    render(<FailureCard errorMessage={localized} />);
    expect(screen.getByText(localized!)).toBeInTheDocument();
    expect(screen.queryByText(/云端任务未能完成，错误详情已记录/)).not.toBeInTheDocument();
  });

  it("keeps DS-160 photo preflight remediation visible through both result components", () => {
    const localized = userFacingSubmissionRuntimeMessage("DS160_PHOTO_INVALID:not_square", true);
    expect(localized).toContain("照片必须是正方形");
    render(<FailureCard errorMessage={localized} />);
    expect(screen.getByText(localized!)).toBeInTheDocument();
  });

  it("does not expose diagnostics appended to an otherwise safe localized message", () => {
    render(
      <FailureCard errorMessage="官网照片上传服务未能完成处理，申请尚未提交。此错误不代表照片不合格，请稍后重试。 private-diagnostic-token" />,
    );
    expect(screen.getByText(/云端任务未能完成，错误详情已记录/)).toBeInTheDocument();
    expect(screen.queryByText(/private-diagnostic-token/)).not.toBeInTheDocument();
  });

  it("localizes Japan and Kenya automated-submission status messages", () => {
    expect(userFacingSubmissionRuntimeMessage("Visit Japan Web QR code is ready.", true)).toBe(
      "日本入境与海关申报二维码已准备好。",
    );
    expect(userFacingSubmissionRuntimeMessage("Official QR evidence is missing.", true)).toBe(
      "缺少官方二维码凭证。",
    );
    expect(userFacingSubmissionRuntimeMessage("Kenya eTA approval is ready.", true)).toBe(
      "肯尼亚电子旅行授权批准文件已准备好。",
    );
    expect(userFacingSubmissionRuntimeMessage("Official approval PDF is missing.", true)).toBe(
      "缺少官方批准文件。",
    );
    expect(userFacingSubmissionRuntimeMessage("Kenya eTA approval is ready.", false)).toBe(
      "Kenya eTA approval is ready.",
    );
  });

  it("shows downloadable Vietnam QR and PDF artifacts", () => {
    const result: DigitalArrivalCardSubmissionResult = {
      country: "VN",
      visaType: "VN_PREARRIVAL_DECLARATION",
      status: "submitted",
      mode: "live_assisted",
      provider: "vietnam_prearrival_live",
      applicationId: "application-id",
      submitted: true,
      confirmationNumber: "DE123456789",
      referenceNumber: "DE123456789",
      portalUrl: "https://prearrival.immigration.gov.vn/",
      portalResponseSummary: "Official confirmation captured.",
      confirmationPdfStoragePath:
        "user/application-id/VN/vn-prearrival-confirmation-pdf-1.pdf",
      artifacts: {
        screenshots: [],
        qrCodes: ["user/application-id/VN/vn-prearrival-qr-1.png"],
        pdfs: ["user/application-id/VN/vn-prearrival-confirmation-pdf-1.pdf"],
        logs: ["vn_prearrival_qr_saved", "vn_prearrival_pdf_downloaded"],
        traces: [],
      },
      payloadSummary: {
        accommodationAddressProvided: true,
      },
    };

    render(<DigitalArrivalCardResultCard result={result} />);

    expect(screen.getByText("Vietnam Pre-Arrival 提交成功")).toBeInTheDocument();
    expect(screen.getByAltText("越南入境前申报官方二维码")).toHaveAttribute(
      "src",
      expect.stringContaining("vn-prearrival-qr-1.png"),
    );
    expect(screen.getByRole("button", { name: "下载确认文件" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "下载官方二维码" })).toHaveAttribute(
      "href",
      expect.stringContaining("vn-prearrival-qr-1.png"),
    );
  });

  it("tells Malaysia MDAC applicants what email to expect and what to do if it is missing", () => {
    const result: DigitalArrivalCardSubmissionResult = {
      country: "MY",
      visaType: "MY_MDAC_ARRIVAL_CARD",
      status: "submitted",
      mode: "live_assisted",
      provider: "malaysia_mdac_live",
      applicationId: "my-application-id",
      submitted: true,
      referenceNumber: null,
      portalUrl: "https://imigresen-online.imi.gov.my/mdac/main",
      portalResponseSummary: "Malaysia MDAC official portal returned a submission confirmation.",
      artifacts: { screenshots: [], qrCodes: [], logs: [], traces: [] },
    };

    render(<DigitalArrivalCardResultCard result={result} />);

    expect(screen.getByText("马来西亚 MDAC 官网已确认收到你的入境卡。")).toBeInTheDocument();
    expect(screen.getByText("接下来请检查确认邮件")).toBeInTheDocument();
    expect(screen.getByText(/如果 30 分钟后仍未收到，或内容有误/)).toBeInTheDocument();
    expect(screen.queryByText(/official portal returned a submission confirmation/)).not.toBeInTheDocument();
  });

  it("uses Chinese Korea success copy and an authoritative issue number", () => {
    const result: DigitalArrivalCardSubmissionResult = {
      country: "KR",
      visaType: "KR_E_ARRIVAL_CARD",
      status: "submitted",
      mode: "live_assisted",
      provider: "korea_e_arrival_card_live",
      applicationId: "application-id",
      submitted: true,
      issueNumber: "KR-12345",
      referenceNumber: "country",
      portalUrl: "https://www.e-arrivalcard.go.kr/portal/main.do",
      portalResponseSummary: "Korea e-Arrival Card official confirmation page returned an issue number.",
      confirmationPdfStoragePath: "user/application-id/KR/kr-confirmation.pdf",
      artifacts: {
        screenshots: [],
        qrCodes: [],
        pdfs: ["user/application-id/KR/kr-confirmation.pdf"],
        logs: [],
        traces: [],
      },
    };

    render(<DigitalArrivalCardResultCard result={result} />);

    expect(screen.getByText("韩国电子入境卡 提交成功")).toBeInTheDocument();
    expect(screen.getByText("韩国电子入境卡已在官网成功提交，官方确认页和申请编号已保存。"))
      .toBeInTheDocument();
    expect(screen.getByText("KR-12345")).toBeInTheDocument();
    expect(screen.queryByText(/Korea e-Arrival Card/)).not.toBeInTheDocument();
    expect(screen.queryByText("country")).not.toBeInTheDocument();
  });

  it("does not present a copied Korea result-table label as the issue number", () => {
    const result: DigitalArrivalCardSubmissionResult = {
      country: "KR",
      visaType: "KR_E_ARRIVAL_CARD",
      status: "submitted",
      mode: "live_assisted",
      provider: "korea_e_arrival_card_live",
      applicationId: "application-id",
      submitted: true,
      issueNumber: "country",
      portalUrl: "https://www.e-arrivalcard.go.kr/portal/main.do",
      portalResponseSummary: "Korea e-Arrival Card official confirmation page returned an issue number.",
      confirmationPdfStoragePath: "user/application-id/KR/kr-confirmation.pdf",
      artifacts: {
        screenshots: [],
        qrCodes: [],
        pdfs: ["user/application-id/KR/kr-confirmation.pdf"],
        logs: [],
        traces: [],
      },
    };

    render(<DigitalArrivalCardResultCard result={result} />);

    expect(screen.getByText("韩国电子入境卡 未完成")).toBeInTheDocument();
    expect(screen.getByText("官网确认信息未完整返回，不能视为提交成功")).toBeInTheDocument();
    expect(screen.queryByText("country")).not.toBeInTheDocument();
    expect(screen.queryByText("韩国电子入境卡 提交成功")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "下载确认文件" })).not.toBeInTheDocument();
  });

  it("keeps a Philippines screenshot and local reference in recovery until authoritative registration and QR evidence exist", () => {
    const result: DigitalArrivalCardSubmissionResult = {
      country: "PH",
      visaType: "PH_ETRAVEL_ARRIVAL_CARD",
      status: "submitted",
      mode: "live_assisted",
      provider: "philippines_etravel_live",
      applicationId: "application-id",
      submitted: true,
      referenceNumber: "PH-REFERENCE",
      portalUrl: "https://etravel.gov.ph/",
      portalResponseSummary: "Official confirmation captured.",
      artifacts: {
        screenshots: ["user/application-id/PH/ph-confirmation.png"],
        qrCodes: [],
        pdfs: [],
        logs: [],
        traces: [],
      },
    };
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="application-id"
        country="philippines"
        visaType="PH_ETRAVEL_ARRIVAL_CARD"
        status="completed"
        result={result}
      />,
    );

    expect(screen.getByText("eTravel 未完成")).toBeInTheDocument();
    expect(screen.getByText("PH-REFERENCE")).toBeInTheDocument();
    expect(screen.queryByAltText("菲律宾 eTravel 官网确认页截图")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "下载官网确认截图" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "再次提交" })).not.toBeInTheDocument();
    expect(screen.getByText("菲律宾 eTravel 免费，不是签证，也不保证边检准入。")).toBeInTheDocument();
    expect(screen.queryByText("正在提交您的申请")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps polling an incomplete Vietnam result and switches to the QR download", async () => {
    const awaitingQr: DigitalArrivalCardSubmissionResult = {
      country: "VN",
      visaType: "VN_PREARRIVAL_DECLARATION",
      status: "submitted",
      mode: "live_assisted",
      provider: "vietnam_prearrival_live",
      applicationId: "application-id",
      submitted: true,
      confirmationNumber: null,
      referenceNumber: null,
      portalUrl: "https://prearrival.immigration.gov.vn/",
      portalResponseSummary: "The official portal is finalizing the result.",
      artifacts: {
        screenshots: [],
        qrCodes: [],
        pdfs: [],
        logs: ["vn_prearrival_official_finalizing_visible"],
        traces: [],
      },
      payloadSummary: {
        accommodationAddressProvided: true,
      },
    };
    const completed: DigitalArrivalCardSubmissionResult = {
      ...awaitingQr,
      confirmationNumber: "DE123456789",
      referenceNumber: "DE123456789",
      confirmationPdfStoragePath:
        "user/application-id/VN/vn-prearrival-confirmation-pdf-1.pdf",
      portalResponseSummary: "Official confirmation captured.",
      artifacts: {
        screenshots: [],
        qrCodes: ["user/application-id/VN/vn-prearrival-qr-1.png"],
        pdfs: ["user/application-id/VN/vn-prearrival-confirmation-pdf-1.pdf"],
        logs: ["vn_prearrival_qr_saved", "vn_prearrival_pdf_downloaded"],
        traces: [],
      },
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        status: "completed",
        stage: "completed",
        progress: 100,
        result: completed,
        error: null,
        message: "Submission completed.",
        updatedAt: new Date().toISOString(),
        applicationStatus: "completed",
        country: "VN",
        visaType: "VN_PREARRIVAL_DECLARATION",
        queue: null,
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="application-id"
        country="vietnam"
        visaType="VN_PREARRIVAL_DECLARATION"
        status="waiting"
        result={awaitingQr}
      />,
    );

    expect(
      screen.getByText(
        "官网已接收申报。系统每 3 秒自动检查一次；二维码生成后，本页面会立即显示提交成功和下载按钮。",
      ),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("Vietnam Pre-Arrival 提交成功")).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/applications/application-id/submission-status",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(screen.getByRole("link", { name: "下载官方二维码" })).toHaveAttribute(
      "href",
      expect.stringContaining("vn-prearrival-qr-1.png"),
    );
  });

  it("treats a terminal Vietnam result without a QR as failed and retries it", async () => {
    const awaitingQr: DigitalArrivalCardSubmissionResult = {
      country: "VN",
      visaType: "VN_PREARRIVAL_DECLARATION",
      status: "submitted",
      mode: "live_assisted",
      provider: "vietnam_prearrival_live",
      applicationId: "application-id",
      submitted: true,
      confirmationNumber: null,
      referenceNumber: null,
      portalUrl: "https://prearrival.immigration.gov.vn/",
      portalResponseSummary: "The old runner did not retain the QR.",
      artifacts: { screenshots: [], qrCodes: [], pdfs: [], logs: [], traces: [] },
      payloadSummary: { accommodationAddressProvided: true },
    };
    const fetchMock = vi.fn().mockImplementation(
      async (url: string, options?: RequestInit) => {
        if (options?.method === "POST") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              jobId: "retry-queue-id",
              queueStatus: "vn_prearrival_live_assisted_pending",
              provider: "vietnam_prearrival_live",
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: "completed",
            stage: "completed",
            progress: 100,
            result: awaitingQr,
            error: null,
            message: "Submission completed.",
            updatedAt: new Date().toISOString(),
            applicationStatus: "completed",
            country: "VN",
            visaType: "VN_PREARRIVAL_DECLARATION",
            queue: {
              id: "queue-id",
              status: "done",
              mode: "live_assisted",
              provider: "vietnam_prearrival_live",
            },
          }),
        };
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="application-id"
        country="vietnam"
        visaType="VN_PREARRIVAL_DECLARATION"
        status="completed"
        result={awaitingQr}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("提交没有完成")).toBeInTheDocument();
    });
    expect(screen.queryByText("官网二维码未同步")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("上传已收到的官方二维码")).not.toBeInTheDocument();
    expect(
      screen.getByText(/云端任务未能完成，错误详情已记录/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/applications/application-id/retry-submission",
        expect.objectContaining({ method: "POST" }),
      );
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/applications/application-id/retry-submission",
      expect.objectContaining({ method: "POST" }),
    );
  });
});

describe("cloud submission retry routing", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("resumes the existing DS-160 application when retrying a failed run", async () => {
    const onResubmit = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        jobId: "new-ds160-queue-id",
        queueStatus: "ds160_live_assisted_pending",
        provider: "ceac",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="application-id"
        country="united_states"
        visaType="DS160"
        status="failed"
        result={null}
        onResubmit={onResubmit}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/applications/application-id/retry-submission",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            mode: "live_assisted",
            country: "united_states",
            visaType: "DS160",
            intent: "retry",
          }),
        }),
      );
    });
    expect(onResubmit).not.toHaveBeenCalled();
  });

  it.each(["waiting", "processing"] as const)(
    "does not show a stale DS-160 failure while a newer %s attempt is active",
    async (initialStatus) => {
      const staleError = "官网填写步骤超时，VIZA 已暂停本次执行以保护申请数据。请稍后重试；如果问题持续出现，请联系支持。";
      const staleResult = {
        country: "US" as const,
        status: "stopped_at_sign" as const,
        applicationId: "old-official-application",
        surnameFirst5: "APPLI",
        yearOfBirth: 2000,
        securityQuestion: "fixture",
        embassyOrConsulate: "Beijing",
        retrievalUrl: "https://ceac.state.gov/GenNIV/",
        error: staleError,
      } as unknown as SubmissionResult;
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          status: "running",
          stage: "filling_form",
          progress: 72,
          result: null,
          error: staleError,
          message: staleError,
          updatedAt: new Date().toISOString(),
          applicationStatus: "processing",
          country: "united_states",
          visaType: "DS160",
          queue: {
            id: "current-ds160-queue",
            status: "ds160_live_assisted_processing",
            mode: "live_assisted",
            provider: "ceac_live",
            currentStage: "work_education_present",
            heartbeatAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        }),
      });
      vi.stubGlobal("fetch", fetchMock);

      render(
        <SubmissionStatusStep
          applicationId="application-id"
          country="united_states"
          visaType="DS160"
          status={initialStatus}
          result={staleResult}
        />,
      );

      await waitFor(() => {
        expect(screen.getByText("正在填写官网表单")).toBeInTheDocument();
      });
      expect(screen.queryByText(/官网填写步骤超时|云端浏览器启动失败/)).not.toBeInTheDocument();
      expect(screen.queryByText(staleError)).not.toBeInTheDocument();
    },
  );

  it("retries Japan Visit Japan Web through the live runner", async () => {
    const onResubmit = vi.fn().mockResolvedValue(undefined);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="jp-application-id"
        country="japan"
        visaType="JP_VISIT_JAPAN_WEB"
        status="failed"
        result={null}
        onResubmit={onResubmit}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    await waitFor(() => {
      expect(onResubmit).toHaveBeenCalledWith("live_assisted", undefined);
    });
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith("/retry-submission")),
    ).toBe(false);
  });

  it("queues a failed Vietnam arrival card directly from its saved answers", async () => {
    const onResubmit = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        jobId: "new-vietnam-prearrival-queue-id",
        queueStatus: "vn_prearrival_live_assisted_pending",
        provider: "vietnam_prearrival_live",
        workerTriggered: true,
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="application-id"
        country="vietnam"
        visaType="VN_PREARRIVAL_DECLARATION"
        status="failed"
        result={null}
        onResubmit={onResubmit}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/applications/application-id/retry-submission",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            mode: "live_assisted",
            country: "vietnam",
            visaType: "VN_PREARRIVAL_DECLARATION",
            intent: "retry",
          }),
        }),
      );
    });
    expect(onResubmit).not.toHaveBeenCalled();
  });

  it("retries through the cloud handler without starting a local worker", async () => {
    const onRetry = vi.fn().mockResolvedValue(undefined);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <FailureCard
        applicationId="application-id"
        errorMessage="Submission job stalled because the worker did not pick it up in time."
        retryModes={[{ mode: "live_assisted", label: "提交" }]}
        onRetry={onRetry}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    await waitFor(() => {
      expect(onRetry).toHaveBeenCalledWith("live_assisted");
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows loading on the first Korea retry click before form resubmission returns", async () => {
    let resolveResubmit: (() => void) | undefined;
    const onResubmit = vi.fn(
      () => new Promise<void>((resolve) => {
        resolveResubmit = resolve;
      }),
    );
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));

    render(
      <SubmissionStatusStep
        applicationId="kr-application-id"
        country="south_korea"
        visaType="KR_E_ARRIVAL_CARD"
        status="stalled"
        result={null}
        onResubmit={onResubmit}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    expect(await screen.findByText("正在提交您的申请")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toBeInTheDocument();
    expect(onResubmit).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("云端任务没有完成")).not.toBeInTheDocument();

    await act(async () => {
      resolveResubmit?.();
    });
  });

  it("shows loading before a direct DS-160 retry request returns", async () => {
    let resolveRetry:
      | ((response: { ok: boolean; status: number; json: () => Promise<Record<string, unknown>> }) => void)
      | undefined;
    const retryResponse = new Promise<{
      ok: boolean;
      status: number;
      json: () => Promise<Record<string, unknown>>;
    }>((resolve) => {
      resolveRetry = resolve;
    });
    const fetchMock = vi.fn((url: string, options?: RequestInit) => {
      if (options?.method === "POST" && url.endsWith("/retry-submission")) {
        return retryResponse;
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          status: "stalled",
          stage: "confirming_result",
          progress: 99,
          result: null,
          error: "The previous worker did not pick up the job.",
          message: "The previous worker did not pick up the job.",
          updatedAt: new Date().toISOString(),
          applicationStatus: "stalled",
          country: "united_states",
          visaType: "B1_B2",
          queue: {
            id: "old-ds160-queue",
            status: "stalled",
            mode: "live_assisted",
            provider: "ceac",
          },
        }),
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="ds160-application-id"
        country="united_states"
        visaType="B1_B2"
        status="stalled"
        result={null}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    expect(await screen.findByText("正在提交您的申请")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toBeInTheDocument();
    expect(screen.queryByText("云端任务没有完成")).not.toBeInTheDocument();

    await act(async () => {
      resolveRetry?.({
        ok: true,
        status: 200,
        json: async () => ({
          jobId: "new-ds160-queue",
          queueStatus: "ds160_live_assisted_pending",
          provider: "ceac",
        }),
      });
    });
  });

  it("keeps first-submit loading when the initial status poll returns an old failed queue", async () => {
    const previousError = "Submission job stalled because the worker did not pick it up in time.";
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        status: "stalled",
        stage: "confirming_result",
        progress: 99,
        result: null,
        error: previousError,
        message: previousError,
        updatedAt: new Date().toISOString(),
        applicationStatus: "stalled",
        country: "france",
        visaType: "FR_SCHENGEN_C_SHORT_STAY",
        queue: {
          id: "old-france-queue",
          status: "stalled",
          mode: "live_assisted",
          provider: "france_visas_live",
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="france-application-id"
        country="france"
        visaType="FR_SCHENGEN_C_SHORT_STAY"
        status="waiting"
        result={null}
        submissionStarting
      />,
    );

    expect(screen.getByText("正在提交您的申请")).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/applications/france-application-id/submission-status",
        expect.objectContaining({ cache: "no-store" }),
      );
    });
    expect(screen.getByText("正在提交您的申请")).toBeInTheDocument();
    expect(screen.queryByText("云端任务没有完成")).not.toBeInTheDocument();
    expect(screen.queryByText(previousError)).not.toBeInTheDocument();
  });

  it("retries a legacy Indonesia payment failure through the normal queue without payment calls", async () => {
    const previousResult = {
      country: "ID",
      status: "stopped_at_pay",
      portalUrl: "https://evisa.imigrasi.go.id/",
    } as const;
    const previousError = "The Indonesia official payment gateway returned a failed payment result.";
    let retryQueued = false;
    const fetchMock = vi.fn().mockImplementation(async (url: string, options?: RequestInit) => {
      if (options?.method === "POST" && url.endsWith("/retry-submission")) {
        retryQueued = true;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            jobId: "new-indonesia-queue",
            queueStatus: "pending",
            provider: "indonesia_evisa_live",
          }),
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => retryQueued
          ? {
              status: "running",
              stage: "bank_authentication_processing",
              progress: 72,
              result: null,
              error: null,
              message: "Waiting for bank authentication.",
              updatedAt: new Date().toISOString(),
              applicationStatus: "waiting",
              country: "ID",
              visaType: "ID_B1_EVOA",
              queue: {
                id: "new-indonesia-queue",
                status: "id_b1_evoa_payment_processing",
                mode: "live_assisted",
                provider: "indonesia_evisa_live",
              },
            }
          : {
              status: "failed",
              stage: "failed",
              progress: 59,
              result: previousResult,
              error: previousError,
              message: previousError,
              updatedAt: new Date().toISOString(),
              applicationStatus: "failed",
              country: "ID",
              visaType: "ID_B1_EVOA",
              queue: {
                id: "old-indonesia-queue",
                status: "failed",
                mode: "live_assisted",
                provider: "indonesia_evisa_live",
              },
            },
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="application-id"
        country="indonesia"
        visaType="ID_B1_EVOA"
        status="failed"
        result={previousResult}
      />,
    );

    expect(screen.getByText("提交没有完成")).toBeInTheDocument();
    expect(screen.queryByText("VIZA 将处理官方付款")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/applications/application-id/retry-submission",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            mode: "live_assisted",
            country: "indonesia",
            visaType: "ID_B1_EVOA",
            intent: "retry",
          }),
        }),
      );
      expect(screen.queryByText("提交没有完成")).not.toBeInTheDocument();
      expect(screen.getByText("正在提交您的申请")).toBeInTheDocument();
    });
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes("/official-fee/")),
    ).toBe(false);
  });

  it("keeps a legacy Indonesia account checkpoint on a non-payment retry path", () => {
    const accountCheckpoint = {
      country: "GENERIC",
      targetCountry: "ID",
      visaType: "ID_B1_EVOA",
      status: "action_required",
      mode: "live_assisted",
      applicationId: "application-id",
      actionType: "official_account_automation_required",
      actionInstructions: "Restart the managed official application.",
      implementationStatus: "implemented",
      message: "The previous one-time card session was consumed.",
    } as const;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="application-id"
        country="indonesia"
        visaType="ID_B1_EVOA"
        status="action_required"
        result={accountCheckpoint}
      />,
    );

    expect(screen.getByText("需要人工操作")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "继续自动申请" })).toBeEnabled();
    expect(screen.queryByText("本申请专用限额虚拟卡")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重新开始并自动付款" })).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.every(([url]) => url === "/api/applications/application-id/submission-status"),
    ).toBe(true);
  });

  it("sends a failed Vietnam retry directly to a fresh cloud queue", async () => {
    let resolveRetry: ((value: unknown) => void) | undefined;
    const retryResponse = new Promise((resolve) => {
      resolveRetry = resolve;
    });
    const fetchMock = vi.fn().mockImplementation(async (url: string, options?: RequestInit) => {
      if (options?.method === "POST" && url.endsWith("/retry-submission")) {
        return retryResponse;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: "failed",
          stage: "failed",
          progress: 0,
          result: null,
          error: "Submission job failed: worker heartbeat stopped for 600s in status vn_live_assisted_processing.",
          message: "Previous cloud attempt ended.",
          updatedAt: new Date().toISOString(),
          applicationStatus: "failed",
          country: "VN",
          visaType: "evisa_tourism",
          queue: {
            id: "old-vietnam-queue",
            status: "failed",
            mode: "live_assisted",
            provider: "vietnam_evisa_live",
          },
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SubmissionStatusStep
        applicationId="application-id"
        country="vietnam"
        visaType="evisa_tourism"
        status="failed"
        result={null}
      />,
    );

    expect(screen.getByText("提交没有完成")).toBeInTheDocument();
    expect(screen.queryByText("VIZA 将处理官方付款")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    expect(await screen.findByText("正在提交您的申请")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "提交进度" })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/applications/application-id/retry-submission",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          mode: "live_assisted",
          country: "vietnam",
          visaType: "evisa_tourism",
          intent: "retry",
        }),
      }),
    );

    await act(async () => {
      resolveRetry?.({
        ok: true,
        status: 200,
        json: async () => ({
          jobId: "new-vietnam-queue",
          queueStatus: "vn_cloud_live_pending",
          provider: "vietnam_evisa_live",
        }),
      });
    });
  });
});
