import { countries } from "country-data-list";
import { toChineseSourceValue, toOfficialEnglishValue } from "@/lib/ds160-translations";
import { buildReusableAnswerPatch, type UniversalProfileAnswerRecord } from "@/lib/universal-profile-fields";
import { omitSyntheticQaValues } from "@/lib/applications/qa-safety";
import { omitExampleAnswers } from "@/lib/applications/example-answers";
import type { VisaFormFieldOption, VisaFormFieldRow } from "@/types/visa-form-fields";

interface CountryRecord {
  alpha2: string;
  alpha3: string;
  name: string;
  status: string;
}

export interface UniversalProfileSnapshot {
  full_name?: string | null;
  full_name_zh?: string | null;
  full_name_en?: string | null;
  surname?: string | null;
  surname_zh?: string | null;
  surname_en?: string | null;
  given_names?: string | null;
  given_names_zh?: string | null;
  given_names_en?: string | null;
  date_of_birth?: string | null;
  place_of_birth?: string | null;
  place_of_birth_zh?: string | null;
  place_of_birth_en?: string | null;
  birth_country?: string | null;
  birth_province_or_state?: string | null;
  birth_province_or_state_zh?: string | null;
  birth_province_or_state_en?: string | null;
  birth_city?: string | null;
  birth_city_zh?: string | null;
  birth_city_en?: string | null;
  gender?: string | null;
  nationality?: string | null;
  occupation?: string | null;
  occupation_zh?: string | null;
  occupation_en?: string | null;
  address?: string | null;
  address_zh?: string | null;
  address_en?: string | null;
  residence_country?: string | null;
  country_of_residence?: string | null;
  home_country?: string | null;
  residence_city?: string | null;
  residence_city_zh?: string | null;
  residence_city_en?: string | null;
  residence_state?: string | null;
  residence_state_zh?: string | null;
  residence_state_en?: string | null;
  residence_province_or_state?: string | null;
  residence_province_or_state_zh?: string | null;
  residence_province_or_state_en?: string | null;
  home_address_city?: string | null;
  home_address_city_zh?: string | null;
  home_address_city_en?: string | null;
  home_address_state?: string | null;
  home_address_state_zh?: string | null;
  home_address_state_en?: string | null;
  home_address_postcode?: string | null;
  postal_code?: string | null;
  postcode?: string | null;
  passport_number?: string | null;
  passport_issue_date?: string | null;
  passport_expiry_date?: string | null;
  passport_issuing_country?: string | null;
  passport_issuing_authority?: string | null;
  passport_place_of_issue?: string | null;
  passport_issuance_city?: string | null;
  email?: string | null;
  phone?: string | null;
  national_identity_number?: string | null;
  wechat?: string | null;
  reusable_answers?: UniversalProfileAnswerRecord[] | null;
}

export const UNIVERSAL_PROFILE_SELECT =
  "*";

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function hasChinese(value: string) {
  return /[\u3400-\u9fff]/.test(value);
}

function cleanOfficialEnglish(value: string | null | undefined): string | null {
  const normalized = clean(value);
  return normalized && !hasChinese(normalized) ? normalized : null;
}

function buildBilingualValue(value: string | null | undefined) {
  const normalized = clean(value);
  if (!normalized) return null;
  if (hasChinese(normalized)) {
    const englishValue = toOfficialEnglishValue(normalized);
    return {
      zh: normalized,
      en: hasChinese(englishValue) ? "" : englishValue,
    };
  }
  return {
    zh: toChineseSourceValue(normalized),
    en: normalized,
  };
}

function buildBilingualValueFromParts(
  value: string | null | undefined,
  zhValue: string | null | undefined,
  enValue: string | null | undefined,
) {
  const zh = clean(zhValue);
  const en = cleanOfficialEnglish(enValue);
  if (zh || en) {
    const generatedEn = zh ? toOfficialEnglishValue(zh) : "";
    return {
      zh: zh ?? (en ? toChineseSourceValue(en) : ""),
      en: en ?? (hasChinese(generatedEn) ? "" : generatedEn),
    };
  }
  return buildBilingualValue(value);
}

function splitLegacyBirthplace(value: string | null | undefined) {
  const parts = (value ?? "")
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length >= 3) {
    return {
      country: parts[0] ?? "",
      provinceOrState: parts[1] ?? "",
      city: parts.slice(2).join(" | "),
    };
  }

  return { country: "", provinceOrState: "", city: "" };
}

function normalizeCountryAlpha3(value: string | null | undefined) {
  const normalized = clean(value);
  if (!normalized) return null;
  const lookup = normalized.toLowerCase();
  const match = (countries.all as CountryRecord[]).find((country) => {
    if (country.status === "deleted") return false;
    return (
      country.alpha2.toLowerCase() === lookup ||
      country.alpha3.toLowerCase() === lookup ||
      country.name.toLowerCase() === lookup
    );
  });
  return match?.alpha3 ?? normalized;
}

function normalizedOptionToken(value: string | null | undefined): string {
  return (value ?? "")
    .trim()
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\u3400-\u9fff]+/g, "");
}

function optionAliases(option: VisaFormFieldOption): string[] {
  if (typeof option === "string") return [option];
  return [
    option.value,
    option.text,
    option.label_zh,
    option.label_en,
    option.official_label,
    option.code,
  ].filter((value): value is string => typeof value === "string" && value.trim().length > 0);
}

function isCountryOptionField(field: VisaFormFieldRow): boolean {
  return /country|nationality|citizenship/i.test(field.fieldName);
}

function countryOptionTokens(value: string): Set<string> {
  const normalized = normalizedOptionToken(value);
  const country = (countries.all as CountryRecord[]).find((candidate) => {
    if (candidate.status === "deleted") return false;
    return [candidate.alpha2, candidate.alpha3, candidate.name]
      .some((alias) => normalizedOptionToken(alias) === normalized);
  });
  return new Set(country
    ? [country.alpha2, country.alpha3, country.name].map(normalizedOptionToken)
    : [normalized]);
}

export function canonicalizeSchemaOptionValue(
  field: VisaFormFieldRow,
  rawValue: string | null | undefined,
): string | null {
  const value = clean(rawValue);
  if (!value || !field.options?.length) return null;
  const normalized = normalizedOptionToken(value);
  const countryTokens = isCountryOptionField(field) ? countryOptionTokens(value) : null;
  const matches = field.options.filter((option) => {
    const aliases = optionAliases(option);
    if (aliases.some((alias) => normalizedOptionToken(alias) === normalized)) return true;
    if (!countryTokens) return false;
    return aliases.some((alias) => {
      const aliasTokens = countryOptionTokens(alias);
      return [...countryTokens].some((token) => aliasTokens.has(token));
    });
  });
  if (matches.length !== 1) return null;
  return typeof matches[0] === "string" ? matches[0] : matches[0].value;
}

export function normalizeUniversalProfilePatchForSchema(
  patch: Record<string, string>,
  fields: VisaFormFieldRow[],
): Record<string, string> {
  const fieldsByName = new Map(fields.map((field) => [field.fieldName, field]));
  const normalized: Record<string, string> = {};
  for (const [fieldName, value] of Object.entries(patch)) {
    const field = fieldsByName.get(fieldName);
    if (!field?.options?.length) {
      normalized[fieldName] = value;
      continue;
    }
    const canonical = canonicalizeSchemaOptionValue(field, value);
    if (canonical) normalized[fieldName] = canonical;
  }
  return normalized;
}

function profileBirthCountry(profile: UniversalProfileSnapshot) {
  const legacyBirthplace = splitLegacyBirthplace(profile.place_of_birth_en ?? profile.place_of_birth);
  return profile.birth_country || legacyBirthplace.country;
}

export function buildMalaysiaMdacUniversalProfileAnswerPatch(
  profile: UniversalProfileSnapshot | null | undefined,
): Record<string, string> {
  if (!profile) return {};
  const birthCountryAlpha3 = normalizeCountryAlpha3(profileBirthCountry(profile));
  if (!birthCountryAlpha3) return {};
  return {
    place_of_birth: birthCountryAlpha3,
  };
}

export function splitUniversalFullName(fullName: string | null | undefined) {
  const normalized = clean(fullName);
  if (normalized && /^[\u3400-\u9fff]+$/.test(normalized)) {
    return {
      givenNames: normalized.slice(1),
      surname: normalized.slice(0, 1),
    };
  }

  const parts = normalized?.split(/\s+/).filter(Boolean) ?? [];
  if (parts.length === 0) return { givenNames: "", surname: "" };
  if (parts.length === 1) return { givenNames: parts[0], surname: "" };
  return {
    givenNames: parts.slice(0, -1).join(" "),
    surname: parts.at(-1) ?? "",
  };
}

function splitChineseFullName(fullName: string | null | undefined) {
  const normalized = clean(fullName)?.replace(/\s+/g, "") ?? "";
  if (!/^[\u3400-\u9fff]{2,}$/.test(normalized)) return { surname: "", givenNames: "" };
  return {
    surname: normalized.slice(0, 1),
    givenNames: normalized.slice(1),
  };
}

function splitPassportOrderEnglishName(fullName: string | null | undefined) {
  const parts = clean(fullName)?.split(/\s+/).filter(Boolean) ?? [];
  if (parts.length === 0) return { surname: "", givenNames: "" };
  if (parts.length === 1) return { surname: parts[0], givenNames: "" };
  return {
    surname: parts[0] ?? "",
    givenNames: parts.slice(1).join(" "),
  };
}

function setAnswer(out: Record<string, string>, keys: string[], value: string | null | undefined) {
  const normalized = clean(value);
  if (!normalized) return;
  for (const key of keys) out[key] = normalized;
}

function normalizeDs160Sex(value: string | null | undefined) {
  const normalized = clean(value)?.toLowerCase();
  if (!normalized) return null;
  if (normalized === "m" || normalized === "male" || normalized === "男") return "male";
  if (normalized === "f" || normalized === "female" || normalized === "女") return "female";
  return null;
}

function setBilingualAnswerFromParts(
  out: Record<string, string>,
  keys: string[],
  value: string | null | undefined,
  zhValue: string | null | undefined,
  enValue: string | null | undefined,
) {
  const bilingual = buildBilingualValueFromParts(value, zhValue, enValue);
  if (!bilingual) return;
  for (const key of keys) {
    out[key] = bilingual.en || bilingual.zh;
    out[`${key}_zh`] = bilingual.zh;
    out[`${key}_en`] = bilingual.en;
  }
}

export function buildUniversalProfileAnswerPatch(profile: UniversalProfileSnapshot | null | undefined) {
  const out: Record<string, string> = {};
  if (!profile) return out;

  const legacyChineseName = splitChineseFullName(profile.full_name_zh ?? (hasChinese(profile.full_name ?? "") ? profile.full_name : null));
  const legacyEnglishName = splitPassportOrderEnglishName(
    cleanOfficialEnglish(profile.full_name_en) ?? (!hasChinese(profile.full_name ?? "") ? profile.full_name : null),
  );
  const surnameZh = profile.surname_zh || legacyChineseName.surname;
  const givenNamesZh = profile.given_names_zh || legacyChineseName.givenNames;
  const surnameEn = cleanOfficialEnglish(profile.surname_en) || cleanOfficialEnglish(profile.surname)
    || (surnameZh ? toOfficialEnglishValue(surnameZh) : legacyEnglishName.surname);
  const givenNamesEn =
    cleanOfficialEnglish(profile.given_names_en) || cleanOfficialEnglish(profile.given_names)
    || (givenNamesZh ? toOfficialEnglishValue(givenNamesZh) : legacyEnglishName.givenNames);
  const surname = profile.surname || surnameEn || surnameZh;
  const givenNames = profile.given_names || givenNamesEn || givenNamesZh;
  const fullNameZh = profile.full_name_zh || (surnameZh || givenNamesZh ? `${surnameZh}${givenNamesZh}` : null);
  const fullNameEn = cleanOfficialEnglish(profile.full_name_en)
    || ([givenNamesEn, surnameEn].filter(Boolean).join(" ") || null);
  const legacyBirthplace = splitLegacyBirthplace(profile.place_of_birth_en ?? profile.place_of_birth);
  const legacyBirthplaceZh = splitLegacyBirthplace(profile.place_of_birth_zh);

  setBilingualAnswerFromParts(
    out,
    ["full_name", "fullName", "applicant_full_name"],
    profile.full_name || fullNameEn || fullNameZh,
    fullNameZh,
    fullNameEn,
  );
  setBilingualAnswerFromParts(
    out,
    ["surname", "last_name", "family_name"],
    surname,
    surnameZh,
    surnameEn,
  );
  setBilingualAnswerFromParts(
    out,
    ["given_names", "givenNames", "given_name", "first_name"],
    givenNames,
    givenNamesZh,
    givenNamesEn,
  );
  setAnswer(out, ["date_of_birth", "dob", "birth_date", "birthday"], profile.date_of_birth);
  setBilingualAnswerFromParts(
    out,
    [
      "place_of_birth",
      "city_of_birth",
      "birth_city",
      "birth_town_city",
      "place_of_birth_city",
      "birth_place",
    ],
    profile.birth_city || legacyBirthplace.city || profile.place_of_birth,
    profile.birth_city_zh || legacyBirthplaceZh.city || profile.place_of_birth_zh,
    profile.birth_city_en || legacyBirthplace.city || profile.place_of_birth_en,
  );
  setBilingualAnswerFromParts(
    out,
    ["state_of_birth", "birth_state", "birth_province", "place_of_birth_province"],
    profile.birth_province_or_state || legacyBirthplace.provinceOrState,
    profile.birth_province_or_state_zh || legacyBirthplaceZh.provinceOrState,
    profile.birth_province_or_state_en || legacyBirthplace.provinceOrState,
  );
  setAnswer(out, ["country_of_birth", "birth_country", "place_of_birth_country"], profile.birth_country || legacyBirthplace.country);
  setAnswer(out, ["gender"], profile.gender);
  setAnswer(out, ["sex"], normalizeDs160Sex(profile.gender));
  setAnswer(
    out,
    [
      "nationality",
      "nationality_country",
      "country_of_nationality",
      "current_nationality",
      "country_of_citizenship",
    ],
    profile.nationality,
  );
  setBilingualAnswerFromParts(
    out,
    ["occupation", "profession", "current_occupation", "primary_occupation", "current_profession"],
    profile.occupation,
    profile.occupation_zh,
    profile.occupation_en,
  );
  setBilingualAnswerFromParts(
    out,
    [
      "address",
      "home_address",
      "residence_address",
      "residential_address",
      "residential_address_outside_uae",
      "home_address_line1",
      "present_house_street",
    ],
    profile.address,
    profile.address_zh,
    profile.address_en,
  );
  setAnswer(
    out,
    [
      "country_territory_of_residence",
      "country_of_residence",
      "residence_country",
      "home_country",
      "home_address_country",
      "residential_address_country",
      "present_country",
      "current_residence_country",
      "mailing_country",
    ],
    profile.residence_country || profile.country_of_residence || profile.home_country,
  );
  setBilingualAnswerFromParts(
    out,
    [
      "city_state_of_residence",
      "residence_city_state",
    ],
    profile.residence_state ||
      profile.residence_province_or_state ||
      profile.residence_city ||
      profile.home_address_state ||
      profile.home_address_city,
    profile.residence_state_zh ||
      profile.residence_province_or_state_zh ||
      profile.residence_city_zh ||
      profile.home_address_state_zh ||
      profile.home_address_city_zh,
    profile.residence_state_en ||
      profile.residence_province_or_state_en ||
      profile.residence_city_en ||
      profile.home_address_state_en ||
      profile.home_address_city_en,
  );
  setBilingualAnswerFromParts(
    out,
    [
      "residence_state",
      "residence_province",
      "home_address_state",
      "residential_address_state",
      "present_state_province_district",
    ],
    profile.residence_state ||
      profile.residence_province_or_state ||
      profile.home_address_state,
    profile.residence_state_zh ||
      profile.residence_province_or_state_zh ||
      profile.home_address_state_zh,
    profile.residence_state_en ||
      profile.residence_province_or_state_en ||
      profile.home_address_state_en,
  );
  setBilingualAnswerFromParts(
    out,
    [
      "home_address_city",
      "residential_address_city",
      "present_village_town_city",
      "mailing_city",
    ],
    profile.residence_city || profile.home_address_city,
    profile.residence_city_zh || profile.home_address_city_zh,
    profile.residence_city_en || profile.home_address_city_en,
  );
  setAnswer(
    out,
    [
      "postcode",
      "post_code",
      "postal_code",
      "home_address_postcode",
      "residential_address_postcode",
      "present_postal_code",
    ],
    profile.postcode || profile.postal_code || profile.home_address_postcode,
  );
  setAnswer(out, ["passport_number", "passportNumber", "travel_document_number"], profile.passport_number);
  setAnswer(
    out,
    [
      "passport_issue_date",
      "passport_issuance_date",
      "date_of_issue",
      "passport_date_of_issue",
      "travel_document_issue_date",
    ],
    profile.passport_issue_date,
  );
  setAnswer(
    out,
    [
      "passport_expiry_date",
      "passport_expiration_date",
      "valid_until",
      "passport_date_of_expiry",
      "travel_document_expiry_date",
    ],
    profile.passport_expiry_date,
  );
  setAnswer(
    out,
    [
      "passport_issuing_country",
      "passport_issuance_country",
      "passport_country",
      "passport_country_of_issue",
      "issued_by_country",
      "travel_document_issuing_country",
      "travel_document_country",
    ],
    profile.passport_issuing_country,
  );
  setAnswer(
    out,
    ["passport_place_of_issue", "passport_issuance_city", "passport_issue_place", "place_of_issue"],
    profile.passport_place_of_issue || profile.passport_issuance_city,
  );
  setAnswer(out, ["passport_issuing_authority"], profile.passport_issuing_authority);
  setAnswer(
    out,
    [
      "national_identity_number",
      "national_identity_no",
      "national_id_number",
      "national_id_no",
      "identity_card_number",
      "id_card_number",
    ],
    profile.national_identity_number,
  );
  setAnswer(out, ["email", "email_address", "visa_email"], profile.email);
  setAnswer(
    out,
    [
      "phone",
      "phone_number",
      "primary_phone",
      "primary_phone_number",
      "mobile_phone",
      "telephone_number",
      "phone_outside_uae",
    ],
    profile.phone,
  );
  setAnswer(out, ["wechat", "wechat_id"], profile.wechat);

  Object.assign(out, buildReusableAnswerPatch(profile.reusable_answers ?? []));

  // A reusable profile is copied into every future application. Never spread
  // synthetic QA sentinels from a test profile into a real customer draft,
  // nor a saved form sample (e.g. +62 812 3456 7890) that looks filled in.
  return omitExampleAnswers(omitSyntheticQaValues(out));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function setIfAllowed(target: Record<string, unknown>, key: string, value: string | null | undefined, force: boolean) {
  const normalized = clean(value);
  if (!normalized) return;
  const current = target[key];
  if (force || typeof current !== "string" || !current.trim()) {
    target[key] = normalized;
  }
}

export function mergeUniversalProfileIntoAnswers(
  answers: Record<string, string>,
  profile: UniversalProfileSnapshot | null | undefined,
  options: { force?: boolean } = {},
) {
  const patch = buildUniversalProfileAnswerPatch(profile);
  if (options.force) return { ...answers, ...patch };

  const blockedMirrors = new Set<string>();
  for (const key of Object.keys(patch)) {
    const mirror = key.match(/^(.*)_(zh|en)$/);
    if (!mirror) continue;
    const canonicalKey = mirror[1];
    const currentCanonical = clean(answers[canonicalKey]);
    const profileCanonical = clean(patch[canonicalKey]);
    if (currentCanonical && profileCanonical && currentCanonical !== profileCanonical) {
      blockedMirrors.add(key);
    }
  }

  const next = { ...answers };
  for (const [key, value] of Object.entries(patch)) {
    if (blockedMirrors.has(key)) continue;
    if (!next[key]?.trim()) next[key] = value;
  }
  return next;
}

export function mergeUniversalProfileIntoWizardForm<TForm>(
  form: TForm,
  profile: UniversalProfileSnapshot | null | undefined,
  options: { force?: boolean } = {},
): TForm {
  if (!isRecord(form) || !profile) return form;

  const force = options.force ?? false;
  const next: Record<string, unknown> = { ...form };
  const flatPatch = mergeUniversalProfileIntoAnswers(
    Object.fromEntries(Object.entries(next).filter(([, value]) => typeof value === "string")) as Record<string, string>,
    profile,
    { force },
  );

  for (const [key, value] of Object.entries(flatPatch)) {
    setIfAllowed(next, key, value, force);
  }

  if (isRecord(next.identity)) {
    const identity = { ...next.identity };
    const legacyBirthplace = splitLegacyBirthplace(profile.place_of_birth_en ?? profile.place_of_birth);
    const legacyChineseName = splitChineseFullName(profile.full_name_zh ?? (hasChinese(profile.full_name ?? "") ? profile.full_name : null));
    const legacyEnglishName = splitPassportOrderEnglishName(profile.full_name_en ?? (!hasChinese(profile.full_name ?? "") ? profile.full_name : null));
    const surname = profile.surname_en || profile.surname || (legacyChineseName.surname ? toOfficialEnglishValue(legacyChineseName.surname) : legacyEnglishName.surname);
    const givenNames =
      profile.given_names_en ||
      profile.given_names ||
      (legacyChineseName.givenNames ? toOfficialEnglishValue(legacyChineseName.givenNames) : legacyEnglishName.givenNames);
    setIfAllowed(identity, "firstName", givenNames, force);
    setIfAllowed(identity, "lastName", surname, force);
    setIfAllowed(identity, "dob", profile.date_of_birth, force);
    setIfAllowed(identity, "gender", profile.gender, force);
    setIfAllowed(identity, "nationality", profile.nationality, force);
    setIfAllowed(identity, "cityOfBirth", profile.birth_city_en || profile.birth_city || legacyBirthplace.city || profile.place_of_birth_en || profile.place_of_birth, force);
    setIfAllowed(identity, "stateOfBirth", profile.birth_province_or_state_en || profile.birth_province_or_state || legacyBirthplace.provinceOrState, force);
    setIfAllowed(identity, "countryOfBirth", profile.birth_country || legacyBirthplace.country, force);
    next.identity = identity;
  }

  if (isRecord(next.passport)) {
    const passport = { ...next.passport };
    setIfAllowed(passport, "number", profile.passport_number, force);
    setIfAllowed(passport, "issuingCountry", profile.passport_issuing_country, force);
    setIfAllowed(
      passport,
      "issuanceCity",
      profile.passport_place_of_issue || profile.passport_issuance_city,
      force,
    );
    setIfAllowed(passport, "issueDate", profile.passport_issue_date, force);
    setIfAllowed(passport, "expiryDate", profile.passport_expiry_date, force);
    next.passport = passport;
  }

  if (isRecord(next.contact)) {
    const contact = { ...next.contact };
    setIfAllowed(contact, "email", profile.email, force);
    setIfAllowed(contact, "phone", profile.phone, force);
    setIfAllowed(contact, "street1", profile.address_en ?? profile.address, force);
    next.contact = contact;
  }

  if (isRecord(next.work)) {
    const work = { ...next.work };
    setIfAllowed(work, "primaryOccupation", profile.occupation_en ?? profile.occupation, force);
    next.work = work;
  }

  return next as TForm;
}
