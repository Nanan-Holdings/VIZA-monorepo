import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { isValidElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import zh from "@/messages/zh.json";
import SupportPage from "../page";
import { SupportCenterClient } from "../support-center-client";
import { SUPPORT_REQUEST_FORM_HREF } from "../support-links";

vi.mock("@/app/actions/support", () => ({ createSupportTicket: vi.fn() }));

function renderCenter(initialView?: "knowledge" | "request") {
  return render(
    <NextIntlClientProvider locale="zh" timeZone="UTC" messages={{ supportCenter: zh.supportCenter }}>
      <SupportCenterClient initialView={initialView} />
    </NextIntlClientProvider>,
  );
}

describe("support centre", () => {
  afterEach(cleanup);

  it("never links back to the FAQ page", () => {
    renderCenter();
    const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(hrefs).not.toContain("/client/help");
    expect(hrefs).toContain("/client/support/requests");
  });

  it("opens the request form from the side action", () => {
    renderCenter();
    expect(screen.queryByLabelText(zh.supportCenter.requestForm.subjectLabel)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(zh.supportCenter.actions.newRequest.description) }));
    expect(screen.getByLabelText(zh.supportCenter.requestForm.subjectLabel)).toBeInTheDocument();
  });

  it("starts on the request form when asked to", () => {
    renderCenter("request");
    expect(screen.getByLabelText(zh.supportCenter.requestForm.subjectLabel)).toBeInTheDocument();
  });

  it.each([
    [{ view: "request" }, "request"],
    [{}, "knowledge"],
  ] as const)("maps search params %j to the %s view", async (params, view) => {
    const element = await SupportPage({ searchParams: Promise.resolve(params) });
    expect(isValidElement(element)).toBe(true);
    expect((element.props as { initialView: string }).initialView).toBe(view);
  });

  it("builds the request-form link the help pages use", () => {
    expect(SUPPORT_REQUEST_FORM_HREF).toBe("/client/support?view=request");
  });
});
