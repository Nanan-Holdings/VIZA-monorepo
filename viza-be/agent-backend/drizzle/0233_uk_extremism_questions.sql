-- Access UK's standardExtremistActivities page requires
-- extremistOrganisationsInvolvement and extremistViewsExpressed, which the
-- Standard Visitor form never asked; live run 2b5f03a1 stopped there. The
-- questions and details labels below are the page's own wording, recorded by
-- that run. Publish them in step 12 at the unused display orders 32-35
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
    'extremist_org_member',
    'Have you ever been a member of, or given support to, an organisation which is or has been concerned with extremism?',
    'radio',
    TRUE,
    12,
    'Additional Information',
    32,
    NULL,
    '{"label_zh":"您是否曾是涉及极端主义的组织的成员，或曾向此类组织提供支持？","label_en":"Have you ever been a member of, or given support to, an organisation which is or has been concerned with extremism?","official_label_en":"Have you ever been a member of, or given support to, an organisation which is or has been concerned with extremism?","official_page":"standardExtremistActivities"}'::JSONB,
    '[{"value":"yes","text":"Yes","label_zh":"是","label_en":"Yes","official_label":"Yes"},{"value":"no","text":"No","label_zh":"否","label_en":"No","official_label":"No"}]'::JSONB,
    NULL
  ),
  (
    'UK_STANDARD_VISITOR',
    'extremist_org_details',
    'Give more information about the extremist organisation(s)',
    'textarea',
    TRUE,
    12,
    'Additional Information',
    33,
    NULL,
    '{"maxLength":500,"label_zh":"请提供有关该极端组织的更多信息","label_en":"Give more information about the extremist organisation(s)","official_label_en":"Give more information about the extremist organisation(s)","official_page":"standardExtremistActivities"}'::JSONB,
    NULL,
    '{"showIf":"extremist_org_member === yes"}'::JSONB
  ),
  (
    'UK_STANDARD_VISITOR',
    'extremist_views',
    'Have you, by any means or medium, expressed any extremist views?',
    'radio',
    TRUE,
    12,
    'Additional Information',
    34,
    NULL,
    '{"label_zh":"您是否曾以任何方式或媒介发表过极端主义言论？","label_en":"Have you, by any means or medium, expressed any extremist views?","official_label_en":"Have you, by any means or medium, expressed any extremist views?","official_page":"standardExtremistActivities"}'::JSONB,
    '[{"value":"yes","text":"Yes","label_zh":"是","label_en":"Yes","official_label":"Yes"},{"value":"no","text":"No","label_zh":"否","label_en":"No","official_label":"No"}]'::JSONB,
    NULL
  ),
  (
    'UK_STANDARD_VISITOR',
    'extremist_views_details',
    'Give more information about your extremist views',
    'textarea',
    TRUE,
    12,
    'Additional Information',
    35,
    NULL,
    '{"maxLength":500,"label_zh":"请提供有关上述极端主义言论的更多信息","label_en":"Give more information about your extremist views","official_label_en":"Give more information about your extremist views","official_page":"standardExtremistActivities"}'::JSONB,
    NULL,
    '{"showIf":"extremist_views === yes"}'::JSONB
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
