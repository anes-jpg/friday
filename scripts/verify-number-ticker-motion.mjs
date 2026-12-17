import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"

// Uses the repository's existing Playwright install. No dependency or account is needed.
const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const errors = []

try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 }, reducedMotion: "reduce" })
  page.on("pageerror", error => errors.push(error.message))
  await page.goto("http://127.0.0.1:1420/tests/fixtures/number-ticker.html?motion=system", { waitUntil: "domcontentloaded" })
  const value = async selector => Number((await page.locator(selector).innerText()).replaceAll(",", ""))
  assert.equal(await value("#ticker-up"), 10_000, "System follows OS reduction on first paint")
  assert.equal(await value("#ticker-down"), 100, "Down-count target is visible immediately when reduced")
  assert.equal(await page.locator("#ticker-decimal").innerText(), "14.25")

  await page.getByRole("button", { name: "Change value" }).click()
  assert.equal(await value("#ticker-up"), 20_000, "System reduction settles changed values immediately")
  await page.getByRole("button", { name: "Full", exact: true }).click()
  assert.equal(await value("#ticker-up"), 20_000, "Enabling Full does not revert a settled ticker")
  await page.getByRole("button", { name: "Change value" }).click()
  await page.waitForTimeout(60)
  const movingValue = await value("#ticker-up")
  assert(movingValue > 20_000 && movingValue < 30_000, `Full uses a brief, finite count animation (observed ${movingValue})`)
  await page.getByRole("button", { name: "Reduced", exact: true }).click()
  assert.equal(await value("#ticker-up"), 30_000, "Switching to Reduced stops motion and settles the exact value")

  await page.goto("http://127.0.0.1:1420/tests/fixtures/number-ticker.html?motion=full", { waitUntil: "domcontentloaded" })
  await page.waitForTimeout(60)
  const initialFullValue = await value("#ticker-up")
  assert(initialFullValue > 0 && initialFullValue < 10_000, `Full animates an initially visible value (observed ${initialFullValue})`)
  await page.getByRole("button", { name: "System", exact: true }).click()
  assert.equal(await value("#ticker-up"), 10_000, "A live system reduction settles an active count immediately")
  assert.deepEqual(errors, [], "Fixture has no runtime errors")
  console.log("PASS: NumberTicker follows System/Full/Reduced, preserves count direction and decimals, stops immediately on reduction, and settles within the shared motion timing.")
} catch (error) {
  console.error(error)
  throw error
} finally {
  await browser.close()
}
