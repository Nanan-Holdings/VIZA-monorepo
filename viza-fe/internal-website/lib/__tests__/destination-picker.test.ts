import { describe, expect, it } from "vitest";
import {
  DESTINATION_REGION_GROUP_DESTINATIONS,
  FEATURED_VISA_DESTINATIONS,
  LAUNCHED_VISA_DESTINATION_COUNTRY_GROUPS,
  SCHENGEN_VISA_DESTINATIONS,
  SEARCHABLE_VISA_DESTINATIONS,
  filterLaunchedVisaDestinations,
  getPopularVisaDestinationByPackage,
  getVisaDestinationsForRegion,
  isVisaDestinationLaunched,
  matchesVisaDestinationSearch,
} from "@/lib/visa-destinations";
import { isCountryLaunched } from "@/lib/launched-countries";
import { HELP_ARTICLES, loadHelpArticle } from "@/lib/help";

const PICKABLE_SEARCH = filterLaunchedVisaDestinations(SEARCHABLE_VISA_DESTINATIONS);

function search(query: string): string[] {
  return PICKABLE_SEARCH.filter((destination) => matchesVisaDestinationSearch(destination, query))
    .map((destination) => destination.id);
}

describe("destination search", () => {
  it.each(["美国", "United States", "united states"])("returns only the U.S. for %s", (query) => {
    expect(search(query)).toEqual(["united-states-ds160"]);
  });

  it("does not match a region group by the name of a country inside it", () => {
    const northAmerica = DESTINATION_REGION_GROUP_DESTINATIONS.find(
      (destination) => destination.id === "region-north-america",
    );
    expect(northAmerica).toBeDefined();
    expect(northAmerica?.searchAliases ?? []).toEqual([]);
    for (const query of ["美国", "United States", "加拿大", "Canada", "Mexico"]) {
      expect(matchesVisaDestinationSearch(northAmerica!, query)).toBe(false);
    }
  });

  it("still finds a country's category group by a product name", () => {
    expect(search("eTravel")).toContain("region-philippines");
  });

  it("offers the U.S. only as the single catalogue product", () => {
    const usEntries = SEARCHABLE_VISA_DESTINATIONS.filter((destination) => destination.country === "united_states");
    expect(usEntries.map((destination) => destination.visaType)).toEqual(["DS160"]);
    expect(getPopularVisaDestinationByPackage("united_states", "B1_B2")?.id).toBe("united-states-ds160");
  });
});

describe("launched-only destination pickers", () => {
  it("leaves out every country that is not launched", () => {
    for (const destination of PICKABLE_SEARCH) {
      expect(isVisaDestinationLaunched(destination)).toBe(true);
      if (destination.kind !== "group") expect(isCountryLaunched(destination.country)).toBe(true);
    }
    expect(PICKABLE_SEARCH.some((destination) => destination.country === "argentina")).toBe(false);
    expect(search("Argentina")).toEqual([]);
  });

  it("keeps Schengen with France, and only launched main destinations", () => {
    const schengen = filterLaunchedVisaDestinations(SCHENGEN_VISA_DESTINATIONS);
    expect(schengen.map((destination) => destination.country)).toContain("france");
    expect(schengen.every((destination) => isCountryLaunched(destination.country))).toBe(true);
    expect(schengen.length).toBeLessThan(SCHENGEN_VISA_DESTINATIONS.length);

    const regions = filterLaunchedVisaDestinations(DESTINATION_REGION_GROUP_DESTINATIONS);
    expect(regions.map((destination) => destination.id)).toContain("region-schengen");
  });

  it("drops region groups with no launched country and counts only launched members", () => {
    const regions = filterLaunchedVisaDestinations(DESTINATION_REGION_GROUP_DESTINATIONS);
    expect(regions.map((destination) => destination.id)).not.toContain("region-south-america");
    for (const region of regions) {
      const launched = getVisaDestinationsForRegion(region.id.slice("region-".length))
        .filter((destination) => isCountryLaunched(destination.country));
      expect(region.countryCount).toBe(launched.length);
      expect(region.countryCount).toBeGreaterThan(0);
    }
    expect(filterLaunchedVisaDestinations(FEATURED_VISA_DESTINATIONS).length).toBeGreaterThan(0);
  });

  it("has no empty country cards in the add-destination picker", () => {
    for (const group of LAUNCHED_VISA_DESTINATION_COUNTRY_GROUPS) {
      expect(group.destinations.length).toBeGreaterThan(0);
      for (const destination of group.destinations) {
        expect(isVisaDestinationLaunched(destination)).toBe(true);
      }
    }
  });
});

describe("help article list", () => {
  it("names the U.S. with the catalogue's single product wording", () => {
    const us = HELP_ARTICLES.find((article) => article.country === "united_states");
    expect(us?.visaType).toBe("DS160");
    expect(us?.titleZh).toBe("美国 B1/B2 访客签证");
  });

  it("still finds the U.S. article for a legacy B1_B2 application", () => {
    expect(loadHelpArticle("united_states", "B1_B2", "en")?.visaType).toBe("DS160");
    expect(loadHelpArticle("united_states", "DS160", "zh")?.title).toBe("美国 B1/B2 访客签证");
  });
});
