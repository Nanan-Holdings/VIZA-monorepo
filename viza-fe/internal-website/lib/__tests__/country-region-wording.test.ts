import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Reviewer feedback: country questions say 国家/地区 (country or region), so
 * Hong Kong, Macao and Taiwan are not presented as countries. Guards the
 * label sources for the France, US and UK forms against a bare 出生国家.
 */
const SOURCES = [
  "messages/zh.json",
  "lib/ds160-translations.ts",
  "lib/bilingual-schema-contract.ts",
  "lib/form-assistant/constants.ts",
  "app/client/universal-info/page.tsx",
  "components/application-steps/review-step.tsx",
];

describe("country-or-region wording", () => {
  it.each(SOURCES)("%s never says a bare 出生国家", (relative) => {
    const text = readFileSync(path.resolve(__dirname, "..", "..", relative), "utf8");
    expect(text.match(/出生国家(?!\/地区|或地区| \/ 地区)/g) ?? []).toEqual([]);
  });

  it("migration 0237 relabels the France country questions", () => {
    const sql = readFileSync(
      path.resolve(__dirname, "..", "..", "supabase/migrations/20261202090000_us_form_fixes_and_country_region_wording.sql"),
      "utf8",
    );
    for (const label of ["出生国家/地区", "签发国家/地区", "现居国家/地区", "学校所在国家/地区"]) {
      expect(sql).toContain(label);
    }
    expect(sql).toMatch(/field_name IN \('BEJ'|option->>'value' IN \('BEJ', 'GUZ', 'SHG', 'SNY', 'WUH'\)/);
  });
});
