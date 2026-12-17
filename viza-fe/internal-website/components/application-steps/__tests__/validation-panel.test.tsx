import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ReviewStep, ValidationPanel } from "../review-step";

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ValidationPanel", () => {
  test("shows AI findings as advice, links to the field and never blocks submit", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        aiUsed: true,
        findings: [
          { fieldName: "departure_date", label: "Departure date", severity: "warning", message: "Departure is before arrival." },
          { fieldName: null, label: null, severity: "info", message: "Check the stay length." },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const onProceed = vi.fn();
    const onEditField = vi.fn();
    render(<ValidationPanel applicationId="application-id" onProceed={onProceed} onEditField={onEditField} />);

    fireEvent.click(screen.getByText("review.validation.validateButton"));
    await waitFor(() => expect(screen.getByText(/Departure is before arrival\./)).toBeTruthy());

    expect(fetchMock).toHaveBeenCalledWith("/api/applications/application-id/ai-check", expect.objectContaining({ method: "POST" }));
    expect(screen.getByText(/Check the stay length\./)).toBeTruthy();
    fireEvent.click(screen.getByText("Edit"));
    expect(onEditField).toHaveBeenCalledWith("departure_date");

    const submit = screen.getByText("review.validation.submitWithWarnings").closest("button");
    expect(submit?.disabled).toBe(false);
    fireEvent.click(submit!);
    expect(onProceed).toHaveBeenCalledTimes(1);
  });

  test("says the check is unavailable when the model is not reachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }));
    render(<ValidationPanel applicationId="application-id" onProceed={vi.fn()} />);

    fireEvent.click(screen.getByText("review.validation.validateButton"));
    await waitFor(() => expect(screen.getByText(/isn't available right now/)).toBeTruthy());
    expect(screen.getByText("review.confirmAndSubmit").closest("button")?.disabled).toBe(false);
  });

  test("the review page jumps each finding to its section and field, and skips unknown fields", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        aiUsed: true,
        findings: [
          { fieldName: "passport_expiration_date", label: "Expiry", severity: "warning", message: "Passport expires too soon." },
          { fieldName: "some_dynamic_field", label: "Other", severity: "info", message: "Another point." },
        ],
      }),
    }));
    const onEdit = vi.fn();
    render(<ReviewStep applicationId="application-id" onEdit={onEdit} onComplete={vi.fn()} />);

    fireEvent.click(screen.getByText("review.validation.validateButton"));
    await waitFor(() => expect(screen.getByText(/Passport expires too soon\./)).toBeTruthy());
    expect(screen.getByText("Expiry date:")).toBeTruthy();
    const editLinks = screen.getAllByText("Edit");
    expect(editLinks).toHaveLength(1);
    fireEvent.click(editLinks[0]);
    expect(onEdit).toHaveBeenCalledWith("passport", "passport_expiration_date");
  });

  test("offers only the check when there is no submit action", () => {
    render(<ValidationPanel applicationId="application-id" />);
    expect(screen.getByText("review.validation.validateButton")).toBeTruthy();
    expect(screen.queryByText("review.confirmAndSubmit")).toBeNull();
  });
});
