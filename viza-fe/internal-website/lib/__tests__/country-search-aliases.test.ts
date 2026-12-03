import { describe, expect, it } from "vitest";
import { getCountrySearchAliases } from "../country-search-aliases";
import { matchesSearchText } from "../utils";

function zhName(alpha2: string): string {
  return new Intl.DisplayNames(["zh"], { type: "region" }).of(alpha2) ?? "";
}

describe("getCountrySearchAliases", () => {
  it("lets everyday Chinese short names find their country", () => {
    expect(matchesSearchText("阿联酋", [zhName("AE")])).toBe(false);
    expect(matchesSearchText("阿联酋", [zhName("AE"), ...getCountrySearchAliases("AE")])).toBe(true);
    expect(matchesSearchText("波黑", getCountrySearchAliases("BA"))).toBe(true);
    expect(matchesSearchText("刚果金", getCountrySearchAliases("cd"))).toBe(true);
  });

  it("matches common English abbreviations case-insensitively", () => {
    expect(matchesSearchText("uae", getCountrySearchAliases("AE"))).toBe(true);
    expect(matchesSearchText("uk", getCountrySearchAliases("GB"))).toBe(true);
  });

  it("returns nothing for countries without aliases", () => {
    expect(getCountrySearchAliases("SG")).toEqual([]);
  });
});
