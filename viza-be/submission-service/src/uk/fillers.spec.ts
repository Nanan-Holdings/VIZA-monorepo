import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "@playwright/test";
import {
  describeUkFormControls,
  ukFillDateSplit,
  ukFillText,
  ukPickBooleanRadio,
  ukPickCheckboxes,
  ukPickRadio,
  ukSelectCountry,
  ukSelectOption,
} from "./fillers.js";
import { UK_DOCUMENTS_FILLER, UK_PAGE_FILLERS } from "./page-bindings.js";

type WidgetMode = "missing" | "disabled" | "check_failure" | "label_mismatch" | "working" | "wrapped_label" | "delayed_label";

class FakeLocator {
  private checked = false;
  private value = "";

  public constructor(
    private readonly mode: WidgetMode,
    private readonly id = "control-1",
    private readonly label = "Yes",
    private readonly wrappedLabel = "",
  ) {}

  public async count(): Promise<number> {
    return this.mode === "missing" ? 0 : 1;
  }

  public first(): FakeLocator {
    return this;
  }

  public nth(_index: number): FakeLocator {
    return this;
  }

  public async getAttribute(name: string): Promise<string | null> {
    return name === "id" ? this.id : null;
  }

  public async textContent(): Promise<string> {
    if (this.mode === "missing") return null as unknown as string;
    return this.mode === "label_mismatch" ? "Other" : this.label;
  }

  public async isChecked(): Promise<boolean> {
    return this.checked;
  }

  public async isDisabled(): Promise<boolean> {
    return this.mode === "disabled";
  }

  public async isVisible(): Promise<boolean> {
    return this.mode !== "missing";
  }

  public async check(): Promise<void> {
    if (this.mode === "check_failure") throw new Error("synthetic check failure");
    this.checked = true;
  }

  public async fill(nextValue: string): Promise<void> {
    if (this.mode === "check_failure") throw new Error("synthetic fill failure");
    this.value = nextValue;
  }

  public async press(): Promise<void> {}

  public async inputValue(): Promise<string> {
    return this.value || "existing";
  }

  public async selectOption(value: unknown): Promise<string[]> {
    if (this.mode === "check_failure") throw new Error("synthetic select failure");
    const label = (value as { label?: unknown } | null)?.label;
    this.value = typeof value === "string" ? value : typeof label === "string" ? label : "selected";
    return [this.value];
  }

  public async evaluate<T>(): Promise<T> {
    return (this.mode === "wrapped_label" ? this.wrappedLabel : "") as T;
  }

  public async waitFor(): Promise<void> {
    if (this.mode === "missing") throw new Error("missing widget");
  }
}

class FakePage {
  private waitedMs = 0;

  public constructor(
    private readonly mode: WidgetMode,
    private readonly label = "Yes",
    private readonly wrappedLabel = "",
  ) {}

  public locator(selector: string): FakeLocator {
    const label = this.mode === "delayed_label" && this.waitedMs < 100 ? "Other" : this.label;
    if (selector.startsWith("label[for=")) {
      return new FakeLocator(this.mode === "wrapped_label" ? "missing" : this.mode, "label-1", label);
    }
    if (selector.includes("input[type=\"radio\"]") || selector.includes("input[type=\"checkbox\"]")) {
      return new FakeLocator(this.mode, "control-1", label, this.wrappedLabel);
    }
    if (selector.startsWith("#")) return new FakeLocator(this.mode);
    return new FakeLocator("missing");
  }

  public async waitForTimeout(durationMs = 0): Promise<void> {
    this.waitedMs += durationMs;
  }
}

/** Records selectors and answers each radio group with its own label. */
class RecordingPage extends FakePage {
  public readonly selectors: string[] = [];
  private currentLabel = "";
  private readonly controls = new Map<string, FakeLocator>();

  public constructor(private readonly labelsByGroup: Record<string, string>) {
    super("working");
  }

  public override locator(selector: string): FakeLocator {
    this.selectors.push(selector);
    const unescaped = selector.split("\\").join("");
    const group = Object.keys(this.labelsByGroup).find(
      (name) => unescaped.includes(`name="${name}"`) || unescaped.includes(`name^="${name}"`),
    );
    if (group) this.currentLabel = this.labelsByGroup[group];
    if (group || selector.startsWith("label[for=")) {
      return new FakeLocator("working", "control-1", this.currentLabel);
    }
    // Country selects are absent, so reaching one surfaces as "not found".
    if (selector === "#parent_nationalityAtApplicantsBirthRef") return new FakeLocator("missing");
    // Keep one control per id so a selected value can be read back.
    const existing = this.controls.get(selector);
    if (existing) return existing;
    const control = super.locator(selector);
    this.controls.set(selector, control);
    return control;
  }

  public valueOf(selector: string): Promise<string> | undefined {
    return this.controls.get(selector)?.inputValue();
  }
}

const asPage = (page: FakePage): Page => page as unknown as Page;

const UK_PARENT_ANSWERS = {
  mother_given_names: "Xiao Nuan",
  mother_surname: "Chen",
};

test("UK parent page selects the nationality at birth when it changed", async () => {
  const page = new RecordingPage({ "parent.relationshipRef": "Mother", "parent.hadAlwaysSameNationality": "No" });
  await assert.rejects(
    UK_PAGE_FILLERS.parentOneDetails(asPage(page), {
      ...UK_PARENT_ANSWERS,
      mother_had_always_same_nationality: "no",
      mother_nationality_at_birth: "HKG",
    }),
    /Country select "#parent_nationalityAtApplicantsBirthRef" was not found/,
  );
});

test("UK parent page leaves the nationality at birth alone when it never changed", async () => {
  const page = new RecordingPage({ "parent.relationshipRef": "Mother", "parent.hadAlwaysSameNationality": "Yes" });
  await UK_PAGE_FILLERS.parentOneDetails(asPage(page), {
    ...UK_PARENT_ANSWERS,
    mother_had_always_same_nationality: "yes",
    mother_nationality_at_birth: "HKG",
  });
  assert.ok(!page.selectors.includes("#parent_nationalityAtApplicantsBirthRef"));
});

test("unknown-page control description lists controls without values", async () => {
  const page = {
    evaluate: async () => ['textarea:textarea #accommodationPlan "Where will you stay"', "input:radio #a_true [name=a] \"Yes\""],
  } as unknown as Page;
  assert.equal(
    await describeUkFormControls(page),
    'textarea:textarea #accommodationPlan "Where will you stay"; input:radio #a_true [name=a] "Yes"',
  );
  assert.equal((await describeUkFormControls(page, 20)).length, 20);
  const broken = { evaluate: async () => { throw new Error("detached"); } } as unknown as Page;
  assert.equal(await describeUkFormControls(broken), "");
});

test("UK accommodation plans page fills #plans from the accommodation plan answer", async () => {
  const page = new RecordingPage({});
  await UK_PAGE_FILLERS.accommodationPlans(asPage(page), { uk_accommodation_plan: "Hotel in London" });
  assert.equal(await page.valueOf("#plans"), "Hotel in London");
});

test("UK espionage page answers No and acknowledges the guidance", async () => {
  const page = new RecordingPage({
    espionageInvolvement: "No",
    readAllInfo: "I have read all of the information about espionage and sabotage, including the guidance",
  });
  await UK_PAGE_FILLERS.standardEspionage(asPage(page), { espionage_involvement: "no", espionage_details: "x" });
  const unescaped = page.selectors.map((selector) => selector.split("\\").join(""));
  assert.ok(unescaped.some((selector) => selector.includes('name="espionageInvolvement"')));
  assert.ok(unescaped.some((selector) => selector.includes('name^="readAllInfo"')));
  assert.ok(!page.selectors.includes("#espionageDetails"));
});

test("UK employment history ticks 'none' when the applicant has not worked in those jobs", async () => {
  const page = new RecordingPage({ none: "I have not worked in any of the jobs listed above" });
  await UK_PAGE_FILLERS.standardEmploymentHistory(asPage(page), { has_relevant_employment: "no" });
  const unescaped = page.selectors.map((selector) => selector.split("\\").join(""));
  assert.ok(unescaped.some((selector) => selector.includes('name^="none"')));
});

test("UK employment history reads comma-separated categories and the shared details", async () => {
  const page = new RecordingPage({
    media: "Media organisations",
    judiciary: "Judiciary (including work as a judge or magistrate)",
  });
  await UK_PAGE_FILLERS.standardEmploymentHistory(asPage(page), {
    has_relevant_employment: "yes",
    employment_history_categories: "media,judiciary",
    employment_history_details: "Reporter 2015-2018",
  });
  assert.equal(await page.valueOf("#mediaDetails"), "Reporter 2015-2018");
  assert.equal(await page.valueOf("#judiciaryDetails"), "Reporter 2015-2018");
});

test("UK accommodation plans page fails without a plan", async () => {
  await assert.rejects(
    UK_PAGE_FILLERS.accommodationPlans(asPage(new RecordingPage({})), {}),
    /accommodation plan is required/,
  );
});

const COMPANION_SELECT = "#travellingWithOtherPeopleRelationshipStatusRef";

test("UK companion page selects the official relationship label for the stored code", async () => {
  const page = new RecordingPage({ isTravellingWithSomeOneNotPartnerOrSpouse: "Yes" });
  await UK_PAGE_FILLERS.travellingWithOtherPeopleDetails(asPage(page), {
    travelling_with_non_partner: "yes",
    companion_given_names: "Li",
    companion_surname: "Wang",
    companion_relationship: "friend",
  });
  assert.equal(await page.valueOf(COMPANION_SELECT), "Friend");
});

test("UK companion page touches no companion control when travelling alone", async () => {
  const page = new RecordingPage({ isTravellingWithSomeOneNotPartnerOrSpouse: "No" });
  await UK_PAGE_FILLERS.travellingWithOtherPeopleDetails(asPage(page), {
    travelling_with_non_partner: "no",
    companion_relationship: "friend",
  });
  assert.ok(!page.selectors.some((selector) => selector === COMPANION_SELECT || selector === "#givenName"));
});

test("radio matching falls back to the option value when the label was reworded", async () => {
  await ukPickRadio(
    asPage(new FakePage("label_mismatch")),
    "purposeRef",
    "Tourism (including visiting family and friends)",
    { fallbackValue: "tourism" },
  );
});

test("an unmatched radio error lists the labels on the page", async () => {
  await assert.rejects(
    ukPickRadio(asPage(new FakePage("label_mismatch")), "choice", "Yes"),
    /options on the page: "Other"/,
  );
});

test("radio widgets fail when the requested label is missing", async () => {
  await assert.rejects(
    ukPickRadio(asPage(new FakePage("label_mismatch")), "choice", "Yes"),
    (error: unknown) =>
      error instanceof Error &&
      "diagnosticCode" in error &&
      error.diagnosticCode === "radio_option_unmatched",
  );
});

test("purpose radio matching normalizes line breaks and non-breaking spaces", async () => {
  await ukPickRadio(
    asPage(new FakePage("working", "Tourism (including\u00a0visiting\n family and friends)")),
    "purposeRef",
    "Tourism (including visiting family and friends)",
  );
});

test("radio matching falls back to a wrapped label without a for/id association", async () => {
  await ukPickRadio(
    asPage(new FakePage("wrapped_label", "", "Tourism (including visiting family and friends)")),
    "purposeRef",
    "Tourism (including visiting family and friends)",
  );
});

test("radio matching waits briefly for an option that renders after the group", async () => {
  await ukPickRadio(
    asPage(new FakePage("delayed_label", "Tourism (including visiting family and friends)")),
    "purposeRef",
    "Tourism (including visiting family and friends)",
  );
});

test("UK purpose binding selects the official tourism option in purposeRef", async () => {
  await UK_PAGE_FILLERS.purposeOfVisitForVV(
    asPage(new FakePage("working", "Tourism (including visiting family and friends)")),
    { purpose_of_visit: "tourism" },
  );
});

test("disabled radio widgets fail unless the requested value was already checked", async () => {
  await assert.rejects(
    ukPickRadio(asPage(new FakePage("disabled")), "choice", "Yes"),
    (error: unknown) =>
      error instanceof Error && "diagnosticCode" in error && error.diagnosticCode === "radio_disabled",
  );
});

test("missing radio groups produce an allowlisted diagnostic", async () => {
  await assert.rejects(
    ukPickRadio(asPage(new FakePage("missing")), "purposeRef", "Tourism"),
    (error: unknown) =>
      error instanceof Error && "diagnosticCode" in error && error.diagnosticCode === "radio_group_missing",
  );
});

test("disabled checkbox widgets fail instead of being silently ignored", async () => {
  await assert.rejects(
    ukPickCheckboxes(asPage(new FakePage("disabled", "Passport")), "documents", ["Passport"]),
    /disabled/,
  );
});

test("boolean radio check failures propagate", async () => {
  await assert.rejects(
    ukPickBooleanRadio(asPage(new FakePage("check_failure")), "choice", true),
    /synthetic check failure/,
  );
});

test("non-empty text and select values fail when controls are absent", async () => {
  const page = asPage(new FakePage("missing"));
  await assert.rejects(ukFillText(page, "email", "person@example.test"), /not found/);
  await assert.rejects(ukSelectOption(page, "currency", "GBP"), /not found/);
  await assert.rejects(ukSelectCountry(page, "country", "SGP"), /not found/);
});

test("malformed dates fail instead of disappearing from the form", async () => {
  await assert.rejects(
    ukFillDateSplit(asPage(new FakePage("working")), "dateOfBirth", "not-a-date"),
    /expected YYYY-MM-DD/,
  );
});

test("documents skip disabled rows but propagate enabled checkbox failures", async () => {
  await UK_DOCUMENTS_FILLER(asPage(new FakePage("disabled")), {});
  await assert.rejects(
    UK_DOCUMENTS_FILLER(asPage(new FakePage("check_failure")), {}),
    /synthetic check failure/,
  );
});
