import type { SubmissionPayload } from "../country-submissions/types";
import type { SgArrivalCardSubmissionResult } from "../submission-result";

export type SgacPayloadSummary = NonNullable<SgArrivalCardSubmissionResult["payloadSummary"]>;

function read(payload: SubmissionPayload, key: string): string | null {
  return payload.countrySpecific[key]?.trim() || null;
}

/**
 * Whether the SGAC form holds a Singapore stay address. The form has no
 * single address field: residential stays use postcode + block + street,
 * hotel stays the official hotel name, and day trips/transit have none.
 */
function hasAccommodationAddress(payload: SubmissionPayload): boolean {
  const type = (read(payload, "accommodation_type") ?? "residential").toLowerCase();
  if (type === "hotel") return read(payload, "accommodation_name") !== null;
  if (type === "others" || type === "other") return false;
  return ["accommodation_postcode", "accommodation_block_number", "accommodation_street_name"]
    .every((key) => read(payload, key) !== null);
}

/** Summary of the mapped SGAC payload shown on the result card. */
export function sgacPayloadSummary(payload: SubmissionPayload): SgacPayloadSummary {
  return {
    purposeOfTravel: read(payload, "purpose_of_travel") ?? payload.trip.purpose ?? null,
    arrivalDate: payload.trip.arrivalDate ?? null,
    modeOfTravel: read(payload, "mode_of_travel"),
    transportNumber:
      read(payload, "transport_number") ??
      read(payload, "vehicle_number") ??
      read(payload, "cruise_name") ??
      read(payload, "vessel_name"),
    accommodationAddressProvided: hasAccommodationAddress(payload),
  };
}

/** Used when the payload cannot be built (e.g. a missing applicant profile). */
export function emptySgacPayloadSummary(arrivalDate: string | null | undefined): SgacPayloadSummary {
  return {
    arrivalDate: arrivalDate ?? null,
    purposeOfTravel: null,
    modeOfTravel: null,
    transportNumber: null,
    accommodationAddressProvided: false,
  };
}
