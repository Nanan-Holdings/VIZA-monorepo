-- Reviewer feedback ("Portal 修改建议") on the US, France and UK forms. Idempotent.
--
-- US DS-160:
-- 1. The interview location list offered all 217 CEAC posts, but submission
--    only accepts the five mainland posts (retry-submission
--    validateDs160ConsularPost), so e.g. Hong Kong was accepted by the form and
--    refused at submit. Keep only Beijing, Shanghai, Guangzhou, Shenyang and
--    Wuhan; existing answers are unchanged.
-- 2. Tourists asked how to answer the required U.S. point of contact. CEAC
--    accepts the hotel as the organisation with an unknown contact name, so
--    say so on the first field of the block.
-- 3. A separate "Do Not Know" checkbox (visa_number_unknown) sat next to the
--    visa number; ticking it still left the visa number required. The visa
--    number's own checkbox (shown as 不知道) already sets CEAC's "Do Not Know",
--    so the separate question is removed (no saved answers use it) and the
--    visa number explains that the other previous-visa questions still need
--    answers.
--
-- France: country labels say 国家/地区 (country or region), so Hong Kong, Macao
-- and Taiwan are not presented as countries. 国籍 (nationality) is unchanged.

UPDATE public.visa_form_fields
SET options = (
      SELECT jsonb_agg(option ORDER BY ordinality)
      FROM jsonb_array_elements(options) WITH ORDINALITY AS posts(option, ordinality)
      WHERE option->>'value' IN ('BEJ', 'GUZ', 'SHG', 'SNY', 'WUH')
    ),
    updated_at = NOW()
WHERE visa_type = 'DS160'
  AND field_name = 'consular_post'
  AND jsonb_array_length(options) > 5;

UPDATE public.visa_form_fields
SET validation_rules = COALESCE(validation_rules, '{}'::JSONB) || jsonb_build_object(
      'helper_zh', '旅游没有美国联系人时：姓名勾选“不知道”，机构名称填写你预订的酒店名称，关系选择“其他”，地址、电话和邮箱填写酒店的。',
      'helper_en', 'Tourists with no U.S. contact: tick "Do not know" for the name, enter your hotel as the organization, choose "Other" as the relationship, and give the hotel''s address, phone and email.'
    ),
    updated_at = NOW()
WHERE visa_type = 'DS160'
  AND field_name = 'us_contact_surname';

UPDATE public.visa_form_fields
SET validation_rules = COALESCE(validation_rules, '{}'::JSONB) || jsonb_build_object(
      'helper_zh', '不记得签证号码时，勾选右边的“不知道”。上一张签证的签发日期和下面的问题仍然需要回答，可以查看旧护照上的美国签证页。',
      'helper_en', 'If you do not know the visa number, tick "Do not know". The issue date of your last visa and the questions below still need answers; check the U.S. visa page in your old passport.'
    ),
    updated_at = NOW()
WHERE visa_type = 'DS160'
  AND field_name = 'visa_number';

DELETE FROM public.visa_form_fields
WHERE visa_type = 'DS160'
  AND field_name = 'visa_number_unknown';

UPDATE public.visa_form_fields AS f
SET validation_rules = COALESCE(f.validation_rules, '{}'::JSONB) || jsonb_build_object('label_zh', v.zh),
    updated_at = NOW()
FROM (VALUES
  ('country_of_birth', '出生国家/地区'),
  ('employer_country', '工作单位所在国家/地区'),
  ('home_address_country', '现居国家/地区'),
  ('parental_authority_address_country', '父母或法定监护人所在国家/地区'),
  ('school_country', '学校所在国家/地区'),
  ('travel_document_issuing_country', '签发国家/地区'),
  ('transit_destination_country', '最终目的地国家/地区（申根区以外）'),
  ('residence_country_different', '您是否居住在现国籍以外的国家或地区？'),
  ('has_entry_permit_final_destination', '您是否持有最终目的地国家/地区的入境许可（如适用）？'),
  ('transit_destination_visa_held', '您是否持有最终目的地国家/地区的入境签证（如需）？'),
  ('ever_refused_schengen_visa_details', '请说明拒签情况（时间、国家/地区、原因）')
) AS v(field_name, zh)
WHERE f.visa_type = 'EU_SCHENGEN_C_SHORT_STAY'
  AND f.field_name = v.field_name;
