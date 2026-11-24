import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"
const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" })
const origin = process.argv[4] || "http://127.0.0.1:1422", out = "scratch/caretaker-2026-11-24", errors = []
page.on("pageerror", error => errors.push(error.message)); page.setDefaultTimeout(20_000)
await mkdir(out, { recursive: true })
try {
  await page.goto(`${origin}/tests/fixtures/website-caretaker.html`, { waitUntil: "domcontentloaded", timeout: 90_000 })
  await page.getByRole("heading", { name: "Editorial portfolio", exact: true }).waitFor()
  await page.getByText(/Meta description present · Document language present · H1 present · 1 image\(s\) without an alt attribute/).waitFor()
  await page.getByText(/source markup only/).waitFor()
  assert.equal(await page.getByRole("button", { name: "Prepare reviewed fixes", exact: true }).isEnabled(), false)
  await page.getByLabel("Timezone", { exact: true }).fill("Africa/Lagos")
  await page.getByRole("button", { name: "Enable schedule", exact: true }).click()
  await page.getByRole("button", { name: "Pause schedule", exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.caretakerFixture.snapshot.schedule.timezone), "Africa/Lagos")
  await page.screenshot({ path: `${out}/desktop.png`, fullPage: true })
  await page.getByRole("button", { name: "Pause schedule", exact: true }).click()
  await page.getByRole("button", { name: "Enable schedule", exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.caretakerFixture.snapshot.schedule.enabled), false)
  await page.getByLabel("Website URL", { exact: true }).fill("https://another.example/")
  assert.equal(await page.getByRole("button", { name: "Check now", exact: true }).isEnabled(), false)
  await page.getByRole("button", { name: "Save website", exact: true }).click()
  await page.waitForFunction(() => window.caretakerFixture.snapshot.url === "https://another.example/")
  await page.setViewportSize({ width: 415, height: 900 })
  const bounds = await page.locator(".website-caretaker").boundingBox()
  assert.ok(bounds.width >= 380 && bounds.width <= 415, "Caretaker fills its narrow host")
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  await page.getByRole("heading", { name: "Editorial portfolio", exact: true }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${out}/narrow.png`, fullPage: true })
  assert.deepEqual(errors, [])
  assert.equal(await page.evaluate(() => window.caretakerFixture.calls.some(call => call.command === "submit_utterance")), false)
  await writeFile(`${out}/browser-report.json`, JSON.stringify({ passed: true, checks: ["saved report and explicit limits", "initial HTML findings and scope", "schedule enable/pause and timezone", "unsaved URL check lock", "revisioned save", "1440/415px layout", "no automatic repair request"], errors }, null, 2))
  console.log("Website Caretaker browser checks passed at 1440px and 415px.")
} catch (error) {
  await writeFile(`${out}/browser-failure.json`, JSON.stringify({ error: String(error), errors, body: await page.locator("body").innerText().catch(() => "Unavailable") }, null, 2))
  await page.screenshot({ path: `${out}/failure.png`, fullPage: true }).catch(() => {})
  throw error
} finally { await browser.close() }
