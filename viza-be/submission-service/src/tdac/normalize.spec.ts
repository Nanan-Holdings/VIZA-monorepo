import assert from "node:assert/strict";
import test from "node:test";

import { normalizeTdacPortalPayload, normalizeTdacPurpose } from "./normalize";
import {
  tdacNationalitySearchValue,
  tdacOfficialOptionSearchValue,
} from "./runner";
import type { SubmissionPayload } from "../country-submissions/types";

test("TDAC purpose aliases match the current official dropdown", () => {
  const expected = new Map([
    ["holiday", "holiday"],
    ["meeting", "meeting"],
    ["sports", "sports"],
    ["business", "business"],
    ["incentive", "incentive"],
    ["medical", "medical_wellness"],
    ["medical_wellness", "medical_wellness"],
    ["education", "education"],
    ["convention", "convention"],
    ["employment", "employment"],
    ["exhibition", "exhibition"],
    ["others", "others"],
  ]);

  for (const [input, purpose] of expected) {
    assert.deepEqual(normalizeTdacPurpose(input), {
      purpose,
      purposeOther: undefined,
      valid: true,
    });
  }
});

test("legacy transit purpose uses official Others while preserving transit semantics", () => {
  assert.deepEqual(normalizeTdacPurpose("transit"), {
    purpose: "others",
    purposeOther: "TRANSIT",
    valid: true,
  });
});

test("TDAC dropdown search mapping preserves every official code and composite Thai address value", () => {
  for (const code of ["CHN", "FRA", "N02", "XXA", "XXB", "XXX"]) {
    assert.equal(tdacNationalitySearchValue(code), code);
  }
  assert.equal(tdacNationalitySearchValue("China"), "CHINESE");
  assert.equal(
    tdacOfficialOptionSearchValue("phra_nakhon_si_ayutthaya|bang_sai|13190"),
    "BANG SAI",
  );
  assert.equal(
    tdacOfficialOptionSearchValue("phra_nakhon_si_ayutthaya|bang_sai|13190|mai_tra"),
    "MAI TRA",
  );
  assert.equal(tdacOfficialOptionSearchValue("pathum_wan"), "PATHUM WAN");
});

test("TDAC payload preserves conditional health answers and rejects an unknown purpose", () => {
  const payload: SubmissionPayload = {
    payloadVersion: "1",
    countryCode: "TH",
    visaType: "TH_TDAC_ARRIVAL_CARD",
    applicationId: "purpose-validation",
    dryRun: false,
    idempotencyKey: "purpose-validation",
    personal: {},
    trip: {},
    metadata: {},
    countrySpecific: {
      family_name: "TEST",
      first_name: "TRAVELLER",
      passport_number: "TEST123",
      nationality: "CHN",
      date_of_birth: "1990-01-01",
      gender: "male",
      occupation: "TESTER",
      country_territory_of_residence: "CHN",
      city_state_of_residence: "BEIJING",
      phone_country_code: "86",
      phone_number: "10000000000",
      email_address: "test@example.com",
      arrival_date: "2026-07-22",
      departure_date: "2026-07-22",
      country_boarded: "CHN",
      purpose_of_travel: "holiday",
      yellow_fever_vaccination_certificate: "no",
      arrival_mode_of_travel: "air",
      arrival_mode_of_transport: "commercial_flight",
      arrival_transport_number: "TEST1",
      departure_mode_of_travel: "air",
      departure_mode_of_transport: "commercial_flight",
      departure_transport_number: "TEST2",
      countries_visited_last_14_days: "CHN",
    },
  };

  assert.equal(
    normalizeTdacPortalPayload(payload).yellowFeverVaccinationCertificate,
    false,
  );
  payload.countrySpecific.purpose_of_travel = "not_an_official_purpose";
  assert.throws(
    () => normalizeTdacPortalPayload(payload),
    /answers\.purpose_of_travel\(official_option\)/,
  );
});

function tdacPayloadWithoutReturnFlight(): SubmissionPayload {
  return {
    payloadVersion: "1",
    countryCode: "TH",
    visaType: "TH_TDAC_ARRIVAL_CARD",
    applicationId: "no-return-flight",
    dryRun: false,
    idempotencyKey: "no-return-flight",
    personal: {},
    trip: {},
    metadata: {},
    countrySpecific: {
      family_name: "TEST",
      first_name: "TRAVELLER",
      passport_number: "TEST123",
      nationality: "CHN",
      date_of_birth: "1990-01-01",
      gender: "male",
      occupation: "TESTER",
      country_territory_of_residence: "SGP",
      city_state_of_residence: "SINGAPORE",
      phone_country_code: "65",
      phone_number: "80000000",
      email_address: "test@example.com",
      arrival_date: "2026-12-13",
      departure_date: "2026-12-20",
      country_boarded: "SGP",
      purpose_of_travel: "holiday",
      arrival_mode_of_travel: "air",
      arrival_mode_of_transport: "commercial_flight",
      arrival_transport_number: "TEST1",
      flight_number: "TEST1",
      accommodation_type: "hotel",
      province: "bangkok",
      address_in_thailand: "1 TEST ROAD",
      countries_visited_last_14_days: "SGP",
    },
  };
}

test("TDAC payload accepts a trip with no return flight booked", () => {
  const normalized = normalizeTdacPortalPayload(tdacPayloadWithoutReturnFlight());
  assert.equal(normalized.departureDate, "2026-12-20");
  // The arrival flight must never be reused as the return flight.
  assert.equal(normalized.departureTransport, null);
});

test("TDAC payload requires every departure transport answer once any is given", () => {
  const payload = tdacPayloadWithoutReturnFlight();
  payload.countrySpecific = { ...payload.countrySpecific, departure_mode_of_travel: "air" };
  assert.throws(
    () => normalizeTdacPortalPayload(payload),
    /answers\.departure_mode_of_transport.*answers\.departure_transport_number/,
  );

  payload.countrySpecific = {
    ...payload.countrySpecific,
    departure_mode_of_transport: "commercial_flight",
    departure_transport_number: "TEST2",
  };
  assert.deepEqual(normalizeTdacPortalPayload(payload).departureTransport, {
    modeOfTravel: "air",
    modeOfTransport: "commercial_flight",
    transportOther: "",
    transportNumber: "TEST2",
  });
});

test("TDAC payload sends the English occupation, never another country's code", () => {
  const payload = tdacPayloadWithoutReturnFlight();
  payload.countrySpecific = {
    ...payload.countrySpecific,
    occupation: "0800",
    occupation_en: "Software Engineer",
  };
  assert.equal(normalizeTdacPortalPayload(payload).occupation, "Software Engineer");

  payload.countrySpecific = { ...payload.countrySpecific, occupation_en: "" };
  assert.throws(() => normalizeTdacPortalPayload(payload), /answers\.occupation\(english_text\)/);
});
