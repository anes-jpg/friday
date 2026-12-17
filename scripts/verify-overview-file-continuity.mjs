import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

// Uses the real Console/workbench with command-shell's existing native mocks.
// Example arguments match verify-reference-fidelity.mjs; no server is started.
const [modulesRoot, executablePath, originArgument, outputArgument] = process.argv.slice(2)
assert.ok(modulesRoot && executablePath && originArgument && outputArgument, "Usage: node scripts/verify-overview-file-continuity.mjs <node_modules> <chromium-exe> <loopback-origin> <output>")
const originUrl = new URL(originArgument)
assert.ok(originUrl.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(originUrl.hostname), "Use an existing loopback fixture server")
const origin = originUrl.origin, output = path.resolve(outputArgument)
const { chromium } = createRequire(path.resolve(modulesRoot, "overview-file-continuity-loader.js"))("playwright")
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ executablePath, headless: true })
const cases = [], checks = [], errors = [], screenshots = []
const forbiddenCommands = new Set(["submit_utterance", "extension_save", "app_open", "focus_window", "mcp_save", "mcp_remove", "mcp_connect", "mcp_disconnect", "mcp_oauth_start", "mcp_oauth_open", "mcp_oauth_signout", "mcp_read_resource", "mcp_get_prompt", "mcp_call", "start_recording", "start_speech"])
const state = page => page.evaluate(() => window.commandShellFixture.state())
const persisted = page => page.evaluate(() => JSON.parse(localStorage.getItem("friday-workbench-v1") || "null"))
const rail = page => page.getByRole("navigation", { name: "FRIDAY navigation", exact: true })
const editor = (page, title) => page.getByRole("textbox", { name: `Edit ${title}`, exact: true })
const waitRoute = (page, tab) => page.locator(`.workspace-content[data-workspace-tab="${tab}"][aria-busy="false"]`).waitFor()
const document = (snapshot, id) => snapshot.documents.find(item => item.id === id)
const mainId = "command-shell-main", sideId = "command-shell-side"
const savedMain = "Saved main file\n", draftMain = "Unfinished main · عرض\n", draftSide = "Unfinished side · révision\n"

async function quickAction(page, name) {
  await page.keyboard.press("Control+p")
  const dialog = page.getByRole("dialog", { name: "Quick open", exact: true })
  await dialog.getByRole("button", { name, exact: true }).click()
  await dialog.waitFor({ state: "hidden" })
}
async function filesVisible(page, title) {
  await waitRoute(page, "projects")
  await page.locator('.wb-shell[data-workbench-mode="work"]').waitFor()
  await editor(page, title).waitFor()
  const snapshot = await state(page)
  assert.equal(snapshot.workView, "code", "Explicit file action stages the code view")
  assert.equal(snapshot.pendingRecord, null, "Mounted ProjectWorkspace consumes the file-navigation record")
  return snapshot
}
async function library(page) {
  await quickAction(page, "Skills and plugin marketplace")
  await waitRoute(page, "skills")
  await page.locator('.wb-shell[data-workbench-mode="overview"]').waitFor()
  await page.getByRole("textbox", { name: "Search library", exact: true }).waitFor()
}
async function folders(page) {
  await rail(page).getByRole("button", { name: "Apps", exact: true }).click()
  await waitRoute(page, "projects")
  await page.locator(".folder-directory, .project-view-links").first().waitFor()
  if (!(await page.locator(".folder-directory").isVisible())) await page.locator(".project-view-links").getByRole("button", { name: "Folders", exact: true }).click()
  await page.locator('.folder-directory[aria-busy="false"]').waitFor()
  await page.locator('.wb-shell[data-workbench-mode="overview"]').waitFor()
}
async function landingPanelsHidden(page) {
  for (const selector of [".wb-side", ".wb-explorer", ".wb-dock"]) assert.equal(await page.locator(selector).isVisible(), false, `${selector} is hidden in landing mode`)
}
function check(name, value = true) { assert.ok(value, name); checks.push(name); console.log(name) }
async function capture(page, name) {
  const file = `${name}.png`
  await page.screenshot({ path: path.join(output, file) })
  screenshots.push(file)
}
async function runCase(name, run) {
  const context = await browser.newContext({ viewport: { width: 1536, height: 864 }, deviceScaleFactor: 1.25, reducedMotion: "reduce" })
  const page = await context.newPage(), outbound = []
  const result = { name, passed: false, outbound, assertions: [] }
  const firstCheck = checks.length, firstError = errors.length
  page.setDefaultTimeout(30000)
  page.on("pageerror", error => errors.push({ case: name, message: error.message }))
  await context.route("**/*", route => {
    const url = new URL(route.request().url())
    if (url.origin === origin || ["blob:", "data:"].includes(url.protocol)) return route.continue()
    outbound.push(url.href)
    return route.abort("blockedbyclient")
  })
  await context.addInitScript(() => {
    window.overviewContinuityForbiddenClicks = []
    document.addEventListener("click", event => {
      const button = event.target instanceof Element ? event.target.closest("button") : null
      if (!button) return
      const name = button.getAttribute("aria-label") || button.textContent.trim()
      if (!/^(Install|Enable|Disable|Save replacement|Review save|Send message|Speak a command|Start listening|Review open|Focus|Connect|Disconnect|Sign in)$/.test(name)) return
      window.overviewContinuityForbiddenClicks.push(name)
      event.preventDefault(); event.stopImmediatePropagation()
    }, true)
  })
  try {
    await page.goto(`${origin}/tests/fixtures/command-shell.html?shortcut=ready`, { waitUntil: "commit", timeout: 120000 })
    await page.waitForFunction(() => window.commandShellFixture?.state().launchReady && window.commandShellFixture.state().ready, null, { timeout: 120000 })
    await waitRoute(page, "home")
    await page.evaluate(() => window.commandShellFixture.seedFiles())
    await run(page)
    const audit = await page.evaluate(() => ({ calls: window.commandShellFixture.calls, unexpected: window.commandShellFixture.unexpected, forbiddenClicks: window.overviewContinuityForbiddenClicks }))
    result.calls = audit.calls
    assert.deepEqual(audit.unexpected, [], "Only existing fixture commands are used")
    assert.deepEqual(audit.calls.filter(call => forbiddenCommands.has(call.command)), [], "No provider, installation, voice, account or app action is requested")
    assert.deepEqual(audit.forbiddenClicks, [], "No forbidden action button was attempted")
    assert.deepEqual(outbound, [], "No external request was attempted")
    assert.equal(errors.length, firstError, "Case has no page exception")
    result.passed = true
  } catch (error) {
    result.failure = error.stack || String(error)
    result.state = await state(page).catch(() => null)
    result.audit = await page.evaluate(() => ({ calls: window.commandShellFixture?.calls, unexpected: window.commandShellFixture?.unexpected, forbiddenClicks: window.overviewContinuityForbiddenClicks })).catch(() => null)
    await capture(page, `failure-${cases.length + 1}`).catch(() => {})
  } finally {
    result.assertions = checks.slice(firstCheck)
    cases.push(result)
    await context.close()
  }
}

try {
  await runCase("Home chooser reveals the chosen file without clearing retained selections", async page => {
    const before = await state(page)
    await quickAction(page, "Open files")
    const after = await filesVisible(page, "chosen.txt")
    const chosen = after.documents.find(item => item.title === "chosen.txt")
    check("Home Ctrl+P Open files renders the exact native chooser fixture bytes", await editor(page, "chosen.txt").inputValue() === "Existing local fixture file\n")
    check("Chooser reveal selects the new side file and preserves the selected main draft", chosen?.pane === "side" && chosen.projectId === "command-shell-project" && after.sideId === chosen.id && after.mainId === before.mainId)
    assert.deepEqual(document(after, mainId), document(before, mainId))
    assert.deepEqual(document(after, sideId), document(before, sideId))
    const calls = await page.evaluate(() => window.commandShellFixture.calls)
    check("Chooser and byte reads use only the exact synthetic fixture path", calls.filter(call => call.command === "workbench_choose_files").length === 1 && calls.some(call => call.command === "workbench_read_bytes" && call.args.path === "C:/command-shell-fixture/chosen.txt"))
  })

  await runCase("Home native drop reveals its owned original file", async page => {
    await rail(page).getByRole("button", { name: "Talk", exact: true }).click(); await waitRoute(page, "chat")
    await rail(page).getByRole("button", { name: "Home", exact: true }).click(); await waitRoute(page, "home")
    await page.getByRole("heading", { name: "What should I take care of?", exact: true }).waitFor()
    const before = await state(page)
    await page.evaluate(() => window.commandShellFixture.nativeDrop())
    const after = await filesVisible(page, "dropped.txt")
    const dropped = after.documents.find(item => item.title === "dropped.txt")
    check("Existing nativeDrop event opens the actual dropped fixture bytes", await editor(page, "dropped.txt").inputValue() === "Existing local fixture file\n")
    check("Native drop preserves project ownership and retained main/side draft content", dropped?.path === "C:/command-shell-fixture/dropped.txt" && dropped.projectId === "command-shell-project" && after.sideId === dropped.id && document(after, mainId).content === document(before, mainId).content && document(after, sideId).content === document(before, sideId).content)
  })

  await runCase("Library Quick open brings an existing main tab ahead of overview", async page => {
    const before = await state(page)
    await library(page); await landingPanelsHidden(page)
    await quickAction(page, "Open tab · Client brief.txt")
    const after = await filesVisible(page, "Client brief.txt")
    check("Library existing-tab action preserves its exact main selection on code reveal", after.mainId === mainId && await editor(page, "Client brief.txt").inputValue() === draftMain)
    assert.deepEqual(after.documents, before.documents)
    check("Opening an existing tab does not duplicate documents or alter saved baselines", after.documents.length === 2 && document(after, mainId).saved === savedMain)
  })

  await runCase("Library reopen recovers the exact UI-closed side draft", async page => {
    await quickAction(page, "Open tab · Review notes.txt")
    await filesVisible(page, "Review notes.txt")
    const retained = document(await state(page), sideId)
    await page.getByRole("button", { name: "Close Review notes.txt", exact: true }).click()
    const dialog = page.getByRole("dialog", { name: "Keep this draft?", exact: true })
    await dialog.getByRole("button", { name: "Close and keep in recent tabs", exact: true }).click()
    await dialog.waitFor({ state: "hidden" })
    check("Actual close protection keeps the original unsaved draft in recent tabs", (await state(page)).closed.some(item => item.id === sideId && item.content === draftSide))
    await library(page)
    await page.keyboard.press("Control+Shift+T")
    const after = await filesVisible(page, "Review notes.txt")
    assert.deepEqual(document(after, sideId), retained)
    check("Reopen from Library selects the same side draft with its saved baseline", after.sideId === sideId && after.closed.length === 0 && await editor(page, "Review notes.txt").inputValue() === draftSide)
  })

  await runCase("Directory and Library retain editor drafts and durable saved content", async page => {
    await quickAction(page, "Open tab · Client brief.txt")
    await filesVisible(page, "Client brief.txt")
    const edited = "Continuity draft · عرض · révision\nDo not discard this work.\n"
    await editor(page, "Client brief.txt").fill(edited)
    const before = await state(page)
    await folders(page); await landingPanelsHidden(page)
    assert.deepEqual((await state(page)).documents, before.documents)
    await library(page); await landingPanelsHidden(page)
    assert.deepEqual((await state(page)).documents, before.documents)
    const stored = await persisted(page)
    assert.deepEqual(stored.documents, before.documents)
    check("Both landing routes retain exact documents and the persisted edited draft", document(stored, mainId).content === edited && document(stored, mainId).saved === savedMain && document(stored, sideId).content === draftSide)
    await quickAction(page, "Open tab · Client brief.txt")
    const after = await filesVisible(page, "Client brief.txt")
    check("Returning from Library restores the original editor draft without a replacement", after.mainId === mainId && after.documents.length === 2 && await editor(page, "Client brief.txt").inputValue() === edited)
    await capture(page, "retained-editor-1536")
  })

  await runCase("Landing visibility never rewrites the saved workbench layout", async page => {
    await quickAction(page, "Open tab · Review notes.txt"); await filesVisible(page, "Review notes.txt")
    await quickAction(page, "Split top and bottom")
    await quickAction(page, "Save layout")
    const baseline = await state(page), saved = (await persisted(page)).savedLayout
    assert.ok(saved && saved.direction === "vertical" && saved.ratio === 6 && saved.dock && saved.explorer)
    for (const destination of ["home", "directory", "library"]) {
      if (destination === "home") { await rail(page).getByRole("button", { name: "Home", exact: true }).click(); await waitRoute(page, "home") }
      else if (destination === "directory") await folders(page)
      else await library(page)
      await landingPanelsHidden(page)
      assert.deepEqual((await state(page)).layout, baseline.layout, `${destination} does not mutate actual pane configuration`)
      assert.deepEqual((await persisted(page)).savedLayout, saved, `${destination} does not replace the saved layout`)
      assert.deepEqual((await state(page)).documents, baseline.documents)
    }
    check("Home, directory and Library hide panels while retaining the exact configured and saved layout")
    await quickAction(page, "Open tab · Review notes.txt"); await filesVisible(page, "Review notes.txt")
    check("Explicit file action restores actual saved explorer and dock visibility", await page.getByRole("complementary", { name: "Project explorer", exact: true }).isVisible() && await page.locator(".wb-dock").isVisible() && await page.locator('.wb-split[data-direction="vertical"][data-ratio="6"]').isVisible())
    assert.deepEqual((await persisted(page)).savedLayout, saved)
  })
} finally {
  await browser.close()
  const report = { result: cases.length === 6 && cases.every(item => item.passed) && errors.length === 0 ? "passed" : "failed", viewport: { width: 1536, height: 864, deviceScaleFactor: 1.25 }, checks, cases, errors, screenshots, limits: ["Real browser UI uses the existing isolated command-shell fixture and mocked chooser/read/drop IPC; this does not prove a Windows dialog, filesystem write or native drag-and-drop implementation.", "Draft saved baselines and device-local workbench persistence are checked without clicking Review save, sending a provider request or writing a native file.", "Each of six bounded cases uses a fresh browser context. No server, build, dependency installation or production hook is created."] }
  await writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ result: report.result, cases: cases.length, passed: cases.filter(item => item.passed).length, checks: checks.length, errors, output }))
  if (report.result !== "passed") process.exitCode = 1
}
