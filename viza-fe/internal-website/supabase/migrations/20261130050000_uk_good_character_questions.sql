-- Access UK's standardPersonOfGoodCharacter page requires personOfGoodCharacter
-- (non-UK government activity) and anyOtherInfo, which the Standard Visitor
-- form never asked; live run b0684f2c stopped there. otherActivities is the
-- existing bad_character question. The questions and details labels below
-- are the page's own wording, recorded by that run. Publish them in step 12
-- at the unused display orders 38-41 without changing any applicant answers.
-- Idempotent.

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
    'non_uk_government_activities',
    'Have you, as a part of your employment or otherwise, undertaken paid or unpaid activity on behalf of a non-UK government which you know to be dangerous to the interests or national security of the UK or its allies?',
    'radio',
    TRUE,
    12,
    'Additional Information',
    38,
    NULL,
    '{"label_zh":"您是否曾因工作或其他原因，代表非英国政府从事您明知危害英国或其盟国利益或国家安全的有偿或无偿活动？","label_en":"Have you, as a part of your employment or otherwise, undertaken paid or unpaid activity on behalf of a non-UK government which you know to be dangerous to the interests or national security of the UK or its allies?","official_label_en":"Have you, as a part of your employment or otherwise, undertaken paid or unpaid activity on behalf of a non-UK government which you know to be dangerous to the interests or national security of the UK or its allies?","official_page":"standardPersonOfGoodCharacter"}'::JSONB,
    '[{"value":"yes","text":"Yes","label_zh":"是","label_en":"Yes","official_label":"Yes"},{"value":"no","text":"No","label_zh":"否","label_en":"No","official_label":"No"}]'::JSONB,
    NULL
  ),
  (
    'UK_STANDARD_VISITOR',
    'non_uk_government_activities_details',
    'Give further details',
    'textarea',
    TRUE,
    12,
    'Additional Information',
    39,
    NULL,
    '{"maxLength":500,"label_zh":"请提供更多详情","label_en":"Give further details","official_label_en":"Give further details","official_page":"standardPersonOfGoodCharacter"}'::JSONB,
    NULL,
    '{"showIf":"non_uk_government_activities === yes"}'::JSONB
  ),
  (
    'UK_STANDARD_VISITOR',
    'other_character_information',
    'Is there any other information about your character or behaviour which you would like to make us aware of?',
    'radio',
    TRUE,
    12,
    'Additional Information',
    40,
    NULL,
    '{"label_zh":"关于您的品行或行为，是否还有其他需要告知我们的信息？","label_en":"Is there any other information about your character or behaviour which you would like to make us aware of?","official_label_en":"Is there any other information about your character or behaviour which you would like to make us aware of?","official_page":"standardPersonOfGoodCharacter"}'::JSONB,
    '[{"value":"yes","text":"Yes","label_zh":"是","label_en":"Yes","official_label":"Yes"},{"value":"no","text":"No","label_zh":"否","label_en":"No","official_label":"No"}]'::JSONB,
    NULL
  ),
  (
    'UK_STANDARD_VISITOR',
    'other_character_information_details',
    'Give further details',
    'textarea',
    TRUE,
    12,
    'Additional Information',
    41,
    NULL,
    '{"maxLength":500,"label_zh":"请提供更多详情","label_en":"Give further details","official_label_en":"Give further details","official_page":"standardPersonOfGoodCharacter"}'::JSONB,
    NULL,
    '{"showIf":"other_character_information === yes"}'::JSONB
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
