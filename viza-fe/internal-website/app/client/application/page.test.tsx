import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ApplicationListItem } from "@/app/client/status/applications-list";
import type {
  ClientStatusIndexApplication,
  ClientStatusIndexData,
} from "@/app/client/status/status-data";

const mocks = vi.hoisted(() => ({
  getClientStatusIndexData: vi.fn(),
  getTranslations: vi.fn(),
  getLocale: vi.fn(),
  redirect: vi.fn((href: string) => {
    throw new Error(`NEXT_REDIRECT:${href}`);
  }),
}));

vi.mock("@/app/client/status/status-data", () => ({
  getClientStatusIndexData: mocks.getClientStatusIndexData,
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children?: ReactNode }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));
vi.mock("next-intl/server", () => ({
  getTranslations: mocks.getTranslations,
  getLocale: mocks.getLocale,
}));
vi.mock("@/app/client/status/applications-list", () => ({
  ApplicationsList: ({ items }: { items: ApplicationListItem[] }) => (
    <div data-testid="applications-list">
      {items.map((item) => (
        <article key={item.key} data-testid={`application-${item.key}`}>
          <h2>{item.countryLabel}</h2>
          <p>{item.stateLabel}</p>
          <a href={item.continueHref}>continue</a>
        </article>
      ))}
    </div>
  ),
}));
vi.mock("@/app/client/status/add-destination-section", () => ({
  AddDestinationSection: ({ startedKeys }: { startedKeys: string[] }) => (
    <div data-testid="add-destination-section">{startedKeys.join(",")}</div>
  ),
}));

import ApplicationChooserPage from "./page";

const usApplication: ClientStatusIndexApplication = {
  id: "application-us",
  key: "united_states:DS160",
  countryKey: "美国",
  packageId: null,
  country: "united_states",
  visaType: "DS160",
  countryName: "United States",
  countryNameZh: "美国",
  countryFlag: "US",
  visaTypeLabel: "B1/B2 Visitor Visa",
  visaTypeLabelZh: "B1/B2 访客签证",
  state: "in_progress",
  progressPercent: 30,
  applicationRecords: [
    {
      id: "record-us",
      applicationId: "application-us",
      packageId: null,
      country: "united_states",
      visaType: "DS160",
      visaTypeLabel: "B1/B2 Visitor Visa",
      visaTypeLabelZh: "B1/B2 访客签证",
      state: "in_progress",
      progressPercent: 30,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-02T00:00:00.000Z",
      submittedAt: null,
      detailHref: "/client/application/long-form?applicationId=application-us&step=status",
      continueHref: "/client/application/long-form?applicationId=application-us",
    },
  ],
};

function indexData(overrides: Partial<ClientStatusIndexData> = {}): ClientStatusIndexData {
  return {
    authenticated: true,
    applications: [usApplication],
    detailApplications: [
      { id: "application-us", packageId: null, country: "united_states", visaType: "DS160" },
    ],
    partialData: false,
    ...overrides,
  };
}

async function renderPage(params: Record<string, string | string[]> = {}) {
  render(await ApplicationChooserPage({ searchParams: Promise.resolve(params) }));
}

describe("申请 tab chooser", () => {
  beforeEach(() => {
    mocks.getClientStatusIndexData.mockReset();
    mocks.redirect.mockClear();
    mocks.getLocale.mockResolvedValue("zh-CN");
    mocks.getTranslations.mockResolvedValue((key: string) =>
      ({ "index.title": "我的申请", "states.in_progress": "进行中" })[key] ?? key,
    );
  });

  it("shows the client's applications by country and a way to start a new one, without opening a form", async () => {
    mocks.getClientStatusIndexData.mockResolvedValue(indexData());

    await renderPage();

    expect(screen.getByRole("heading", { name: "我的申请" })).toBeInTheDocument();
    const us = screen.getByTestId("application-united_states:DS160");
    expect(us).toHaveTextContent("美国");
    expect(us).toHaveTextContent("进行中");
    expect(screen.getByRole("link", { name: "continue" })).toHaveAttribute(
      "href",
      "/client/application/long-form?applicationId=application-us",
    );
    expect(screen.getByTestId("add-destination-section")).toHaveTextContent("united_states::ds160");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("shows the empty state and the destination picker for a first application", async () => {
    mocks.getClientStatusIndexData.mockResolvedValue(indexData({ applications: [], detailApplications: [] }));

    await renderPage();

    expect(screen.queryByTestId("applications-list")).not.toBeInTheDocument();
    expect(screen.getByText("empty.title")).toBeInTheDocument();
    expect(screen.getByTestId("add-destination-section")).toBeInTheDocument();
  });

  it("keeps links that name an application or destination going straight to the form", async () => {
    await expect(renderPage({ country: "united_states", visaType: "DS160" })).rejects.toThrow(
      "NEXT_REDIRECT:/client/application/long-form?country=united_states&visaType=DS160",
    );
    expect(mocks.getClientStatusIndexData).not.toHaveBeenCalled();
  });

  it("sends a signed-out visitor to login", async () => {
    mocks.getClientStatusIndexData.mockResolvedValue(indexData({ authenticated: false }));

    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT:/client/login");
  });
});
