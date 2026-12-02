import { describe, expect, it } from "vitest";
import {
  ADDRESS_AUTOFILL_BLOCKS,
  buildAddressLookupRequest,
  findAddressAutofillBlock,
  planAddressAutofill,
} from "@/lib/address-lookup";

const usBlock = ADDRESS_AUTOFILL_BLOCKS.find((block) => block.country === "US")!;
const ukBlock = ADDRESS_AUTOFILL_BLOCKS.find((block) => block.country === "GB")!;

const usFields = [
  { fieldName: "us_address_street1", validationRules: { maxLength: 40 } },
  { fieldName: "us_address_city", validationRules: { maxLength: 20 } },
  { fieldName: "us_address_state", validationRules: { source: "CEAC_US_STATES" } },
  { fieldName: "us_address_zip", validationRules: { maxLength: 10 } },
];

describe("address autofill helpers", () => {
  it("applies the France block only to France applications", () => {
    expect(findAddressAutofillBlock("accommodation_address_line_1", "EU_SCHENGEN_C_SHORT_STAY", "france")?.country).toBe("FR");
    expect(findAddressAutofillBlock("accommodation_address_line_1", "EU_SCHENGEN_C_SHORT_STAY", "germany")).toBeNull();
    expect(findAddressAutofillBlock("us_address_street1", "DS160", "united_states")?.country).toBe("US");
    expect(findAddressAutofillBlock("us_address_city", "DS160", "united_states")).toBeNull();
  });

  it("builds the query from the hotel name and address lines of one repeat row", () => {
    expect(buildAddressLookupRequest(ukBlock, {
      uk_accommodation_name: "Row one hotel",
      uk_accommodation_name__2: "The Savoy",
      uk_accommodation_address_line_1__2: "Strand",
      uk_accommodation_postcode__2: "wc2r 0ez",
    }, "__2")).toEqual({ country: "GB", query: "The Savoy, Strand", postcode: "WC2R 0EZ" });
    expect(buildAddressLookupRequest(usBlock, {})).toBeNull();
  });

  it("fills only empty fields and never overwrites an answer", () => {
    const patch = planAddressAutofill(
      usBlock,
      { city: "San Francisco", state: "CA", postcode: "94105" },
      { us_address_city: "SF", us_address_state: "", us_address_zip: "" },
      usFields,
    );
    expect(patch).toEqual({ us_address_state: "CA", us_address_zip: "94105" });
  });

  it("drops a US state that is not a form option and a city longer than the field allows", () => {
    const patch = planAddressAutofill(
      usBlock,
      { city: "Llanfairpwllgwyngyll Village", state: "ZZ", postcode: "94105" },
      {},
      usFields,
      { allowedStateValues: new Set(["CA"]) },
    );
    expect(patch).toEqual({ us_address_zip: "94105" });
  });
});
