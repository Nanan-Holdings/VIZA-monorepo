#!/usr/bin/env node
/**
 * Runs every live AI regression test (`*.live.test.ts`) against the real model.
 *
 *   npm run test:ai-live                 # all features
 *   npm run test:ai-live -- passport     # only files whose path contains "passport"
 *
 * DEEPSEEK_API_KEY comes from the shell or from .env.local and is never printed.
 * The tests use in-memory database stubs and synthetic data only, so nothing is
 * read from or written to Supabase.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const { loadEnvConfig } = require("@next/env");

loadEnvConfig(projectDir, true, { info: () => {}, error: console.error });

if (!process.env.DEEPSEEK_API_KEY?.trim()) {
  console.error(
    "DEEPSEEK_API_KEY is missing. Add it to viza-fe/internal-website/.env.local or set it in this shell."
  );
  process.exit(1);
}

const filters = process.argv.slice(2).map((filter) => filter.toLowerCase());
const searchRoots = ["app", "lib", "components", "hooks"];
const liveFiles = searchRoots
  .flatMap((root) => listLiveTests(path.join(projectDir, root)))
  .map((file) => path.relative(projectDir, file).split(path.sep).join("/"))
  .filter((file) => filters.every((filter) => file.toLowerCase().includes(filter)))
  .sort();

if (liveFiles.length === 0) {
  console.error(`No live AI tests match: ${filters.join(" ") || "(all)"}`);
  process.exit(1);
}
console.log(`Live AI tests (${liveFiles.length}):\n  ${liveFiles.join("\n  ")}`);

const env = {
  ...process.env,
  LIVE_AI: "1",
  // Local OpenAI proxies are usually not running; call the providers directly.
  OPENAI_FORM_ASSISTANT_PROXY_URL: "",
  PASSPORT_OCR_PROXY_URL: "",
};

const result = spawnSync(
  "npx",
  // Model calls are slow and rate limited: one file at a time.
  ["vitest", "run", ...liveFiles, "--maxWorkers=1", "--testTimeout=120000"],
  { cwd: projectDir, env, stdio: "inherit", shell: process.platform === "win32" }
);
process.exit(result.status ?? 1);

function listLiveTests(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : listLiveTests(fullPath);
    return /\.live\.test\.tsx?$/.test(entry.name) ? [fullPath] : [];
  });
}
