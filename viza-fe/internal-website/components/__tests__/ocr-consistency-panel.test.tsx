import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OcrConsistencyPanel } from "../ocr-consistency-panel";
import { compareTypedWithOcr } from "@/lib/passport/ocr-consistency";

const locale = vi.hoisted(() => ({ value: "en" }));

vi.mock("next-intl", () => ({ useLocale: () => locale.value }));
vi.mock("@/app/actions/ocr-consistency", () => ({ runOcrConsistencyCheck: vi.fn() }));
vi.mock("@/app/actions/visa-application-answers", () => ({ saveDynamicAnswers: vi.fn() }));

// Invented holder; no real applicant data.
const EXTRACTED = {
  surname: "TESTERWALD",
  givenNames: "MAYA LIN",
  dob: "1991-03-07",
  passportNumber: "X47Q20915",
  expiryDate: "2033-11-20",
  warnings: ["fields_verified_from_mrz"],
  needsReview: [],
};

function rowStatuses(): string[] {
  return screen.getAllByRole("listitem").map((item) => item.getAttribute("data-status") ?? "");
}

describe("OcrConsistencyPanel", () => {
  it("shows no mismatch when every answer matches", () => {
    locale.value = "en";
    const result = compareTypedWithOcr("app-1", {
      surname: "Testerwald",
      given_names: "Maya Lin",
      date_of_birth: "1991-03-07",
      passport_number: "X47Q20915",
      passport_expiry_date: "2033-11-20",
    }, EXTRACTED);
    render(<OcrConsistencyPanel applicationId="app-1" initialResult={result} />);

    expect(screen.getByTestId("ocr-consistency-summary")).toHaveTextContent("Your answers match the passport.");
    expect(rowStatuses()).toEqual(Array(5).fill("match"));
    expect(screen.queryByText("Differs")).toBeNull();
    expect(screen.queryByRole("button", { name: "Use passport value" })).toBeNull();
  });

  it("marks the differing answer and offers the passport value, in Chinese", () => {
    locale.value = "zh-CN";
    const result = compareTypedWithOcr("app-1", {
      surname: "Testerwald",
      given_names: "Maya Lin",
      date_of_birth: "1991-03-07",
      passport_number: "X47Q20951",
    }, EXTRACTED);
    render(<OcrConsistencyPanel applicationId="app-1" initialResult={result} />);

    expect(screen.getByTestId("ocr-consistency-summary")).toHaveTextContent("有 1 项与护照不一致。");
    const rows = screen.getAllByRole("listitem");
    const passportRow = rows.find((row) => row.textContent?.includes("护照号码"));
    expect(passportRow).toBeDefined();
    expect(within(passportRow as HTMLElement).getByText("不一致")).toBeInTheDocument();
    expect(rowStatuses()).toEqual(["match", "match", "match", "mismatch", "not_answered"]);
    expect(screen.getAllByRole("button", { name: "改用护照上的值" })).toHaveLength(2);
  });
});
