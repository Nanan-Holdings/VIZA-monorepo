/**
 * Address autofill for accommodation address blocks (reviewer feedback #10).
 *
 * Hotel bookings often omit the state/province, city or postcode. The form
 * sends what the applicant typed (address line, hotel name and/or postcode)
 * to `/api/address-lookup`, which geocodes it inside one country and returns
 * the city, state and postcode. The form then fills only the empty fields.
 *
 * Client-safe: no server-only imports.
 */

export type AddressLookupCountry = "US" | "FR" | "GB";

export const ADDRESS_LOOKUP_COUNTRIES: readonly AddressLookupCountry[] = ["US", "FR", "GB"];

export type AddressLookupResult = {
  city: string;
  state: string;
  postcode: string;
};

export type AddressAutofillBlock = {
  country: AddressLookupCountry;
  visaType: string;
  /** Application country values this block applies to (null = any). */
  applicationCountries: readonly string[] | null;
  /** The address line the action is rendered under. */
  anchorField: string;
  nameField?: string;
  addressFields: readonly string[];
  cityField: string;
  stateField?: string;
  postcodeField: string;
};

export const ADDRESS_AUTOFILL_BLOCKS: readonly AddressAutofillBlock[] = [
  {
    country: "US",
    visaType: "DS160",
    applicationCountries: null,
    anchorField: "us_address_street1",
    addressFields: ["us_address_street1", "us_address_street2"],
    cityField: "us_address_city",
    stateField: "us_address_state",
    postcodeField: "us_address_zip",
  },
  {
    country: "FR",
    visaType: "EU_SCHENGEN_C_SHORT_STAY",
    // The Schengen form is shared by every Schengen country; only France's
    // accommodation is known to be in France.
    applicationCountries: ["france"],
    anchorField: "accommodation_address_line_1",
    nameField: "accommodation_name",
    addressFields: ["accommodation_address_line_1"],
    cityField: "accommodation_city",
    postcodeField: "accommodation_postcode",
  },
  {
    country: "GB",
    visaType: "UK_STANDARD_VISITOR",
    applicationCountries: null,
    anchorField: "uk_accommodation_address_line_1",
    nameField: "uk_accommodation_name",
    addressFields: ["uk_accommodation_address_line_1", "uk_accommodation_address_line_2"],
    cityField: "uk_accommodation_city",
    postcodeField: "uk_accommodation_postcode",
  },
];

export function findAddressAutofillBlock(
  anchorField: string,
  visaType: string | undefined,
  country: string | null | undefined,
): AddressAutofillBlock | null {
  return ADDRESS_AUTOFILL_BLOCKS.find((block) =>
    block.anchorField === anchorField
    && block.visaType === visaType
    && (!block.applicationCountries || block.applicationCountries.includes((country ?? "").toLowerCase())),
  ) ?? null;
}

export const ADDRESS_LOOKUP_QUERY_MAX_LENGTH = 200;

const POSTCODE_PATTERNS: Record<AddressLookupCountry, RegExp> = {
  US: /^\d{5}(?:-\d{4})?$/,
  FR: /^\d{5}$/,
  GB: /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i,
};

export function normalizeLookupPostcode(country: AddressLookupCountry, value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  return POSTCODE_PATTERNS[country].test(trimmed) ? trimmed.toUpperCase() : null;
}

/** Address line + hotel name + postcode as one geocoder query. */
export function buildAddressLookupRequest(
  block: AddressAutofillBlock,
  values: Record<string, string>,
  suffix = "",
): { country: AddressLookupCountry; query: string; postcode: string } | null {
  const read = (fieldName: string) => (values[`${fieldName}${suffix}`] ?? "").trim();
  const parts = [
    ...(block.nameField ? [read(block.nameField)] : []),
    ...block.addressFields.map(read),
  ].filter(Boolean);
  const query = parts.join(", ").slice(0, ADDRESS_LOOKUP_QUERY_MAX_LENGTH);
  const postcode = normalizeLookupPostcode(block.country, read(block.postcodeField)) ?? "";
  if (!query && !postcode) return null;
  return { country: block.country, query, postcode };
}

export type GoogleAddressComponent = {
  long_name?: string;
  short_name?: string;
  types?: string[];
};

function findComponent(
  components: readonly GoogleAddressComponent[],
  type: string,
): GoogleAddressComponent | undefined {
  return components.find((component) => component.types?.includes(type));
}

export function parseAddressComponents(
  country: AddressLookupCountry,
  components: readonly GoogleAddressComponent[],
): AddressLookupResult {
  const longName = (type: string) => findComponent(components, type)?.long_name?.trim() ?? "";
  const city = country === "GB"
    ? longName("postal_town") || longName("locality")
    : longName("locality") || longName("postal_town") || longName("sublocality") || longName("administrative_area_level_3");
  const stateComponent = findComponent(components, "administrative_area_level_1");
  const state = country === "US"
    ? stateComponent?.short_name?.trim().toUpperCase() ?? ""
    : stateComponent?.long_name?.trim() ?? "";
  return { city, state, postcode: longName("postal_code") };
}

function fieldMaxLength(rules: unknown): number | null {
  if (!rules || typeof rules !== "object") return null;
  const maxLength = (rules as { maxLength?: unknown }).maxLength;
  return typeof maxLength === "number" && maxLength > 0 ? maxLength : null;
}

type FieldLike = { fieldName: string; validationRules?: unknown };

/**
 * The values to write: only for fields in the step that are still empty, and
 * only values the field can hold. Never overwrites an applicant's answer.
 */
export function planAddressAutofill(
  block: AddressAutofillBlock,
  result: AddressLookupResult,
  values: Record<string, string>,
  stepFields: readonly FieldLike[],
  options: { suffix?: string; allowedStateValues?: ReadonlySet<string> } = {},
): Record<string, string> {
  const suffix = options.suffix ?? "";
  const patch: Record<string, string> = {};
  const fill = (fieldName: string | undefined, value: string) => {
    if (!fieldName || !value) return;
    const field = stepFields.find((candidate) => candidate.fieldName === fieldName);
    if (!field) return;
    const key = `${fieldName}${suffix}`;
    if ((values[key] ?? "").trim()) return;
    const maxLength = fieldMaxLength(field.validationRules);
    if (maxLength && value.length > maxLength) return;
    patch[key] = value;
  };

  fill(block.cityField, result.city);
  if (block.stateField) {
    const allowed = options.allowedStateValues;
    if (!allowed || allowed.has(result.state)) fill(block.stateField, result.state);
  }
  const postcode = normalizeLookupPostcode(block.country, result.postcode);
  if (postcode) fill(block.postcodeField, postcode);
  return patch;
}
