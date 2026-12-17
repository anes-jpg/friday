import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const [moduleRoot, executablePath, origin, evidence] = process.argv.slice(2)
if (!moduleRoot || !executablePath || !origin || !evidence) throw new Error("Pass Playwright modules, Chromium, loopback origin and evidence directory")
const url = new URL(origin)
if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/") throw new Error("Use a loopback origin")
const { chromium } = createRequire(path.resolve(moduleRoot, "fixture-loader.cjs"))("playwright")
await mkdir(evidence, { recursive: true })
const browser = await chromium.launch({ executablePath, headless: true })
const checks = [], errors = [], external = []
let failure
const check = (label, value) => { assert.ok(value, label); checks.push(label) }
const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" })
await context.route("**/*", route => {
  const target = new URL(route.request().url())
  if (["http:", "https:"].includes(target.protocol) && target.origin !== url.origin) { external.push(target.origin); return route.abort() }
  return route.continue()
})
const page = await context.newPage()
page.on("pageerror", error => errors.push(error.message))
page.setDefaultTimeout(20_000)
try {
  await page.goto(`${url.origin}/tests/fixtures/settings-races.html`, { waitUntil: "domcontentloaded", timeout: 90_000 })
  await page.getByRole("heading", { name: "Provider A", exact: true }).waitFor({ timeout: 90_000 })
  await page.getByLabel("Provider preset").selectOption("xingchi")
  check("preset preserves exact endpoint, Responses and model", await page.getByLabel("Base URL", { exact: true }).inputValue() === "https://api.xingchiapi.com/v1" && await page.getByLabel("API mode", { exact: true }).inputValue() === "responses" && await page.getByLabel("Exact model ID", { exact: true }).inputValue() === "gpt-6.1-sol")
  await page.getByRole("tab", { name: "Credentials", exact: true }).click()
  check("preset imports no credentials", await page.getByLabel("API key", { exact: true }).inputValue() === "" && await page.getByLabel("Gateway header value 1", { exact: true }).inputValue() === "")
  check("custom authentication value is masked", await page.getByLabel("Gateway header value 1", { exact: true }).getAttribute("type") === "password")
  await page.getByLabel("API key", { exact: true }).fill("fixture-api-token")
  await page.getByLabel("Gateway header value 1", { exact: true }).fill("fixture-header-token")
  const separation = await page.evaluate(() => window.settingsRace.inspectGatewayCredentialSeparation())
  check("credential assertions use the actual form store", separation.draftsContainFixtures)
  check("public settings and local storage exclude both secrets", separation.publicExcludesFixtures)
  await page.screenshot({ path: path.join(evidence, "desktop-credentials.png"), fullPage: true })
  await page.getByRole("button", { name: "Save changes", exact: true }).click()
  await page.waitForFunction(() => window.settingsRace.saveCount === 1)
  await page.getByLabel("Gateway header value 1", { exact: true }).fill("fixture-newer-header-token")
  await page.evaluate(() => window.settingsRace.completeSave(0))
  await page.waitForFunction(() => !document.querySelector(".settings-save-bar")?.textContent?.includes("Saving"))
  check("pending save preserves later header edits", await page.getByLabel("Gateway header value 1", { exact: true }).inputValue() === "fixture-newer-header-token")
  check("saved API key draft is cleared", await page.getByLabel("API key", { exact: true }).inputValue() === "")
  await page.getByRole("button", { name: "Save changes", exact: true }).click()
  await page.waitForFunction(() => window.settingsRace.saveCount === 2)
  await page.evaluate(() => window.settingsRace.completeSave(1))
  await page.getByText("Changes saved", { exact: true }).waitFor()
  check("acknowledged header value is cleared", await page.getByLabel("Gateway header value 1", { exact: true }).inputValue() === "")
  await page.getByRole("button", { name: "Test connection", exact: true }).click()
  await page.waitForFunction(() => window.settingsRace.testCount === 1)
  await page.getByLabel("Gateway header value 1", { exact: true }).fill("fixture-removable-token")
  await page.evaluate(() => window.settingsRace.completeTest(0, true, "Obsolete gateway verified"))
  check("editing headers invalidates stale connection results", await page.getByText("Obsolete gateway verified", { exact: true }).count() === 0)
  await page.getByLabel("Remove gateway header 1", { exact: true }).click()
  await page.getByRole("button", { name: "Add header", exact: true }).click()
  await page.getByLabel("Gateway header name 1", { exact: true }).fill("x-openai-actor-authorization")
  check("removed header credentials cannot reappear", await page.getByLabel("Gateway header value 1", { exact: true }).inputValue() === "")
  await page.getByLabel("Gateway header value 1", { exact: true }).fill("fixture-rename-token")
  await page.getByLabel("Gateway header name 1", { exact: true }).fill("x-renamed-gateway")
  const renamed = await page.evaluate(() => window.settingsRace.inspectRenamedGatewayCredential())
  check("renaming keeps only the intended credential name", renamed.count === 1 && renamed.correctName && renamed.correctValue
    && await page.getByLabel("Gateway header value 1", { exact: true }).inputValue() === "fixture-rename-token")
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByLabel("Gateway header name 1").scrollIntoViewIfNeeded()
  check("narrow settings have no horizontal page overflow", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.screenshot({ path: path.join(evidence, "narrow-credentials.png"), fullPage: true })
  await page.getByRole("button", { name: /Provider B model-b/ }).click()
  check("second profile receives no previous header rows or API draft", await page.getByLabel("Gateway header name 1", { exact: true }).count() === 0 && await page.getByLabel("API key", { exact: true }).inputValue() === "")
  check("no external network requests", external.length === 0)
  check("no browser exceptions", errors.length === 0)
} catch (error) { failure = error; await page.screenshot({ path: path.join(evidence, "failure.png"), fullPage: true }).catch(() => {}) }
finally {
  await writeFile(path.join(evidence, "report.json"), JSON.stringify({ passed: checks.length, checks, errors, external, failure: failure?.message ?? null, scope: "Actual SettingsTab with synthetic native IPC; no live providers or credential writes" }, null, 2))
  await browser.close()
}
if (failure) throw failure
console.log(`PASS ${checks.length} gateway settings browser checks`)
