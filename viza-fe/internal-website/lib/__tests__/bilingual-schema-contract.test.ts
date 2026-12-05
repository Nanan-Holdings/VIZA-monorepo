import { describe, expect, it } from "vitest";
import {
  isEnglishOnlyText,
  isVagueChineseLabel,
  normalizeBilingualFormField,
  resolveLocalizedFieldLabel,
  resolveLocalizedOptions,
  resolveOptionDisplayLabel,
  usesBilingualAnswerPair,
} from "../bilingual-schema-contract";
import { DS160_US_REGION_ZH_BY_CODE, translateUsRegionName } from "../ds160-translations";
import { evaluateShowIf } from "../form-utils";
import { shouldSkipTranslation } from "../translation/translation-field-rules";
import { TW_CITY_OPTIONS, TW_DISTRICTS_BY_CITY, TW_DISTRICT_COUNT } from "../taiwan-administrative-units";
import type { VisaFormFieldRow } from "../../types/visa-form-fields";

function field(overrides: Partial<VisaFormFieldRow>): VisaFormFieldRow {
  return {
    id: "test-field",
    visaType: "EU_SCHENGEN_C_SHORT_STAY",
    fieldName: "test_field",
    label: "Test field",
    fieldType: "text",
    required: true,
    stepNumber: 1,
    stepName: "Declaration",
    displayOrder: 1,
    placeholder: null,
    validationRules: null,
    options: null,
    conditionalLogic: null,
    ...overrides,
  };
}

describe("bilingual schema contract", () => {
  it("localizes the UK additional-email branch without changing its answer keys", () => {
    const hasAlternativeEmail = normalizeBilingualFormField(field({
      visaType: "UK_STANDARD_VISITOR",
      fieldName: "has_alternative_email",
      fieldType: "radio",
      label: "Do you have any other email addresses?",
      options: [{ value: "yes", text: "Yes" }, { value: "no", text: "No" }],
    }));
    const alternativeEmail = normalizeBilingualFormField(field({
      visaType: "UK_STANDARD_VISITOR",
      fieldName: "alternative_email_address",
      label: "Alternative email address",
      validationRules: { pattern: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$" },
      conditionalLogic: { showIf: "has_alternative_email === yes" },
    }));

    expect(resolveLocalizedFieldLabel(hasAlternativeEmail, "zh")).toBe("您是否有其他电子邮箱地址？");
    expect(resolveLocalizedFieldLabel(alternativeEmail, "zh")).toBe("其他电子邮箱地址");
    expect(alternativeEmail.conditionalLogic).toEqual({ showIf: "has_alternative_email === yes" });
    expect(hasAlternativeEmail.options?.map((option) => (
      typeof option === "string" ? option : option.value
    ))).toEqual(["yes", "no"]);
  });

  it("keeps DS-160 national identity numbers literal in every language", () => {
    expect(usesBilingualAnswerPair(field({
      fieldName: "national_id_number", visaType: "DS160",
      validationRules: { maxLength: 20 },
    }))).toBe(false);
    expect(usesBilingualAnswerPair(field({ fieldName: "surname", visaType: "DS160" }))).toBe(true);
  });
  it("uses DS-160 field context for ambiguous option values and stale translations", () => {
    for (const [fieldName, value, text, staleLabel, expected] of [
      ["passport_document_type", "official", "OFFICIAL", "公务人员", "公务护照"],
      ["primary_occupation", "medical", "MEDICAL/HEALTH", "医疗原因", "医疗卫生"],
    ]) {
      const normalized = normalizeBilingualFormField(field({
        visaType: "DS160", fieldName, fieldType: "select",
        options: [{ value, text, label_zh: staleLabel }],
      }));
      expect(normalized.options?.[0]).toMatchObject({ value, text, label_zh: expected });
    }
    const journey = normalizeBilingualFormField(field({
      fieldName: "purpose_of_journey", fieldType: "select",
      options: [{ value: "medical", text: "Medical reasons" }],
    }));
    expect(journey.options?.[0]).toMatchObject({ value: "medical", label_zh: "医疗原因" });
  });

  it("keeps the official native-alphabet name in its original script", () => {
    expect(usesBilingualAnswerPair(field({ fieldName: "full_name_native_alphabet", visaType: "DS160" }))).toBe(false);
    expect(shouldSkipTranslation("full_name_native_alphabet", "张三", "text")).toBe(true);
    expect(usesBilingualAnswerPair(field({ fieldName: "surname", visaType: "DS160" }))).toBe(true);
    expect(shouldSkipTranslation("surname", "张", "text")).toBe(false);
  });

  it("keeps the Taiwan Chinese name in Chinese characters", () => {
    expect(usesBilingualAnswerPair(field({ fieldName: "name_chinese", visaType: "TW_ENTRY_PERMIT" }))).toBe(false);
    expect(shouldSkipTranslation("name_chinese", "王小明", "text")).toBe(true);
    expect(usesBilingualAnswerPair(field({ fieldName: "name_english", visaType: "TW_ENTRY_PERMIT" }))).toBe(true);
  });
  it("keeps Taiwan contact-address text exactly as typed", () => {
    for (const fieldName of [
      "tw_contact_road",
      "tw_contact_building_number",
      "tw_contact_village",
      "tw_contact_neighborhood",
      "tw_contact_lane",
      "tw_contact_alley",
    ]) {
      expect(usesBilingualAnswerPair(field({ fieldName, visaType: "TW_ENTRY_PERMIT" }))).toBe(false);
    }
    expect(shouldSkipTranslation("tw_contact_road", "忠孝東路一段", "text")).toBe(true);
    expect(shouldSkipTranslation("tw_contact_road_zh", "忠孝東路一段", "text")).toBe(true);
    expect(shouldSkipTranslation("tw_contact_building_number", "VIZA Test Hotel", "text")).toBe(true);
    // Other address-like fields keep their bilingual behaviour.
    expect(usesBilingualAnswerPair(field({ fieldName: "overseas_address", visaType: "TW_ENTRY_PERMIT" }))).toBe(true);
  });
  it("expands long declaration fields into clear Chinese labels and helpers", () => {
    const normalized = normalizeBilingualFormField(field({
      fieldName: "declaration_fee_not_refunded_awareness",
      label: "I am aware that the visa fee is not refunded if the visa is refused.",
      fieldType: "radio",
      options: [
        { value: "yes", text: "Yes" },
        { value: "no", text: "No" },
      ],
    }));

    const labelZh = resolveLocalizedFieldLabel(normalized, "zh");
    const helperZh = normalized.validationRules?.helper_zh;

    expect(labelZh).toContain("签证申请被拒");
    expect(isVagueChineseLabel(labelZh)).toBe(false);
    expect(isEnglishOnlyText(labelZh)).toBe(false);
    expect(helperZh).toEqual(expect.stringContaining("退款规则"));
  });

  it("localizes option labels while preserving stored values", () => {
    const normalized = normalizeBilingualFormField(field({
      fieldName: "purpose_of_journey",
      label: "Purpose of journey",
      fieldType: "select",
      options: [
        { value: "tourism", text: "Tourism" },
        { value: "family_visit", text: "Family visit" },
      ],
    }));

    const zhOptions = resolveLocalizedOptions(normalized.options, "zh");
    const enOptions = resolveLocalizedOptions(normalized.options, "en");

    expect(zhOptions?.[0]).toMatchObject({ value: "tourism", text: "旅游" });
    expect(enOptions?.[0]).toMatchObject({ value: "tourism", text: "Tourism" });
    expect(resolveOptionDisplayLabel(normalized.options, "family_visit", "zh")).toBe("探亲访友");
    expect(resolveOptionDisplayLabel(normalized.options, "family_visit", "en")).toBe("Family visit");
  });

  it("localizes the complete DS-160 US region list by display label", () => {
    expect(Object.keys(DS160_US_REGION_ZH_BY_CODE)).toHaveLength(62);
    expect(translateUsRegionName("Alabama", "AL")).toBe("阿拉巴马州");
    expect(translateUsRegionName("American Samoa", "AS")).toBe("美属萨摩亚");
    expect(translateUsRegionName("Idaho", "ID")).toBe("爱达荷州");
    expect(translateUsRegionName("Northern Mariana Islands", "MP")).toBe("北马里亚纳群岛");
    expect(translateUsRegionName("Armed Forces Pacific", "AP")).toBe("驻太平洋武装部队");
    expect(translateUsRegionName("Unknown region", "ZZ")).toBe("Unknown region");
  });

  it("keeps DS-160 Chinese options Chinese-only while preserving official values", () => {
    const normalized = normalizeBilingualFormField(field({
      visaType: "DS160",
      fieldName: "trip_payer_type",
      label: "Person/Entity Paying for Your Trip",
      fieldType: "select",
      options: [
        { value: "self", text: "SELF" },
        { value: "other_person", text: "OTHER PERSON", label_zh: "其他人 (OTHER PERSON)" },
        { value: "present_employer", text: "PRESENT EMPLOYER" },
      ],
    }));

    const zhOptions = resolveLocalizedOptions(normalized.options, "zh");
    const enOptions = resolveLocalizedOptions(normalized.options, "en");

    expect(zhOptions?.map((option) => typeof option === "string" ? option : option.text)).toEqual([
      "本人承担",
      "其他人",
      "现雇主",
    ]);
    expect(enOptions?.map((option) => typeof option === "string" ? option : option.text)).toEqual([
      "SELF",
      "OTHER PERSON",
      "PRESENT EMPLOYER",
    ]);
    expect(normalized.options).toEqual([
      expect.objectContaining({ value: "self", text: "SELF", label_zh: "本人承担", official_label: "SELF" }),
      expect.objectContaining({ value: "other_person", text: "OTHER PERSON", label_zh: "其他人", official_label: "OTHER PERSON" }),
      expect.objectContaining({ value: "present_employer", text: "PRESENT EMPLOYER", label_zh: "现雇主", official_label: "PRESENT EMPLOYER" }),
    ]);
    expect(zhOptions?.every((option) => typeof option === "string" || !/[A-Za-z]\s*[()（）]/.test(option.text ?? ""))).toBe(true);
  });

  it("uses the DS-160 marital meaning for SINGLE without changing entry meanings", () => {
    const marital = normalizeBilingualFormField(field({
      visaType: "DS160",
      fieldName: "marital_status",
      label: "Marital Status",
      fieldType: "select",
      options: [{ value: "SINGLE", text: "SINGLE", label_zh: "单次" }, { value: "MARRIED", text: "MARRIED" }],
    }));
    const entries = normalizeBilingualFormField(field({
      fieldName: "number_of_entries",
      label: "Number of entries",
      fieldType: "select",
      options: [{ value: "single", text: "Single" }, { value: "multiple", text: "Multiple" }],
    }));

    expect(resolveOptionDisplayLabel(marital.options, "SINGLE", "zh")).toBe("未婚");
    expect(resolveOptionDisplayLabel(marital.options, "SINGLE", "zh")).not.toContain("单次");
    expect(resolveOptionDisplayLabel(marital.options, "SINGLE", "zh")).not.toMatch(/[A-Za-z()（）]/);
    expect(resolveOptionDisplayLabel(entries.options, "single", "zh")).toBe("单次");
    expect(resolveOptionDisplayLabel(normalizeBilingualFormField(marital).options, "SINGLE", "zh")).toBe("未婚");
  });

  it("keeps the exact DS-160 human-trafficking translations ahead of generic offense wording", () => {
    const questions = [
      [
        "Have you ever committed or conspired to commit a human trafficking offense in the United States or outside the United States?",
        "您是否曾在美国境内或境外实施或密谋实施人口贩运罪行？",
      ],
      [
        "Have you ever knowingly aided, abetted, assisted or colluded with an individual who has committed, or conspired to commit a severe human trafficking offense in the United States or outside the United States?",
        "您是否曾故意帮助、教唆、协助或与在美国境内或境外实施或密谋实施严重人口贩运罪行的个人合谋？",
      ],
      [
        "Are you the spouse, son, or daughter of an individual who has committed or conspired to commit a human trafficking offense in the United States or outside the United States and have you within the last five years, knowingly benefited from the trafficking activities?",
        "您是否是在美国境内或境外实施或密谋实施人口贩运罪行的个人的配偶、儿子或女儿，并且在过去五年内是否故意从贩运活动中获益？",
      ],
    ] as const;

    for (const [label, expected] of questions) {
      const normalized = normalizeBilingualFormField(field({
        visaType: "DS160",
        fieldName: "human_trafficking_question",
        label,
        fieldType: "radio",
        validationRules: { label_zh: "是否有需要申报的犯罪、逮捕或定罪记录？" },
      }));

      expect(resolveLocalizedFieldLabel(normalized, "zh")).toBe(expected);
      expect(resolveLocalizedFieldLabel(normalized, "zh")).not.toContain("犯罪、逮捕或定罪");
      expect(resolveLocalizedFieldLabel(normalized, "zh")).not.toMatch(/[A-Za-z]/);
      expect(resolveLocalizedFieldLabel(normalizeBilingualFormField(normalized), "zh")).toBe(expected);
    }
  });

  it("restores complete DS-160 questions instead of cached generated fragments", () => {
    const questions = [
      ["Have you ever been issued a U.S. Visa?", "您是否曾获发美国签证？"],
      ["Have you ever lost a passport or had one stolen?", "您是否曾丢失护照或护照被盗？"],
      ["Are you a member or representative of a terrorist organization?", "您是否是恐怖组织的成员或代表？"],
      ["Are you the spouse, son, or daughter of an individual who has engaged in terrorist activity, including providing financial assistance or other support to terrorists or terrorist organizations, in the last five years?", "您是否是在过去五年内从事过恐怖活动（包括向恐怖分子或恐怖组织提供财务援助或其他支持）的个人的配偶、儿子或女儿？"],
    ] as const;
    for (const [label, expected] of questions) {
      const normalized = normalizeBilingualFormField(field({
        visaType: "DS160", label, fieldType: "radio",
        validationRules: { label_zh: "是否家庭？" },
      }));
      expect(resolveLocalizedFieldLabel(normalized, "zh")).toBe(expected);
      expect(resolveLocalizedFieldLabel(normalizeBilingualFormField(normalized), "zh")).toBe(expected);
    }
  });

  it("uses Chinese DS-160 labels for state options without changing codes", () => {
    const normalized = normalizeBilingualFormField(field({
      visaType: "DS160",
      fieldName: "us_address_state",
      label: "State",
      fieldType: "select",
      validationRules: { source: "US_STATES" },
      options: [
        { value: "AL", text: "Alabama" },
        { value: "AS", text: "American Samoa" },
        { value: "ID", text: "Idaho" },
      ],
    }));

    expect(resolveLocalizedOptions(normalized.options, "zh")).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: "AL", text: "阿拉巴马州" }),
      expect.objectContaining({ value: "AS", text: "美属萨摩亚" }),
      expect.objectContaining({ value: "ID", text: "爱达荷州" }),
    ]));
    expect(normalized.options).toHaveLength(56);
    expect(normalized.validationRules?.source).toBe("CEAC_US_STATES");
  });

  it("requires DS-160 Social Security Number to be explicit or Does Not Apply", () => {
    const normalized = normalizeBilingualFormField(field({
      visaType: "DS160",
      fieldName: "us_social_security_number",
      label: "U.S. Social Security Number",
      fieldType: "text",
      required: false,
      validationRules: null,
    }));

    expect(normalized.required).toBe(true);
    expect(normalized.validationRules).toMatchObject({
      allow_does_not_apply: true,
      has_does_not_apply: true,
    });
    expect(normalized.options).toBeNull();
  });

  it("does not make a non-DS-160 Social Security Number field required", () => {
    const normalized = normalizeBilingualFormField(field({
      fieldName: "us_social_security_number",
      label: "U.S. Social Security Number",
      fieldType: "text",
      required: false,
      validationRules: null,
    }));

    expect(normalized.required).toBe(false);
    expect(normalized.validationRules).not.toHaveProperty("allow_does_not_apply");
  });

  it("does not confuse a country named Georgia with the US state", () => {
    const normalized = normalizeBilingualFormField(field({
      visaType: "DS160",
      fieldName: "nationality_country",
      label: "Country/Region of Origin (Nationality)",
      fieldType: "select",
      options: [{ value: "GEO", text: "Georgia" }, { value: "FM", text: "Micronesia" }],
    }));

    expect(resolveLocalizedOptions(normalized.options, "zh")).toEqual([
      expect.objectContaining({ value: "GEO", text: "格鲁吉亚" }),
      expect.objectContaining({ value: "FM", text: "密克罗尼西亚联邦" }),
    ]);
  });

  it("does not alter parenthesized labels for non-DS-160 products", () => {
    const normalized = normalizeBilingualFormField(field({
      fieldName: "other_person",
      fieldType: "select",
      options: [{ value: "other", text: "OTHER PERSON", label_zh: "其他人 (OTHER PERSON)" }],
    }));

    expect(resolveLocalizedOptions(normalized.options, "zh")).toEqual([
      expect.objectContaining({ value: "other", text: "其他人 (OTHER PERSON)" }),
    ]);
  });

  it("uses specific Vietnamese province and border-gate labels instead of generic fallbacks", () => {
    const province = normalizeBilingualFormField(field({
      fieldName: "intended_province_city",
      label: "Intended province/city in Viet Nam",
      fieldType: "select",
      options: [
        { value: "an_giang", text: "AN GIANG" },
        { value: "ho_chi_minh_city", text: "HO CHI MINH CITY" },
      ],
    }));
    const gate = normalizeBilingualFormField(field({
      fieldName: "intended_border_gate_of_exit",
      label: "Intended border gate of exit",
      fieldType: "select",
      options: [
        { value: "bo_y_landport", text: "Bo Y Landport" },
        { value: "cat_bi_int_airport_hai_phong", text: "Cat Bi Int Airport (Hai Phong)" },
      ],
    }));

    expect(resolveLocalizedOptions(province.options, "zh")).toEqual([
      expect.objectContaining({ value: "an_giang", text: "安江省" }),
      expect.objectContaining({ value: "ho_chi_minh_city", text: "胡志明市" }),
    ]);
    expect(resolveLocalizedOptions(gate.options, "zh")).toEqual([
      expect.objectContaining({ value: "bo_y_landport", text: "Bo Y 陆路口岸" }),
      expect.objectContaining({ value: "cat_bi_int_airport_hai_phong", text: "Cat Bi 国际机场（Hai Phong）" }),
    ]);
  });

  it("resolves vague legacy labels from field meaning", () => {
    const normalized = normalizeBilingualFormField(field({
      fieldName: "has_previous_refusal",
      label: "Previous",
      fieldType: "radio",
      options: [
        { value: "yes", text: "Yes" },
        { value: "no", text: "No" },
      ],
    }));

    expect(resolveLocalizedFieldLabel(normalized, "zh")).toBe("是否曾被拒签、被拒绝入境或被要求离境？");
    expect(resolveLocalizedFieldLabel(normalized, "en")).toBe("Previous");
  });

  it("uses explicit birthplace labels instead of token-order Chinese fallbacks", () => {
    const country = normalizeBilingualFormField(field({
      fieldName: "place_of_birth_country",
      label: "Place of birth — Country",
      fieldType: "country",
    }));
    const province = normalizeBilingualFormField(field({
      fieldName: "birth_province_or_state",
      label: "State/Province of birth",
    }));
    const city = normalizeBilingualFormField(field({
      fieldName: "birth_city",
      label: "City of birth",
    }));

    expect(resolveLocalizedFieldLabel(country, "zh")).toBe("出生国家/地区");
    expect(resolveLocalizedFieldLabel(province, "zh")).toBe("出生省/州（如适用）");
    expect(resolveLocalizedFieldLabel(city, "zh")).toBe("出生城市");
  });

  it("keeps DS-160 duties required only inside the applicable occupation branch", () => {
    const duties = normalizeBilingualFormField(field({
      visaType: "DS160",
      fieldName: "job_duties",
      label: "Briefly Describe Your Duties",
      fieldType: "textarea",
      required: true,
      conditionalLogic: {
        showIf: "primary_occupation !== _empty && primary_occupation !== retired && primary_occupation !== homemaker && primary_occupation !== not_employed",
      },
    }));

    expect(resolveLocalizedFieldLabel(duties, "zh")).toBe("简要描述您的职责");
    expect(resolveLocalizedFieldLabel(duties, "zh")).not.toContain("如适用");
    expect(duties.required).toBe(true);

    for (const occupation of ["student", "business", "other"]) {
      expect(evaluateShowIf(duties, { primary_occupation: occupation }), occupation).toBe(true);
    }
    for (const occupation of ["", "retired", "homemaker", "not_employed"]) {
      expect(evaluateShowIf(duties, { primary_occupation: occupation }), occupation).toBe(false);
    }
  });

  it("uses curated labels for Schengen surname-at-birth fields", () => {
    const normalized = normalizeBilingualFormField(field({
      fieldName: "surname_at_birth_different",
      label: "Is your surname at birth different from your current surname?",
      fieldType: "radio",
      options: [
        { value: "yes", text: "Yes" },
        { value: "no", text: "No" },
      ],
    }));

    expect(resolveLocalizedFieldLabel(normalized, "zh")).toBe("出生时姓氏是否与当前姓氏不同？");
    expect(resolveLocalizedFieldLabel(normalized, "en")).toBe("Is your surname at birth different from your current surname?");
  });

  it("keeps recurring country-seed questions specific on the Chinese side", () => {
    const samples = [
      field({
        fieldName: "has_other_passports",
        label: "Do you currently hold or have you previously held any other passport?",
        fieldType: "radio",
        options: [{ value: "yes", text: "Yes" }, { value: "no", text: "No" }],
      }),
      field({
        fieldName: "position_title",
        label: "Position / Title",
        required: false,
      }),
      field({
        fieldName: "has_tuberculosis_history",
        label: "Have you ever had, or been treated for, tuberculosis (TB)?",
        fieldType: "radio",
        options: [{ value: "yes", text: "Yes" }, { value: "no", text: "No" }],
      }),
      field({
        fieldName: "declaration_consent_to_share_data",
        label: "I consent to the Department of Home Affairs sharing my personal information with other Australian government agencies and overseas authorities for the purposes of assessing this application.",
        fieldType: "checkbox",
      }),
    ].map(normalizeBilingualFormField);

    const labels = samples.map((sample) => resolveLocalizedFieldLabel(sample, "zh"));

    expect(labels).toContain("您是否持有其他有效护照或旅行证件？");
    expect(labels).toContain("职位/职称");
    expect(labels).toContain("是否曾患有或接受过结核病（TB）治疗？");
    expect(labels).toContain("我同意为审理本申请而与相关澳大利亚政府机构及境外主管机关共享我的个人信息");
    for (const labelZh of labels) {
      expect(labelZh.startsWith("请填写：")).toBe(false);
      expect(isVagueChineseLabel(labelZh)).toBe(false);
      expect(isEnglishOnlyText(labelZh)).toBe(false);
    }
  });

  it("keeps DS-160 other-nationality repeat children distinct from their parent question", () => {
    const samples = [
      field({
        visaType: "DS160",
        fieldName: "other_nationality_country__1",
        label: "Do you hold or have you held any nationality other than the one indicated above on nationality?",
        validationRules: { label_zh: "是否持有或曾持有其他国籍？", repeatable: true, repeat_group: "other_nationality" },
        fieldType: "select",
      }),
      field({
        visaType: "DS160",
        fieldName: "other_nationality_has_passport__1",
        label: "Do you hold or have you held any nationality other than the one indicated above on nationality?",
        validationRules: { label_zh: "是否持有或曾持有其他国籍？", repeatable: true, repeat_group: "other_nationality" },
        fieldType: "radio",
      }),
      field({
        visaType: "DS160",
        fieldName: "other_nationality_passport_number__1",
        label: "Do you hold or have you held any nationality other than the one indicated above on nationality?",
        validationRules: { label_zh: "是否持有或曾持有其他国籍？", repeatable: true, repeat_group: "other_nationality" },
      }),
    ].map(normalizeBilingualFormField);

    expect(samples.map((sample) => resolveLocalizedFieldLabel(sample, "zh"))).toEqual([
      "其他国籍的国家/地区",
      "是否持有该国籍的护照？",
      "护照号码",
    ]);
  });

  it("keeps Korea C-3-9 curated Chinese labels and options specific", () => {
    const samples = [
      field({
        visaType: "KR_C39_SHORT_TERM_VISIT",
        fieldName: "is_dual_national",
        label: "Are you a citizen of more than one country?",
        fieldType: "radio",
        validationRules: { label_zh: "是否拥有多个国籍？" },
        options: [{ value: "yes", text: "Yes", label_zh: "是" }, { value: "no", text: "No", label_zh: "否" }],
      }),
      field({
        visaType: "KR_C39_SHORT_TERM_VISIT",
        fieldName: "emergency_telephone",
        label: "Emergency contact — telephone",
        validationRules: { label_zh: "紧急联系人电话", placeholder_zh: "请填写含国家/地区代码的号码" },
      }),
      field({
        visaType: "KR_C39_SHORT_TERM_VISIT",
        fieldName: "number_of_children",
        label: "Number of children",
        validationRules: { label_zh: "子女数量" },
      }),
      field({
        visaType: "KR_C39_SHORT_TERM_VISIT",
        fieldName: "marital_status",
        label: "Current marital status",
        fieldType: "radio",
        validationRules: { label_zh: "当前婚姻状况" },
        options: [
          { value: "married", text: "Married", label_zh: "已婚" },
          { value: "divorced", text: "Divorced", label_zh: "离婚" },
          { value: "single", text: "Single", label_zh: "未婚" },
        ],
      }),
    ].map(normalizeBilingualFormField);

    expect(resolveLocalizedFieldLabel(samples[0], "zh")).toBe("是否拥有多个国籍？");
    expect(resolveLocalizedFieldLabel(samples[1], "zh")).toBe("紧急联系人电话");
    expect(resolveLocalizedFieldLabel(samples[2], "zh")).toBe("子女数量");
    expect(resolveOptionDisplayLabel(samples[3].options, "single", "zh")).toBe("未婚");
    expect(resolveOptionDisplayLabel(samples[3].options, "single", "zh")).not.toBe("单次");
  });

  it("prefers Taiwan curated field-name labels over bad database label_zh metadata", () => {
    const samples = [
      field({
        visaType: "TW_ENTRY_PERMIT",
        fieldName: "tw_contact_city",
        label: "TW Contact City",
        validationRules: { label_zh: "联系人城市" },
      }),
      field({
        visaType: "TW_ENTRY_PERMIT",
        fieldName: "tw_contact_building_number",
        label: "TW Contact Building Number",
        validationRules: { label_zh: "联系人号码" },
      }),
      field({
        visaType: "TW_ENTRY_PERMIT",
        fieldName: "tw_contact_mobile_not_applicable",
        label: "TW Contact Mobile Not Applicable",
        validationRules: { label_zh: "联系人" },
      }),
    ].map(normalizeBilingualFormField);

    expect(resolveLocalizedFieldLabel(samples[0], "zh")).toBe("县市");
    expect(resolveLocalizedFieldLabel(samples[1], "zh")).toBe("门牌号/楼/室（住饭店请填饭店名称）");
    expect(resolveLocalizedFieldLabel(samples[2], "zh")).toBe("无在台联络手机号码");
  });

  it("keeps Taiwan official field wording for shared passport, residence, contact, and declaration labels", () => {
    const expectedLabels = {
      household_revoked: "目前户口登记状态",
      passport_number: "护照号码/香港签证身份证明书号码/澳门旅行证/大陆旅行证号码",
      passport_expiry_date: "护照效期/旅行证效期（西元）",
      overseas_residency_id_number: "侨居身份证号码（如永久居留证号码、居留证号码或签证号码）",
      birth_place_is_mainland: "出生地（同所持旅游证件）",
      local_mobile_phone: "居住地手机号码（需填写国码）",
      current_occupation: "现职",
      occupation_experience: "经历",
      company_name: "公司名称及单位全衔或学校名称",
      job_title: "职称",
      is_taiwanese_spouse: "是否为台湾人民配偶？",
      overseas_address: "港、澳或海外地址",
      tw_contact_road: "街、路段",
      tw_contact_building_number: "门牌号/楼/室（住饭店请填饭店名称）",
      other_nationality_country: "所具其他国籍为",
      other_passport_number: "他国护（证）照号码",
      other_passport_expiry_date: "他国护（证）照有效期限",
      past_mainland_political_military_role: "申请人曾任大陆地区党务、行政、军事或具政治性机关（构）、团体之职务或为其成员者",
      past_role_detail: "曾任职于",
      current_mainland_political_military_role: "申请人现任大陆地区党务、行政、军事或具政治性机关（构）、团体之职务或为其成员者",
      current_role_detail: "现任职于",
      never_held_mainland_political_military_role: "申请人未曾担任大陆地区党务、行政、军事或具政治性机关（构）、团体之职务或为其成员",
      accepted_terms: "我已阅读并接受下列条款与条件",
    } as const;

    for (const [fieldName, expected] of Object.entries(expectedLabels)) {
      const normalized = normalizeBilingualFormField(field({
        visaType: "TW_ENTRY_PERMIT",
        fieldName,
        label: fieldName,
      }));
      expect(resolveLocalizedFieldLabel(normalized, "zh")).toBe(expected);
    }
  });

  it("enforces Taiwan required overrides for stale local DB rows", () => {
    for (const fieldName of ["mainland_id_number", "company_name", "job_title", "kin_father_status", "kin_mother_status"] as const) {
      const normalized = normalizeBilingualFormField(field({
        visaType: "TW_ENTRY_PERMIT",
        fieldName,
        label: fieldName,
        required: false,
      }));

      expect(normalized.required).toBe(true);
    }

    const koreaSharedField = normalizeBilingualFormField(field({
      visaType: "KR_C39_SHORT_TERM_VISIT",
      fieldName: "job_title",
      label: "Job title",
      required: false,
    }));

    expect(koreaSharedField.required).toBe(false);

    const motherName = normalizeBilingualFormField(field({
      visaType: "TW_ENTRY_PERMIT",
      fieldName: "kin_mother_name",
      label: "Mother — Name",
      required: false,
    }));

    expect(motherName.required).toBe(false);

    const householdRevoked = normalizeBilingualFormField(field({
      visaType: "TW_ENTRY_PERMIT",
      fieldName: "household_revoked",
      label: "Household registration revoked",
      required: false,
      validationRules: { required_when: "eligibility_category === 2 && embassy_office in [50, 51]" },
      conditionalLogic: { showIf: "eligibility_category === 2 && embassy_office in [50, 51]" },
    }));

    expect(householdRevoked.required).toBe(false);
    expect(householdRevoked.validationRules?.required_when).toBe("eligibility_category === 2 && embassy_office in [50, 51]");
    expect(householdRevoked.conditionalLogic).toEqual({ showIf: "eligibility_category === 2 && embassy_office in [50, 51]" });
  });

  it("adds Taiwan occupation-dependent company/title visibility metadata for stale local DB rows", () => {
    const companyName = normalizeBilingualFormField(field({
      visaType: "TW_ENTRY_PERMIT",
      fieldName: "company_name",
      label: "Company name",
      required: false,
      conditionalLogic: null,
      validationRules: null,
    }));
    const jobTitle = normalizeBilingualFormField(field({
      visaType: "TW_ENTRY_PERMIT",
      fieldName: "job_title",
      label: "Job title",
      required: false,
      conditionalLogic: null,
      validationRules: null,
    }));

    expect(companyName.required).toBe(true);
    expect(companyName.conditionalLogic).toEqual({ showIf: "current_occupation not in [61,62]" });
    expect(companyName.validationRules?.required_when).toBe("current_occupation not in [61,62]");
    expect(jobTitle.required).toBe(true);
    expect(jobTitle.conditionalLogic).toEqual({ showIf: "current_occupation not in [14,61,62]" });
    expect(jobTitle.validationRules?.required_when).toBe("current_occupation not in [14,61,62]");
  });

  it("normalizes Taiwan contact city and district into official dependent selects", () => {
    const city = normalizeBilingualFormField(field({
      visaType: "TW_ENTRY_PERMIT",
      fieldName: "tw_contact_city",
      label: "City/County",
      fieldType: "select",
      options: [{ value: "16", text: "高雄市" }],
    }));
    const district = normalizeBilingualFormField(field({
      visaType: "TW_ENTRY_PERMIT",
      fieldName: "tw_contact_district",
      label: "District/township",
      fieldType: "text",
      required: false,
      options: null,
    }));

    expect(city.fieldType).toBe("select");
    expect(city.options).toHaveLength(TW_CITY_OPTIONS.length);
    expect(resolveOptionDisplayLabel(city.options, "1", "zh")).toBe("台北市");
    expect(resolveOptionDisplayLabel(city.options, "16", "zh")).toBe("高雄市");
    expect(resolveOptionDisplayLabel(city.options, "1", "en")).toBe("臺北市");
    expect(district.fieldType).toBe("select");
    expect(district.required).toBe(false);
    expect(district.options).toEqual([]);
    expect(district.validationRules).toMatchObject({
      dependent_on: "tw_contact_city",
      dependent_options_key: "taiwan_districts_by_city",
    });
    const localizedDistricts = district.validationRules?.dependent_options as typeof TW_DISTRICTS_BY_CITY;
    expect((city.options?.[0] as { value: string }).value).toBe("1");
    expect((localizedDistricts["1"][2] as { value: string; text: string; label_zh: string; official_label: string })).toMatchObject({
      value: "中山區",
      text: "中山区",
      label_zh: "中山区",
      official_label: "中山區",
    });
    expect(localizedDistricts["16"].map((option) => typeof option === "string" ? option : option.text)).toEqual(
      expect.arrayContaining(["新兴区", "前金区", "苓雅区", "盐埕区"]),
    );
    expect(localizedDistricts["7"].map((option) => typeof option === "string" ? option : option.text)).toEqual(
      expect.arrayContaining(["中坜区", "杨梅区", "观音区"]),
    );
    expect(localizedDistricts["14"].map((option) => typeof option === "string" ? option : option.text)).toEqual(
      expect.arrayContaining(["仑背乡", "麦寮乡", "林内乡", "元长乡"]),
    );
    expect(localizedDistricts["16"].map((option) => typeof option === "string" ? option : option.value)).toEqual(
      expect.arrayContaining(["新興區", "前金區", "苓雅區", "鹽埕區"]),
    );
    expect(localizedDistricts["1"].map((option) => typeof option === "string" ? option : option.text)).not.toContain("中山區");
    expect(localizedDistricts["1"].map((option) => typeof option === "string" ? option : option.text)).toContain("中山区");
    expect(TW_DISTRICTS_BY_CITY["1"].map((option) => typeof option === "string" ? option : option.text)).toContain("中山區");
    expect(TW_DISTRICT_COUNT).toBeGreaterThanOrEqual(368);
  });

  it("adds Taiwan landline reverse-required metadata without changing its default optional row", () => {
    const normalized = normalizeBilingualFormField(field({
      visaType: "TW_ENTRY_PERMIT",
      fieldName: "tw_local_phone",
      label: "Taiwan landline number",
      required: false,
    }));

    expect(normalized.required).toBe(false);
    expect(normalized.validationRules).toMatchObject({
      required_when: "tw_contact_mobile_not_applicable === true",
    });
  });

  it("keeps non-Taiwan metadata label_zh precedence for shared field names", () => {
    const normalized = normalizeBilingualFormField(field({
      visaType: "KR_C39_SHORT_TERM_VISIT",
      fieldName: "passport_number",
      label: "Passport number",
      validationRules: { label_zh: "护照号码（韩国测试文案）" },
    }));

    expect(resolveLocalizedFieldLabel(normalized, "zh")).toBe("护照号码（韩国测试文案）");
  });

  it("restores the Vietnam pre-arrival visa notice for stale database rows", () => {
    const normalized = normalizeBilingualFormField(field({
      visaType: "VN_PREARRIVAL_DECLARATION",
      fieldName: "visa_information_acknowledgement",
      label: "I have read and understood this information.",
      fieldType: "checkbox",
      validationRules: {
        label_zh: "我已阅读并理解此信息",
        official_gate: "visa_information",
      },
    }));

    expect(resolveLocalizedFieldLabel(normalized, "zh")).toBe("我已阅读并理解以下签证信息说明");
    expect(normalized.validationRules).toMatchObject({
      official_gate: "visa_information",
      helper_priority: "critical",
      helper_zh: expect.stringMatching(/^签证信息说明：.*所选签证类型决定/),
      helper_en: expect.stringContaining("selected visa type determines"),
    });
  });
});
