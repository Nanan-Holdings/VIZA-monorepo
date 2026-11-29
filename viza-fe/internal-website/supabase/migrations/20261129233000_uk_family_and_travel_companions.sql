-- Access UK's familyInUk, travellingWithOtherPeople and
-- travellingWithOtherPeopleDetails pages require answers the Standard Visitor
-- form never asked: family who live in the UK, travelling as part of an
-- organised group (and its name), and travelling with someone who is not a
-- partner or spouse (and their details). Live run 40441c2e stopped on
-- familyInUk. Publish the questions in step 7 at the unused display orders
-- 20-28 without changing any applicant answers. Idempotent.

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
    'has_family_in_uk',
    'Do you have any family who live in the UK?',
    'radio',
    TRUE,
    7,
    'Your Trip to the UK',
    20,
    NULL,
    '{"label_zh":"您是否有家人居住在英国？","label_en":"Do you have any family who live in the UK?","official_label_en":"Family who live in the UK","official_page":"familyInUk"}'::JSONB,
    '[{"value":"yes","text":"Yes","label_zh":"是","label_en":"Yes","official_label":"Yes"},{"value":"no","text":"No","label_zh":"否","label_en":"No","official_label":"No"}]'::JSONB,
    NULL
  ),
  (
    'UK_STANDARD_VISITOR',
    'travelling_in_organised_group',
    'Are you travelling as part of an organised group?',
    'radio',
    TRUE,
    7,
    'Your Trip to the UK',
    21,
    NULL,
    '{"label_zh":"您是否随旅行团或组织团体出行？","label_en":"Are you travelling as part of an organised group?","official_label_en":"Travelling as part of an organised group","official_page":"travellingWithOtherPeople"}'::JSONB,
    '[{"value":"yes","text":"Yes","label_zh":"是","label_en":"Yes","official_label":"Yes"},{"value":"no","text":"No","label_zh":"否","label_en":"No","official_label":"No"}]'::JSONB,
    NULL
  ),
  (
    'UK_STANDARD_VISITOR',
    'organised_group_name',
    'Company or group name',
    'text',
    TRUE,
    7,
    'Your Trip to the UK',
    22,
    NULL,
    '{"maxLength":100,"label_zh":"公司或团体名称","label_en":"Company or group name","official_label_en":"Company or group name","official_page":"travellingWithOtherPeople"}'::JSONB,
    NULL,
    '{"showIf":"travelling_in_organised_group === yes"}'::JSONB
  ),
  (
    'UK_STANDARD_VISITOR',
    'travelling_with_non_partner',
    'Are you travelling with anyone who is not your partner or spouse?',
    'radio',
    TRUE,
    7,
    'Your Trip to the UK',
    23,
    NULL,
    '{"label_zh":"您是否与配偶或伴侣以外的人同行？","label_en":"Are you travelling with anyone who is not your partner or spouse?","official_label_en":"Travelling with another person","official_page":"travellingWithOtherPeopleDetails"}'::JSONB,
    '[{"value":"yes","text":"Yes","label_zh":"是","label_en":"Yes","official_label":"Yes"},{"value":"no","text":"No","label_zh":"否","label_en":"No","official_label":"No"}]'::JSONB,
    NULL
  ),
  (
    'UK_STANDARD_VISITOR',
    'companion_given_names',
    'Companion''s given names',
    'text',
    TRUE,
    7,
    'Your Trip to the UK',
    24,
    NULL,
    '{"maxLength":50,"label_zh":"同行人的名字","label_en":"Companion''s given names","official_label_en":"Given names","official_page":"travellingWithOtherPeopleDetails"}'::JSONB,
    NULL,
    '{"showIf":"travelling_with_non_partner === yes"}'::JSONB
  ),
  (
    'UK_STANDARD_VISITOR',
    'companion_surname',
    'Companion''s family name',
    'text',
    TRUE,
    7,
    'Your Trip to the UK',
    25,
    NULL,
    '{"maxLength":50,"label_zh":"同行人的姓氏","label_en":"Companion''s family name","official_label_en":"Family name","official_page":"travellingWithOtherPeopleDetails"}'::JSONB,
    NULL,
    '{"showIf":"travelling_with_non_partner === yes"}'::JSONB
  ),
  (
    'UK_STANDARD_VISITOR',
    'companion_nationality',
    'Companion''s country of nationality',
    'country',
    TRUE,
    7,
    'Your Trip to the UK',
    26,
    NULL,
    '{"source":"ISO3166-1","label_zh":"同行人的国籍","label_en":"Companion''s country of nationality","official_label_en":"Country of nationality","official_page":"travellingWithOtherPeopleDetails"}'::JSONB,
    NULL,
    '{"showIf":"travelling_with_non_partner === yes"}'::JSONB
  ),
  (
    'UK_STANDARD_VISITOR',
    'companion_relationship',
    'Relationship to you',
    'select',
    TRUE,
    7,
    'Your Trip to the UK',
    27,
    NULL,
    '{"label_zh":"与您的关系","label_en":"Relationship to you","official_label_en":"Relationship to you","official_page":"travellingWithOtherPeopleDetails"}'::JSONB,
    '[{"value":"parent","text":"Parent","label_zh":"父母","label_en":"Parent","official_label":"Parent"},{"value":"fiance","text":"Fiance or Fiancee","label_zh":"未婚夫/妻","label_en":"Fiance or Fiancee","official_label":"Fiance or Fiancee"},{"value":"child","text":"Son or Daughter","label_zh":"子女","label_en":"Son or Daughter","official_label":"Son or Daughter"},{"value":"friend","text":"Friend","label_zh":"朋友","label_en":"Friend","official_label":"Friend"},{"value":"colleague","text":"Work colleague","label_zh":"同事","label_en":"Work colleague","official_label":"Work colleague"},{"value":"employer","text":"Employer","label_zh":"雇主","label_en":"Employer","official_label":"Employer"},{"value":"other","text":"Other","label_zh":"其他","label_en":"Other","official_label":"Other"}]'::JSONB,
    '{"showIf":"travelling_with_non_partner === yes"}'::JSONB
  ),
  (
    'UK_STANDARD_VISITOR',
    'companion_relationship_other',
    'Enter their relationship to you',
    'textarea',
    TRUE,
    7,
    'Your Trip to the UK',
    28,
    NULL,
    '{"maxLength":500,"label_zh":"请说明与您的关系","label_en":"Enter their relationship to you","official_label_en":"Enter their relationship to you","official_page":"travellingWithOtherPeopleDetails"}'::JSONB,
    NULL,
    '{"showIf":"companion_relationship === other"}'::JSONB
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
