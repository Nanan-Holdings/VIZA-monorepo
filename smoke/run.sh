#!/usr/bin/env bash
# Runs the smoke suite on a build-pool box: kelin-build --install none --dir <this folder's parent path> <repo> -- 'bash run.sh'
set -euo pipefail
cd "$(dirname "$0")"
# Own browser cache: the default folder is shared with every other Playwright user on the box and its install lock can hang.
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/kelin-smoke-pw}"
npm install --no-audit --no-fund --silent
npx playwright install chromium
npx playwright test "$@"
