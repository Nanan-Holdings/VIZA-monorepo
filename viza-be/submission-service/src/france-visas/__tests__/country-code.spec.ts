import assert from "node:assert/strict";
import test from "node:test";
import { NormalizationError, toFvCountryCode } from "../normalize";

test("toFvCountryCode maps Hong Kong names (English, CLDR, Chinese) to HKG", () => {
  for (const name of ["Hong Kong", "hong kong sar", "Hong Kong SAR China", "  Hong  Kong ", "Hong Kong SAR, China", "香港", "中国香港", "HK", "HKG"]) {
    assert.equal(toFvCountryCode(name, "current_nationality"), "HKG", name);
  }
});

test("toFvCountryCode maps Macao names to MAC", () => {
  for (const name of ["Macau", "Macao", "Macao SAR China", "澳门", "中国澳门", "MO"]) {
    assert.equal(toFvCountryCode(name, "country_of_birth"), "MAC", name);
  }
});

test("toFvCountryCode maps Taiwan names to TWN", () => {
  for (const name of ["Taiwan", "台湾", "中国台湾", "TW"]) {
    assert.equal(toFvCountryCode(name, "country_of_birth"), "TWN", name);
  }
});

test("toFvCountryCode still rejects unknown names", () => {
  assert.throws(() => toFvCountryCode("Atlantis", "country_of_birth"), NormalizationError);
});
