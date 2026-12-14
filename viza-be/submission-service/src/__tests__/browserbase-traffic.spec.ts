import assert from "node:assert/strict";
import test from "node:test";
import { proxyAllowedForAttempt, shouldBlockProxyTraffic } from "../browserbase-traffic.js";

test("blocks text fonts and analytics that only cost proxy traffic", () => {
  for (const url of [
    "https://tdac.immigration.go.th/arrival-card/assets/fonts/OpenSans.ttf",
    "https://eservices.ica.gov.sg/sgarrivalcard/fonts/Inter-Bold.woff2?v=3",
    "https://etravel.gov.ph/fonts/CerebriSansPro-Bold.otf",
    "https://www.googletagmanager.com/gtag/js?id=G-1",
    "https://assets.wogaa.sg/scripts/wogaa.js",
    "https://static.cloudflareinsights.com/beacon.min.js",
  ]) {
    assert.equal(shouldBlockProxyTraffic(url), true, url);
  }
});

test("keeps icon fonts, Cloudflare challenges, pages, scripts and images", () => {
  for (const url of [
    "https://tdac.immigration.go.th/arrival-card/material-icons-fill.woff2",
    "https://eservices.ica.gov.sg/sgarrivalcard/webfonts/fa-solid-900.woff2",
    "https://challenges.cloudflare.com/turnstile/v0/api.js",
    "https://imigresen-online.imi.gov.my/mdac/main",
    "https://imigresen-online.imi.gov.my/mdac/captcha/slider.png",
    "https://etravel.gov.ph/qr-code?id=9fc6d490-50a8-4a45-babd-eec233c79243",
    "https://tdac.immigration.go.th/arrival-card/main.js",
    "https://example.gov/fonts-guide.html",
  ]) {
    assert.equal(shouldBlockProxyTraffic(url), false, url);
  }
});

test("a country can skip the proxy on its first queue attempt only", () => {
  assert.equal(proxyAllowedForAttempt(1, 1), true);
  assert.equal(proxyAllowedForAttempt(2, 1), false);
  assert.equal(proxyAllowedForAttempt(2, 2), true);
  assert.equal(proxyAllowedForAttempt(2, 3), true);
  assert.equal(proxyAllowedForAttempt(2, undefined), true);
});
