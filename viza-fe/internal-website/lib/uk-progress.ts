/**
 * UK visitor run checkpoints, the UK counterpart of `ds160-progress.ts` and
 * `france-progress.ts`. The UK worker writes how far it has got to
 * `submission_queue.current_stage`: `gov_uk_automation`, `uk_registering`,
 * `uk_registered`, `uk_signed_in`, then `uk_page:<slug>` for each UKVI page
 * and `uk_page:declaration` when it stops before the declaration. This table
 * turns that into a progress percentage and a label for the applicant.
 */
import type { Ds160Checkpoint, Ds160ProgressInfo } from "@/lib/ds160-progress";

export type UkCheckpoint = Ds160Checkpoint;
export type UkProgressInfo = Ds160ProgressInfo;

/** A full UK run (account registration plus about 50 pages) takes a few minutes. */
export const UK_TYPICAL_RUN_MINUTES = 5;

interface UkSection {
  labelEn: string;
  labelZh: string;
  /** UKVI page slugs in the order the official form shows them. */
  pages: readonly string[];
}

/**
 * The UKVI pages the worker fills (submission-service UK_PAGE_ORDER), grouped
 * into the sections the applicant recognises. Pages in a section share its
 * label; the step number shows the movement within it.
 */
export const UK_PAGE_SECTIONS: readonly UkSection[] = [
  {
    labelEn: "Contact details",
    labelZh: "联系方式",
    pages: [
      "standardApplicantsEmail",
      "hasAdditionalEmailEV",
      "standardTelephoneDetailsList.0",
      "standardTelephoneDetailsList",
      "standardContactingYouByTelephone",
    ],
  },
  {
    labelEn: "Name and personal details",
    labelZh: "姓名与个人信息",
    pages: ["identityNameForLeaveToEnterList.0", "identityNameForLeaveToEnterList", "standardGenderRelationshipOOC"],
  },
  { labelEn: "Address", labelZh: "地址", pages: ["standardAddressOoC", "standardAboutYourHomeOoC"] },
  {
    labelEn: "Passport and nationality",
    labelZh: "护照与国籍",
    pages: [
      "travelDocumentIssueDetails",
      "standardIdentityCard",
      "standardNationalityDOBOoC",
      "standardOtherNationality",
      "adsAgreement",
      "immigrationStatus",
    ],
  },
  {
    labelEn: "Work and income",
    labelZh: "工作与收入",
    pages: ["employmentStatus", "fundingEmploymentEmployerDetails", "fundingEmploymentJobDetails", "fundingOtherIncome"],
  },
  {
    labelEn: "Visit purpose and costs",
    labelZh: "访问目的与费用",
    pages: [
      "plannedSpendOnVisitToUK",
      "monthlyOutgoings",
      "payingForYourVisit",
      "spokenLanguagePreference",
      "purposeOfVisitForVV",
      "purposeOfTourismVisitForVV",
      "aboutYourVisit",
    ],
  },
  {
    labelEn: "Family and travel companions",
    labelZh: "家庭与同行人员",
    pages: [
      "hasDependants",
      "parentOneDetails",
      "parentTwoDetails",
      "familyInUk",
      "travellingWithOtherPeople",
      "travellingWithOtherPeopleDetails",
    ],
  },
  {
    labelEn: "Accommodation and travel history",
    labelZh: "住宿与旅行历史",
    pages: [
      "accommodationArrangements",
      "accommodationPlans",
      "otherAccommodationDetailsList",
      "otherAccommodationDetailsList.0",
      "standardTimesTravelledToUK",
      "timesTravelledToOtherCountries",
      "standardWorldTravelHistory",
      "odwPlannedTravelInformation",
    ],
  },
  {
    labelEn: "Background and character questions",
    labelZh: "背景与品格问题",
    pages: [
      "standardImmigrationProblems",
      "standardImmigrationBreach",
      "standardCriminalConvictions.0.standardCriminalConvictionType",
      "standardWarCrimes",
      "standardTerroristActivities",
      "standardExtremistActivities",
      "standardEspionage",
      "standardPersonOfGoodCharacter",
      "standardEmploymentHistory",
      "otherInformation",
    ],
  },
];

const FIRST_PAGE_PROGRESS = 22;
const LAST_PAGE_PROGRESS = 92;

function pageCheckpoints(): UkCheckpoint[] {
  const pages = UK_PAGE_SECTIONS.flatMap((section) =>
    section.pages.map((slug) => ({ slug, labelEn: section.labelEn, labelZh: section.labelZh })),
  );
  const span = LAST_PAGE_PROGRESS - FIRST_PAGE_PROGRESS;
  return pages.map((page, index) => ({
    key: `uk_page:${page.slug}`,
    progress: Math.round(FIRST_PAGE_PROGRESS + (span * index) / Math.max(1, pages.length - 1)),
    labelEn: page.labelEn,
    labelZh: page.labelZh,
    phase: "filling" as const,
  }));
}

export const UK_CHECKPOINTS: readonly UkCheckpoint[] = [
  { key: "gov_uk_automation", progress: 6, labelEn: "Opening the official UK visa site", labelZh: "正在打开英国签证官网", phase: "preparing" },
  { key: "uk_registering", progress: 10, labelEn: "Creating your UKVI account", labelZh: "正在创建 UKVI 账户", phase: "preparing" },
  { key: "uk_registered", progress: 16, labelEn: "UKVI account created", labelZh: "UKVI 账户已创建", phase: "preparing" },
  { key: "uk_signed_in", progress: 20, labelEn: "Signed in, opening your application", labelZh: "已登录，正在打开申请", phase: "preparing" },
  ...pageCheckpoints(),
  { key: "uk_page:declaration", progress: 96, labelEn: "Reached the declaration page", labelZh: "已到达声明页", phase: "confirming" },
];

/** Stages written before the official site is opened count as its first checkpoint. */
const ALIASES: Record<string, string> = {
  starting: "gov_uk_automation",
  loading_application_data: "gov_uk_automation",
  ensuring_inbox_alias: "gov_uk_automation",
};

export function ukProgressForStage(stage: string | null | undefined): UkProgressInfo | null {
  const raw = stage?.trim();
  if (!raw) return null;
  // Page slugs are case-sensitive; the fixed stages are lower case.
  const key = ALIASES[raw.toLowerCase()] ?? (raw.startsWith("uk_page:") ? raw : raw.toLowerCase());
  const index = UK_CHECKPOINTS.findIndex((checkpoint) => checkpoint.key === key);
  if (index < 0) return null;
  const checkpoint = UK_CHECKPOINTS[index];
  const next = UK_CHECKPOINTS[index + 1];
  return {
    ...checkpoint,
    step: index + 1,
    totalSteps: UK_CHECKPOINTS.length,
    ceiling: next ? next.progress - 1 : 99,
    minutesLeft: Math.max(1, Math.ceil(((100 - checkpoint.progress) / 100) * UK_TYPICAL_RUN_MINUTES)),
  };
}
