-- Show the DS-160 hints added in 0237 ("Portal 修改建议" 美国 1 and 美国 2).
--
-- 0237 gave us_contact_surname (tourists can use their hotel as the U.S.
-- contact) and visa_number (what 不知道 does, and why the other previous-visa
-- questions still need answers) helper_zh/helper_en, but a field only renders
-- its helper when validation_rules.helper_priority is "critical"
-- (getCriticalInlineHelperText in components/dynamic-form-field.tsx), so
-- neither hint appeared. No answers change. Idempotent.

UPDATE public.visa_form_fields
SET validation_rules = COALESCE(validation_rules, '{}'::JSONB) || '{"helper_priority":"critical"}'::JSONB,
    updated_at = NOW()
WHERE visa_type = 'DS160'
  AND field_name IN ('us_contact_surname', 'visa_number')
  AND validation_rules ? 'helper_zh';
