import assert from "node:assert/strict";
import test from "node:test";
import { isRetryablePortalErrorCode } from "../portal-retry.js";

test("an official site rejecting the applicant's answers is not retried", () => {
  for (const code of [
    "tdac_official_form_validation_failed",
    "mdac_official_form_validation_failed",
    "tdac_official_dropdown_option_not_found",
    "vn_prearrival_invalid_evisa_number",
  ]) {
    assert.equal(isRetryablePortalErrorCode(code), false, code);
  }
});

test("transient official-site problems are still retried", () => {
  for (const code of [
    "tdac_form_not_loaded",
    "tdac_cloudflare_not_cleared",
    "tdac_final_confirmation_not_reached",
    "mdac_official_portal_blocked",
    "mdac_slider_captcha_not_accepted",
  ]) {
    assert.equal(isRetryablePortalErrorCode(code), true, code);
  }
});
