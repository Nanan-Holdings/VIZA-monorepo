-- Access UK's timesTravelledToOtherCountries page requires the bandRef radio
-- ("Travel to Australia, Canada, New Zealand, USA, Switzerland or the
-- European Economic Area": Zero / Once / 2 to 5 times / 6 or more times).
-- The Standard Visitor form never asked it, so live run f462cad5 stopped
-- there. The question and options below are the page's own wording, recorded
-- by that run. Publish it in step 6 at the unused display order 30 without
-- changing any applicant answers. Idempotent.

INSERT INTO public.visa_form_fields (
  visa_type,
  field_name,
  label,
  field_type,
  required,
  step_number,
  step_name,
  display_order,
  placeholder,
  validation_rules,
  options,
  conditional_logic
)
VALUES
  (
    'UK_STANDARD_VISITOR',
    'times_other_country',
    'Travel to Australia, Canada, New Zealand, USA, Switzerland or the European Economic Area',
    'radio',
    TRUE,
    6,
    'Your Travel History',
    30,
    NULL,
    '{"label_zh":"前往澳大利亚、加拿大、新西兰、美国、瑞士或欧洲经济区的次数","label_en":"Travel to Australia, Canada, New Zealand, USA, Switzerland or the European Economic Area","official_label_en":"Travel to Australia, Canada, New Zealand, USA, Switzerland or the European Economic Area","official_page":"timesTravelledToOtherCountries"}'::JSONB,
    '[{"value":"zero","text":"Zero","label_zh":"0 次","label_en":"Zero","official_label":"Zero"},{"value":"once","text":"Once","label_zh":"1 次","label_en":"Once","official_label":"Once"},{"value":"2_to_5","text":"2 to 5 times","label_zh":"2 至 5 次","label_en":"2 to 5 times","official_label":"2 to 5 times"},{"value":"6_or_more","text":"6 or more times","label_zh":"6 次或以上","label_en":"6 or more times","official_label":"6 or more times"}]'::JSONB,
    NULL
  )
ON CONFLICT (visa_type, field_name) DO UPDATE
SET
  label = EXCLUDED.label,
  field_type = EXCLUDED.field_type,
  required = EXCLUDED.required,
  step_number = EXCLUDED.step_number,
  step_name = EXCLUDED.step_name,
  display_order = EXCLUDED.display_order,
  placeholder = EXCLUDED.placeholder,
  validation_rules = EXCLUDED.validation_rules,
  options = EXCLUDED.options,
  conditional_logic = EXCLUDED.conditional_logic,
  updated_at = NOW();
