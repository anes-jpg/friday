import assert from "node:assert/strict"
import { createRequire } from "node:module"
import path from "node:path"

const [moduleRoot, executablePath, originValue] = process.argv.slice(2)
if (!moduleRoot || !executablePath || !originValue) throw new Error("Usage: node scripts/verify-workbench-context-menu.mjs <playwright-node_modules> <chromium-exe> <owned-loopback-origin>")
const origin = new URL(originValue)
if (origin.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(origin.hostname) || origin.pathname !== "/" || origin.search || origin.hash || origin.username || origin.password) throw new Error("Use an exact owned loopback HTTP origin")
const { chromium } = createRequire(path.resolve(moduleRoot, "context-menu-loader.cjs"))("playwright")
const checks = []
const check = (label, value) => { assert.ok(value, label); checks.push(label); console.log(`PASS ${label}`) }
const browser = await chromium.launch({ executablePath, headless: true })
const page = await browser.newPage({ viewport: { width: 900, height: 650 }, reducedMotion: "reduce" })
page.setDefaultTimeout(10_000)
const errors = []
page.on("pageerror", error => errors.push(error.message))

try {
  await page.goto(`${origin.origin}/tests/fixtures/workbench-context-menu.html`, { waitUntil: "domcontentloaded" })
  await page.getByRole("button", { name: "Project file", exact: true }).waitFor()

  const fileTarget = page.getByRole("button", { name: "Project file", exact: true })
  await fileTarget.click({ button: "right" })
  const menu = page.getByRole("menu", { name: "Workspace context menu", exact: true })
  await menu.waitFor()
  check("Mouse right-click opens the file menu and prevents the app-level browser menu", await page.evaluate(() => window.workbenchContextMenuFixture?.snapshot().lastContextMenuPrevented === true))
  check("The menu identifies the actual file target", await menu.getByText("report.txt", { exact: true }).isVisible())
  await menu.getByRole("menuitem", { name: "Copy path", exact: true }).click()
  check("Copy path reports the exact action and captured project target", await page.evaluate(() => {
    const action = window.workbenchContextMenuFixture?.snapshot().actions.at(-1)
    return action?.action === "copy-path" && action.target.kind === "file"
      && action.target.path === "C:\\Projects\\Alpha\\report.txt"
      && action.target.projectId === "project-alpha"
  }))

  await fileTarget.focus()
  await page.keyboard.press("Shift+F10")
  await menu.waitFor()
  check("Shift+F10 opens the context menu for the focused workbench target", await menu.getByText("report.txt", { exact: true }).isVisible())
  await page.keyboard.press("Escape")
  await menu.waitFor({ state: "hidden" })

  const documentTarget = page.getByRole("button", { name: "Open document", exact: true })
  await documentTarget.click({ button: "right" })
  await menu.waitFor()
  check("An unpinned document offers Pin tab", await menu.getByRole("menuitem", { name: "Pin tab", exact: true }).isVisible())
  await menu.getByRole("menuitem", { name: "Pin tab", exact: true }).click()
  check("Pin tab reports the captured document and unpinned state", await page.evaluate(() => {
    const action = window.workbenchContextMenuFixture?.snapshot().actions.at(-1)
    return action?.action === "pin-tab" && action.target.kind === "document"
      && action.target.documentId === "document-alpha" && action.target.pinned === false
  }))
  await page.evaluate(() => window.workbenchContextMenuFixture?.setDocumentPinned(true))
  await documentTarget.click({ button: "right" })
  await menu.waitFor()
  check("A pinned document offers Unpin tab", await menu.getByRole("menuitem", { name: "Unpin tab", exact: true }).isVisible())
  await menu.getByRole("menuitem", { name: "Unpin tab", exact: true }).click()
  check("Unpin tab reports the captured document and pinned state", await page.evaluate(() => {
    const action = window.workbenchContextMenuFixture?.snapshot().actions.at(-1)
    return action?.action === "unpin-tab" && action.target.kind === "document"
      && action.target.documentId === "document-alpha" && action.target.pinned === true
  }))

  await fileTarget.focus()
  await page.keyboard.press("ContextMenu")
  await menu.waitFor()
  check("The Context Menu key opens the menu for the focused workbench target", await menu.getByText("report.txt", { exact: true }).isVisible())
  await page.keyboard.press("Escape")
  await menu.waitFor({ state: "hidden" })

  const input = page.getByRole("textbox", { name: "Editable input", exact: true })
  await input.click({ button: "right" })
  check("Editable input right-click preserves the browser-native menu", await page.evaluate(() => window.workbenchContextMenuFixture?.snapshot().lastContextMenuPrevented === false))
  check("Editable input right-click does not open the FRIDAY menu", await menu.count() === 0)

  const contentEditable = page.getByRole("textbox", { name: "Editable document", exact: true })
  await contentEditable.focus()
  await page.keyboard.press("Shift+F10")
  check("Editable content keeps the keyboard context menu native", await menu.count() === 0)
  check("Editable content keyboard shortcut remains unhandled by FRIDAY", await page.evaluate(() => window.workbenchContextMenuFixture?.snapshot().lastKeyDownPrevented === false))
  check("No page runtime errors occurred", errors.length === 0)
  console.log(JSON.stringify({ checks, errors }))
} finally {
  await browser.close()
}
