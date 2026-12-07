const DAY_MS = 86_400_000;

export type PhEtravelSubmissionWindow =
  | {
      status: "open";
      arrivalDate: string;
      earliestSubmissionDate: string;
      daysUntilOpen: 0;
    }
  | {
      status: "scheduled";
      arrivalDate: string;
      earliestSubmissionDate: string;
      daysUntilOpen: number;
    }
  | {
      status: "past";
      arrivalDate: string;
      earliestSubmissionDate: string;
      daysUntilOpen: 0;
    }
  | {
      status: "invalid";
      arrivalDate: string | null;
      earliestSubmissionDate: null;
      daysUntilOpen: null;
    };

export type PhEtravelTravelDateValidation =
  | { ok: true; arrivalDate: string; departureDate: string }
  | { ok: false; code: "missing_date" | "invalid_date" | "departure_after_arrival"; message: string };

export type PhEtravelTransportType = "AIR" | "SEA";

export type PhEtravelTravelDateInput = {
  transportType?: string | null;
  flightDepartureDate?: string | null;
  flightArrivalDate?: string | null;
  voyageDepartureDate?: string | null;
  voyageArrivalDate?: string | null;
};

export type PhEtravelResolvedTravelDates =
  | {
      ok: true;
      transportType: PhEtravelTransportType;
      departureDate: string;
      arrivalDate: string;
      dateSource: "flight" | "voyage";
    }
  | {
      ok: false;
      transportType: PhEtravelTransportType;
      dateSource: "flight" | "voyage";
      code: "missing_date" | "invalid_date" | "departure_after_arrival";
      message: string;
    };

function parseIsoDateOnly(value: string | null | undefined): number | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return Math.floor(time / DAY_MS);
}

function dayNumberToIso(dayNumber: number): string {
  return new Date(dayNumber * DAY_MS).toISOString().slice(0, 10);
}

function todayDayNumber(now: Date): number {
  return Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY_MS);
}

export function evaluatePhEtravelSubmissionWindow(
  flightArrivalDate: string | null | undefined,
  now = new Date(),
): PhEtravelSubmissionWindow {
  const arrivalDay = parseIsoDateOnly(flightArrivalDate);
  if (arrivalDay === null) {
    return {
      status: "invalid",
      arrivalDate: flightArrivalDate?.trim() || null,
      earliestSubmissionDate: null,
      daysUntilOpen: null,
    };
  }

  const today = todayDayNumber(now);
  const earliestSubmissionDay = arrivalDay - 3;
  const earliestSubmissionDate = dayNumberToIso(earliestSubmissionDay);
  const normalizedArrivalDate = dayNumberToIso(arrivalDay);

  if (today < earliestSubmissionDay) {
    return {
      status: "scheduled",
      arrivalDate: normalizedArrivalDate,
      earliestSubmissionDate,
      daysUntilOpen: earliestSubmissionDay - today,
    };
  }

  if (today > arrivalDay) {
    return {
      status: "past",
      arrivalDate: normalizedArrivalDate,
      earliestSubmissionDate,
      daysUntilOpen: 0,
    };
  }

  return {
    status: "open",
    arrivalDate: normalizedArrivalDate,
    earliestSubmissionDate,
    daysUntilOpen: 0,
  };
}

/**
 * Days after arrival during which an already-submitted arrival card may still
 * be repaired. Matches PH_ETRAVEL_REPAIR_GRACE_DAYS in submission-service.
 */
export const PH_ETRAVEL_REPAIR_GRACE_DAYS = 30;

export function isWithinPhEtravelRepairGrace(
  flightArrivalDate: string | null | undefined,
  now = new Date(),
): boolean {
  const arrivalDay = parseIsoDateOnly(flightArrivalDate);
  if (arrivalDay === null) return false;
  const today = todayDayNumber(now);
  return today > arrivalDay && today <= arrivalDay + PH_ETRAVEL_REPAIR_GRACE_DAYS;
}

export function validatePhEtravelFlightDates(
  flightDepartureDate: string | null | undefined,
  flightArrivalDate: string | null | undefined,
): PhEtravelTravelDateValidation {
  if (!flightDepartureDate?.trim() || !flightArrivalDate?.trim()) {
    return {
      ok: false,
      code: "missing_date",
      message: "Philippines eTravel requires both flight departure date and flight arrival date.",
    };
  }

  const departureDay = parseIsoDateOnly(flightDepartureDate);
  const arrivalDay = parseIsoDateOnly(flightArrivalDate);
  if (departureDay === null || arrivalDay === null) {
    return {
      ok: false,
      code: "invalid_date",
      message: "Philippines eTravel flight dates must use YYYY-MM-DD.",
    };
  }

  if (departureDay > arrivalDay) {
    return {
      ok: false,
      code: "departure_after_arrival",
      message: "Philippines eTravel flight departure date cannot be later than the flight arrival date.",
    };
  }

  return {
    ok: true,
    arrivalDate: dayNumberToIso(arrivalDay),
    departureDate: dayNumberToIso(departureDay),
  };
}

function normalizeTransportType(value: string | null | undefined): PhEtravelTransportType {
  return value?.trim().toUpperCase() === "SEA" ? "SEA" : "AIR";
}

export function validatePhEtravelTravelDates(
  input: PhEtravelTravelDateInput,
): PhEtravelResolvedTravelDates {
  const transportType = normalizeTransportType(input.transportType);
  const dateSource = transportType === "SEA" ? "voyage" : "flight";
  const validation = validatePhEtravelFlightDates(
    dateSource === "voyage" ? input.voyageDepartureDate : input.flightDepartureDate,
    dateSource === "voyage" ? input.voyageArrivalDate : input.flightArrivalDate,
  );

  if (!validation.ok) {
    const label = dateSource === "voyage" ? "voyage" : "flight";
    return {
      ok: false,
      transportType,
      dateSource,
      code: validation.code,
      message: validation.message.replace(/flight/giu, label),
    };
  }

  return {
    ok: true,
    transportType,
    dateSource,
    departureDate: validation.departureDate,
    arrivalDate: validation.arrivalDate,
  };
}
