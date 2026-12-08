// Kelin smoke suite. Read-only: never submits a form on production, only checks it is there.
// Config: ../smoke.config.json  { name, baseUrl, routes[], cta?, forms?[], ogRoutes?[], ignoreConsole?[], ignoreRequests?[] }
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const cfg = JSON.parse(readFileSync(new URL('../smoke.config.json', import.meta.url), 'utf8'));
const routes = cfg.routes && cfg.routes.length ? cfg.routes : ['/'];
const ogRoutes = cfg.ogRoutes || ['/'];

// Third-party noise that is not our bug.
const NOISE = [
  /googletagmanager|google-analytics|googleadservices|doubleclick|facebook\.(net|com)|clarity\.ms|posthog|vercel-insights|vitals\.vercel|cloudflareinsights|challenges\.cloudflare|turnstile|adsbygoogle|pagead|sentry|tiktok|linkedin|licdn|hotjar|youtube|ytimg/i,
  /Failed to load resource: net::ERR_(BLOCKED_BY_CLIENT|FAILED|ABORTED)/i,
  /Content Security Policy.*(googletagmanager|google|facebook|clarity)/i,
  /ResizeObserver loop/i,
  ...(cfg.ignoreConsole || []).map((s) => new RegExp(s, 'i')),
];
const noisy = (t) => NOISE.some((r) => r.test(t));

for (const route of routes) {
  test(`route ${route}: returns 200 and renders`, async ({ page }) => {
    const res = await page.goto(route, { waitUntil: 'domcontentloaded' });
    expect(res, 'no response').not.toBeNull();
    expect(res.status(), `${route} status`).toBe(200);
    const title = await page.title();
    expect(title.trim().length, 'empty <title>').toBeGreaterThan(2);
    const text = (await page.locator('body').innerText()).trim();
    expect(text.length, 'blank page').toBeGreaterThan(50);
    expect(text, 'error page text').not.toMatch(/Application error: a (client|server)-side exception|This page could not be found\.|Internal Server Error/);
  });
}

test('home: no console errors or broken same-site requests', async ({ page, baseURL }) => {
  const errors = [];
  const bad = [];
  page.on('console', (m) => { if (m.type() === 'error' && !noisy(m.text() + ' ' + (m.location().url || ''))) errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => { if (!noisy(String(e))) errors.push('pageerror: ' + String(e).slice(0, 300)); });
  const ignoreReq = (cfg.ignoreRequests || []).map((s) => new RegExp(s, 'i'));
  page.on('response', (r) => {
    const u = r.url();
    if (!u.startsWith(baseURL) || r.status() < 400) return;
    if (ignoreReq.some((x) => x.test(u))) return;
    if (r.request().resourceType() === 'document' || ['script', 'stylesheet', 'image', 'font'].includes(r.request().resourceType())) bad.push(`${r.status()} ${u}`);
  });
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  expect(errors, 'console errors').toEqual([]);
  expect(bad, 'broken same-site assets').toEqual([]);
});

for (const route of ogRoutes) {
  test(`og tags ${route}`, async ({ page, request }) => {
    await page.goto(route, { waitUntil: 'domcontentloaded' });
    const meta = async (sel) => (await page.locator(sel).first().getAttribute('content').catch(() => null)) || '';
    expect(await meta('meta[property="og:title"]'), 'og:title').not.toBe('');
    expect(await meta('meta[property="og:description"]'), 'og:description').not.toBe('');
    expect(await meta('meta[name="description"]'), 'meta description').not.toBe('');
    const img = await meta('meta[property="og:image"]');
    expect(img, 'og:image absolute https').toMatch(/^https:\/\//);
    expect(await meta('meta[name="twitter:card"]'), 'twitter:card').not.toBe('');
    const r = await request.get(img);
    // 429/403 from the pool's shared IP is bot protection answering, not a missing image.
    if ([429, 403].includes(r.status())) return;
    expect(r.status(), `og:image ${img}`).toBe(200);
    expect(r.headers()['content-type'] || '', 'og:image type').toMatch(/^image\//);
  });
}

if (cfg.cta) {
  test('main CTA is visible and links somewhere', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const el = page.locator(cfg.cta).locator('visible=true').first();
    await expect(el, `CTA ${cfg.cta}`).toBeVisible();
    const href = await el.getAttribute('href');
    if (href !== null) expect(href.trim(), 'CTA href').not.toMatch(/^(#|javascript:)?$/);
  });
}

for (const f of cfg.forms || []) {
  test(`form present: ${f.route} ${f.selector}`, async ({ page }) => {
    const res = await page.goto(f.route, { waitUntil: 'domcontentloaded' });
    expect(res.status()).toBe(200);
    const form = page.locator(f.selector).first();
    await expect(form, 'form').toBeVisible();
    await expect(form.locator('input:not([type=hidden]):not([type=checkbox]), textarea').first(), 'form has a field').toBeVisible();
    await expect(form.locator('button[type=submit], input[type=submit], button:not([type])').first(), 'form has a submit').toBeVisible();
  });
}
