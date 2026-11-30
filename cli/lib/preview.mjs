import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CliError } from './util.mjs';
import { assetPathProblem, resolveInside } from './paths.mjs';
import { run } from './merge.mjs';

// Slide HTML and theme CSS are untrusted: no scripts, no remote loads (strict CSP), tags that could navigate or load are neutralised.
const CSP = "default-src 'none'; img-src file: data:; style-src 'unsafe-inline' file: data:; font-src file: data:; base-uri 'none'; form-action 'none'";
const UNSAFE_TAGS = /<\/?\s*(script|meta|base|link|iframe|frame|frameset|object|embed|portal)\b/gi;

/** Points `/api/decks/<slug>/assets/<path>` at the local files (only paths that are safe and exist as regular files inside `dir`). */
export function localiseAssets(text, slug, dir) {
  const re = new RegExp(`/api/decks/${slug}/assets/([^"')\\s<>]+)`, 'g');
  return text.replace(re, (_m, enc) => {
    try {
      const rel = decodeURIComponent(enc.replace(/&amp;/g, '&'));
      if (assetPathProblem(rel)) return 'data:,';
      const abs = resolveInside(dir, rel);
      if (!fs.lstatSync(abs).isFile()) return 'data:,';
      return pathToFileURL(abs).href;
    } catch {
      return 'data:,';
    }
  });
}

export function buildPreviewHtml({ html, css, slug, dir }) {
  const body = localiseAssets(String(html), slug, dir).replace(UNSAFE_TAGS, '<x-removed');
  const style = localiseAssets(String(css), slug, dir).replace(/<\/style/gi, '<\\/style').replace(UNSAFE_TAGS, '<x-removed');
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}">
<style>${style}</style>
<style>html,body{margin:0;padding:0;width:1280px;height:720px;overflow:hidden;background:#fff}</style>
</head><body>
<div class="marpit">${body}</div>
</body></html>
`;
}

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];

export function findChrome(env) {
  if (env.CHROME_PATH) {
    if (!fs.existsSync(env.CHROME_PATH)) throw new CliError('CHROME_PATH does not point to an existing file.');
    return env.CHROME_PATH;
  }
  return CHROME_CANDIDATES.find((p) => fs.existsSync(p)) ?? null;
}

/** Screenshots local HTML files (1280x720) with headless Chrome in a fresh temporary profile. */
export async function screenshots(chrome, jobs) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'slidebuddy-chrome-'));
  try {
    for (const { html, png } of jobs) {
      const args = [
        '--headless',
        '--disable-gpu',
        '--hide-scrollbars',
        '--disable-extensions',
        '--disable-background-networking',
        '--no-first-run',
        '--use-mock-keychain', // macOS: never ask for the user's keychain
        '--password-store=basic', // Linux: likewise
        '--no-default-browser-check',
        '--host-resolver-rules=MAP * ~NOTFOUND',
        `--user-data-dir=${profile}`,
        '--window-size=1280,720',
        '--force-device-scale-factor=1',
        `--screenshot=${png}`,
        pathToFileURL(html).href,
      ];
      const { error } = await run(chrome, args, { timeout: 60_000 });
      if (error && !fs.existsSync(png)) throw new CliError('Chrome failed to take the screenshot.');
      if (!fs.existsSync(png)) throw new CliError('Chrome did not write a screenshot.');
    }
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
}
