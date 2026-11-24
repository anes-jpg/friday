import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"
const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" })
const origin = process.argv[4] || "http://127.0.0.1:1426"
const out = "scratch/project-request-2026-11-10"
const errors = []
page.on("pageerror", error => errors.push(error.message))
page.setDefaultTimeout(20000)
await mkdir(out, { recursive: true })
try {
  await page.goto(`${origin}/tests/fixtures/project-request.html`, { waitUntil: "domcontentloaded", timeout: 90000 })
  await page.getByLabel("Project request", { exact: true }).fill("Write the reviewed launch script")
  await page.getByRole("button", { name: "Prepare request", exact: true }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByText("Reviewed client · Reviewed provider · 1 selected source", { exact: true }).waitFor()
  await page.evaluate(() => window.projectRequestFixture.changeSelection())
  await dialog.getByText("Reviewed client · Reviewed provider · 1 selected source", { exact: true }).waitFor()
  assert.equal(await dialog.getByText("C:/Projects/Reviewed", { exact: true }).count(), 1)
  await page.screenshot({ path: `${out}/reviewed-context-desktop.png`, fullPage: true })
  await dialog.getByRole("button", { name: "Send & open conversation", exact: true }).click()
  await page.waitForFunction(() => window.projectRequestFixture.calls.some(call => call.command === "submit_utterance"))
  const first = await page.evaluate(() => window.projectRequestFixture.calls.find(call => call.command === "submit_utterance").args)
  assert.equal(first.projectId, "reviewed-project")
  assert.equal(first.expectedProjectRoot, "C:/Projects/Reviewed")
  assert.equal(first.providerProfileId, "primary")
  assert.equal(first.threadId, "reviewed-conversation")
  assert.equal(first.taskId, "reviewed-task")
  assert.deepEqual(first.sourceIds, ["reviewed-note"])

  await page.evaluate(() => window.projectRequestFixture.seed(false))
  await page.getByLabel("Project request", { exact: true }).fill("Draft a fresh plan without a selected task")
  await page.getByRole("button", { name: "Prepare request", exact: true }).click()
  await page.evaluate(() => window.projectRequestFixture.selectTask())
  await dialog.getByRole("button", { name: "Send & open conversation", exact: true }).click()
  await page.waitForFunction(() => window.projectRequestFixture.calls.filter(call => call.command === "submit_utterance").length === 2)
  const second = await page.evaluate(() => window.projectRequestFixture.calls.filter(call => call.command === "submit_utterance")[1].args)
  assert.ok(second.taskId == null, "A later selected task must not replace explicit absence")
  assert.deepEqual(second.sourceIds, [])

  await page.evaluate(() => window.projectRequestFixture.seed())
  await page.getByLabel("Project request", { exact: true }).fill("Prepare this project")
  await page.getByRole("button", { name: "Prepare request", exact: true }).click()
  await page.evaluate(() => window.projectRequestFixture.changeRoot())
  await dialog.getByRole("button", { name: "Send & open conversation", exact: true }).click()
  await dialog.getByRole("alert").filter({ hasText: "folder changed" }).waitFor()
  assert.equal(await page.evaluate(() => window.projectRequestFixture.calls.filter(call => call.command === "submit_utterance").length), 2)
  await page.setViewportSize({ width: 415, height: 900 })
  await page.screenshot({ path: `${out}/changed-root-narrow.png`, fullPage: true })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  assert.deepEqual(errors, [])
  await writeFile(`${out}/browser-report.json`, JSON.stringify({ passed: true, first, second, changedRootPreventedDispatch: true, pageErrors: errors }, null, 2))
} catch (error) {
  await page.screenshot({ path: `${out}/failure.png`, fullPage: true })
  throw error
} finally { await browser.close() }
