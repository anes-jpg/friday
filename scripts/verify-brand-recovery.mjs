import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const require = createRequire(path.resolve(process.argv[2] || "C:/Users/anesx/node_modules", "brand-recovery-loader.js"))
const { chromium } = require("playwright")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1477"
const out = path.resolve(process.argv[5] || "scratch/brand-recovery-2026-11-16")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath })
const checks = [], errors = [], speechRequests = []
let activePage
const check = (name, passed) => checks.push({ name, passed: Boolean(passed) })
async function fixture() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1050 } })
  const page = await context.newPage()
  activePage = page
  page.setDefaultTimeout(20000)
  page.on("pageerror", error => errors.push(error.message))
  page.on("request", request => { if (/\/audio\/speech(?:[?#]|$)/.test(request.url())) speechRequests.push({ url: request.url(), method: request.method() }) })
  await page.goto(`${origin}/tests/fixtures/brand-client-rollout.html`, { waitUntil: "commit" })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await page.getByLabel("Brand / business name", { exact: true }).waitFor()
  return { context, page }
}
async function holdSaveAcknowledgement(page) {
  await page.evaluate(() => {
    const internals = window.__TAURI_INTERNALS__, originalInvoke = internals.invoke
    let release
    const held = new Promise(resolve => { release = resolve })
    window.recoverySaveFixture = { pending: false, release }
    internals.invoke = async (command, args, options) => {
      const response = await originalInvoke(command, args, options)
      if (command === "workspace_save" && args.kind === "item") {
        window.recoverySaveFixture.pending = true
        await held
      }
      return response
    }
  })
}
try {
  {
    const { context, page } = await fixture()
    await page.getByRole("button", { name: "Client queue fixture", exact: true }).click()
    await page.evaluate(async () => {
      const { useProjects } = await import("/src/lib/projects.ts")
      useProjects.setState({ ready: false, items: [] })
    })
    await page.getByRole("button", { name: "Brand kit fixture", exact: true }).click()
    check("Brand facts wait for workspace hydration", await page.getByLabel("Brand / business name", { exact: true }).count() === 0)
    await page.evaluate(async () => {
      const { useProjects } = await import("/src/lib/projects.ts")
      const { emptyBrand, BRAND_TAG } = await import("/src/lib/brand-kit.ts")
      const projectId = window.rolloutFixture.projectIds.project
      useProjects.setState({ ready: true, items: [{ id: `brand-${projectId}`, projectId, type: "note", tag: BRAND_TAG, title: "Brand · Hydrated native brand", status: "todo", description: JSON.stringify({ ...emptyBrand(), name: "Hydrated native brand", facts: "These facts arrived from native storage." }) }] })
    })
    await page.getByLabel("Brand / business name", { exact: true }).waitFor()
    check("Latest native brand opens after hydration", await page.getByLabel("Brand / business name", { exact: true }).inputValue() === "Hydrated native brand")
    check("Hydration keeps recovery untouched", await page.evaluate(() => localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`)) === null)
    await page.screenshot({ path: path.join(out, "hydrated-brand.png"), fullPage: true })
    await context.close()
  }
  {
    const { context, page } = await fixture()
    await page.getByLabel("Brand / business name", { exact: true }).fill("First editor")
    const newer = await page.evaluate(() => {
      const key = `friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`
      const value = JSON.parse(localStorage.getItem(key))
      value.draft.name = "Newer editor's retained brand"
      const next = JSON.stringify(value)
      localStorage.setItem(key, next)
      return next
    })
    const facts = page.getByLabel(/^Facts and claims the owner has confirmed/)
    await facts.fill("First editor's unsaved facts")
    check("Conflicting edits remain visible", await facts.inputValue() === "First editor's unsaved facts")
    check("Conflicting editor cannot overwrite newer recovery", await page.evaluate(() => localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`)) === newer)
    check("Recovery conflict is explained", (await page.getByRole("alert").allTextContents()).some(text => /another editor|newer.*recovery/i.test(text)))
    check("Conflict removes the stale saved-draft notice", !(await page.getByRole("status").allTextContents()).some(text => /Draft kept on this device/.test(text)))
    await page.getByRole("button", { name: "Save draft", exact: true }).click()
    check("Conflicting editor cannot save over newer recovery", await page.evaluate(() => window.rolloutFixture.records.length) === 0)
    check("Saving conflict keeps newer recovery bytes", await page.evaluate(() => localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`)) === newer)
    const exportButton = page.getByRole("button", { name: "Export unfinished draft", exact: true })
    check("Conflicting local draft remains exportable", await exportButton.count() > 0)
    if (await exportButton.count()) {
      const download = page.waitForEvent("download")
      await exportButton.click()
      await (await download).saveAs(path.join(out, "retained-local-draft.json"))
    }
    await page.screenshot({ path: path.join(out, "recovery-conflict.png"), fullPage: true })
    await context.close()
  }
  {
    const { context, page } = await fixture()
    await page.getByLabel("Brand / business name", { exact: true }).fill("Saved before newer recovery")
    await holdSaveAcknowledgement(page)
    await page.getByRole("button", { name: "Save draft", exact: true }).click()
    await page.waitForFunction(() => window.recoverySaveFixture.pending)
    check("Facts are locked while the native save acknowledgement is pending", await page.getByLabel("Brand / business name", { exact: true }).isDisabled())
    const newer = await page.evaluate(() => {
      const key = `friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`
      const value = JSON.parse(localStorage.getItem(key))
      value.draft.name = "New recovery during native save"
      const next = JSON.stringify(value)
      localStorage.setItem(key, next)
      return next
    })
    await page.evaluate(() => window.recoverySaveFixture.release())
    await page.getByRole("status").filter({ hasText: "Brand draft saved." }).waitFor()
    check("Successful native save never clears recovery created while it was pending", await page.evaluate(() => localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`)) === newer)
    check("Successful native save explains why the newer recovery was kept", (await page.getByRole("alert").allTextContents()).some(text => /Brand saved; its recovery was retained/.test(text)))
    check("Native save acknowledgement keeps the original project and saved draft", await page.evaluate(() => {
      const saved = window.rolloutFixture.records.at(-1)
      return saved.projectId === window.rolloutFixture.projectIds.project && JSON.parse(saved.description).name === "Saved before newer recovery"
    }))
    await page.screenshot({ path: path.join(out, "save-recovery-conflict.png"), fullPage: true })
    await context.close()
  }
  {
    const { context, page } = await fixture()
    await page.getByLabel("Brand / business name", { exact: true }).fill("Save from closed editor")
    await holdSaveAcknowledgement(page)
    await page.getByRole("button", { name: "Save draft", exact: true }).click()
    await page.waitForFunction(() => window.recoverySaveFixture.pending)
    await page.getByRole("button", { name: "Client queue fixture", exact: true }).click()
    await page.evaluate(() => window.recoverySaveFixture.release())
    await page.waitForFunction(() => localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`) === null)
    check("A completed save after closing the editor keeps its originating project", await page.evaluate(() => {
      const saved = window.rolloutFixture.records.at(-1)
      return saved.projectId === window.rolloutFixture.projectIds.project && JSON.parse(saved.description).name === "Save from closed editor"
    }))
    check("Closed-editor completion never adds a brand save notice to the client queue", !(await page.getByRole("status").allTextContents()).some(text => /Brand draft saved|Brand facts reviewed/.test(text)))
    await page.getByRole("button", { name: "Brand kit fixture", exact: true }).click()
    await page.getByLabel("Brand / business name", { exact: true }).waitFor()
    check("Reopening after the pending save loads its durable brand", await page.getByLabel("Brand / business name", { exact: true }).inputValue() === "Save from closed editor")
    await context.close()
  }
  check("No uncaught page exceptions", errors.length === 0)
  check("Opening and editing brand kits never starts background speech", speechRequests.length === 0)
} catch (failure) {
  errors.push(String(failure))
  if (activePage && !activePage.isClosed()) {
    await activePage.screenshot({ path: path.join(out, "failure.png"), fullPage: true }).catch(() => {})
    await writeFile(path.join(out, "failure-dom.txt"), await activePage.locator("body").innerText().catch(() => "Page unavailable"))
  }
} finally {
  await browser.close()
  await writeFile(path.join(out, "report.json"), JSON.stringify({ checks, errors, speechRequests }, null, 2))
}
console.log(JSON.stringify({ passed: checks.filter(check => check.passed).length, failed: checks.filter(check => !check.passed), errors, out }, null, 2))
if (checks.some(check => !check.passed) || errors.length) process.exitCode = 1
