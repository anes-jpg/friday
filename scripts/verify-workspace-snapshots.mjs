import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const origin = process.argv[4] || "http://127.0.0.1:1452", output = process.argv[5] || "scratch/ui-consistency-2026-11-11/final-snapshots"
await mkdir(output, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" }), checks = [], errors = []
page.on("pageerror", error => errors.push(error.message))
page.setDefaultTimeout(20000)
await page.route("**/v1/audio/speech", route => route.abort())
const check = (name, work) => { work(); checks.push(name) }
const session = () => page.evaluate(() => JSON.parse(localStorage.getItem("friday-workbench-v1")))
const fixture = `${origin}/tests/fixtures/ui-consistency.html?mode=widgets`
try {
  await page.goto(fixture, { waitUntil: "domcontentloaded" })
  await page.evaluate(() => {
    localStorage.setItem("friday-workbench-v1", JSON.stringify({ version: 1, documents: [
      { id: "snapshot-main", projectId: "widget-project", title: "notes.txt", kind: "text", content: "Initial notes draft", saved: "Old notes", pane: "main", pinned: false, readOnly: false },
      { id: "snapshot-side", projectId: "widget-project", title: "config.txt", kind: "text", content: "Initial config draft", saved: "Old config", pane: "side", pinned: false, readOnly: false },
    ], closed: [], mainId: "snapshot-main", sideId: "snapshot-side", snapshots: [], selectedSkills: [],
      layout: { direction: "horizontal", ratio: 5, explorer: false, dock: false, dockTab: "activity", maximized: "none" } }))
  })
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.getByRole("textbox", { name: "Edit notes.txt", exact: true }).fill("Notes draft at snapshot")
  await page.getByRole("textbox", { name: "Edit config.txt", exact: true }).fill("Config draft at snapshot")
  await page.getByRole("separator", { name: "Resize file split", exact: true }).press("Home")
  await page.getByRole("button", { name: "Workspace snapshots", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Workspace snapshots", exact: true })
  await dialog.getByRole("textbox", { name: "Snapshot name", exact: true }).fill("Delivery layout")
  await dialog.getByRole("button", { name: "Save snapshot", exact: true }).click()
  await dialog.getByText("Delivery layout", { exact: true }).waitFor()
  const saved = (await session()).snapshots[0]
  check("A named snapshot persists its exact project and pane layout", () => {
    assert.equal(saved.name, "Delivery layout"); assert.equal(saved.projectId, "widget-project"); assert.equal(saved.projectRoot, null)
    assert.equal(saved.layout.ratio, 3); assert.equal(saved.mainId, "snapshot-main"); assert.equal(saved.sideId, "snapshot-side")
    assert.deepEqual(saved.tabs, [{ id: "snapshot-main", pane: "main" }, { id: "snapshot-side", pane: "side" }])
  })
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" })
  const focused = await page.getByRole("button", { name: "Workspace snapshots", exact: true }).evaluate(element => document.activeElement === element)
  check("Snapshot dismissal returns keyboard focus to its opener", () => assert.equal(focused, true))
  await page.getByRole("textbox", { name: "Edit notes.txt", exact: true }).fill("Latest notes draft retained after restore")
  await page.getByRole("textbox", { name: "Edit config.txt", exact: true }).fill("Latest config draft retained after restore")
  await page.getByRole("button", { name: "Move notes.txt to other pane", exact: true }).click()
  await page.getByRole("separator", { name: "Resize file split", exact: true }).press("End")
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.getByRole("button", { name: "Workspace snapshots", exact: true }).click()
  await dialog.getByText("Delivery layout", { exact: true }).waitFor()
  const reloaded = (await session()).snapshots[0]
  check("Snapshot identity and layout survive a full reload", () => assert.deepEqual(reloaded, saved))
  await dialog.getByRole("button", { name: "Restore", exact: true }).click()
  await dialog.waitFor({ state: "hidden" })
  await page.getByRole("textbox", { name: "Edit config.txt", exact: true }).waitFor()
  const restored = await session()
  check("Restore reinstates pane positions and split ratio without replacing current drafts", () => {
    assert.equal(restored.layout.ratio, 3); assert.equal(restored.mainId, "snapshot-main"); assert.equal(restored.sideId, "snapshot-side")
    assert.deepEqual(restored.documents.map(document => ({ id: document.id, pane: document.pane, content: document.content, saved: document.saved })), [
      { id: "snapshot-main", pane: "main", content: "Latest notes draft retained after restore", saved: "Old notes" },
      { id: "snapshot-side", pane: "side", content: "Latest config draft retained after restore", saved: "Old config" },
    ])
  })
  assert.equal(await page.getByRole("textbox", { name: "Edit notes.txt", exact: true }).inputValue(), "Latest notes draft retained after restore")
  await page.setViewportSize({ width: 415, height: 740 })
  await page.getByRole("button", { name: "Workspace snapshots", exact: true }).click()
  const bounds = await dialog.evaluate(element => { const rect = element.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: innerWidth, height: innerHeight, background: getComputedStyle(element).backgroundColor } })
  check("Named snapshot controls stay opaque and reachable in a narrow workspace", () => assert.ok(bounds.left >= 0 && bounds.right <= bounds.width && bounds.top >= 0 && bounds.bottom <= bounds.height && bounds.background !== "rgba(0, 0, 0, 0)", JSON.stringify(bounds)))
  await page.screenshot({ path: `${output}/snapshots-bright-415.png` })
  await dialog.getByRole("button", { name: "Remove snapshot Delivery layout", exact: true }).click()
  await dialog.getByText("No snapshots saved for this workspace yet.", { exact: true }).waitFor()
  const removed = await session()
  check("Deleting a named snapshot preserves every current file draft", () => { assert.deepEqual(removed.snapshots, []); assert.deepEqual(removed.documents, restored.documents) })
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" })
  await page.evaluate(saved => {
    const state = JSON.parse(localStorage.getItem("friday-workbench-v1"))
    state.snapshots = [{ ...saved, name: "Changed folder layout", projectRoot: "C:/different-project-root" }]
    localStorage.setItem("friday-workbench-v1", JSON.stringify(state))
  }, saved)
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.getByRole("button", { name: "Workspace snapshots", exact: true }).click()
  const disabled = await dialog.getByRole("button", { name: "Restore", exact: true }).isDisabled()
  check("A snapshot from an altered project folder cannot be restored", () => assert.equal(disabled, true))

  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(fixture, { waitUntil: "domcontentloaded" })
  await page.evaluate(() => localStorage.removeItem("friday-workbench-v1"))
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.getByRole("button", { name: "AI work", exact: true }).click()
  await page.getByRole("tab", { name: "Terminal", exact: true }).click()
  const command = page.getByRole("textbox", { name: "Project command", exact: true })
  await command.fill("Get-ChildItem -LiteralPath .")
  await page.getByRole("tab", { name: "Changes", exact: true }).click()
  await command.waitFor({ state: "hidden" })
  await page.getByRole("tab", { name: "Context", exact: true }).click()
  await page.getByRole("tab", { name: "Terminal", exact: true }).click()
  const commandDraft = await command.inputValue()
  check("The reviewed-command draft survives real AI work tab changes", () => assert.equal(commandDraft, "Get-ChildItem -LiteralPath ."))

  await page.goto(`${origin}/tests/fixtures/workspace-terminal.html`, { waitUntil: "domcontentloaded" })
  await page.getByRole("textbox", { name: "Interactive project terminal", exact: true }).waitFor()
  await command.fill("Get-Location")
  await page.getByRole("button", { name: "Hide terminal fixture", exact: true }).click()
  await page.getByRole("button", { name: "Show terminal fixture", exact: true }).click()
  const afterHidden = await command.inputValue()
  check("The native-mocked terminal retains a reviewed draft while paused and resumed", () => assert.equal(afterHidden, "Get-Location"))
  await page.getByRole("button", { name: "Switch terminal fixture project", exact: true }).click()
  const secondEmpty = await command.inputValue()
  await command.fill("Get-ChildItem")
  await page.getByRole("button", { name: "Switch terminal fixture project", exact: true }).click()
  const firstDraft = await command.inputValue()
  check("Reviewed command drafts remain isolated by project during project switching", () => { assert.equal(secondEmpty, ""); assert.equal(firstDraft, "Get-Location") })
  const submitted = await page.evaluate(() => window.workspaceTerminalFixture.requests.some(request => request.command === "submit_utterance" || request.command === "workspace_terminal_input"))
  check("Draft retention verification submits no shell input or reviewed command", () => assert.equal(submitted, false))
  check("No browser exceptions", () => assert.deepEqual(errors, []))
  await writeFile(`${output}/report.json`, JSON.stringify({ checks, errors, snapshot: saved, narrowBounds: bounds }, null, 2))
  console.log(JSON.stringify({ checks, errors }))
} catch (error) {
  await page.screenshot({ path: `${output}/failure.png` })
  await writeFile(`${output}/failure.json`, JSON.stringify({ error: String(error), checks, errors }, null, 2))
  throw error
} finally { await browser.close() }
