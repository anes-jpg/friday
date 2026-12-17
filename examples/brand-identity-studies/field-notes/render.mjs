import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Verification only; uses an already installed Playwright, adds no dependency.
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const out = path.join(repo, 'scratch/brand-authored-studies-2026-12-10/field-notes');
const require = createRequire(path.join(process.argv[2] || path.join(process.env.USERPROFILE || '', 'node_modules'), 'field-notes-render.js'));
const { chromium } = require('playwright');
const executablePath = process.argv[3] || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright/chromium-1248/chrome-win64/chrome.exe');
const index = JSON.parse(await readFile(path.join(out, 'artifact-index.json'), 'utf8'));
const errors = [], externalRequests = [], sheets = [], checks = [];
const browser = await chromium.launch({ headless: true, executablePath });
const context = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1500, height: 1420 } });
const page = await context.newPage();
page.on('pageerror', error => errors.push(error.message));
page.on('request', request => { if (/^https?:/u.test(request.url())) externalRequests.push(request.url()); });
await mkdir(path.join(out, 'previews'), { recursive: true });
try {
  for (const artifact of index.artifacts) {
    await page.setViewportSize({ width: artifact.width, height: artifact.height });
    const svgSource = await readFile(path.join(here, artifact.source), 'utf8');
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0}svg{display:block}</style></head><body>${svgSource}</body></html>`);
    await page.evaluate(async () => { await document.fonts.ready; });
    const inspection = await page.evaluate(() => {
      const root = document.querySelector('svg');
      const view = root.viewBox.baseVal;
      const failures = [];
      const text = [...document.querySelectorAll('text')].map(node => {
        const b = node.getBBox();
        const bounds = { x: b.x, y: b.y, width: b.width, height: b.height };
        if (b.x < -0.5 || b.y < -0.5 || b.x + b.width > view.width + 0.5 || b.y + b.height > view.height + 0.5) failures.push({ text: node.textContent, ...bounds });
        return { text: node.textContent, ...bounds, font: getComputedStyle(node).fontFamily };
      });
      return { fontsLoaded: document.fonts.status === 'loaded', syne: document.fonts.check('600 24px FNDisplay'), workSans: document.fonts.check('400 24px FNBody'), failures, text };
    });
    assert.equal(inspection.fontsLoaded, true, `${artifact.name}: fonts ready`);
    assert.equal(inspection.syne, true, `${artifact.name}: Syne available`);
    assert.equal(inspection.workSans, true, `${artifact.name}: Work Sans available`);
    const filename = `${artifact.name}.png`;
    await page.screenshot({ path: path.join(out, 'previews', filename), fullPage: true });
    sheets.push({ ...artifact, preview: `previews/${filename}`, ...inspection });
    checks.push(`${artifact.name}: source rendered with exact embedded fonts`);
  }
  await page.setViewportSize({ width: 1500, height: 1100 });
  await page.goto(pathToFileURL(path.join(out, 'index.html')).href);
  await page.evaluate(async () => { await document.fonts.ready; });
  assert.equal(await page.locator('img').evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0)), true, 'Gallery artwork loaded');
  await page.screenshot({ path: path.join(out, 'previews/gallery-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 900 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Narrow gallery has no horizontal overflow');
  await page.screenshot({ path: path.join(out, 'previews/gallery-narrow.png'), fullPage: true });
  assert.deepEqual(errors, [], 'No browser page exceptions');
  assert.deepEqual(externalRequests, [], 'No external requests');
  const textOverflows = sheets.flatMap(sheet => sheet.failures.map(failure => ({ sheet: sheet.name, ...failure })));
  const report = { status: textOverflows.length ? 'text-overflow-review-required' : 'passed', checkedAt: new Date().toISOString(), checks, sheets, textOverflows, errors, externalRequests, galleryWidths: [1500, 390], authoringSourceSha256: createHash('sha256').update(await readFile(path.join(here, 'generate.mjs'))).digest('hex'), scope: 'Real Chromium rendering/font loading/text containment only. Import/adopt/export and subjective quality are separately reviewed.' };
  await writeFile(path.join(out, 'render-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ status: report.status, sourceSheets: sheets.length, textOverflows, browserErrors: errors.length, externalRequests: externalRequests.length }, null, 2));
  assert.equal(textOverflows.length, 0, 'Application text stays within its artboard');
} finally {
  await context.close();
  await browser.close();
}
