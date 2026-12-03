import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyPhEtravelResidenceInput,
  phEtravelCountryOptionText,
  phEtravelForeignResidenceLocality,
  phEtravelResidencePostalCode,
  phEtravelUnfilledResidenceFields,
  type PhEtravelResidenceInput,
} from "../runner";

function input(overrides: Partial<PhEtravelResidenceInput>): PhEtravelResidenceInput {
  return { index: 0, descriptor: "", name: "", required: false, filled: false, combobox: false, ...overrides };
}

test("PH eTravel types Hong Kong, Macao and Taiwan as region names, not China", () => {
  assert.equal(phEtravelCountryOptionText("HK"), "Hong Kong");
  assert.equal(phEtravelCountryOptionText("Hong Kong SAR China"), "Hong Kong");
  assert.equal(phEtravelCountryOptionText("MO"), "Maca");
  assert.equal(phEtravelCountryOptionText("TW"), "Taiwan");
  assert.equal(phEtravelCountryOptionText("CN"), "China");
  assert.equal(phEtravelCountryOptionText("JP"), "Japan");
});

test("PH eTravel foreign residence takes the district/city part of a one-line address", () => {
  assert.equal(phEtravelForeignResidenceLocality("Flat 3, 8 Hoi Ting Road, Yau Ma Tei", "HK"), "Yau Ma Tei");
  assert.equal(phEtravelForeignResidenceLocality("Flat 3, 8 Hoi Ting Road, Kowloon, Hong Kong", "HK"), "Kowloon");
  assert.equal(phEtravelForeignResidenceLocality("1 Raffles Place, Singapore, 048616", "SG"), "Singapore");
});

test("PH eTravel foreign residence falls back to the country name without a subdivision", () => {
  assert.equal(phEtravelForeignResidenceLocality("Flat 3 8 Hoi Ting Road", "HK"), "Hong Kong");
  assert.equal(phEtravelForeignResidenceLocality(null, "HK"), "Hong Kong");
});

test("PH eTravel reads a bare postal code from the address", () => {
  assert.equal(phEtravelResidencePostalCode("1 Raffles Place, 048616"), "048616");
  assert.equal(phEtravelResidencePostalCode("Flat 3, 8 Hoi Ting Road, Yau Ma Tei"), null);
});

test("PH eTravel classifies eGovPH residence inputs by label and placeholder", () => {
  assert.equal(classifyPhEtravelResidenceInput(input({ descriptor: "House No./Bldg./Street *", name: "street" })), "street");
  assert.equal(classifyPhEtravelResidenceInput(input({ descriptor: "Address Line 2" })), "addressLine2");
  assert.equal(classifyPhEtravelResidenceInput(input({ descriptor: "City/State/Province *" })), "locality");
  assert.equal(classifyPhEtravelResidenceInput(input({ descriptor: "Zip Code" })), "postal");
  assert.equal(classifyPhEtravelResidenceInput(input({ descriptor: "Email Address" })), null);
  assert.equal(classifyPhEtravelResidenceInput(input({ descriptor: "Province", name: "province_code" })), null);
  assert.equal(classifyPhEtravelResidenceInput(input({ descriptor: "Country", combobox: true })), null);
});

test("PH eTravel names the required residence inputs that are still empty", () => {
  assert.deepEqual(
    phEtravelUnfilledResidenceFields([
      input({ descriptor: "House No./Bldg./Street * | street", name: "street", required: true, filled: true }),
      input({ descriptor: "City/State/Province * | city", name: "city", required: true }),
      input({ descriptor: "Address Line 2", required: false }),
      input({ descriptor: "", name: "zip", required: true }),
    ]),
    ["City/State/Province", "zip"],
  );
});
