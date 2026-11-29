-- Access UK's parentOneDetails / parentTwoDetails pages require
-- parent.hadAlwaysSameNationality ("confirm if they ever had another
-- nationality") and, when the answer is No, the parent's nationality at the
-- time of the applicant's birth (parent_nationalityAtApplicantsBirthRef).
-- The Standard Visitor form never asked either, so every live run stopped on
-- the mother's page. Publish the two questions for each parent without
-- changing any applicant answers.
--
-- Step 4 parent rows become: father 10-15, mother 16-21. The guarded shift
-- only runs before the new rows exist, so the file is safe to rerun.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.visa_form_fields
    WHERE visa_type = 'UK_STANDARD_VISITOR'
      AND field_name = 'father_had_always_same_nationality'
  ) THEN
    UPDATE public.visa_form_fields
    SET display_order = display_order + 2,
        updated_at = NOW()
    WHERE visa_type = 'UK_STANDARD_VISITOR'
      AND step_number = 4
      AND field_name IN (
        'mother_given_names',
        'mother_surname',
        'mother_date_of_birth',
        'mother_nationality'
      );
  END IF;
END $$;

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
    'father_had_always_same_nationality',
    'Has your father always had the same nationality?',
    'radio',
    TRUE,
    4,
    'Your Family',
    14,
    NULL,
    '{"label_zh":"父亲是否一直是同一国籍？","label_en":"Has your father always had the same nationality?","official_label_en":"Has your father always had the same nationality?","block_group":"parents","official_page":"parentTwoDetails"}'::JSONB,
    '[{"value":"yes","text":"Yes","label_zh":"是","label_en":"Yes","official_label":"Yes"},{"value":"no","text":"No","label_zh":"否","label_en":"No","official_label":"No"}]'::JSONB,
    NULL
  ),
  (
    'UK_STANDARD_VISITOR',
    'father_nationality_at_birth',
    'Father''s nationality at the time of your birth',
    'country',
    TRUE,
    4,
    'Your Family',
    15,
    NULL,
    '{"source":"ISO3166-1","label_zh":"您出生时父亲的国籍","label_en":"Father''s nationality at the time of your birth","official_label_en":"Father''s nationality at the time of your birth","block_group":"parents","official_page":"parentTwoDetails"}'::JSONB,
    NULL,
    '{"showIf":"father_had_always_same_nationality === no"}'::JSONB
  ),
  (
    'UK_STANDARD_VISITOR',
    'mother_had_always_same_nationality',
    'Has your mother always had the same nationality?',
    'radio',
    TRUE,
    4,
    'Your Family',
    20,
    NULL,
    '{"label_zh":"母亲是否一直是同一国籍？","label_en":"Has your mother always had the same nationality?","official_label_en":"Has your mother always had the same nationality?","block_group":"parents","official_page":"parentOneDetails"}'::JSONB,
    '[{"value":"yes","text":"Yes","label_zh":"是","label_en":"Yes","official_label":"Yes"},{"value":"no","text":"No","label_zh":"否","label_en":"No","official_label":"No"}]'::JSONB,
    NULL
  ),
  (
    'UK_STANDARD_VISITOR',
    'mother_nationality_at_birth',
    'Mother''s nationality at the time of your birth',
    'country',
    TRUE,
    4,
    'Your Family',
    21,
    NULL,
    '{"source":"ISO3166-1","label_zh":"您出生时母亲的国籍","label_en":"Mother''s nationality at the time of your birth","official_label_en":"Mother''s nationality at the time of your birth","block_group":"parents","official_page":"parentOneDetails"}'::JSONB,
    NULL,
    '{"showIf":"mother_had_always_same_nationality === no"}'::JSONB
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
