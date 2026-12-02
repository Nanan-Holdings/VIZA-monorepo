import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import zh from "@/messages/zh.json";
import { SUPPORT_REQUEST_FORM_HREF } from "@/app/client/support/support-links";
import HelpPage from "../page";

function renderHelp(locale: "en" | "zh") {
  const messages = locale === "en" ? en : zh;
  return render(
    <NextIntlClientProvider locale={locale} timeZone="UTC" messages={{ help: messages.help }}>
      <HelpPage />
    </NextIntlClientProvider>,
  );
}

describe("help page", () => {
  afterEach(cleanup);

  it.each(["en", "zh"] as const)("lists FAQs about what the portal does today (%s)", (locale) => {
    const faqs = (locale === "en" ? en : zh).help.faqs;
    renderHelp(locale);
    for (const key of ["startApplication", "submission", "uploadFormats", "contactSupport"] as const) {
      expect(screen.getByText(faqs[key].question)).toBeInTheDocument();
    }
  });

  it("sends 'still need help' to the support request form, not back to the FAQ", () => {
    renderHelp("zh");
    const link = screen.getByRole("link", { name: zh.help.supportCta.title });
    expect(link).toHaveAttribute("href", SUPPORT_REQUEST_FORM_HREF);
  });

  it("does not point users at channels the portal no longer offers", () => {
    for (const messages of [en, zh]) {
      const answers = Object.values(messages.help.faqs).map((faq) => faq.answer).join("\n");
      expect(answers).not.toMatch(/Concierge|礼宾|support@/);
    }
  });
});
