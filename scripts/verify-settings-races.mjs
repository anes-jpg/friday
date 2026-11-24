import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const origin = process.argv[4] || "http://127.0.0.1:1421"
const phase = process.argv[5] || "all"
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" })
const errors = []
page.on("pageerror", error => errors.push(error.message))
page.setDefaultTimeout(15_000)

async function reset() {
  await page.goto(`${origin}/tests/fixtures/settings-races.html`, { waitUntil: "domcontentloaded", timeout: 90_000 })
  await page.getByRole("heading", { name: "Provider A", exact: true }).waitFor({ timeout: 90_000 })
}
async function resolveTest(index, message, ok = true) {
  await page.evaluate(({ index, message, ok }) => window.settingsRace.completeTest(index, ok, message), { index, message, ok })
}
async function testConnection() {
  const prior = await page.evaluate(() => window.settingsRace.testCount)
  await page.getByRole("button", { name: "Test connection", exact: true }).click()
  await page.waitForFunction(prior => window.settingsRace.testCount === prior + 1, prior)
}
async function assertNoNotice(message) {
  assert.equal(await page.locator(".provider-detail .settings-notice").filter({ hasText: message }).count(), 0)
}

try {
  if (["all", "save"].includes(phase)) {
    await reset()
    await page.getByRole("tab", { name: "Credentials", exact: true }).click()
    await page.getByLabel("API key", { exact: true }).fill("submitted-synthetic-key")
    await page.getByRole("button", { name: "Privacy & spend", exact: true }).click()
    await page.getByLabel("Daily spend cap").fill("6")
    await page.getByRole("button", { name: "Save changes", exact: true }).click()
    await page.waitForFunction(() => window.settingsRace.saveCount === 1)
    await page.getByLabel("Daily spend cap").fill("27")
    await page.getByRole("button", { name: "Providers", exact: true }).click()
    await page.getByRole("tab", { name: "Credentials", exact: true }).click()
    await page.getByLabel("API key", { exact: true }).fill("newer-synthetic-key")
    await page.evaluate(() => window.settingsRace.completeSave(0))
    await page.getByRole("button", { name: "Save changes", exact: true }).waitFor()
    assert.match(await page.locator(".settings-save-bar").textContent(), /Unsaved changes/)
    assert.equal(await page.getByLabel("API key", { exact: true }).inputValue(), "newer-synthetic-key")
    assert.match(await page.getByLabel("API key", { exact: true }).getAttribute("placeholder"), /Stored/)
    await page.getByRole("button", { name: "Privacy & spend", exact: true }).click()
    assert.equal(await page.getByLabel("Daily spend cap").inputValue(), "27")
    assert.equal(await page.evaluate(() => localStorage.getItem("friday_glm_spend_cap")), "6")
    await page.getByRole("button", { name: "Save changes", exact: true }).click()
    await page.waitForFunction(() => window.settingsRace.saveCount === 2)
    await page.evaluate(() => window.settingsRace.completeSave(1))
    await page.getByText("Changes saved", { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => localStorage.getItem("friday_glm_spend_cap")), "27")
    await page.getByRole("button", { name: "Providers", exact: true }).click()
    await page.getByRole("tab", { name: "Credentials", exact: true }).click()
    assert.equal(await page.getByLabel("API key", { exact: true }).inputValue(), "")
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("synthetic-key")), false)
    console.log("PASS: pending save preserves later fields/keys, footer stays dirty, runtime uses committed values, next save clears acknowledged keys")
  }
  if (["all", "connections"].includes(phase)) {
    await reset()
    await testConnection()
    await page.getByRole("button", { name: /Provider B model-b/ }).click()
    await resolveTest(0, "Provider A verified")
    await assertNoNotice("Provider A verified")
    console.log("PASS: provider A response is never shown under provider B")

    for (const field of ["Base URL", "Exact model ID", "API mode", "API key"]) {
      await reset()
      await testConnection()
      if (field === "API key") {
        await page.getByRole("tab", { name: "Credentials", exact: true }).click()
        await page.getByLabel(field, { exact: true }).fill("edited-synthetic-key")
      } else if (field === "API mode") await page.getByLabel(field, { exact: true }).selectOption("responses")
      else await page.getByLabel(field, { exact: true }).fill(field === "Base URL" ? "http://127.0.0.1:12345/v1" : "different-model")
      await resolveTest(0, "Original configuration verified")
      await assertNoNotice("Original configuration verified")
    }
    console.log("PASS: editing endpoint, model, API mode or key invalidates pending verification")

    await reset()
    await testConnection()
    await page.getByRole("button", { name: /Provider B model-b/ }).click()
    await testConnection()
    await page.waitForFunction(() => window.settingsRace.testCount === 2)
    await resolveTest(0, "Old provider failure", false)
    await assertNoNotice("Old provider failure")
    assert.equal(await page.getByRole("button", { name: "Testing…", exact: true }).isDisabled(), true)
    await resolveTest(1, "Provider B verified")
    await page.getByText("Provider B verified", { exact: true }).waitFor()
    await page.getByLabel("Exact model ID", { exact: true }).fill("newer-model")
    await assertNoNotice("Provider B verified")
    console.log("PASS: older test cannot overwrite a newer test; completed results also invalidate after edits")
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
