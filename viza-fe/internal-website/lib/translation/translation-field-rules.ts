/** Taiwan contact-address text answers are kept exactly as the applicant typed them. */
export const TW_CONTACT_ADDRESS_TEXT_FIELD =
  /^tw_contact_(?:road|building_number|village|neighborhood|lane|alley)(?:_|$)/i;

const NON_TRANSLATABLE_FIELD_PATTERNS = [
  /(?:^|_)full_name_native_alphabet(?:_|$)/i,
  /^name_chinese(?:_|$)/i,
  TW_CONTACT_ADDRESS_TEXT_FIELD,
  /(?:^|_)(passport|document|confirmation|application)_?(?:no|num|number|id|code)(?:_|$)/i,
  /(?:^|_)(date|dob|expiry|expiration|issued_at|issue_date)(?:_|$)/i,
  /(?:^|_)(email|phone|telephone|mobile|wechat|url)(?:_|$)/i,
  /(?:^|_)(postal|postcode|zip|country_code|iso|iata|icao|currency|amount|price|fee)(?:_|$)/i,
  /(?:^|_)(payment|security)_?(?:answer|reference|ref|id)?(?:_|$)/i,
  /(?:^|_)(file|filename|file_name|upload)(?:_|$)/i,
  /\b(passport|document|confirmation|application)\s*(?:no|num|number|id|code)\b/i,
  /\b(email|phone|telephone|mobile|wechat|url|date|amount|price|fee|security answer|file name)\b/i,
];

const NON_TRANSLATABLE_FIELD_TYPES = new Set([
  "checkbox",
  "country",
  "date",
  "datetime-local",
  "email",
  "file",
  "money",
  "number",
  "otp",
  "password",
  "radio",
  "select",
  "tel",
  "upload",
]);

function clean(value: string | null | undefined) {
  return value?.trim() ?? "";
}

export function isSupportedRealtimeTranslationFieldType(fieldType?: string | null) {
  const normalized = clean(fieldType).toLowerCase();
  if (!normalized) return true;
  return !NON_TRANSLATABLE_FIELD_TYPES.has(normalized);
}

export function shouldSkipTranslation(fieldId: string, text: string, fieldType?: string | null) {
  const normalizedFieldType = clean(fieldType).toLowerCase();
  if (normalizedFieldType && !isSupportedRealtimeTranslationFieldType(normalizedFieldType)) {
    return true;
  }

  const normalizedFieldId = clean(fieldId);
  if (normalizedFieldId && NON_TRANSLATABLE_FIELD_PATTERNS.some((pattern) => pattern.test(normalizedFieldId))) {
    return true;
  }

  const normalizedText = clean(text);
  if (!normalizedText) return true;

  if (/^[\d\s+().,/:#-]+$/.test(normalizedText)) return true;
  if (/^[A-Z]{2,3}$/.test(normalizedText)) return true;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedText)) return true;
  if (/^\+?[\d\s().-]{6,}$/.test(normalizedText)) return true;

  return false;
}
