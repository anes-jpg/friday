import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir } from "node:fs/promises"
const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, reducedMotion: "reduce" })
const origin = process.argv[4] || "http://127.0.0.1:1421", errors = []
page.on("pageerror", error => errors.push(error.message)); page.setDefaultTimeout(15_000)
try {
  await page.goto(`${origin}/tests/fixtures/creative-recovery.html`, { waitUntil: "domcontentloaded", timeout: 90_000 })
  await page.getByLabel("Creative project name", { exact: true }).fill("Conflicting draft")
  await page.evaluate(() => window.creativeRecovery.conflict())
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await page.getByRole("alert").filter({ hasText: "changed elsewhere" }).waitFor()
  const exported = page.waitForEvent("download")
  await page.getByRole("button", { name: "Export project", exact: true }).click()
  const download = await exported
  assert.match(download.suggestedFilename(), /Conflicting draft.*\.zip$/)
  await page.getByRole("button", { name: "Reload saved", exact: true }).click()
  await page.getByRole("button", { name: "Keep editing", exact: true }).click()
  assert.equal(await page.getByLabel("Creative project name", { exact: true }).inputValue(), "Conflicting draft")
  assert.equal(await page.evaluate(() => window.creativeRecovery.state.dirty), true)
  await page.getByRole("button", { name: "Reload saved", exact: true }).click()
  await page.getByRole("button", { name: "Discard draft and reload", exact: true }).click()
  await page.waitForFunction(() => window.creativeRecovery.state.document.name === "Saved in another window")
  assert.deepEqual(await page.evaluate(() => ({ dirty: window.creativeRecovery.state.dirty, past: window.creativeRecovery.state.past, future: window.creativeRecovery.state.future })), { dirty: false, past: 0, future: 0 })
  await page.waitForFunction(async () => await window.creativeRecovery.recovery() === null)
  await page.getByLabel("Creative project name", { exact: true }).fill("After recovery")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await page.getByText("Saved revision 3", { exact: false }).waitFor()
  await page.getByLabel("Creative project", { exact: true }).selectOption(await page.evaluate(() => window.creativeRecovery.secondId))
  assert.equal(await page.getByLabel("Creative project name", { exact: true }).inputValue(), "Other project")
  await mkdir("scratch/workbench-qa/creative-recovery", { recursive: true })
  await page.screenshot({ path: "scratch/workbench-qa/creative-recovery/recovered.png" })
  assert.deepEqual(errors, [])
  console.log("PASS: real IndexedDB conflict, export, cancel/confirm reload, recovery clearing, next revision save and project navigation")
} finally { await browser.close() }
