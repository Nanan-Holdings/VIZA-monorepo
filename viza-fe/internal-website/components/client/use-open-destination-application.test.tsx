import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { findUnfinishedApplicationForDestination } from "@/app/actions/visa-application-answers";
import { useOpenDestinationApplication } from "./use-open-destination-application";

const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    key === "title" ? `title:${values?.destination ?? ""}` : key,
}));

vi.mock("@/app/actions/visa-application-answers", () => ({
  findUnfinishedApplicationForDestination: vi.fn(),
}));

function Harness() {
  const { openApplication, dialog } = useOpenDestinationApplication();
  const [result, setResult] = useState("");
  return (
    <>
      <button
        type="button"
        onClick={() => {
          void openApplication({ country: "united_states", visaType: "DS160", label: "United States B1/B2" })
            .then((opened) => setResult(opened.status === "error" ? opened.message : opened.status));
        }}
      >
        pick
      </button>
      <output>{result}</output>
      {dialog}
    </>
  );
}

const fetchMock = vi.fn();

describe("useOpenDestinationApplication", () => {
  beforeEach(() => {
    push.mockReset();
    fetchMock.mockReset();
    vi.mocked(findUnfinishedApplicationForDestination).mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens the form directly when there is no unfinished application", async () => {
    vi.mocked(findUnfinishedApplicationForDestination).mockResolvedValue({ application: null });
    render(<Harness />);

    fireEvent.click(screen.getByText("pick"));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/client/application/long-form?country=united_states&visaType=DS160"),
    );
    expect(screen.queryByText("startNew")).not.toBeInTheDocument();
  });

  it("asks before any form is shown and continues the unfinished application", async () => {
    vi.mocked(findUnfinishedApplicationForDestination).mockResolvedValue({
      application: { id: "app-old", country: "united_states", visaType: "DS160" },
    });
    render(<Harness />);

    fireEvent.click(screen.getByText("pick"));

    expect(await screen.findByText("title:United States B1/B2")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("continue"));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        "/client/application/long-form?applicationId=app-old&country=united_states&visaType=DS160",
      ),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("starts a fresh application through the start_fresh intent", async () => {
    vi.mocked(findUnfinishedApplicationForDestination).mockResolvedValue({
      application: { id: "app-old", country: "united_states", visaType: "DS160" },
    });
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ applicationId: "app-new", href: "/client/application/long-form?applicationId=app-new" }), {
        status: 201,
      }),
    );
    render(<Harness />);

    fireEvent.click(screen.getByText("pick"));
    fireEvent.click(await screen.findByText("startNew"));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/client/application/long-form?applicationId=app-new"));
    expect(fetchMock).toHaveBeenCalledWith("/api/applications/app-old/new-application", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intent: "start_fresh" }),
    });
  });

  it("reports an error and opens nothing when starting new fails", async () => {
    vi.mocked(findUnfinishedApplicationForDestination).mockResolvedValue({
      application: { id: "app-old", country: "united_states", visaType: "DS160" },
    });
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: "nope" }), { status: 409 }));
    render(<Harness />);

    fireEvent.click(screen.getByText("pick"));
    fireEvent.click(await screen.findByText("startNew"));

    expect(await screen.findByText("startNewError")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });
});
