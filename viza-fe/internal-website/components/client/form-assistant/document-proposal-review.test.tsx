import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import messages from "../../../messages/en.json";
import zhMessages from "../../../messages/zh.json";
import { DocumentProposalReview, type DocumentProposal } from "./document-proposal-review";

const PROPOSALS: DocumentProposal[] = [
  { fieldName: "hotel_name", label: "Hotel name", value: "The Testwell Kensington", confidence: "high" },
  { fieldName: "hotel_confirmation_number", label: "Confirmation number", value: "4127-TEST-889", confidence: "low" },
];

function renderReview(overrides: Partial<Parameters<typeof DocumentProposalReview>[0]> = {}, zh = false) {
  const props = {
    documentName: "booking.png",
    proposals: PROPOSALS,
    onConfirm: vi.fn().mockResolvedValue(undefined),
    onDismiss: vi.fn(),
    ...overrides,
  };
  render(
    <NextIntlClientProvider locale={zh ? "zh" : "en"} messages={zh ? zhMessages : messages}>
      <DocumentProposalReview {...props} />
    </NextIntlClientProvider>,
  );
  return props;
}

describe("DocumentProposalReview", () => {
  it("saves nothing until the applicant confirms, and only the ticked answers", async () => {
    const props = renderReview();
    expect(props.onConfirm).not.toHaveBeenCalled();
    // Clear readings start ticked; uncertain ones do not.
    expect(screen.getByRole("checkbox", { name: /Hotel name/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Confirmation number/ })).not.toBeChecked();
    expect(screen.getByText(/Not printed clearly/)).toBeTruthy();

    fireEvent.change(screen.getByRole("textbox", { name: "Value for Hotel name" }), {
      target: { value: "Testwell Kensington Hotel" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save 1 answer to the form" }));

    await waitFor(() => expect(props.onConfirm).toHaveBeenCalledWith([
      { fieldName: "hotel_name", value: "Testwell Kensington Hotel" },
    ]));
  });

  it("can include an uncertain reading after the applicant ticks it", async () => {
    const props = renderReview();
    fireEvent.click(screen.getByRole("checkbox", { name: /Confirmation number/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save 2 answers to the form" }));
    await waitFor(() => expect(props.onConfirm).toHaveBeenCalledWith([
      { fieldName: "hotel_name", value: "The Testwell Kensington" },
      { fieldName: "hotel_confirmation_number", value: "4127-TEST-889" },
    ]));
  });

  it("keeps the review open with an error when saving fails", async () => {
    renderReview({ onConfirm: vi.fn().mockRejectedValue(new Error("boom")) });
    fireEvent.click(screen.getByRole("button", { name: "Save 1 answer to the form" }));
    expect(await screen.findByText("These answers weren't saved. Please try again.")).toBeTruthy();
    expect(screen.getByTestId("document-proposal-review")).toBeTruthy();
  });

  it("says so in Chinese when the document answers nothing", () => {
    const props = renderReview({ proposals: [] }, true);
    expect(screen.getByText(/“booking.png”里没有能回答剩余问题的信息/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(props.onDismiss).toHaveBeenCalled();
  });
});
