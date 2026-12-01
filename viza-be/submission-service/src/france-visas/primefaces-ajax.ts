/**
 * PrimeFaces / JSF AJAX helpers for the France-Visas step pages.
 *
 * France-Visas is built on Jakarta Faces with PrimeFaces widgets. Filling
 * a cascading select naively (setting `<select>.value` and firing a
 * synthetic `change` event) does NOT trigger the server-side postback
 * that rebuilds dependent dropdowns. Discovered during the live walk
 * 2026-04-24 — only calls through the PrimeFaces widget's
 * `triggerChange()` method actually fire the JSF AJAX cycle.
 *
 * Working pattern (confirmed):
 *   1. `widget.selectValue(value)` — updates visible UI and native <select>
 *   2. `widget.triggerChange()` — dispatches the JSF AJAX `change` behavior,
 *      server rebuilds dependent selects, browser replaces their options
 *   3. Wait for the POST request to `stepN.xhtml` to complete before
 *      reading downstream option lists.
 *
 * Side effect: every postback can CLEAR downstream selects that were set
 * before the cascade stabilized (observed: travel-document reset after a
 * later destination change). The orchestrator must re-fill dependent
 * fields AFTER their upstream cascade has settled, not before.
 */

import type { Page } from "@playwright/test";
import { NavigationError } from "./errors";

function pageLiteral(value: string | readonly string[] | boolean): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

/**
 * Wait until a PrimeFaces widget is registered with the API we need.
 * Conditionally-revealed widgets (e.g. businessSegment after occupation
 * selection) appear only after the AJAX postback re-renders the DOM AND
 * PrimeFaces re-runs its widget bootstrap — that bootstrap is async.
 */
async function waitForPrimeFacesWidget(
  page: Page,
  widgetVar: string,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const exists = await page.evaluate(`(() => {
        const widgetVar = ${pageLiteral(widgetVar)};
        const widget = window.PrimeFaces && window.PrimeFaces.widgets
          ? window.PrimeFaces.widgets[widgetVar]
          : undefined;
        return !!(widget && typeof widget.selectValue === "function" && typeof widget.triggerChange === "function");
      })()`);
    if (exists) return true;
    await page.waitForTimeout(300);
  }
  return false;
}

/**
 * Select a value on a PrimeFaces SelectOneMenu widget AND fire the JSF
 * AJAX postback. Waits for the corresponding POST to complete.
 *
 * @param page - Playwright page on a JSF step page.
 * @param widgetVar - The PrimeFaces widget variable (e.g.
 *   `widget_formStep1_visas_selected_nationality`).
 * @param value - The option value to select (not the label).
 */
export async function selectPrimeFacesOption(
  page: Page,
  widgetVar: string,
  value: string,
  options: { postbackTimeoutMs?: number; widgetWaitMs?: number } = {},
): Promise<void> {
  const timeoutMs = options.postbackTimeoutMs ?? 15_000;
  const widgetWaitMs = options.widgetWaitMs ?? 5_000;
  const url = page.url();

  // One browser round trip in the common case: select straight away when the
  // widget is registered. The worker talks to a remote browser, so every
  // extra page call costs a full network round trip.
  const trySelect = async (): Promise<boolean> => {
    const postbackPromise = page.waitForResponse(
      (res) => res.url() === url && res.request().method() === "POST",
      { timeout: timeoutMs },
    ).catch(() => null);
    const selected = await page.evaluate(`(() => {
        const widgetVar = ${pageLiteral(widgetVar)};
        const value = ${pageLiteral(value)};
        const widget = window.PrimeFaces && window.PrimeFaces.widgets
          ? window.PrimeFaces.widgets[widgetVar]
          : undefined;
        if (!widget || typeof widget.selectValue !== "function" || typeof widget.triggerChange !== "function") {
          return false;
        }
        widget.selectValue(value);
        widget.triggerChange();
        return true;
      })()`) as boolean;
    if (selected) await postbackPromise;
    return selected;
  };

  if (await trySelect()) return;

  // Conditionally-rendered widgets aren't yet registered when this is
  // called right after their gating field changes — wait briefly for the
  // PrimeFaces bootstrap to register them before failing.
  const widgetReady = await waitForPrimeFacesWidget(page, widgetVar, widgetWaitMs);
  if (!widgetReady || !(await trySelect())) {
    throw new NavigationError(
      `PrimeFaces widget "${widgetVar}" could not be updated to value "${value}": widget not found or missing API`,
      { url, details: { widgetVar, value } },
    );
  }
}

/**
 * Set a plain JSF text input and fire input/change/blur events. No AJAX
 * postback is expected — JSF text fields typically validate on submit,
 * not on change. Upstream cascade postbacks CAN reset text fields, so
 * callers should set text values AFTER all surrounding selects have
 * stabilized.
 */
export async function setJsfTextInput(
  page: Page,
  fieldName: string,
  value: string,
): Promise<void> {
  const result = await page.evaluate(`(() => {
      const fieldName = ${pageLiteral(fieldName)};
      const value = ${pageLiteral(value)};
      const escaped = fieldName.replace(/"/g, '\\"');
      const el = document.querySelector('input[name="' + escaped + '"]');
      if (!el) return { ok: false };
      el.focus();
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.dispatchEvent(new Event("blur", { bubbles: true }));
      return { ok: true, value: el.value };
    })()`) as { ok: boolean; value?: string };

  if (!result.ok) {
    throw new NavigationError(
      `JSF text input "${fieldName}" not found`,
      { url: page.url(), details: { fieldName } },
    );
  }
}

/**
 * Set several JSF text inputs in ONE browser round trip, in order, with the
 * same events as `setJsfTextInput`. Entries whose value is undefined or null
 * are skipped (optional fields); an empty string is written. Throws, naming
 * every missing field, if any target input is absent.
 */
export async function setJsfTextInputs(
  page: Page,
  entries: ReadonlyArray<readonly [fieldName: string, value: string | null | undefined]>,
): Promise<void> {
  const writes = entries.filter((entry): entry is readonly [string, string] => typeof entry[1] === "string");
  if (writes.length === 0) return;
  const missing = await page.evaluate(`(() => {
      const writes = JSON.parse(${pageLiteral(JSON.stringify(writes))});
      const missing = [];
      for (const [fieldName, value] of writes) {
        const escaped = fieldName.replace(/"/g, '\\"');
        const el = document.querySelector(
          'input[name="' + escaped + '"], textarea[name="' + escaped + '"]',
        );
        if (!el) { missing.push(fieldName); continue; }
        el.focus();
        el.value = value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        el.dispatchEvent(new Event("blur", { bubbles: true }));
      }
      return missing;
    })()`) as string[];

  if (missing.length > 0) {
    throw new NavigationError(
      `JSF text input "${missing.join('", "')}" not found`,
      { url: page.url(), details: { fieldName: missing[0], missingFields: missing } },
    );
  }
}

/**
 * Select a PrimeFaces radio-button group value. Radio groups aren't
 * SelectOneMenu widgets — use the input's native click to trigger JSF
 * behaviors cleanly.
 */
export async function selectPrimeFacesRadio(
  page: Page,
  baseName: string,
  value: "Yes" | "No",
): Promise<void> {
  const index = value === "Yes" ? "0" : "1";
  await page.evaluate(`(() => {
      const baseName = ${pageLiteral(baseName)};
      const index = ${pageLiteral(index)};
      const escaped = baseName.replace(/"/g, '\\"');
      const el = document.querySelector('input[name="' + escaped + '"][id$=":' + index + '"]');
      if (el) el.click();
    })()`);
}

/**
 * Toggle a single checkbox by name. Pass `checked=true` to ensure it's on,
 * `false` to ensure it's off — idempotent.
 */
export async function setJsfCheckbox(
  page: Page,
  name: string,
  checked: boolean,
): Promise<void> {
  await page.evaluate(`(() => {
      const name = ${pageLiteral(name)};
      const checked = ${pageLiteral(checked)};
      const escaped = name.replace(/"/g, '\\"');
      const el = document.querySelector('input[type="checkbox"][name="' + escaped + '"]');
      if (!el) return;
      if (el.checked !== checked) el.click();
    })()`);
}

/**
 * Check one or more options in a PrimeFaces checkbox group (like
 * `formStep5:autoFundings`). The group name is shared by multiple inputs
 * with id suffixes `:0`, `:1`, etc.; values are matched by the `value` attr.
 */
export async function setJsfCheckboxGroup(
  page: Page,
  groupName: string,
  values: readonly string[],
): Promise<void> {
  await page.evaluate(`(() => {
      const groupName = ${pageLiteral(groupName)};
      const values = ${pageLiteral(values)};
      const escaped = groupName.replace(/"/g, '\\"');
      const inputs = Array.from(
        document.querySelectorAll('input[type="checkbox"][name="' + escaped + '"]'),
      );
      for (const input of inputs) {
        const shouldCheck = values.includes(input.value);
        if (input.checked !== shouldCheck) input.click();
      }
    })()`);
}

/**
 * Tick exactly the options of a checkbox group whose `<label for=…>` text
 * matches one of `labels` (case and spacing ignored), for groups whose
 * option values were never recorded. Each click posts back and re-renders the
 * group, which can undo a click made before it finished, so options are
 * changed one at a time with a JSF wait in between, then checked again.
 * Returns the wanted labels that are not ticked at the end (no such option,
 * or it would not stay ticked), so the caller can fail instead of silently
 * dropping an answer.
 */
export async function setJsfCheckboxGroupByLabel(
  page: Page,
  groupName: string,
  labels: readonly string[],
): Promise<string[]> {
  const readOrClick = (clickIndex: number | null) => page.evaluate(`(() => {
      const groupName = ${pageLiteral(groupName)};
      const wanted = ${pageLiteral(labels)};
      const clickIndex = ${clickIndex === null ? "null" : String(clickIndex)};
      const norm = (text) => String(text || "").split(/\\s+/).join(" ").trim().toLowerCase();
      const escaped = groupName.replace(/"/g, '\\"');
      const inputs = Array.from(
        document.querySelectorAll('input[type="checkbox"][name="' + escaped + '"]'),
      );
      if (clickIndex !== null && inputs[clickIndex]) inputs[clickIndex].click();
      return inputs.map((input) => {
        const label = input.id ? document.querySelector('label[for="' + CSS.escape(input.id) + '"]') : null;
        const text = norm(label ? label.textContent : "");
        return { match: wanted.find((w) => norm(w) === text) ?? null, checked: input.checked };
      });
    })()`) as Promise<Array<{ match: string | null; checked: boolean }>>;

  let options = await readOrClick(null);
  // At most one pass per option, plus one retry each for a click that was undone.
  for (let attempt = 0; attempt < options.length * 2; attempt += 1) {
    const next = options.findIndex((option) => option.checked !== (option.match !== null));
    if (next < 0) break;
    await readOrClick(next);
    await waitForJsfIdle(page);
    options = await readOrClick(null);
  }
  const ticked = new Set(options.filter((option) => option.checked && option.match).map((option) => option.match));
  return labels.filter((label) => !ticked.has(label));
}

/** Names of the visible, editable text boxes in a JSF form, in page order. */
export async function listVisibleTextFields(page: Page, formId: string): Promise<string[]> {
  return (await page.evaluate(`(() => {
      const form = document.getElementById(${pageLiteral(formId)});
      if (!form) return [];
      return Array.from(form.querySelectorAll('input[type="text"], input:not([type]), textarea'))
        .filter((el) => el.name && !el.disabled && !el.readOnly && el.getClientRects().length > 0)
        .map((el) => el.name);
    })()`)) as string[];
}

/** Names of the visible, editable text boxes on the page that are still empty. */
export async function listEmptyVisibleTextFields(page: Page): Promise<string[]> {
  return (await page.evaluate(`(() => Array.from(
      document.querySelectorAll('form input[type="text"], form input:not([type]), form textarea'))
      .filter((el) => el.name && !el.disabled && !el.readOnly && el.getClientRects().length > 0
        && String(el.value || "").trim() === "")
      .map((el) => el.name)
      .slice(0, 20))()`)) as string[];
}

/**
 * Waits until no PrimeFaces/jQuery AJAX request is queued or in flight, and
 * the page has stayed that way for `quietMs`. (Playwright's "networkidle"
 * load state can't do this: once reached at page load it returns at once,
 * so it never waited for the postbacks a click starts.) Gives up quietly
 * after `timeoutMs`.
 */
export async function waitForJsfIdle(
  page: Page,
  options: { quietMs?: number; timeoutMs?: number } = {},
): Promise<void> {
  const quietMs = options.quietMs ?? 300;
  const deadline = Date.now() + (options.timeoutMs ?? 15_000);
  let quietSince = Date.now();
  while (Date.now() < deadline) {
    const busy = (await page.evaluate(`(() => {
        const queue = window.PrimeFaces && window.PrimeFaces.ajax && window.PrimeFaces.ajax.Queue;
        const queued = !!queue && typeof queue.isEmpty === "function" && !queue.isEmpty();
        const jq = window.jQuery;
        return queued || !!(jq && jq.active > 0);
      })()`).catch(() => false)) as boolean;
    if (busy) quietSince = Date.now();
    else if (Date.now() - quietSince >= quietMs) return;
    await page.waitForTimeout(100);
  }
}
