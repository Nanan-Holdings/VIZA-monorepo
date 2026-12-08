import { defineConfig } from '@playwright/test';
import { readFileSync } from 'node:fs';

const cfg = JSON.parse(readFileSync(new URL('./smoke.config.json', import.meta.url), 'utf8'));
const baseURL = (process.env.SMOKE_BASE_URL || cfg.baseUrl).replace(/\/$/, '');

export default defineConfig({
  testDir: './tests',
  timeout: 45_000,
  retries: 1,
  workers: 2,
  reporter: [['list'], ['json', { outputFile: 'results.json' }]],
  use: {
    baseURL,
    ignoreHTTPSErrors: false,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 KelinSmoke/1.0',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});
