import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { DynamicFormField } from "../dynamic-form-field";
import type { VisaFormFieldRow } from "@/types/visa-form-fields";

let mockLocale = "zh";

beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

vi.mock("next-intl", () => ({
  useLocale: () => mockLocale,
  useTranslations: () => (key: string) => key,
}));

function field(overrides: Partial<VisaFormFieldRow>): VisaFormFieldRow {
  return {
    id: "purpose",
    visaType: "TEST",
    fieldName: "purpose_of_journey",
    label: "Purpose of journey",
    fieldType: "radio",
    required: true,
    stepNumber: 1,
    stepName: "Travel",
    displayOrder: 1,
    placeholder: null,
    validationRules: null,
    options: null,
    conditionalLogic: null,
    ...overrides,
  };
}

describe("DynamicFormField localization", () => {
  it("labels the not-applicable checkbox 不知道 when the official control is Do Not Know", () => {
    const onChange = vi.fn();
    render(
      <DynamicFormField
        field={field({
          id: "visa-number",
          visaType: "DS160",
          fieldName: "visa_number",
          label: "Visa Number",
          fieldType: "text",
          validationRules: { has_does_not_apply: true, does_not_apply_label: "Do Not Know" },
        })}
        value=""
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    // The test translation mock returns keys: the Do Not Know key, not Does Not Apply.
    fireEvent.click(screen.getByText("dynamicField.doNotKnow"));
    expect(screen.queryByText("dynamicField.doesNotApply")).not.toBeInTheDocument();
    expect(onChange).toHaveBeenCalledWith("DOES_NOT_APPLY");
  });

  it("gives number controls their localized field label as an accessible name", () => {
    render(
      <DynamicFormField
        field={field({
          id: "planned-stay",
          visaType: "JP_VISIT_JAPAN_WEB",
          fieldName: "planned_stay_days",
          label: "计划停留天数",
          fieldType: "number",
          validationRules: { label_zh: "计划停留天数" },
        })}
        value=""
        onChange={vi.fn()}
        displayLocale="zh"
      />,
    );

    expect(screen.getByRole("spinbutton", { name: "计划停留天数" })).toBeInTheDocument();
  });

  it("renders an explicit Does Not Apply checkbox for the DS-160 Social Security Number", () => {
    const onChange = vi.fn();
    const ssnField = field({
      id: "us-social-security-number",
      visaType: "DS160",
      fieldName: "us_social_security_number",
      label: "U.S. Social Security Number",
      fieldType: "text",
      required: true,
      validationRules: { allow_does_not_apply: true },
    });

    const { rerender } = render(
      <DynamicFormField
        field={ssnField}
        value=""
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    const doesNotApply = screen.getByRole("checkbox", { name: "dynamicField.doesNotApply" });
    expect(doesNotApply).not.toBeChecked();
    fireEvent.click(doesNotApply);
    expect(onChange).toHaveBeenCalledWith("DOES_NOT_APPLY");

    rerender(
      <DynamicFormField
        field={ssnField}
        value="DOES_NOT_APPLY"
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    expect(screen.getByRole("checkbox", { name: "dynamicField.doesNotApply" })).toBeChecked();
    expect(screen.queryByLabelText("dynamicField.usSocialSecurityNumber")).not.toBeInTheDocument();
    expect(screen.getAllByText("dynamicField.doesNotApply")).toHaveLength(2);
  });

  it("keeps an unsupported sentinel editable and lets an allowed sentinel clear", () => {
    const onChange = vi.fn();
    const unsupportedField = field({
      id: "employer-name",
      visaType: "DS160",
      fieldName: "employer_name",
      label: "Employer name",
      fieldType: "text",
      validationRules: { maxLength: 75 },
    });
    const { rerender } = render(
      <DynamicFormField
        field={unsupportedField}
        value="DOES_NOT_APPLY"
        onChange={onChange}
        displayLocale="en"
      />,
    );

    const editableInput = screen.getByRole("textbox", { name: "Employer name" });
    expect(editableInput).not.toBeDisabled();
    expect(editableInput).toHaveValue("DOES_NOT_APPLY");
    fireEvent.change(editableInput, { target: { value: "NUS" } });
    expect(onChange).toHaveBeenCalledWith("NUS");
    expect(screen.queryByRole("checkbox", { name: "Does not apply" })).not.toBeInTheDocument();

    const allowedField = field({
      ...unsupportedField,
      validationRules: { allow_does_not_apply: true, maxLength: 75 },
    });
    rerender(
      <DynamicFormField
        field={allowedField}
        value="DOES_NOT_APPLY"
        onChange={onChange}
        displayLocale="en"
      />,
    );

    const doesNotApply = screen.getByRole("checkbox", { name: "Does not apply" });
    expect(doesNotApply).toBeChecked();
    expect(doesNotApply).not.toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Employer name" })).toBeDisabled();
    fireEvent.click(doesNotApply);
    expect(onChange).toHaveBeenCalledWith("");
  });

  it("renders an official text autocomplete while preserving free entry", () => {
    const onChange = vi.fn();
    const departureField = field({
      id: "jp-departure",
      visaType: "JP_VISIT_JAPAN_WEB",
      fieldName: "departure_city_or_port",
      label: "City/Port of Embarkation",
      fieldType: "text",
      options: [
        { value: "BEIJING", label_zh: "北京（BEIJING）", label_en: "BEIJING" },
        { value: "SHANGHAI", label_zh: "上海（SHANGHAI）", label_en: "SHANGHAI" },
      ],
      validationRules: {
        official_control_type: "text_autocomplete_with_free_entry",
        allow_custom_value: true,
      },
    });

    const { container } = render(
      <DynamicFormField
        field={departureField}
        value=""
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    const input = screen.getByRole("combobox");
    const listId = input.getAttribute("list");
    expect(listId).toBeTruthy();
    expect(container.querySelector(`datalist#${listId} option[value='SHANGHAI']`)).not.toBeNull();

    fireEvent.change(input, { target: { value: "SUZHOU" } });
    expect(onChange).toHaveBeenCalledWith("SUZHOU");
  });

  it("renders localized radio labels while preserving official stored values", async () => {
    const onChange = vi.fn();
    const purposeField = field({
      options: [
        { value: "tourism", text: "Tourism" },
        { value: "business", text: "Business" },
      ],
    });

    mockLocale = "zh";
    const { rerender } = render(
      <DynamicFormField
        field={purposeField}
        value=""
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    expect(screen.getByText("旅游")).toBeInTheDocument();
    expect(screen.getByText("商务")).toBeInTheDocument();
    expect(screen.queryByText("Tourism")).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("旅游"));
    expect(onChange).toHaveBeenCalledWith("tourism");

    mockLocale = "en";
    rerender(
      <DynamicFormField
        field={purposeField}
        value=""
        onChange={onChange}
        displayLocale="en"
      />,
    );

    expect(screen.getByText("Tourism")).toBeInTheDocument();
    expect(screen.getByText("Business")).toBeInTheDocument();
  });

  it("shows multi-option radio selections before the parent value catches up", async () => {
    const onChange = vi.fn();
    const genderField = field({
      id: "gender",
      fieldName: "gender",
      label: "Gender",
      options: [
        { value: "male", label_zh: "男", label_en: "Male" },
        { value: "female", label_zh: "女", label_en: "Female" },
        { value: "other", label_zh: "其他", label_en: "Other" },
      ],
    });

    const { container } = render(
      <DynamicFormField
        field={genderField}
        value="male"
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    fireEvent.click(screen.getByLabelText("女"));

    const indicators = container.querySelectorAll("[data-application-radio]");
    expect(indicators[0]).toBeEmptyDOMElement();
    expect(indicators[1]).not.toBeEmptyDOMElement();
    expect(onChange).toHaveBeenCalledWith("female");
  });

  it("renders a searchable selector when a radio schema has twelve or more options", () => {
    const largeRadioField = field({
      id: "large-radio",
      fieldName: "large_radio",
      label: "Choose one option",
      options: Array.from({ length: 12 }, (_, index) => ({
        value: `option-${index + 1}`,
        text: `Option ${index + 1}`,
      })),
    });

    render(
      <DynamicFormField
        field={largeRadioField}
        value=""
        onChange={vi.fn()}
        displayLocale="en"
      />,
    );

    expect(screen.getByRole("button", { name: "Select..." })).toHaveAttribute("aria-haspopup", "dialog");
    expect(document.querySelectorAll("[data-application-radio]")).toHaveLength(0);
  });

  it("shows dropdown selections before the parent value catches up", async () => {
    const onChange = vi.fn();
    const genderField = field({
      id: "gender-select",
      fieldName: "gender_select",
      label: "Gender",
      fieldType: "select",
      options: [
        { value: "male", label_zh: "男", label_en: "Male" },
        { value: "female", label_zh: "女", label_en: "Female" },
        { value: "other", label_zh: "其他", label_en: "Other" },
      ],
    });

    render(
      <DynamicFormField
        field={genderField}
        value="male"
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getByRole("option", { name: "女" }));

    expect(screen.getByRole("combobox")).toHaveTextContent("女");
    expect(onChange).toHaveBeenCalledWith("female");
  });

  it("does not let empty dependent selects fall back to a free-text input", () => {
    const onChange = vi.fn();
    const wardField = field({
      id: "ward",
      fieldName: "intended_ward_commune",
      label: "Intended ward/commune in Viet Nam",
      fieldType: "select",
      placeholder: "Choose ward/commune in Viet Nam",
      options: [],
      validationRules: {
        dependent_on: "intended_province_city",
      },
    });

    render(
      <DynamicFormField
        field={wardField}
        value=""
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByText("请先选择上级选项，或联系 VIZA 检查官方下拉列表。")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps an empty remote dropdown searchable across parent rerenders", () => {
    vi.useFakeTimers();
    try {
      const onChange = vi.fn();
      const firstSearch = vi.fn();
      const latestSearch = vi.fn();
      const flightField = field({
        id: "flight",
        fieldName: "flight_number",
        label: "Flight Number",
        fieldType: "select",
        placeholder: "Select flight",
        options: [],
        validationRules: {
          dependent_on: "expected_arrival_date",
          remote_search: true,
        },
      });

      const { rerender } = render(
        <DynamicFormField
          field={flightField}
          value=""
          onChange={onChange}
          displayLocale="zh"
          onSearchQuery={firstSearch}
          loadingText="正在加载官方航班列表..."
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: /请选择/ }));
      fireEvent.change(screen.getByPlaceholderText("搜索中文、英文或官方选项..."), {
        target: { value: "UO566" },
      });
      expect(screen.getByText("正在加载官方航班列表...")).toBeInTheDocument();

      rerender(
        <DynamicFormField
          field={flightField}
          value=""
          onChange={onChange}
          displayLocale="zh"
          onSearchQuery={latestSearch}
          loadingText="正在加载官方航班列表..."
        />,
      );
      act(() => vi.advanceTimersByTime(250));

      expect(firstSearch).not.toHaveBeenCalledWith("UO566");
      expect(latestSearch).toHaveBeenCalledWith("UO566");
      expect(screen.queryByText("请先选择上级选项，或联系 VIZA 检查官方下拉列表。")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps page scrolling available while a searchable dropdown is open", () => {
    const onChange = vi.fn();

    const searchableField = field({
      id: "residence",
      fieldName: "place_of_residence",
      label: "Place of Residence",
      fieldType: "select",
      placeholder: "Select residence",
      options: Array.from({ length: 16 }, (_, index) => ({
        value: `OPTION_${index}`,
        label_zh: `选项 ${index}`,
        label_en: `Option ${index}`,
      })),
    });

    render(
      <DynamicFormField
        field={searchableField}
        value=""
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /请选择/ }));

    expect(document.documentElement.style.overflow).not.toBe("hidden");
    expect(document.body.style.position).not.toBe("fixed");

    const outsideWheel = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaY: 1600,
    });
    document.body.dispatchEvent(outsideWheel);
    expect(outsideWheel.defaultPrevented).toBe(false);
  });

  it("renders every official option instead of truncating long dropdowns", () => {
    const onChange = vi.fn();
    const hotelField = field({
      id: "hotel",
      fieldName: "accommodation_name",
      label: "Hotel Name",
      fieldType: "select",
      placeholder: "Select hotel",
      options: Array.from({ length: 469 }, (_, index) => ({
        value: `HOTEL_${index}`,
        label_zh: `酒店 ${index}`,
        label_en: `Hotel ${index}`,
      })),
    });

    render(
      <DynamicFormField
        field={hotelField}
        value=""
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /请选择/ }));

    expect(screen.getByText("酒店 468")).toBeInTheDocument();
  });

  it("renders ISO flags for country multi-select options and leaves official special values text-only", () => {
    const countryHistoryField = field({
      id: "countries-visited-last-14-days",
      fieldName: "countries_visited_last_14_days",
      label: "Countries/Territories where you stayed within two weeks before arrival",
      fieldType: "multi_select",
      placeholder: "Select countries or territories",
      options: [
        { value: "CHN", label_zh: "中国", label_en: "CHN : CHINA" },
        { value: "MNP", label_zh: "北马里亚纳群岛", label_en: "MNP : NORTHERN MARIANA ISLANDS" },
        { value: "XXB", label_zh: "难民（1951 年公约）", label_en: "XXB : REFUGEE (1951 CONVENTION)" },
      ],
    });

    render(
      <DynamicFormField
        field={countryHistoryField}
        value="MNP,XXB"
        onChange={vi.fn()}
        displayLocale="zh"
      />,
    );

    expect(screen.getAllByTestId("circle-country-flag")).toHaveLength(1);
    expect(screen.getByTestId("circle-country-flag")).toHaveAttribute(
      "src",
      "https://react-circle-flags.pages.dev/mp.svg",
    );

    fireEvent.click(screen.getByRole("button", { name: /北马里亚纳群岛/ }));

    const searchInput = screen.getByPlaceholderText("搜索中文、英文或官方选项...");
    expect(searchInput.parentElement).not.toHaveClass("application-form-control");

    const flags = screen.getAllByTestId("circle-country-flag");
    expect(flags).toHaveLength(4);
    expect(flags.map((flag) => flag.getAttribute("src"))).toEqual(expect.arrayContaining([
      "https://react-circle-flags.pages.dev/cn.svg",
      "https://react-circle-flags.pages.dev/mp.svg",
    ]));
    expect(
      screen.getAllByRole("button", { name: "难民（1951 年公约）" })
        .every((button) => button.querySelector("img") === null),
    ).toBe(true);
  });

  it("adds flags to Malaysia MDAC country selects without changing official values or labels", async () => {
    const onChange = vi.fn();
    const nationalityField = field({
      id: "mdac-nationality",
      visaType: "MY_MDAC_ARRIVAL_CARD",
      fieldName: "nationality",
      label: "Nationality/Citizenship",
      fieldType: "select",
      placeholder: "Select nationality",
      options: [
        { value: "CHN", label_zh: "中国", label_en: "CHN - CHINA", official_label: "CHN - CHINA" },
        { value: "MAC", label_zh: "中国澳门", label_en: "MAC - MACAO", official_label: "MAC - MACAO" },
        { value: "UNK", label_zh: "科索沃", label_en: "UNK - KOSOVO", official_label: "UNK - KOSOVO" },
        ...["SGP", "MYS", "THA", "IDN", "VNM", "JPN", "KOR", "USA", "GBR"].map((value) => ({
          value,
          label_zh: value,
          label_en: value,
          official_label: value,
        })),
      ],
    });

    render(
      <DynamicFormField
        field={nationalityField}
        value=""
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /请选择/ }));

    expect(screen.getByText("中国")).toBeInTheDocument();
    expect(screen.getByText("中国澳门")).toBeInTheDocument();
    expect(screen.getAllByTestId("circle-country-flag").map((flag) => flag.getAttribute("src")))
      .toEqual(expect.arrayContaining([
        "https://react-circle-flags.pages.dev/cn.svg",
        "https://react-circle-flags.pages.dev/mo.svg",
        "https://react-circle-flags.pages.dev/xk.svg",
      ]));

    fireEvent.click(screen.getByRole("button", { name: "中国" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith("CHN"));
    expect(screen.getByRole("button", { name: "中国" })).toContainElement(screen.getByTestId("circle-country-flag"));
  });

  it("adds flags to Thailand TDAC country options while preserving official and special codes", async () => {
    const onChange = vi.fn();
    const boardedCountryField = field({
      id: "tdac-country-boarded",
      visaType: "TH_TDAC_ARRIVAL_CARD",
      fieldName: "country_boarded",
      label: "Country/Territory where you Boarded",
      fieldType: "select",
      options: [
        { value: "CHN", label_zh: "中国", label_en: "CHN : CHINA" },
        { value: "RKS", label_zh: "科索沃共和国", label_en: "RKS : REPUBLIC OF KOSOVO" },
        { value: "XXA", label_zh: "无国籍", label_en: "XXA : STATELESS" },
      ],
    });

    render(
      <DynamicFormField
        field={boardedCountryField}
        value="RKS"
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    expect(screen.getByRole("button", { name: "科索沃共和国" })).toContainElement(
      screen.getByTestId("circle-country-flag"),
    );
    fireEvent.click(screen.getByRole("button", { name: "科索沃共和国" }));

    expect(screen.getAllByTestId("circle-country-flag").map((flag) => flag.getAttribute("src")))
      .toEqual(expect.arrayContaining([
        "https://react-circle-flags.pages.dev/cn.svg",
        "https://react-circle-flags.pages.dev/xk.svg",
      ]));
    expect(screen.getByRole("button", { name: "无国籍" }).querySelector("img")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "中国" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("CHN"));
  });

  it("adds flags to Vietnam official country values and keeps the selected alpha-3 value", async () => {
    const onChange = vi.fn();
    const nationalityField = field({
      id: "vn-nationality",
      visaType: "VN_E_VISA",
      fieldName: "nationality",
      label: "Nationality",
      fieldType: "country",
      options: [
        { value: "CHN", label_zh: "中国", label_en: "China" },
        { value: "VNM", label_zh: "越南", label_en: "Vietnam" },
        { value: "SGP", label_zh: "新加坡", label_en: "Singapore" },
        { value: "D", label_zh: "德国", label_en: "Germany" },
        { value: "SC-", label_zh: "苏格兰", label_en: "Scotland" },
        { value: "GBD", label_zh: "英国海外领土公民", label_en: "United Kingdom British Territories Citizen" },
        { value: "UNO", label_zh: "联合国组织", label_en: "United Nations Organization" },
      ],
      validationRules: { source: "VN_E_VISA_OFFICIAL_COUNTRIES" },
    });

    render(
      <DynamicFormField
        field={nationalityField}
        value=""
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /请选择/ }));
    expect(screen.getAllByTestId("circle-country-flag")).toHaveLength(6);
    expect(screen.getAllByTestId("circle-country-flag").map((flag) => flag.getAttribute("src")))
      .toEqual(expect.arrayContaining([
        "https://react-circle-flags.pages.dev/de.svg",
        "https://react-circle-flags.pages.dev/gb.svg",
      ]));
    expect(screen.getByRole("button", { name: "苏格兰" }).querySelector("img"))
      .toHaveAttribute("src", "https://react-circle-flags.pages.dev/gb.svg");
    expect(screen.getByRole("button", { name: "联合国组织" }).querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "越南" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith("VNM"));
    expect(screen.getByRole("button", { name: "越南" })).toContainElement(screen.getByTestId("circle-country-flag"));
  });

  it("shows flags in phone country-code dropdowns without rewriting calling-code values", async () => {
    const onChange = vi.fn();
    const phoneCodeField = field({
      id: "vn-phone-country-code",
      visaType: "VN_PREARRIVAL_DECLARATION",
      fieldName: "phone_country_code",
      label: "Country Code",
      fieldType: "select",
      options: [
        { value: "+86", label_zh: "中国 (+86)", label_en: "(+86) China", flagCountryCode: "cn" },
        { value: "+65", label_zh: "新加坡 (+65)", label_en: "(+65) Singapore", flagCountryCode: "sg" },
        { value: "+84", label_zh: "越南 (+84)", label_en: "(+84) Vietnam", flagCountryCode: "vn" },
        { value: "+1", label_zh: "加拿大 (+1)", label_en: "(+1) Canada", flagCountryCode: "ca" },
        { value: "+1", label_zh: "美国 (+1)", label_en: "(+1) United States", flagCountryCode: "us" },
      ],
      validationRules: { official_source: "prearrival_category:country_code", remote_search: true },
    });

    const { rerender } = render(
      <DynamicFormField
        field={phoneCodeField}
        value=""
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /请选择/ }));
    expect(screen.getAllByTestId("circle-country-flag")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "新加坡 (+65)" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith("+65"));

    fireEvent.click(screen.getByRole("button", { name: "新加坡 (+65)" }));
    fireEvent.click(screen.getByRole("button", { name: "美国 (+1)" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("+1"));

    rerender(
      <DynamicFormField
        field={phoneCodeField}
        value="+1"
        onChange={onChange}
        displayLocale="zh"
      />,
    );
    expect(screen.getByRole("button", { name: "+1" }).querySelector("img")).toBeNull();
  });

  it("supports existing alpha-2, country-name, and nationality-label option formats", async () => {
    const onChange = vi.fn();
    const mixedOfficialCountryField = field({
      id: "mixed-country-contracts",
      visaType: "OFFICIAL_COUNTRY_FORMATS",
      fieldName: "nationality",
      label: "Nationality/Citizenship",
      fieldType: "select",
      options: [
        { value: "CN", label_zh: "中国", label_en: "China" },
        { value: "AFGHANISTAN", label_zh: "阿富汗", label_en: "Afghanistan" },
        { value: "CHINESE", label_zh: "中国籍", label_en: "Chinese" },
      ],
    });

    render(
      <DynamicFormField
        field={mixedOfficialCountryField}
        value=""
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /请选择/ }));
    expect(screen.getAllByTestId("circle-country-flag")).toHaveLength(3);

    fireEvent.click(screen.getByRole("button", { name: "中国籍" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("CHINESE"));
  });

  it("does not treat a status field as a country list merely because its name mentions country", () => {
    render(
      <DynamicFormField
        field={field({
          id: "application-country-status",
          fieldName: "application_country_status",
          label: "Status in the country where you are applying",
          fieldType: "select",
          options: [
            { value: "visitor", label_zh: "访客", label_en: "Visitor" },
            { value: "student", label_zh: "学生", label_en: "Student" },
          ],
        })}
        value=""
        onChange={vi.fn()}
        displayLocale="zh"
      />,
    );

    expect(screen.getByRole("combobox")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /请选择/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId("circle-country-flag")).not.toBeInTheDocument();
  });

  it("does not repeat configured field guidance below the control", () => {
    const helperText = "该项确认您理解虚假陈述可能导致拒签、已发签证被撤销，并可能产生法律责任。";
    const declarationField = field({
      id: "declaration-awareness",
      fieldName: "declaration_awareness_refusal",
      label: "我已知悉虚假陈述可能导致拒签、已发签证被撤销并承担法律责任",
      validationRules: {
        helper_zh: helperText,
        helper_en: "This confirms that you understand the consequences of false statements.",
      },
      options: [
        { value: "yes", text: "Yes" },
        { value: "no", text: "No" },
      ],
    });

    render(
      <DynamicFormField
        field={declarationField}
        value=""
        onChange={vi.fn()}
        displayLocale="zh"
      />,
    );

    expect(screen.getByText(declarationField.label)).toBeInTheDocument();
    expect(screen.queryByText(helperText)).not.toBeInTheDocument();
  });

  it("shows configured guidance inline only when the schema marks it critical", () => {
    const criticalHelper = "提交前必须确认此项，否则申请无法受理。";
    const criticalField = field({
      id: "critical-declaration",
      fieldName: "critical_declaration",
      label: "重要声明",
      validationRules: {
        helper_zh: criticalHelper,
        helper_en: "Confirm this before submission or the application cannot be processed.",
        helper_priority: "critical",
      },
      options: [
        { value: "yes", text: "Yes" },
        { value: "no", text: "No" },
      ],
    });

    render(
      <DynamicFormField
        field={criticalField}
        value=""
        onChange={vi.fn()}
        displayLocale="zh"
      />,
    );

    expect(screen.getByText(criticalHelper)).toBeInTheDocument();
  });

  it("renders optional fields without a pill and keeps maxLength feedback inside the control", () => {
    const onChange = vi.fn();
    const addressField = field({
      id: "address",
      fieldName: "address_in_thailand",
      label: "泰国地址 / Address",
      fieldType: "textarea",
      required: false,
      validationRules: { maxLength: 215 },
    });

    render(
      <DynamicFormField
        field={addressField}
        value="ABC"
        onChange={onChange}
        displayLocale="zh"
      />,
    );

    expect(screen.queryByText("选填")).not.toBeInTheDocument();
    expect(screen.queryByText("最多 215 个字符，当前 3/215")).not.toBeInTheDocument();
    expect(screen.getByText("3/215")).toBeInTheDocument();

    const textarea = screen.getByRole("textbox");
    expect(textarea).toHaveAttribute("maxLength", "215");

    fireEvent.change(textarea, { target: { value: "A".repeat(240) } });
    expect(onChange).toHaveBeenCalledWith("A".repeat(215));
  });
});
