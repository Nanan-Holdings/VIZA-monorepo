# Smoke tests

Read-only Playwright checks against the live site: key routes return 200, home has no console errors or broken
same-site assets, OG and Twitter tags are present and the og:image loads, the main CTA is visible, forms are present
(never submitted on production). Config: `smoke.config.json`.

- CI: GitHub Actions on pull requests and pushes to main (`.github/workflows/smoke.yml`).
- Nightly: runs on the build pool through `kelin-build` and posts to Slack only when something breaks
  (fleet/smoke/nightly.py in the Kelin-Studio workspace).
- Never run on a laptop. Use `kelin-build <repo> -- 'bash <this folder>/run.sh'`.
- Point at a preview: `SMOKE_BASE_URL=https://preview-url bash run.sh`.
