import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { chromium, type Browser, type Page } from "@playwright/test";
import { isPdfFile, saveDownload } from "../accueil";

async function launch(t: test.TestContext): Promise<Browser | null> {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    t.skip("Playwright Chromium is not installed here");
    return null;
  }
}

/** Click a link that downloads `body` and save it through saveDownload. */
async function downloadBody(page: Page, body: string, targetPath: string): Promise<string | null> {
  await page.setContent(`<a id="dl" download="cerfa.pdf">get</a>
    <script>
      document.getElementById("dl").href = URL.createObjectURL(new Blob([${JSON.stringify(body)}]));
    </script>`);
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#dl")]);
  return saveDownload(page, download, targetPath);
}

test("a downloaded PDF is kept", async (t) => {
  const browser = await launch(t);
  if (!browser) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fv-dl-"));
  try {
    const target = path.join(dir, "cerfa.pdf");
    const saved = await downloadBody(await browser.newPage(), "%PDF-1.7\nform", target);
    assert.equal(saved, target);
    assert.equal(isPdfFile(target), true);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a France-Visas page saved in place of the PDF is discarded", async (t) => {
  const browser = await launch(t);
  if (!browser) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fv-dl-"));
  try {
    const target = path.join(dir, "cerfa.pdf");
    const saved = await downloadBody(
      await browser.newPage(),
      '<?xml version="1.0"?><!DOCTYPE html><html><title>France-Visas</title></html>',
      target,
    );
    assert.equal(saved, null);
    assert.equal(fs.existsSync(target), false);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("isPdfFile is false for a missing or short file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fv-dl-"));
  try {
    assert.equal(isPdfFile(path.join(dir, "missing.pdf")), false);
    const short = path.join(dir, "short.pdf");
    fs.writeFileSync(short, "%PD");
    assert.equal(isPdfFile(short), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
