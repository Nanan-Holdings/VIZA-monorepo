-- Access UK's standardTerroristActivities page requires terroristViewsExpressed,
-- which the Standard Visitor form never asked; live run 975bc843 stopped there
-- ("you must select if you have expressed terrorist views"). The question and
-- the details label below are the page's own wording, recorded by that run.
-- Publish them in step 12 at the unused display orders 30-31 without changing
-- any applicant answers. Idempotent.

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
    'terrorist_views',
    'Have you, by any means or medium, expressed views that justify or glorify terrorist violence or that may encourage others to commit terrorist or other serious criminal acts?',
    'radio',
    TRUE,
    12,
    'Additional Information',
    30,
    NULL,
    '{"label_zh":"您是否曾以任何方式或媒介，发表为恐怖暴力辩护或美化恐怖暴力、或可能鼓励他人实施恐怖行为或其他严重犯罪行为的言论？","label_en":"Have you, by any means or medium, expressed views that justify or glorify terrorist violence or that may encourage others to commit terrorist or other serious criminal acts?","official_label_en":"Have you, by any means or medium, expressed views that justify or glorify terrorist violence or that may encourage others to commit terrorist or other serious criminal acts?","official_page":"standardTerroristActivities"}'::JSONB,
    '[{"value":"yes","text":"Yes","label_zh":"是","label_en":"Yes","official_label":"Yes"},{"value":"no","text":"No","label_zh":"否","label_en":"No","official_label":"No"}]'::JSONB,
    NULL
  ),
  (
    'UK_STANDARD_VISITOR',
    'terrorist_views_details',
    'Give more information about your terrorist views',
    'textarea',
    TRUE,
    12,
    'Additional Information',
    31,
    NULL,
    '{"maxLength":500,"label_zh":"请提供有关上述言论的更多信息","label_en":"Give more information about your terrorist views","official_label_en":"Give more information about your terrorist views","official_page":"standardTerroristActivities"}'::JSONB,
    NULL,
    '{"showIf":"terrorist_views === yes"}'::JSONB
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
