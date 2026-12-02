import { describe, expect, it } from "vitest";
import { UK_CHECKPOINTS, UK_PAGE_SECTIONS, ukProgressForStage } from "./uk-progress";

/**
 * submission-service `UK_PAGE_ORDER` (src/uk/page-bindings.ts) on 2026-12-02.
 * When the worker adds or reorders a UKVI page, update this list and the
 * sections in uk-progress.ts together.
 */
const WORKER_PAGE_ORDER = [
  "standardApplicantsEmail", "hasAdditionalEmailEV", "standardTelephoneDetailsList.0", "standardTelephoneDetailsList",
  "standardContactingYouByTelephone", "identityNameForLeaveToEnterList.0", "identityNameForLeaveToEnterList",
  "standardGenderRelationshipOOC", "standardAddressOoC", "standardAboutYourHomeOoC", "travelDocumentIssueDetails",
  "standardIdentityCard", "standardNationalityDOBOoC", "standardOtherNationality", "adsAgreement", "immigrationStatus",
  "employmentStatus", "fundingEmploymentEmployerDetails", "fundingEmploymentJobDetails", "fundingOtherIncome",
  "plannedSpendOnVisitToUK", "monthlyOutgoings", "payingForYourVisit", "spokenLanguagePreference", "purposeOfVisitForVV",
  "purposeOfTourismVisitForVV", "aboutYourVisit", "hasDependants", "parentOneDetails", "parentTwoDetails", "familyInUk",
  "travellingWithOtherPeople", "travellingWithOtherPeopleDetails", "accommodationArrangements", "accommodationPlans",
  "otherAccommodationDetailsList", "otherAccommodationDetailsList.0", "standardTimesTravelledToUK",
  "timesTravelledToOtherCountries", "standardWorldTravelHistory", "odwPlannedTravelInformation",
  "standardImmigrationProblems", "standardImmigrationBreach", "standardCriminalConvictions.0.standardCriminalConvictionType",
  "standardWarCrimes", "standardTerroristActivities", "standardExtremistActivities", "standardEspionage",
  "standardPersonOfGoodCharacter", "standardEmploymentHistory", "otherInformation",
];

describe("UK progress checkpoints", () => {
  it("covers every page the worker fills, in the worker's order", () => {
    expect(UK_PAGE_SECTIONS.flatMap((section) => section.pages)).toEqual(WORKER_PAGE_ORDER);
  });

  it("only moves forward and ends at the declaration", () => {
    const progress = UK_CHECKPOINTS.map((checkpoint) => checkpoint.progress);
    for (let i = 1; i < progress.length; i += 1) expect(progress[i]).toBeGreaterThan(progress[i - 1]);
    expect(UK_CHECKPOINTS.at(-1)?.key).toBe("uk_page:declaration");
  });

  it("names the section of a page and lets the bar creep only up to the next page", () => {
    const info = ukProgressForStage("uk_page:parentOneDetails");
    expect(info).toMatchObject({ labelZh: "家庭与同行人员", phase: "filling" });
    const next = ukProgressForStage("uk_page:parentTwoDetails");
    expect(info!.ceiling).toBe(next!.progress - 1);
    expect(info!.step).toBe(next!.step - 1);
  });

  it("maps the early stages, keeps page slugs case-sensitive and ignores unknown ones", () => {
    expect(ukProgressForStage("starting")?.key).toBe("gov_uk_automation");
    expect(ukProgressForStage("uk_registering")?.labelZh).toBe("正在创建 UKVI 账户");
    expect(ukProgressForStage("uk_page:declaration")?.phase).toBe("confirming");
    expect(ukProgressForStage("uk_page:standardaddressooc")).toBeNull();
    expect(ukProgressForStage("uk_page:somethingNew")).toBeNull();
    expect(ukProgressForStage(null)).toBeNull();
  });
});
