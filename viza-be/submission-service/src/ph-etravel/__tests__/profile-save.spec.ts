import assert from "node:assert/strict";
import test from "node:test";

import { phEtravelProfileSaveSummary, phEtravelResponseMessage } from "../runner";

test("profile save summary keeps only the repaired fields", () => {
  assert.deepEqual(
    phEtravelProfileSaveSummary({
      first_name: "HONGYU",
      nationality_country_code: "CN",
      country_of_birth_code: "CN",
      passport_issued_country_code: "CN",
      occupation_code: "OCC007",
      mobile_number: "6586215099",
      photo_url: "https://example.invalid/photo.jpg",
    }),
    {
      nationality_country_code: "CN",
      country_of_birth_code: "CN",
      passport_issued_country_code: "CN",
      occupation_code: "OCC007",
      mobile_number: "6586215099",
    },
  );
  assert.deepEqual(phEtravelProfileSaveSummary(null).mobile_number, null);
});

test("response message flattens an eGov validation error body", () => {
  assert.equal(
    phEtravelResponseMessage({
      message: "The given data was invalid.",
      errors: { mobile_number: ["The mobile number is invalid."] },
    }),
    "The given data was invalid.; mobile_number: The mobile number is invalid.",
  );
  assert.equal(phEtravelResponseMessage("nope"), "");
});
