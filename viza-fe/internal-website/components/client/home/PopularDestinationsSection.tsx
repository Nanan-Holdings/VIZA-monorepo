"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, CheckCircle as CheckCircle2, CircleNotch as Loader2, MagnifyingGlass as Search } from "@phosphor-icons/react";
import { useLocale, useTranslations } from "next-intl";
import {
  DESTINATION_REGION_GROUP_DESTINATIONS,
  FEATURED_VISA_DESTINATIONS,
  SEARCHABLE_VISA_DESTINATIONS,
  filterLaunchedVisaDestinations,
  getVisaDestinationCountryName,
  getVisaDestinationDescription,
  getVisaDestinationKey,
  getVisaDestinationRegionName,
  getVisaDestinationVisaName,
  matchesVisaDestinationSearch,
  type PopularVisaDestination,
} from "@/lib/visa-destinations";
import { DestinationFlag } from "./DestinationFlag";
import { ClientErrorAlert } from "@/components/client/client-error-alert";
import {
  selectUserVisaDestination,
  type UserVisaPackage,
} from "@/app/actions/user-package";
import { SmoothProgressBar } from "@/components/smooth-progress";
import type { DestinationApplicationProgress } from "@/lib/client/application-progress";
import { buildApplicationLongFormHref } from "@/lib/client/recent-application-form";
import { useOpenDestinationApplication } from "@/components/client/use-open-destination-application";

export type { DestinationApplicationProgress };

const DESTINATION_SELECTION_UI_TIMEOUT_MS = 5_000;

// Only launched destinations are offered; not-launched ones are hidden rather
// than shown as "coming soon".
const PICKABLE_FEATURED_DESTINATIONS = filterLaunchedVisaDestinations(FEATURED_VISA_DESTINATIONS);
const PICKABLE_REGION_GROUP_DESTINATIONS = filterLaunchedVisaDestinations(DESTINATION_REGION_GROUP_DESTINATIONS);
const PICKABLE_SEARCHABLE_DESTINATIONS = filterLaunchedVisaDestinations(SEARCHABLE_VISA_DESTINATIONS);

async function withUiDeadline<T>(operation: Promise<T>): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(
          () => reject(new Error("destination_selection_timeout")),
          DESTINATION_SELECTION_UI_TIMEOUT_MS
        );
      }),
    ]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

function isSelectedDestination(
  destination: PopularVisaDestination,
  selectedPackages: UserVisaPackage[],
): boolean {
  if (destination.kind === "group") return false;
  const destinationKey = getVisaDestinationKey(destination.country, destination.visaType);
  return selectedPackages.some(
    (selectedPackage) => getVisaDestinationKey(selectedPackage.country, selectedPackage.visa_type) === destinationKey,
  );
}

function isSchemaChoiceCountry(country: string): boolean {
  return country === "indonesia" || country === "vietnam" || country === "philippines";
}

export function PopularDestinationsSection({
  selectedPackages,
  applicationProgress,
}: {
  selectedPackages: UserVisaPackage[];
  applicationProgress: Record<string, DestinationApplicationProgress>;
}) {
  const t = useTranslations("home.popularDestinations");
  const locale = useLocale();
  const router = useRouter();
  const { openApplication, dialog: resumeChoiceDialog } = useOpenDestinationApplication();
  const [searchQuery, setSearchQuery] = useState("");
  const [pendingDestinationId, setPendingDestinationId] = useState<string | null>(null);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const isPending = pendingDestinationId !== null;
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const searchResults = normalizedSearch
    ? PICKABLE_SEARCHABLE_DESTINATIONS.filter((destination) =>
        matchesVisaDestinationSearch(destination, normalizedSearch) &&
        (!isSchemaChoiceCountry(destination.country) || destination.kind === "group")
      )
    : [];

  function handleSelect(destination: PopularVisaDestination) {
    setSelectionError(null);

    if (destination.kind === "group" && destination.href) {
      router.push(destination.href);
      return;
    }

    setPendingDestinationId(destination.id);
    void (async () => {
      const selection = withUiDeadline(selectUserVisaDestination(destination.id));
      try {
        const opened = await openApplication({
          country: destination.country,
          visaType: destination.visaType,
          label: `${getVisaDestinationCountryName(destination, locale)} ${getVisaDestinationVisaName(destination, locale)}`,
        });
        if (opened.status === "error") setSelectionError(opened.message);
        const result = await selection;
        if (!result.success) {
          setSelectionError(result.error ?? t("selectError"));
        }
      } catch {
        setSelectionError(t("selectError"));
      } finally {
        setPendingDestinationId(null);
      }
    })();
  }

  function renderDestinationCard(destination: PopularVisaDestination) {
    const countryName = getVisaDestinationCountryName(destination, locale);
    const visaName = getVisaDestinationVisaName(destination, locale);
    const description = getVisaDestinationDescription(destination, locale);
    const regionName = getVisaDestinationRegionName(destination.region, locale);
    const isGroup = destination.kind === "group";
    const progress = isGroup
      ? undefined
      : applicationProgress[getVisaDestinationKey(destination.country, destination.visaType)];
    const selected = isSelectedDestination(destination, selectedPackages) || Boolean(progress);
    const highlighted = selected && !isGroup;
    const loading = isPending && pendingDestinationId === destination.id;
    const applicationHref = isGroup
      ? null
      : buildApplicationLongFormHref({
          country: destination.country,
          visaType: destination.visaType,
        });
    const actionLabel = isGroup
      ? t("browseRegion")
      : progress
        ? t("continue")
        : selected
          ? t("open")
          : t("start");
    const isSchemaChoiceGroup = isGroup && isSchemaChoiceCountry(destination.country);
    const progressLabel = progress
      ? progress.label
        : selected
          ? t("addedNotStarted")
          : isGroup
          ? isSchemaChoiceGroup
            ? t("categoryCount", { count: destination.countryCount ?? 0 })
            : t("countriesCount", { count: destination.countryCount ?? 0 })
          : t("readyToStart");
    const progressPill = isGroup
      ? isSchemaChoiceGroup
        ? t("chooseCategory")
        : t("chooseCountry")
      : progress
        ? t("progressPill", { pct: progress.percent })
        : selected
          ? t("selectedNotFilled")
          : t("fillable");

    return (
      <button
        key={destination.id}
        type="button"
        onClick={() => handleSelect(destination)}
        onFocus={() => {
          if (applicationHref) router.prefetch(applicationHref);
        }}
        onMouseEnter={() => {
          if (applicationHref) router.prefetch(applicationHref);
        }}
        disabled={isPending}
        className={[
          "group flex min-h-[150px] flex-col justify-between rounded-[16px] border bg-white p-4 text-left transition sm:min-h-[172px] sm:p-5",
          highlighted
            ? "border-[#03346E] shadow-[0_12px_30px_rgba(3,52,110,0.12)]"
            : "border-[#efefef] hover:border-[#c7d5e8] hover:shadow-[0_10px_26px_rgba(15,23,42,0.08)]",
          isPending && !loading
            ? "cursor-not-allowed opacity-50"
            : loading
              ? "cursor-wait opacity-80"
              : "cursor-pointer",
        ].join(" ")}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 sm:gap-3">
            <DestinationFlag flag={destination.flag} />
            <div>
              <p className="font-heading text-[16px] font-medium leading-tight text-[#222] sm:text-[18px]">
                {countryName}
              </p>
              <p className="mt-1 text-[13px] font-medium text-[#637083]">
                {countryName} · {regionName}
              </p>
            </div>
          </div>
          {selected && !isGroup && <CheckCircle2 className="h-5 w-5 shrink-0 text-[#03346E]" />}
        </div>

        <div className="mt-5 space-y-3">
          <div>
            <p className="text-[15px] font-semibold leading-5 text-[#03346E]">
              {visaName}
            </p>
            <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-[rgba(0,0,0,0.55)]">
              {description}
            </p>
          </div>

          <SmoothProgressBar
            displayedProgress={progress?.percent ?? 0}
            label={progressLabel}
            ariaLabel={t("progressAriaLabel", { country: countryName })}
            labelClassName="text-[12px] font-medium text-[#526174]"
            valueClassName={progress || selected ? "text-[12px] font-medium text-[#526174]" : "hidden"}
            size="xs"
          />

          <div className="flex items-center justify-between gap-3">
            <span className="rounded-full bg-[#f3f6fa] px-2.5 py-1 text-[12px] font-medium text-[#526174]">
              {progressPill}
            </span>
            <span className="inline-flex items-center gap-1 text-[14px] font-semibold text-[#03346E]">
              {loading ? t("starting") : actionLabel}
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
              )}
            </span>
          </div>
        </div>
      </button>
    );
  }

  return (
    <section className="mt-10 w-full max-w-[1090px] xl:mt-12">
      <div className="mb-8 flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <p className="font-heading text-[24px] font-medium leading-[1.3] tracking-[-0.72px] text-[#3d3d3d] sm:text-[30px] sm:tracking-[-0.9px]">
            {t("heading")}
          </p>
          <p className="mt-2 max-w-3xl text-[16px] leading-6 text-[rgba(0,0,0,0.52)]">
            {t("subheading")}
          </p>
        </div>
        <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center xl:w-auto">
          <label className="relative w-full sm:w-[320px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8a94a3]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t("searchPlaceholder")}
              className="h-11 w-full rounded-full border border-[#dce5f0] bg-white pl-10 pr-4 text-[14px] font-medium text-[#26364a] outline-none transition focus:border-[#03346E] focus:shadow-[0_0_0_3px_rgba(3,52,110,0.08)]"
            />
          </label>
          <span className="w-fit rounded-full bg-[#eef3fa] px-3 py-1 text-[13px] font-medium text-[#03346E]">
            {t("schemaReady")}
          </span>
        </div>
      </div>

      {selectionError ? <ClientErrorAlert className="mb-4" message={selectionError} /> : null}
      {resumeChoiceDialog}

      {normalizedSearch ? (
        <>
          <p className="mb-3 text-[15px] font-semibold text-[#03346E]">{t("searchResultsHeading")}</p>
          <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-3">
            {searchResults.map(renderDestinationCard)}
          </div>
          {searchResults.length === 0 && (
            <div className="rounded-[16px] border border-dashed border-[#dce5f0] bg-white px-5 py-10 text-center">
              <p className="text-[15px] font-medium text-[#526174]">{t("noSearchResults")}</p>
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col gap-8">
          <div>
            <p className="mb-3 text-[15px] font-semibold text-[#03346E]">{t("featuredHeading")}</p>
            <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-3">
              {PICKABLE_FEATURED_DESTINATIONS.map(renderDestinationCard)}
            </div>
          </div>

          <div>
            <p className="mb-3 text-[15px] font-semibold text-[#03346E]">{t("regionHeading")}</p>
            <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-3">
              {PICKABLE_REGION_GROUP_DESTINATIONS.map(renderDestinationCard)}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
