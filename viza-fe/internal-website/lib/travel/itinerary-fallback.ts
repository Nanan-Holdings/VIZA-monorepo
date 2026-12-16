import "server-only";

import { generateDeepSeekJson } from "@/lib/ai/deepseek-json";

import { forwardJsonToTravelBackend } from "./backend";
import {
  buildLocalFirstDestinationPayload,
  findDropdownDestinationContract,
  normalizeDestinationContractKey,
} from "./destination-contracts";
import {
  enrichDestinationWithGooglePlaces,
  isGooglePlacesFallbackEnabled,
} from "./googlePlacesEnrichmentService";
import type { TravelGoogleEnrichedDestination } from "./google-places-enrichment-types";
import type { ItineraryDay } from "./planner";
import {
  normalizeTravelLocale,
  type TravelLocale,
} from "./travel-locale";
import {
  createTravelDebugId,
  getErrorMessage,
  logTravelPipelineEvent,
  normalizeTravelPipelineError,
  type TravelPipelineError,
} from "./travel-errors";

export type TravelItineraryFallbackResponse = {
  success: true;
  itinerary: ItineraryDay[];
  reply: ItineraryDay[];
  fallbackUsed: string[];
  warnings: string[];
  debugId: string;
  enrichment?: TravelGoogleEnrichedDestination | null;
  diagnostics: {
    localDestinationHit: boolean;
    localDestinationSufficient: boolean;
    localQualityReasons: string[];
    primaryTravelServiceStatus: "success" | "failed" | "skipped";
    googleFallbackAttempted: boolean;
    googleFallbackSucceeded: boolean;
    googleFallbackError?: string;
    llmFallbackAttempted: boolean;
    llmFallbackSucceeded: boolean;
    finalSource: "primary_travel_service" | "llm_text";
    finalDestination?: {
      canonicalName: string;
      nameZh: string;
      countryCode: string | null;
      adminAreaEn?: string | null;
      adminAreaZh?: string | null;
      latitude: number | null;
      longitude: number | null;
      source: "google_places";
      dataQuality: "api_enriched";
      coverImageProvider: string;
      coverImagePlaceholder: boolean;
      attractionCount: number;
      attractionPhotoCount: number;
      googlePlaceId?: string | null;
    };
    googleCallEvidence?: TravelGoogleEnrichedDestination["calls"];
  };
};

export type TravelItineraryFailureResponse = {
  success: false;
  error: TravelPipelineError;
  warnings: string[];
  debugId: string;
};

type PrimaryResult = {
  itinerary: ItineraryDay[];
  raw: unknown;
};

type GenerateDependencies = {
  primaryGenerator?: (payload: Record<string, unknown>) => Promise<PrimaryResult>;
  googleEnricher?: (
    payload: Record<string, unknown>,
    debugId: string
  ) => Promise<TravelGoogleEnrichedDestination>;
  llmGenerator?: (
    payload: Record<string, unknown>,
    enrichment: TravelGoogleEnrichedDestination | null
  ) => Promise<ItineraryDay[] | null>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeLocale(value: unknown): TravelLocale {
  return normalizeTravelLocale(value);
}

export function normalizeItineraryFromResponse(raw: unknown): ItineraryDay[] {
  if (!isRecord(raw)) return [];
  const source = Array.isArray(raw.itinerary)
    ? raw.itinerary
    : Array.isArray(raw.reply)
      ? raw.reply
      : Array.isArray(raw.result)
        ? raw.result
        : null;
  if (!source) return [];

  return source
    .map((item): ItineraryDay | null => {
      if (!isRecord(item)) return null;
      const day = item.day;
      const city = typeof item.city === "string" ? item.city.trim() : "";
      if (!city) return null;
      return {
        day: typeof day === "number" || typeof day === "string" ? day : "-",
        city,
        activities: stringArray(item.activities).slice(0, 4),
        food: stringArray(item.food).slice(0, 3),
        cost: typeof item.cost === "string" && item.cost.trim() ? item.cost : "N/A",
      };
    })
    .filter((item): item is ItineraryDay => Boolean(item));
}

const TRAVELER_NOTES_MAX_MESSAGES = 10;
const TRAVELER_NOTES_MAX_CHARS = 1_500;

/**
 * What the traveller said in the chat (ages, mobility, pace, food, things to
 * avoid) shapes the plan as much as the form does. The planner state keeps
 * only form fields, so the user's own recent messages travel with the
 * request. Planner-card messages and hidden form markers are left out.
 */
export function travelerNotesFromConversation(history: unknown): string {
  if (!Array.isArray(history)) return "";
  const messages = history
    .filter(
      (item): item is { role: string; content: string } =>
        isRecord(item) && item.role === "user" && typeof item.content === "string"
    )
    .map((item) => item.content.replace(/<!--[\s\S]*?-->/gu, "").trim())
    .filter(
      (text) =>
        text.length > 0 &&
        !/^(?:确认这些更改|确认|取消|我没有额外备注|目的地就这些|confirm these changes|cancel)/iu.test(text)
    )
    .slice(-TRAVELER_NOTES_MAX_MESSAGES)
    .map((text) => text.slice(0, 300));
  const notes = messages.join("\n");
  return notes.length > TRAVELER_NOTES_MAX_CHARS ? notes.slice(-TRAVELER_NOTES_MAX_CHARS) : notes;
}

function primaryPayloadWithLocalContext(payload: Record<string, unknown>) {
  const cities = stringArray(payload.cities);
  if (cities.length === 0) return payload;

  const destinationContext = cities
    .map((city) => findDropdownDestinationContract(city))
    .filter((destination): destination is NonNullable<typeof destination> =>
      Boolean(destination)
    )
    .map((destination) => {
      const localPayload = buildLocalFirstDestinationPayload(destination);
      return {
        destination_id: destination.key,
        canonical_name: destination.canonicalName,
        name_en: destination.nameEn,
        name_zh: destination.nameZh,
        country_code: destination.countryCode,
        country_name_en: destination.countryNameEn,
        country_name_zh: destination.countryNameZh,
        coordinates:
          destination.latitude !== null && destination.longitude !== null
            ? { lat: destination.latitude, lng: destination.longitude }
            : null,
        cover_image_url: localPayload.coverImage?.imageUrl ?? null,
        data_quality: localPayload.dataQuality,
        source_status: localPayload.sourceStatus,
        attractions: localPayload.attractionCards.slice(0, 8).map((item) => ({
          attraction_id: item.key,
          name_en: item.nameEn,
          name_zh: item.nameZh,
          description_en: item.descriptionEn,
          description_zh: item.descriptionZh,
          latitude: item.latitude,
          longitude: item.longitude,
          image_url: item.image?.imageUrl ?? null,
          data_quality: item.dataQuality,
          source_url: item.sourceUrl,
        })),
      };
    });

  return {
    ...payload,
    local_first_destination_context: destinationContext,
  };
}

function getPrimaryCity(payload: Record<string, unknown>): string | null {
  const travelOrder = stringArray(payload.travel_order);
  if (travelOrder.length > 0) return travelOrder[0];
  const cities = stringArray(payload.cities);
  return cities[0] ?? null;
}

function getCountry(payload: Record<string, unknown>): string | null {
  const countries = stringArray(payload.countries);
  if (countries.length > 0) return countries[0];
  return typeof payload.country === "string" && payload.country.trim()
    ? payload.country.trim()
    : null;
}

function finalDestinationDiagnostics(
  enrichment: TravelGoogleEnrichedDestination | null
): TravelItineraryFallbackResponse["diagnostics"]["finalDestination"] | undefined {
  if (!enrichment) return undefined;
  return {
    canonicalName: enrichment.canonicalName,
    nameZh: enrichment.nameZh,
    countryCode: enrichment.countryCode,
    adminAreaEn: enrichment.adminAreaEn,
    adminAreaZh: enrichment.adminAreaZh,
    latitude: enrichment.latitude,
    longitude: enrichment.longitude,
    source: enrichment.source,
    dataQuality: enrichment.dataQuality,
    coverImageProvider: enrichment.coverImage.provider,
    coverImagePlaceholder: enrichment.coverImage.isPlaceholder,
    attractionCount: enrichment.attractions.length,
    attractionPhotoCount: enrichment.attractions.filter(
      (item) => !item.photo.isPlaceholder
    ).length,
    googlePlaceId: enrichment.placeId,
  };
}

function buildAllowedCityKeys(cities: string[]): Set<string> {
  const keys = new Set<string>();
  cities.forEach((city) => {
    const contract = findDropdownDestinationContract(city);
    [
      city,
      contract?.canonicalName,
      contract?.nameEn,
      contract?.nameZh,
      ...(contract?.aliases ?? []),
    ].forEach((value) => {
      const key = normalizeDestinationContractKey(value);
      if (key) keys.add(key);
    });
  });
  return keys;
}

function itineraryUsesOnlyRequestedCities(
  payload: Record<string, unknown>,
  itinerary: ItineraryDay[]
): boolean {
  const requestedCities = stringArray(payload.travel_order).length
    ? stringArray(payload.travel_order)
    : stringArray(payload.cities);
  if (requestedCities.length === 0) return true;
  const allowedKeys = buildAllowedCityKeys(requestedCities);
  return itinerary.every((day) => allowedKeys.has(normalizeDestinationContractKey(day.city)));
}

function localImageIsReal(imageUrl: string | null | undefined): boolean {
  const normalized = imageUrl?.toLowerCase() ?? "";
  return Boolean(
    normalized &&
      !normalized.includes("travel-fallback") &&
      !normalized.includes("placeholder")
  );
}

function isCoordinateInChina(latitude: number | null, longitude: number | null): boolean {
  return (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    latitude >= 18 &&
    latitude <= 54 &&
    longitude >= 73 &&
    longitude <= 135
  );
}

function isChangshaLike(value: string | null | undefined): boolean {
  const key = normalizeDestinationContractKey(value);
  return [
    "changsha",
    "长沙",
    "长沙市",
    "湖南长沙",
    "hunanchangsha",
    "changshahunan",
  ].includes(key);
}

function isCoordinateInChangsha(latitude: number | null, longitude: number | null): boolean {
  return (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    latitude >= 27.4 &&
    latitude <= 29.4 &&
    longitude >= 111.5 &&
    longitude <= 114.3
  );
}

function getLocalDestinationState(payload: Record<string, unknown>) {
  const city = getPrimaryCity(payload);
  const contract = city ? findDropdownDestinationContract(city) : null;
  if (!contract) {
    return {
      hit: false,
      sufficient: false,
      needsGoogle: true,
      reasons: ["local_missing"],
    };
  }
  const localPayload = buildLocalFirstDestinationPayload(contract);
  const reasons: string[] = [];
  const realCover = localImageIsReal(localPayload.coverImage?.imageUrl);
  const attractionCards = localPayload.attractionCards;
  const attractionPhotoCount = attractionCards.filter((item) =>
    localImageIsReal(item.image?.imageUrl)
  ).length;
  const attractionsWithCoordinatesAndDescriptions = attractionCards.filter(
    (item) =>
      typeof item.latitude === "number" &&
      Number.isFinite(item.latitude) &&
      typeof item.longitude === "number" &&
      Number.isFinite(item.longitude) &&
      Boolean(item.descriptionZh || item.descriptionEn)
  ).length;
  const coordinateValid =
    contract.countryCode === "CN"
      ? isCoordinateInChina(contract.latitude, contract.longitude)
      : typeof contract.latitude === "number" &&
        Number.isFinite(contract.latitude) &&
        typeof contract.longitude === "number" &&
        Number.isFinite(contract.longitude);
  const changshaCoordinateValid =
    isChangshaLike(contract.nameEn) || isChangshaLike(contract.nameZh)
      ? isCoordinateInChangsha(contract.latitude, contract.longitude)
      : true;

  if (!coordinateValid || !changshaCoordinateValid) {
    reasons.push("local_bad_coordinates");
  }
  if (!realCover) {
    reasons.push("local_placeholder_only");
  }
  if (attractionCards.length < 5) {
    reasons.push("local_attractions_insufficient");
  }
  if (attractionsWithCoordinatesAndDescriptions < 5) {
    reasons.push("local_attraction_detail_insufficient");
  }
  if (attractionPhotoCount < 3) {
    reasons.push("local_attraction_images_insufficient");
  }
  if (!["verified", "enriched"].includes(localPayload.dataQuality)) {
    reasons.push("local_incomplete");
  }
  if (!["local_verified", "api_enriched"].includes(localPayload.sourceStatus)) {
    reasons.push("local_source_not_complete");
  }
  const sufficient = reasons.length === 0 && localPayload.completenessScore >= 85;
  return {
    hit: true,
    sufficient,
    needsGoogle: !sufficient,
    reasons: sufficient ? ["local_complete"] : Array.from(new Set(reasons)),
  };
}

async function generateWithPrimaryBackend(
  payload: Record<string, unknown>
): Promise<PrimaryResult> {
  const candidatePaths = ["/generate", "/generate-itinerary", "/api/generate"];
  const tried: Array<{ path: string; status: number; detail: string }> = [];

  for (const backendPath of candidatePaths) {
    const response = await forwardJsonToTravelBackend(backendPath, payload);
    const text = await response.text();
    if (response.ok) {
      const raw = text ? (JSON.parse(text) as unknown) : { itinerary: [] };
      const itinerary = normalizeItineraryFromResponse(raw);
      if (itinerary.length === 0) {
        throw new Error("Primary travel service returned an empty itinerary.");
      }
      if (!itineraryUsesOnlyRequestedCities(payload, itinerary)) {
        throw new Error("Primary travel service returned cities outside the requested route.");
      }
      return { itinerary, raw };
    }

    tried.push({
      path: backendPath,
      status: response.status,
      detail: text ? text.slice(0, 300) : "",
    });

    if (response.status !== 404) {
      throw new Error(
        `Primary travel service failed on ${backendPath} with HTTP ${response.status}.`
      );
    }
  }

  throw new Error(
    `No compatible itinerary endpoint found on backend. ${JSON.stringify(tried)}`
  );
}

/**
 * The city for each day, in order, from travel_order/cities and city_days.
 * Empty when the days per city are not all known.
 */
export function plannedDayCities(payload: Record<string, unknown>): string[] {
  const cities = stringArray(payload.travel_order).length
    ? stringArray(payload.travel_order)
    : stringArray(payload.cities);
  const cityDays = isRecord(payload.city_days) ? payload.city_days : {};
  const schedule: string[] = [];
  for (const city of cities) {
    const days = Number(cityDays[city]);
    if (!Number.isInteger(days) || days < 1) return [];
    for (let day = 0; day < days; day += 1) schedule.push(city);
  }
  return schedule;
}

const MIN_ACTIVITIES_PER_DAY = 2;

/** What is wrong with a generated itinerary against the planned days, if anything. */
export function itineraryScheduleProblems(
  itinerary: ItineraryDay[],
  schedule: string[]
): string[] {
  const problems: string[] = [];
  if (schedule.length && itinerary.length !== schedule.length) {
    problems.push(`return exactly ${schedule.length} days, not ${itinerary.length}`);
  }
  itinerary.forEach((day, index) => {
    const planned = schedule[index];
    if (planned && !day.city.includes(planned) && !planned.includes(day.city)) {
      problems.push(`day ${index + 1} must be in ${planned}, not ${day.city}`);
    }
    if (day.activities.filter(Boolean).length < MIN_ACTIVITIES_PER_DAY) {
      problems.push(`day ${index + 1} needs at least 3 activities`);
    }
  });
  return problems;
}

function buildLlmFallbackPrompt(
  payload: Record<string, unknown>,
  enrichment: TravelGoogleEnrichedDestination | null
): string {
  const locale = normalizeLocale(payload.locale);
  const cities = stringArray(payload.travel_order).length
    ? stringArray(payload.travel_order)
    : stringArray(payload.cities);
  const cityDays = isRecord(payload.city_days) ? payload.city_days : {};
  const attractionFacts =
    enrichment?.attractions.map((item) => ({
      name: locale === "zh" ? item.nameZh : item.nameEn,
      category: item.category,
      latitude: item.latitude,
      longitude: item.longitude,
    })) ?? [];
  const description =
    locale === "zh" ? enrichment?.descriptionZh : enrichment?.descriptionEn;
  const schedule = plannedDayCities(payload);
  const dayPlan = schedule.length
    ? `- Return exactly ${schedule.length} days. The "city" of each day, in order: ${schedule
        .map((city, index) => `day ${index + 1} ${city}`)
        .join(", ")}.\n`
    : "";

  return `You are VIZA Travel AI. Generate a text-only itinerary as JSON.

Rules:
- Return only JSON object: {"itinerary":[{"day":1,"city":"","activities":[],"food":[],"cost":""}]}
${dayPlan}- Give every day at least 3 activities, the arrival and departure days included.
- Use ${locale === "zh" ? "Simplified Chinese" : "English"} for every user-facing field.
- Use only the cities supplied by the user.
- Use real, specific places only when present in the factual context.
- Do not invent opening hours, ticket prices, or reservations.
- cost: one short estimate of the day's total for all travellers in RMB ("约1200元" / "about 1,200 RMB"); convert local prices first; all days together must stay within the budget.
- Follow the traveller's notes (ages, mobility, pace, food, things to avoid) for every day.
- Day 1 starts after arriving from the origin and the last day ends with the trip home: keep both light.
- food lists exactly two items in order: lunch, then a proper dinner (not a café or dessert shop).

User payload:
${JSON.stringify(
  {
    country: payload.country,
    cities,
    city_days: cityDays,
    travel_days: payload.travel_days,
    travelers: payload.travelers,
    budget: payload.budget,
    departure_date: payload.departure_date,
    final_note: payload.final_note,
    origin_city: payload.origin_city,
  },
  null,
  2
)}

Traveller's own words from the chat (most recent last):
${typeof payload.traveler_notes === "string" && payload.traveler_notes ? payload.traveler_notes : "none"}

Google/local factual context:
${JSON.stringify({ description, attractions: attractionFacts }, null, 2)}`;
}

async function generateWithModelFallback(
  payload: Record<string, unknown>,
  enrichment: TravelGoogleEnrichedDestination | null
): Promise<ItineraryDay[] | null> {
  const prompt = buildLlmFallbackPrompt(payload, enrichment);
  const schedule = plannedDayCities(payload);
  const generate = async (messages: Array<{ role: "user" | "assistant"; content: string }>) =>
    generateDeepSeekJson({
      feature: "travel-itinerary",
      system:
        "You are a strict JSON generator for safe travel itineraries. Never output Markdown.",
      messages,
      maxTokens: 4_000,
      temperature: 0.25,
      timeoutMs: 45_000,
    });

  const first = await generate([{ role: "user", content: prompt }]);
  if (!first) return null;
  const itinerary = normalizeItineraryFromResponse(JSON.parse(first));
  const problems = itineraryScheduleProblems(itinerary, schedule);
  if (!problems.length) return itinerary;

  // One corrective pass; keep the first answer if the retry is no better.
  const retry = await generate([
    { role: "user", content: prompt },
    { role: "assistant", content: first },
    { role: "user", content: `Fix these problems and return the whole JSON again: ${problems.join("; ")}.` },
  ]);
  if (!retry) return itinerary;
  const retried = normalizeItineraryFromResponse(JSON.parse(retry));
  return itineraryScheduleProblems(retried, schedule).length < problems.length ? retried : itinerary;
}

export async function generateItineraryWithFallback(
  rawPayload: unknown,
  dependencies: GenerateDependencies = {}
): Promise<TravelItineraryFallbackResponse | TravelItineraryFailureResponse> {
  const debugId = createTravelDebugId();
  const payload: Record<string, unknown> = isRecord(rawPayload)
    ? {
        ...rawPayload,
        locale: normalizeLocale(rawPayload.locale),
        traveler_notes: travelerNotesFromConversation(rawPayload.conversation_history),
      }
    : { locale: "zh" as const };
  // The chat history itself is not forwarded; only the notes drawn from it.
  delete payload.conversation_history;
  const payloadWithContext = primaryPayloadWithLocalContext(payload);
  const fallbackUsed: string[] = [];
  const warnings: string[] = [];
  const diagnostics = {
    localDestinationHit: false,
    localDestinationSufficient: false,
    localQualityReasons: [] as string[],
    primaryTravelServiceStatus: "skipped" as "success" | "failed" | "skipped",
    googleFallbackAttempted: false,
    googleFallbackSucceeded: false,
    googleFallbackError: undefined as string | undefined,
    llmFallbackAttempted: false,
    llmFallbackSucceeded: false,
    googleCallEvidence: undefined as TravelGoogleEnrichedDestination["calls"] | undefined,
  };

  const localState = getLocalDestinationState(payload);
  diagnostics.localDestinationHit = localState.hit;
  diagnostics.localDestinationSufficient = localState.sufficient;
  diagnostics.localQualityReasons = localState.reasons;

  logTravelPipelineEvent({
    debugId,
    stage: "local_destination_lookup",
    message: "Travel itinerary generation started.",
    details: {
      cities: stringArray(payload.cities),
      localDestinationHit: localState.hit,
      localDestinationSufficient: localState.sufficient,
      localQualityReasons: localState.reasons,
    },
  });

  let enrichment: TravelGoogleEnrichedDestination | null = null;
  const city = getPrimaryCity(payload);
  if (city && localState.needsGoogle && isGooglePlacesFallbackEnabled()) {
    diagnostics.googleFallbackAttempted = true;
    try {
      enrichment = await (dependencies.googleEnricher ??
        ((requestPayload, requestDebugId) =>
          enrichDestinationWithGooglePlaces({
            city,
            country: getCountry(requestPayload),
            locale:
              normalizeLocale(requestPayload.locale) === "en" ? "en" : "zh-CN",
            debugId: requestDebugId,
          })))(payload, debugId);
      diagnostics.googleFallbackSucceeded = true;
      diagnostics.googleCallEvidence = enrichment.calls;
      fallbackUsed.push("google_places");
      if (enrichment.coverImage.isPlaceholder) warnings.push("photos_pending");
      if (!enrichment.cache.stored) warnings.push("destination_cache_pending");
      logTravelPipelineEvent({
        debugId,
        stage: "google_places_search",
        message: "Google Places enrichment succeeded.",
        details: {
          city,
          canonicalName: enrichment.canonicalName,
          countryCode: enrichment.countryCode,
          adminAreaEn: enrichment.adminAreaEn,
          adminAreaZh: enrichment.adminAreaZh,
          latitude: enrichment.latitude,
          longitude: enrichment.longitude,
          placeId: enrichment.placeId,
          attractions: enrichment.attractions.length,
          attractionPhotoCount: enrichment.attractions.filter(
            (item) => !item.photo.isPlaceholder
          ).length,
          coverImageProvider: enrichment.coverImage.provider,
          coverImagePlaceholder: enrichment.coverImage.isPlaceholder,
          cache: enrichment.cache,
          calls: enrichment.calls,
        },
      });
    } catch (error) {
      diagnostics.googleFallbackError = getErrorMessage(error);
      warnings.push("google_places_unavailable");
      logTravelPipelineEvent({
        debugId,
        stage: "google_places_search",
        message: "Google Places enrichment failed; continuing to itinerary generation.",
        details: { city, error: getErrorMessage(error) },
      });
    }
  } else if (city && localState.needsGoogle) {
    warnings.push("google_places_disabled_or_missing_key");
  }

  try {
    const primary = await (dependencies.primaryGenerator ?? generateWithPrimaryBackend)(
      payloadWithContext
    );
    diagnostics.primaryTravelServiceStatus = "success";
    logTravelPipelineEvent({
      debugId,
      stage: "success",
      message: "Primary travel service generated itinerary.",
      details: { itineraryDays: primary.itinerary.length },
    });
    return {
      success: true,
      itinerary: primary.itinerary,
      reply: primary.itinerary,
      fallbackUsed,
      warnings,
      debugId,
      enrichment,
      diagnostics: {
        ...diagnostics,
        finalSource: "primary_travel_service",
        finalDestination: finalDestinationDiagnostics(enrichment),
      },
    };
  } catch (error) {
    diagnostics.primaryTravelServiceStatus = "failed";
    warnings.push("primary_travel_service_unavailable");
    logTravelPipelineEvent({
      debugId,
      stage: "primary_travel_service",
      message: "Primary travel service failed; continuing to fallback.",
      details: { error: getErrorMessage(error) },
    });
  }

  try {
    diagnostics.llmFallbackAttempted = true;
    const itinerary = await (dependencies.llmGenerator ?? generateWithModelFallback)(
      payload,
      enrichment
    );
    if (!itinerary?.length) {
      throw new Error("LLM text itinerary fallback returned no itinerary.");
    }
    diagnostics.llmFallbackSucceeded = true;
    fallbackUsed.push("llm_text");
    logTravelPipelineEvent({
      debugId,
      stage: "success",
      message: "LLM fallback generated itinerary.",
      details: {
        itineraryDays: itinerary.length,
        fallbackUsed,
        warnings,
      },
    });
    return {
      success: true,
      itinerary,
      reply: itinerary,
      fallbackUsed,
      warnings,
      debugId,
      enrichment,
      diagnostics: {
        ...diagnostics,
        finalSource: "llm_text",
        finalDestination: finalDestinationDiagnostics(enrichment),
      },
    };
  } catch (error) {
    warnings.push("llm_text_unavailable");
    logTravelPipelineEvent({
      debugId,
      stage: "llm_itinerary_generation",
      message: "All itinerary generation fallbacks failed.",
      details: { error: getErrorMessage(error), warnings },
    });

    return {
      success: false,
      error: normalizeTravelPipelineError({
        code: "TRAVEL_ITINERARY_UNAVAILABLE",
        stage: "llm_itinerary_generation",
        debugId,
        retryable: true,
        fallbackAttempted: true,
        fallbackUsed,
        userMessageZh:
          "旅行服务暂时不可用，备用数据源也没有完成生成。请稍后点击重试；已记录调试信息。",
        userMessageEn:
          "The travel service is temporarily unavailable, and backup generation could not finish. Please retry shortly; debug details were logged.",
      }),
      warnings,
      debugId,
    };
  }
}

export function summarizeItineraryFallbackForLocale(
  response: Pick<TravelItineraryFallbackResponse, "fallbackUsed" | "warnings">,
  locale: "zh" | "en"
): string | null {
  if (response.fallbackUsed.length === 0 && response.warnings.length === 0) {
    return null;
  }
  if (locale === "en") {
    if (response.fallbackUsed.includes("google_places")) {
      return response.warnings.includes("photos_pending")
        ? "I used backup destination data. Some real photos were unavailable, so placeholders are used until verified imagery is available."
        : "I used backup destination data to generate this itinerary.";
    }
    return "I used a text-only backup generator because the travel service was unavailable.";
  }

  if (response.fallbackUsed.includes("google_places")) {
    return response.warnings.includes("photos_pending")
      ? "已使用备用目的地数据生成行程；暂时无法获取真实图片的位置会显示占位图，稍后可补全。"
      : "已使用备用目的地数据生成行程。";
  }
  return "旅行服务暂时不可用，已使用文字备用生成行程。";
}
