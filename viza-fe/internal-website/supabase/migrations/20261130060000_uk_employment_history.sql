-- Access UK's standardEmploymentHistory page asks "Have you ever worked for
-- any of the following types of organisation?" with seven category
-- checkboxes (each with "Provide further information") and "I have not
-- worked in any of the jobs listed above". The Standard Visitor form never
-- asked it, so live run 77571602 stopped there. The wording and category
-- labels below are the page's own, recorded by that run. A No answer ticks
-- the "none" box; a Yes answer ticks the chosen categories and uses the one
-- details answer for each. Publish in step 12 at the unused display orders
-- 42-44 without changing any applicant answers. Idempotent.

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
    'has_relevant_employment',
    'Have you ever worked for any of the following types of organisation? Armed Forces, Government (including Public or Civil Administration), Intelligence services, Security organisations (including police and private security services), Media organisations, Judiciary',
    'radio',
    TRUE,
    12,
    'Additional Information',
    42,
    NULL,
    '{"label_zh":"您是否曾在以下类型的机构工作过？军队、政府（包括公共或民政管理机构）、情报机构、安全机构（包括警察和私人安保服务）、媒体机构、司法机构","label_en":"Have you ever worked for any of the following types of organisation? Armed Forces, Government (including Public or Civil Administration), Intelligence services, Security organisations (including police and private security services), Media organisations, Judiciary","official_label_en":"Have you ever worked for any of the following types of organisation?","official_page":"standardEmploymentHistory"}'::JSONB,
    '[{"value":"yes","text":"Yes","label_zh":"是","label_en":"Yes","official_label":"Yes"},{"value":"no","text":"No","label_zh":"否","label_en":"No","official_label":"I have not worked in any of the jobs listed above"}]'::JSONB,
    NULL
  ),
  (
    'UK_STANDARD_VISITOR',
    'employment_history_categories',
    'Which types of organisation have you worked for?',
    'multi_select',
    TRUE,
    12,
    'Additional Information',
    43,
    NULL,
    '{"label_zh":"您曾在哪些类型的机构工作过？","label_en":"Which types of organisation have you worked for?","official_label_en":"Have you ever worked for any of the following types of organisation?","official_page":"standardEmploymentHistory"}'::JSONB,
    '[{"value":"armed_forces_career","text":"Armed Forces (career)","label_zh":"军队（职业军人）","label_en":"Armed Forces (career)","official_label":"Armed Forces (career)"},{"value":"armed_forces_compulsory","text":"Armed Forces (compulsory national or military service)","label_zh":"军队（义务兵役或国民服役）","label_en":"Armed Forces (compulsory national or military service)","official_label":"Armed Forces (compulsory national or military service)"},{"value":"government","text":"Government (including Public or Civil Administration and non-military compulsory national service)","label_zh":"政府（包括公共或民政管理机构，以及非军事性的义务国民服务）","label_en":"Government (including Public or Civil Administration and non-military compulsory national service)","official_label":"Government (including Public or Civil Administration and non-military compulsory national service)"},{"value":"intelligence","text":"Intelligence services","label_zh":"情报机构","label_en":"Intelligence services","official_label":"Intelligence services"},{"value":"security","text":"Security organisations (including police and private security services)","label_zh":"安全机构（包括警察和私人安保服务）","label_en":"Security organisations (including police and private security services)","official_label":"Security organisations (including police and private security services)"},{"value":"media","text":"Media organisations","label_zh":"媒体机构","label_en":"Media organisations","official_label":"Media organisations"},{"value":"judiciary","text":"Judiciary (including work as a judge or magistrate)","label_zh":"司法机构（包括担任法官或治安法官）","label_en":"Judiciary (including work as a judge or magistrate)","official_label":"Judiciary (including work as a judge or magistrate)"}]'::JSONB,
    '{"showIf":"has_relevant_employment === yes"}'::JSONB
  ),
  (
    'UK_STANDARD_VISITOR',
    'employment_history_details',
    'Provide further information',
    'textarea',
    TRUE,
    12,
    'Additional Information',
    44,
    NULL,
    '{"maxLength":500,"label_zh":"请提供更多信息（职位、机构及时间）","label_en":"Provide further information","official_label_en":"Provide further information","official_page":"standardEmploymentHistory"}'::JSONB,
    NULL,
    '{"showIf":"has_relevant_employment === yes"}'::JSONB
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
