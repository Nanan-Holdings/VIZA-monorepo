-- Say "护照签发地" instead of "护照签发国家" in the Chinese passport labels.
--
-- Hong Kong, Macao and Taiwan passports are issued by places that are not
-- countries, so "护照签发国家" next to 香港 reads wrong. Only label_zh changes;
-- field names, options and the English labels stay. Idempotent.

BEGIN;

UPDATE public.visa_form_fields
SET
  validation_rules = jsonb_set(validation_rules, '{label_zh}', to_jsonb('护照签发地'::text)),
  updated_at = NOW()
WHERE visa_type IN ('PH_ETRAVEL_ARRIVAL_CARD', 'PH_ETRAVEL_DEPARTURE_CARD')
  AND field_name = 'passport_issuing_authority'
  AND validation_rules->>'label_zh' IN ('护照签发国家', '护照签发机关 / 国家');

UPDATE public.visa_form_fields
SET
  validation_rules = jsonb_set(validation_rules, '{label_zh}', to_jsonb('护照签发地'::text)),
  updated_at = NOW()
WHERE visa_type IN ('JP_VISIT_JAPAN_WEB', 'KE_ETA')
  AND field_name = 'passport_issuing_country'
  AND validation_rules->>'label_zh' = '护照签发国家';

COMMIT;
