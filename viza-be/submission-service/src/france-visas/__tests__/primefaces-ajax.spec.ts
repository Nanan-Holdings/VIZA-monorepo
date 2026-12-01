import assert from "node:assert/strict";
import test from "node:test";
import { chromium, type Browser } from "@playwright/test";
import type { FvStep5Answers } from "../field-mappings";
import { selectPrimeFacesOption, setJsfTextInputs } from "../primefaces-ajax";

async function launch(t: test.TestContext): Promise<Browser | null> {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    t.skip("Playwright Chromium is not installed here");
    return null;
  }
}

test("setJsfTextInputs writes every field in order, skips optional blanks and fires change", async (t) => {
  const browser = await launch(t);
  if (!browser) return;
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <input name="f:a" value="old"><input name="f:b"><input name="f:c" value="keep">
      <script>
        window.changes = [];
        document.addEventListener("change", (e) => window.changes.push(e.target.name), true);
      </script>`);

    await setJsfTextInputs(page, [
      ["f:a", "Alpha"],
      ["f:c", undefined],
      ["f:b", 'quote " and <tag>'],
    ]);

    assert.deepEqual(
      await page.locator("input").evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value)),
      ["Alpha", 'quote " and <tag>', "keep"],
    );
    assert.deepEqual(await page.evaluate("window.changes"), ["f:a", "f:b"]);
  } finally {
    await browser.close();
  }
});

test("setJsfTextInputs names every missing field", async (t) => {
  const browser = await launch(t);
  if (!browser) return;
  try {
    const page = await browser.newPage();
    await page.setContent(`<input name="f:a">`);
    await assert.rejects(
      setJsfTextInputs(page, [
        ["f:a", "x"],
        ["f:missing1", "y"],
        ["f:missing2", ""],
      ]),
      /f:missing1", "f:missing2/,
    );
    assert.equal(await page.inputValue('input[name="f:a"]'), "x");
  } finally {
    await browser.close();
  }
});

test("step 5 fills the description box that ticking Other funding reveals", async (t) => {
  const browser = await launch(t);
  if (!browser) return;
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <form id="formStep5">
        <input type="checkbox" name="formStep5:cbxHasAutoFunding_input">
        <input type="checkbox" name="formStep5:autoFundings" value="ARG">
        <input type="checkbox" name="formStep5:autoFundings" value="AUT">
        <input name="formStep5:visas-input-application-representative-surname">
        <textarea name="formStep5:visas-input-funding-auto-other" style="display:none"></textarea>
      </form>
      <script>
        // Like the live portal: the box shows at once, then the postback that
        // is still in flight re-renders it empty.
        window.jQuery = { active: 0 };
        document.querySelector('[value="AUT"]').addEventListener("click", () => {
          window.jQuery.active = 1;
          setTimeout(() => { document.querySelector("textarea").style.display = ""; }, 200);
          setTimeout(() => {
            document.querySelector("textarea").outerHTML = '<textarea name="formStep5:visas-input-funding-auto-other"></textarea>';
            window.jQuery.active = 0;
          }, 700);
        });
      </script>`);

    const { fillStep5 } = await import("../fill-steps");
    await fillStep5(page, {
      cbxHasHostPerson: false,
      cbxHasHostOrganization: false,
      cbxHasPlaceOfApplication: false,
      cbxHasAutoFunding: true,
      cbxHasGuarantor: false,
      autoFundings: ["ARG", "AUT"],
      autoFundingOther: "Scholarship",
    });

    await page.waitForFunction("window.jQuery.active === 0");
    assert.equal(await page.inputValue("textarea"), "Scholarship");
    assert.equal(await page.inputValue('input[name$="representative-surname"]'), "");
  } finally {
    await browser.close();
  }
});

test("selectPrimeFacesOption selects a widget that registers late", async (t) => {
  const browser = await launch(t);
  if (!browser) return;
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <script>
        window.selected = null;
        window.PrimeFaces = { widgets: {} };
        setTimeout(() => {
          window.PrimeFaces.widgets.late = {
            selectValue: (v) => { window.selected = v; },
            triggerChange: () => {},
          };
        }, 400);
      </script>`);

    await selectPrimeFacesOption(page, "late", "FR", { postbackTimeoutMs: 200 });
    assert.equal(await page.evaluate("window.selected"), "FR");
    await assert.rejects(
      selectPrimeFacesOption(page, "never", "FR", { postbackTimeoutMs: 200, widgetWaitMs: 300 }),
      /widget not found/,
    );
  } finally {
    await browser.close();
  }
});

const STEP5_FUNDING_ONLY = {
  cbxHasHostPerson: false,
  cbxHasHostOrganization: false,
  cbxHasPlaceOfApplication: false,
  cbxHasAutoFunding: true,
  cbxHasGuarantor: false,
  autoFundings: ["AUT"],
  autoFundingOther: "Scholarship",
} as const;

test("step 5 fills the Other description when its box is already showing", async (t) => {
  const browser = await launch(t);
  if (!browser) return;
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <form id="formStep5">
        <input type="checkbox" name="formStep5:autoFundings" value="AUT">
        <input name="formStep5:visas-input-funding-auto-other">
      </form>`);
    const { fillStep5 } = await import("../fill-steps");
    await fillStep5(page, { ...STEP5_FUNDING_ONLY, autoFundings: ["AUT"] });
    assert.equal(await page.inputValue('input[name="formStep5:visas-input-funding-auto-other"]'), "Scholarship");
  } finally {
    await browser.close();
  }
});

test("step 5 stops when the Other description box never appears", async (t) => {
  const browser = await launch(t);
  if (!browser) return;
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <form id="formStep5"><input type="checkbox" name="formStep5:autoFundings" value="AUT"></form>`);
    const { fillStep5 } = await import("../fill-steps");
    await assert.rejects(fillStep5(page, { ...STEP5_FUNDING_ONLY, autoFundings: ["AUT"] }), /did not appear/);
  } finally {
    await browser.close();
  }
});

test("step 5 ticks the guarantor options by label and stops on a missing one", async (t) => {
  const browser = await launch(t);
  if (!browser) return;
  try {
    const page = await browser.newPage();
    const group = (labels: string[]) => `
      <form id="formStep5">
        ${labels.map((label, i) => `
          <input type="checkbox" id="g${i}" name="formStep5:otherGuarantorFundings" value="${i}">
          <label for="g${i}">  ${label} </label>`).join("")}
        <input name="formStep5:visas-input-funding-other-detail">
      </form>`;
    const guarantor: FvStep5Answers = {
      cbxHasHostPerson: false,
      cbxHasHostOrganization: false,
      cbxHasPlaceOfApplication: false,
      cbxHasAutoFunding: false,
      cbxHasGuarantor: true,
      guarantorFundings: ["ALL", "ARG"],
      guarantorName: "CHEN Jijun",
    };
    const { fillStep5 } = await import("../fill-steps");

    await page.setContent(group(["All expenses covered during stay", "Accommodation provided", "Transport costs paid", "Cash", "Other"]));
    await fillStep5(page, guarantor);
    const checked = await page.evaluate(() => Array.from(
      document.querySelectorAll<HTMLInputElement>('input[name="formStep5:otherGuarantorFundings"]'),
    ).map((input) => input.checked));
    assert.deepEqual(checked, [true, false, false, true, false]);
    assert.equal(await page.inputValue('input[name="formStep5:visas-input-funding-other-detail"]'), "CHEN Jijun");

    // A postback that re-renders the group undoes the earlier tick: it is redone.
    await page.setContent(group(["All expenses covered during stay", "Accommodation provided", "Transport costs paid", "Cash", "Other"]));
    await page.evaluate(() => {
      const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="formStep5:otherGuarantorFundings"]'));
      let undone = false;
      boxes[3].addEventListener("click", () => {
        if (!undone) { undone = true; boxes[0].checked = false; }
      });
    });
    await fillStep5(page, guarantor);
    const redone = await page.evaluate(() => Array.from(
      document.querySelectorAll<HTMLInputElement>('input[name="formStep5:otherGuarantorFundings"]'),
    ).map((input) => input.checked));
    assert.deepEqual(redone, [true, false, false, true, false]);

    await page.setContent(group(["Cash"]));
    await assert.rejects(
      fillStep5(page, guarantor),
      /guarantor options not ticked: All expenses covered during stay/,
    );
  } finally {
    await browser.close();
  }
});

test("the step 5 field recorder keeps field names and labels, never values", async (t) => {
  const browser = await launch(t);
  if (!browser) return;
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <form id="formStep5">
        <label for="g1">Guarantor surname</label>
        <input id="g1" name="formStep5:visas-input-guarantor-surname" maxlength="40" value="secret">
        <input name="formStep5:visas-input-applicant-hostPerson-surname" value="x">
      </form>`);
    const { captureStep5Fields } = await import("../run");
    const fields = await captureStep5Fields(page, /guarant|garant/i);
    assert.deepEqual(fields, [{
      name: "formStep5:visas-input-guarantor-surname",
      type: "text",
      label: "Guarantor surname",
      required: false,
      maxLength: 40,
      checked: null,
    }]);
    assert.doesNotMatch(JSON.stringify(fields), /secret/);
  } finally {
    await browser.close();
  }
});
