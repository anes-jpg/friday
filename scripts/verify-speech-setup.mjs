import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"
const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" })
const origin = process.argv[4] || "http://127.0.0.1:1425", out = "scratch/speech-2026-11-10", errors = []
page.on("pageerror", error => errors.push(error.message))
page.setDefaultTimeout(20_000)
await mkdir(out, { recursive: true })
try {
  await page.goto(`${origin}/tests/fixtures/settings.html`, { waitUntil: "domcontentloaded" })
  await page.getByRole("button", { name: "Voice", exact: true }).click()
  await page.getByText("Speech files available · included runtime", { exact: true }).waitFor()
  await page.getByRole("button", { name: "Retry local speech", exact: true }).click()
  await page.getByText("Voice output ready", { exact: true }).waitFor()
  assert.equal(await page.getByRole("alert").count(), 0)
  assert.deepEqual(await page.evaluate(() => window.speechSetupFixture.calls.filter(c => c === "retry_speech_service")), ["retry_speech_service"])
  await page.screenshot({ path: `${out}/setup-desktop.png`, fullPage: true })
  await page.setViewportSize({ width: 415, height: 900 })
  await page.goto(`${origin}/tests/fixtures/settings.html?speech-missing`, { waitUntil: "domcontentloaded" })
  await page.getByRole("button", { name: "Voice", exact: true }).click()
  await page.getByText("Speech files unavailable", { exact: true }).waitFor()
  await page.getByRole("button", { name: "Retry local speech", exact: true }).click()
  await page.getByRole("alert").filter({ hasText: "Repair FRIDAY" }).waitFor()
  assert.equal(await page.getByText("Voice output ready", { exact: true }).count(), 0)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  const control = await page.getByRole("button", { name: "Retry local speech", exact: true }).boundingBox()
  assert.ok(control && control.x >= 0 && control.x + control.width <= 415)
  await page.screenshot({ path: `${out}/setup-missing-narrow.png`, fullPage: true })
  assert.deepEqual(errors, [])
  await writeFile(`${out}/browser-report.json`, JSON.stringify({ passed: true, checks: ["service retry", "missing files stay unavailable", "desktop and narrow layout", "no page errors"], errors }, null, 2))
  console.log("Speech setup browser checks passed at 1440px and 415px.")
} finally { await browser.close() }
