import { describe, expect, it } from "vitest";
import { UK_OFFICIAL_LINKS, VFS_CENTRES, getUkHandoverCopy, getUkNextStepsCopy } from "./copy";

function allText(locale: string, options?: Parameters<typeof getUkNextStepsCopy>[1]): string {
  return getUkNextStepsCopy(locale, options)
    .sections.flatMap((section) => [
      section.heading,
      ...section.content.flatMap((block) =>
        block.type === "list"
          ? block.items
          : block.type === "links"
            ? block.items.map((item) => `${item.label} ${item.href}`)
            : [block.text],
      ),
    ])
    .join("\n");
}

describe("UK next-steps guide", () => {
  it("covers sign-in, declaration, fee, booking, appointment and eVisa in both languages", () => {
    for (const locale of ["zh-CN", "en"]) {
      const text = allText(locale);
      for (const href of Object.values(UK_OFFICIAL_LINKS)) expect(text).toContain(href);
      for (const figure of ["£135", "£506", "£903", "£1,128", "£500", "£1,000", "240", "10", "3"]) {
        expect(text).toContain(figure);
      }
      expect(text).toContain("2026-12-01");
      expect(text).toMatch(/9:00–15:00/);
      expect(text).toMatch(/eVisa/);
    }
  });

  it("lists every VFS centre in both languages", () => {
    const zh = allText("zh-CN");
    const en = allText("en");
    for (const centre of VFS_CENTRES) {
      expect(zh).toContain(centre.cityZh);
      expect(en).toContain(centre.cityEn);
    }
  });

  it("says VIZA neither declares nor pays for the applicant", () => {
    expect(allText("zh-CN")).toMatch(/没有替你确认声明，也没有付款/);
    expect(allText("en")).toMatch(/did not make the declaration or pay/);
  });

  it("shows the application reference only when there is one", () => {
    expect(allText("en", { applicationReference: "GWF012345678" })).toContain("GWF012345678");
    expect(allText("en")).not.toContain("Your application reference");
  });

  it("keeps the card checklist to the five applicant steps", () => {
    for (const locale of ["zh-CN", "en", "es"]) {
      const copy = getUkHandoverCopy(locale);
      expect(copy.steps).toHaveLength(5);
      expect(copy.steps.map((step) => step.body).join(" ")).toContain("£135");
    }
  });
});
