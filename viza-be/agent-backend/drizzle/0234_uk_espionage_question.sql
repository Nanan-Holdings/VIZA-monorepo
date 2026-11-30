-- Access UK's standardEspionage page ("Espionage or sabotage") requires
-- espionageInvolvement; the Standard Visitor runner had no binding for the
-- page and the form never asked it, so live run ce46b3db stopped there. The
-- question and the details label below are the page's own wording, recorded
-- by that run. Publish them in step 12 at the unused display orders 36-37
-- without changing any applicant answers. Idempotent.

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
    'espionage_involvement',
    'Have you ever been involved in, suspected or convicted of sabotage or espionage?',
    'radio',
    TRUE,
    12,
    'Additional Information',
    36,
    NULL,
    '{"label_zh":"您是否曾参与、涉嫌或被判犯有破坏或间谍活动？","label_en":"Have you ever been involved in, suspected or convicted of sabotage or espionage?","official_label_en":"Have you ever been involved in, suspected or convicted of sabotage or espionage?","official_page":"standardEspionage"}'::JSONB,
    '[{"value":"yes","text":"Yes","label_zh":"是","label_en":"Yes","official_label":"Yes"},{"value":"no","text":"No","label_zh":"否","label_en":"No","official_label":"No"}]'::JSONB,
    NULL
  ),
  (
    'UK_STANDARD_VISITOR',
    'espionage_details',
    'Give more information about your involvement',
    'textarea',
    TRUE,
    12,
    'Additional Information',
    37,
    NULL,
    '{"maxLength":500,"label_zh":"请提供有关您参与情况的更多信息","label_en":"Give more information about your involvement","official_label_en":"Give more information about your involvement","official_page":"standardEspionage"}'::JSONB,
    NULL,
    '{"showIf":"espionage_involvement === yes"}'::JSONB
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
