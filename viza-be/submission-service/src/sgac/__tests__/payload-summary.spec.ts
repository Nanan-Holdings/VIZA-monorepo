import assert from "node:assert/strict";
import test from "node:test";
import { emptySgacPayloadSummary, sgacPayloadSummary } from "../payload-summary";
import type { SubmissionPayload } from "../../country-submissions/types";

function payload(countrySpecific: Record<string, string>): SubmissionPayload {
  return {
    payloadVersion: "test",
    countryCode: "SG",
    visaType: "SG_ARRIVAL_CARD",
    applicationId: "app_sgac_test",
    dryRun: true,
    idempotencyKey: "sgac-test",
    personal: {},
    trip: { destinationCountry: "Singapore", arrivalDate: "2026-12-20", purpose: "holiday" },
    countrySpecific: {
      purpose_of_travel: "holiday",
      mode_of_travel: "air",
      transport_number: "SQ317",
      ...countrySpecific,
    },
    metadata: {},
  };
}

test("SGAC summary reports a residential address from postcode, block and street", () => {
  const summary = sgacPayloadSummary(payload({
    accommodation_type: "residential",
    accommodation_postcode: "018956",
    accommodation_block_number: "10",
    accommodation_street_name: "Bayfront Avenue",
  }));
  assert.deepEqual(summary, {
    purposeOfTravel: "holiday",
    arrivalDate: "2026-12-20",
    modeOfTravel: "air",
    transportNumber: "SQ317",
    accommodationAddressProvided: true,
  });
});

test("SGAC summary treats a partial residential address as not provided", () => {
  const summary = sgacPayloadSummary(payload({
    accommodation_type: "residential",
    accommodation_postcode: "018956",
    accommodation_street_name: " ",
  }));
  assert.equal(summary.accommodationAddressProvided, false);
});

test("SGAC summary counts a hotel name as the stay address and transit as none", () => {
  assert.equal(
    sgacPayloadSummary(payload({ accommodation_type: "hotel", accommodation_name: "Marina Bay Sands" }))
      .accommodationAddressProvided,
    true,
  );
  assert.equal(
    sgacPayloadSummary(payload({ accommodation_type: "others", accommodation_other_type: "transit" }))
      .accommodationAddressProvided,
    false,
  );
});

test("SGAC summary reads sea and land transport identifiers", () => {
  const sea = payload({ mode_of_travel: "sea", cruise_name: "Spectrum of the Seas" });
  delete sea.countrySpecific.transport_number;
  assert.equal(sgacPayloadSummary(sea).transportNumber, "Spectrum of the Seas");
});

test("SGAC fallback summary keeps only the arrival date", () => {
  assert.deepEqual(emptySgacPayloadSummary("2026-12-20"), {
    arrivalDate: "2026-12-20",
    purposeOfTravel: null,
    modeOfTravel: null,
    transportNumber: null,
    accommodationAddressProvided: false,
  });
});
