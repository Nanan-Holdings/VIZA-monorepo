// Renders a 1200x630 JPEG link preview for every page, in every enabled locale, into public/og/<locale>/<key>.jpg
// and writes lib/seo/og-manifest.json (which cards exist, so lib/seo/metadata.ts can fall back to English).
// Run with: npm run og   (OG_LOCALES=en,zh-CN for just some locales). It needs Google Chrome or Edge (CHROME=/path
// overrides the search) and network for the Inter web font. Never run it on a laptop; run it on michael:
//   kelin-build --keep --timeout 3600 <repo> -- node --experimental-strip-types scripts/og.mjs
// then copy public/og and lib/seo/og-manifest.json back from the kept checkout that run prints.
//
// Layout: the shared Kelin Studio page-preview layout, the same for every brand (spec and sample in
// ~/Images/Logos/VIZA/og/viza-og-page-template.html): near-black #0E1116 ground, white VIZA logo top left, the page
// title in Inter 800, a short description in grey, the page URL bottom left, and a white bar along the bottom edge.
// The HTML below is that template with the placeholders filled in, so a card here reads exactly like a card made by
// ~/Images/Logos/_tools/og_page.py. Cards are drawn by headless Chrome, 24 to a tall sheet, then cut apart with sharp.
// Chrome's own font fallback draws every script (CJK, Cyrillic, Greek, Hebrew, Georgian, Armenian) and each card
// carries its locale in a lang attribute (right Han glyphs for zh-CN, zh-TW and ja). Scripts that need text shaping to
// look right in a language we have not checked by eye (Arabic script, Indic, Thai, Amharic) are skipped unless
// OG_SHAPED=1 is set; those locales use the English card.
//
// Keys: one card per page (title and description of that page, minus the " | VIZA" suffix), plus "page", the generic
// card that lib/seo/metadata.ts uses for any page that names no card of its own. "home" is the landing card, fixed art
// with no text (scripts/og-home.jpg), copied unchanged into every locale: replace that file to change it.
// Guides use their own photo previews (scripts/og-blog.sh), not this script.
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { COUNTRIES, isPublished } from "../lib/countries.ts";
import { destinationTitle, destinationDescription, SEO_SOURCE } from "../lib/seo/titles.ts";
import { applyOverlay } from "../lib/i18n-overlay.ts";

const ROOT = new URL("../", import.meta.url);
const HOST = "viza.it.com"; // keep in sync with SITE_URL in lib/seo/site.ts
const CHROME =
  process.env.CHROME ??
  [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
  ].find((f) => existsSync(f));
const PER_SHEET = 24; // cards per Chrome run (24 x 630 px stays under Chrome's 16384 px screenshot limit)
const DESC_MAX = 110;
const DESC_MAX_CJK = 56;

// Keep in sync with ENABLED_LOCALES in lib/locales.ts.
const localesSrc = readFileSync(new URL("lib/locales.ts", ROOT), "utf8");
const ENABLED = [...localesSrc.match(/export const ENABLED_LOCALES[^=]*=\s*\[([^\]]*)\]/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);

/** Locales written in Han characters: shorter descriptions and tighter title sizes (a character is a full em wide). */
const CJK = new Set(["zh-CN", "zh-TW", "ja"]);
/** Scripts that need shaping (joining, reordering) that we have not checked by eye. */
const NEEDS_SHAPING = new Set(["ar", "fa", "ur", "ps", "hi", "mr", "ne", "bn", "pa", "gu", "ta", "te", "kn", "ml", "th", "am"]);

const HOME_ART = readFileSync(new URL("scripts/og-home.jpg", ROOT));
const LOGO = "data:image/svg+xml;base64," + readFileSync(new URL("scripts/og/viza-full-dark.svg", ROOT)).toString("base64");

const readMessages = (locale) => JSON.parse(readFileSync(new URL(`messages/${locale}.json`, ROOT), "utf8"));
const en = readMessages("en");
const readJson = (rel) => (existsSync(new URL(rel, ROOT)) ? JSON.parse(readFileSync(new URL(rel, ROOT), "utf8")) : null);
const merge = (a, b) => {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    out[k] = v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" ? merge(out[k], v) : v;
  }
  return out;
};
const messagesFor = (locale) => (locale === "en" ? en : merge(en, readMessages(locale)));

const len = (text) => [...text].length;
/** Cut at a word boundary (or at the character limit for unspaced scripts), no ellipsis, no dangling "in" or "v". */
const clip = (text, max) => {
  if (len(text) <= max) return text;
  const cut = [...text].slice(0, max).join("");
  const sp = cut.lastIndexOf(" ");
  let out = (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.]+$/, "");
  const tail = /\s+(\p{L}{1,2}|and|or|the|for|with|from|into|that|this)$/iu;
  while (tail.test(out)) out = out.replace(tail, "").replace(/[\s,;:.]+$/, "");
  return out;
};
/** The description: whole sentences up to about `max` characters; one long sentence is cut at a clause or a word. */
const blurb = (text, max, cjk) => {
  const t = text.trim().replace(/\s+/g, " ");
  if (len(t) <= max) return t;
  let out = "";
  for (const s of t.split(/(?<=[.。!?！？])\s*/)) {
    const next = out ? out + (cjk ? "" : " ") + s : s;
    if (len(next) > max) break;
    out = next;
  }
  // A sentence that stops very early is usually an abbreviation ("e-vis." or "Elec."), not a real sentence end.
  if (len(out) >= max * 0.4) return out;
  const head = [...t].slice(0, max).join("");
  const clause = Math.max(...[",", ":", ";", "，", "；", "："].map((c) => head.lastIndexOf(c)));
  return clause > max * 0.45 ? head.slice(0, clause) : clip(t, max);
};
const stripBrand = (title) => title.replace(/\s*\|\s*VIZA.*$/, "").trim();
/** The short title: what comes before the colon of "Topic: what the page covers". */
const shortTitle = (title) => stripBrand(title).split(/[:：]/)[0].trim();
/** A guide or arrival card in `locale`: the hand-written file for en and zh-CN, else English with its translation overlay. */
async function guideFor(kind, locale, slug) {
  const dir = kind === "arrival" ? "arrival-cards" : "guides";
  if (locale === "en" || locale === "zh-CN") return (await import(`../lib/${dir}/${locale}/${slug}.ts`)).default;
  const base = (await import(`../lib/${dir}/en/${slug}.ts`)).default;
  return applyOverlay(base, readJson(`translations/${locale}/${kind}/${slug}.json`));
}

// key -> unprefixed path of the page the card previews (the path printed on the card).
const PAGES = {
  visaIndex: "/visa",
  about: "/about",
  product: "/product",
  contact: "/contact",
  careers: "/careers",
  security: "/security",
  status: "/status",
  apply: "/apply",
  events: "/events",
  privacy: "/legal/privacy",
  terms: "/legal/terms",
  refunds: "/refunds",
  businessInformation: "/business-information",
};
// The arrival card hub (messages pages.arrivalCards) and one card per guide in lib/arrival-cards/<locale>/.
const GUIDE_SLUGS = ["malaysia-mdac", "singapore-sg-arrival-card", "japan-visit-japan-web", "thailand-tdac", "korea-e-arrival-card", "indonesia-all-indonesia"];

/** Fonts after Inter, named for macOS and Windows, so a bold face is used where one exists (Inter has no CJK, Georgian or Armenian). */
const FALLBACK = {
  "zh-CN": "'PingFang SC','Microsoft YaHei','Noto Sans CJK SC'",
  "zh-TW": "'PingFang TC','Microsoft JhengHei','Noto Sans CJK TC'",
  ja: "'Hiragino Sans','Yu Gothic','Meiryo','Noto Sans CJK JP'",
  ko: "'Apple SD Gothic Neo','Malgun Gothic','Noto Sans CJK KR'",
  ka: "'Segoe UI','Noto Sans Georgian'",
  hy: "'Segoe UI','Noto Sans Armenian'",
  he: "'Segoe UI','Arial Hebrew','Noto Sans Hebrew'",
};

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** One card: the library page template (viza-og-page-template.html) with its placeholders filled in. */
function cardHtml({ title, desc, url, locale, cjk }) {
  const n = Math.round(len(title) * (cjk ? 1.7 : 1));
  const fs = n <= 28 ? 72 : n <= 44 ? 62 : n <= 64 ? 52 : 44;
  return `<div class="card" lang="${locale}" style="position:relative;width:1200px;height:630px;overflow:hidden;background:#0E1116;font-family:'Inter',${FALLBACK[locale] ? FALLBACK[locale] + "," : ""}sans-serif;color:#FFFFFF">
<div style="position:absolute;left:0;bottom:0;width:1200px;height:12px;background:#FFFFFF"></div>
<div class="frame" style="position:absolute;inset:64px 72px 60px 72px;display:flex;flex-direction:column;justify-content:space-between">
  <img src="${LOGO}" alt="" style="height:48px;width:auto;max-width:420px;object-fit:contain;object-position:left center;align-self:flex-start">
  <div class="text">
    <div class="title" dir="auto" style="text-align:left;font-weight:800;font-size:${fs}px;line-height:1.08;letter-spacing:-0.02em;max-width:1010px${locale === "ko" ? ";word-break:keep-all" : ""}">${esc(title)}</div>
    <div dir="auto" style="text-align:left;margin-top:22px;font-size:28px;line-height:1.35;color:#A9B1BC;max-width:900px;font-weight:400${locale === "ko" ? ";word-break:keep-all" : ""}">${esc(desc)}</div>
  </div>
  <div style="font-size:24px;color:#A9B1BC;font-weight:400">${esc(url)}</div>
</div></div>`;
}

// Safety net, run in the page before the screenshot: if a long title and description crowd the logo or the URL line,
// step the title size down until they fit.
const FIT = `<script>
document.fonts.ready.then(() => {
  for (const card of document.querySelectorAll(".card")) {
    const frame = card.querySelector(".frame"), text = card.querySelector(".text"), title = card.querySelector(".title");
    let size = parseFloat(title.style.fontSize);
    while (size > 34 && text.getBoundingClientRect().height > frame.getBoundingClientRect().height - 48 - 28 - 48) {
      size -= 2;
      title.style.fontSize = size + "px";
    }
  }
});
</script>`;

/** Render `cards` (objects for cardHtml) to JPEG buffers: one sheet per PER_SHEET cards, cut apart with sharp. */
async function renderCards(cards, work) {
  const jpgs = [];
  for (let at = 0; at < cards.length; at += PER_SHEET) {
    const batch = cards.slice(at, at + PER_SHEET);
    const page = join(work, "sheet.html");
    const png = join(work, "sheet.png");
    writeFileSync(
      page,
      `<!doctype html><html><head><meta charset="utf-8"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;800&display=swap" rel="stylesheet">` +
        `<style>html,body{margin:0}*{box-sizing:border-box}</style></head><body>${batch.map(cardHtml).join("\n")}${FIT}</body></html>`,
    );
    rmSync(png, { force: true });
    let run;
    for (let attempt = 1; attempt <= 3 && !existsSync(png); attempt++) {
      if (attempt > 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_000); // Chrome may be updating itself
      run = spawnSync(
        CHROME,
        ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--allow-file-access-from-files", "--force-device-scale-factor=1", "--virtual-time-budget=8000", `--window-size=1200,${630 * batch.length}`, `--screenshot=${png}`, pathToFileURL(page).href],
        { encoding: "utf8" },
      );
    }
    if (!existsSync(png)) throw new Error(`Chrome produced no screenshot (Chrome or Edge not found? CHROME=${CHROME})\n${run.stderr}`);
    const sheet = sharp(png);
    for (let i = 0; i < batch.length; i++) {
      const card = sheet.clone().extract({ left: 0, top: i * 630, width: 1200, height: 630 });
      let jpg;
      for (const quality of [90, 85, 80, 75, 70]) {
        jpg = await card.clone().jpeg({ quality, mozjpeg: true, progressive: true }).toBuffer();
        if (jpg.length < 300 * 1024) break;
      }
      jpgs.push(jpg);
    }
  }
  return jpgs;
}

// OG_LOCALES=en,zh-CN renders just those locales and leaves the others in the manifest as they were.
const only = process.env.OG_LOCALES ? new Set(process.env.OG_LOCALES.split(",")) : null;
const manifestFile = new URL("lib/seo/og-manifest.json", ROOT);
const manifest = only && existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, "utf8")) : {};
mkdirSync(new URL("public/og/", ROOT), { recursive: true });
const work = mkdtempSync(join(tmpdir(), "viza-og-"));

try {
  for (const locale of ENABLED) {
    if (only && !only.has(locale)) continue;
    if (NEEDS_SHAPING.has(locale) && !process.env.OG_SHAPED) {
      console.warn(`Skipped ${locale}: its script needs text shaping we have not checked by eye. Set OG_SHAPED=1 to render anyway and check the cards, otherwise the pages use the English card`);
      continue;
    }
    const cjk = CJK.has(locale);
    const max = cjk ? DESC_MAX_CJK : DESC_MAX;
    const seoCopy = locale === "en" || locale === "zh-CN" ? null : applyOverlay(SEO_SOURCE, readJson(`translations/${locale}/seo.json`));
    const m = messagesFor(locale);
    const at = (path) => (locale === "en" ? path : path === "/" ? `/${locale}` : `/${locale}${path}`);
    const url = (path) => HOST + (at(path) === "/" ? "" : at(path));
    const cards = [];
    const add = (key, title, desc, path) => cards.push({ key, title, desc: blurb(desc, max, cjk), url: url(path), locale, cjk });

    // The generic card: any page that names no card of its own (pageMetadata falls back to key "page").
    add("page", shortTitle(m.pages.home.title), m.pages.home.description, "/");
    for (const [key, path] of Object.entries(PAGES)) {
      const p = m.pages?.[key];
      if (p) add(key, shortTitle(p.title), p.description, path);
    }
    if (m.pages?.blog) add("blog", shortTitle(m.pages.blog.metaTitle), m.pages.blog.metaDescription, "/blog");
    if (m.pages?.arrivalCards) add("arrival-cards", shortTitle(m.pages.arrivalCards.title), m.pages.arrivalCards.description, "/arrival-cards");
    for (const slug of GUIDE_SLUGS) {
      const guide = await guideFor("arrival", locale, slug);
      add(`arrival-${slug}`, shortTitle(guide.title), guide.description, `/arrival-cards/${slug}`);
    }
    if (m.pages?.guides) add("guides", shortTitle(m.pages.guides.title), m.pages.guides.description, "/guides");
    for (const c of COUNTRIES.filter(isPublished)) {
      const name = m.countries?.[c.slug] ?? c.name;
      add(`visa-${c.slug}`, shortTitle(destinationTitle(c, name, locale, seoCopy)), destinationDescription(c, name, locale, seoCopy), `/visa/${c.slug}`);
    }

    const jpgs = await renderCards(cards, work);
    mkdirSync(new URL(`public/og/${locale}/`, ROOT), { recursive: true });
    writeFileSync(new URL(`public/og/${locale}/home.jpg`, ROOT), HOME_ART);
    manifest[locale] = ["home"];
    cards.forEach((card, i) => {
      if (jpgs[i].length > 300 * 1024) console.warn(`${locale}/${card.key} is ${Math.round(jpgs[i].length / 1024)} KB`);
      writeFileSync(new URL(`public/og/${locale}/${card.key}.jpg`, ROOT), jpgs[i]);
      manifest[locale].push(card.key);
    });
    // Cards of pages that are no longer public (a destination taken off the site) are removed, not left behind.
    for (const f of readdirSync(new URL(`public/og/${locale}/`, ROOT))) {
      if (f.endsWith(".jpg") && !manifest[locale].includes(f.slice(0, -4))) rmSync(new URL(`public/og/${locale}/${f}`, ROOT));
    }
    console.log(`${locale}: ${cards.length + 1} cards`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
