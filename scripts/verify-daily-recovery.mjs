import assert from "node:assert/strict"
import { createRequire } from "node:module"
import path from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium } = createRequire(path.resolve(process.argv[2] || "C:/Users/anesx/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/friday-loader.js"))("playwright")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1502"
const output = process.argv[5] || "scratch/intuitive-workflows-2026-11-26/browser"
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath })
const checks = [], errors = [], scenarios = [], screenshots = [], unexpected = []
const check = (name, value = true) => { assert.ok(value, name); checks.push(name) }
const fixtureState = page => page.evaluate(() => window.commandShellFixture.shortcutState())
const waitPhase = (page, phase) => page.waitForFunction(phase => window.commandShellFixture?.shortcutState().status.phase === phase, phase)
const route = (page, tab) => page.evaluate(tab => window.commandShellFixture.route(tab), tab)
const notice = page => page.getByRole("alert", { name: "Workflow notice", exact: true })
const shortcut = page => page.getByLabel("Quick capture shortcut", { exact: true })
const save = page => page.getByRole("button", { name: "Save daily preferences", exact: true })
const record = page => page.getByRole("button", { name: "Record shortcut", exact: true })
async function shot(page, name) { const file = path.join(output, name + ".png"); await page.screenshot({ path: file }); screenshots.push(file) }
async function review(page) { await page.evaluate(() => window.commandShellFixture.reviewShortcut()); await shortcut(page).waitFor(); await page.waitForFunction(() => document.activeElement?.id === "daily-shortcut") }
async function scenario(name, query, run) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  const page = await context.newPage(); page.setDefaultTimeout(12000)
  page.on("pageerror", error => errors.push(String(error)))
  try {
    await page.goto(`${origin}/tests/fixtures/command-shell.html${query}`, { waitUntil: "domcontentloaded", timeout: 45000 })
    await page.waitForFunction(() => window.commandShellFixture?.state().launchReady)
    await run(page); scenarios.push({ name, passed: true })
  } catch (error) { scenarios.push({ name, passed: false, error: error.stack || String(error), state: await fixtureState(page).catch(() => null) }); await shot(page, "failed-" + scenarios.length) }
  finally { unexpected.push(...await page.evaluate(() => window.commandShellFixture?.unexpected || []).catch(() => [])); await context.close() }
}
try {
  await scenario("Conflict notice and recovery preserve workspace drafts", "?shortcut=conflict", async page => {
    await waitPhase(page, "unavailable"); await notice(page).waitFor()
    check("Conflict has concise title and actual technical details", (await notice(page).innerText()).includes("Quick capture shortcut needs attention") && await notice(page).locator("details").count() === 1)
    check("Conflict exposes review, direct capture and dismiss controls", await notice(page).getByRole("button").count() === 3)
    await shot(page, "notice-dark-desktop")
    await page.evaluate(() => window.commandShellFixture.seedFiles())
    const documents = await page.evaluate(() => window.commandShellFixture.state().documents)
    await notice(page).getByRole("button", { name: "Open quick capture", exact: true }).click()
    await page.getByRole("dialog", { name: "Quick capture", exact: true }).waitFor()
    await page.getByLabel("Editable preview", { exact: true }).fill("Unsaved local capture · فكرة")
    await page.keyboard.press("Escape")
    await page.getByRole("dialog", { name: "Quick capture", exact: true }).waitFor({ state: "hidden" })
    check("Opening capture dismisses only the notice, preserving failed health", await notice(page).count() === 0 && (await fixtureState(page)).status.phase === "unavailable")
    await page.keyboard.press("Control+Alt+Space")
    await page.getByRole("dialog", { name: "Quick capture", exact: true }).waitFor()
    check("Local fallback reopens the exact unsaved capture", await page.getByLabel("Editable preview", { exact: true }).inputValue() === "Unsaved local capture · فكرة")
    await page.keyboard.press("Escape"); await route(page, "projects"); await route(page, "home")
    check("Dismissal remains effective while navigating the same attempt", await notice(page).count() === 0)
    await review(page)
    check("Direct recovery opens Daily workflow and focuses its input", await shortcut(page).isVisible() && await page.getByRole("region", { name: "Quick capture shortcut status", exact: true }).isVisible())
    check("Opening Settings preserves exact dirty documents", JSON.stringify(await page.evaluate(() => window.commandShellFixture.state().documents)) === JSON.stringify(documents))
    await shortcut(page).fill("Ctrl+Alt+J")
    check("Daily draft does not show an unrelated All changes saved footer", await page.getByText("All changes saved", { exact: true }).count() === 0 && await page.getByRole("button", { name: "Save changes", exact: true }).count() === 0)
    await page.evaluate(() => window.commandShellFixture.shortcutConflict(false))
    await page.getByRole("button", { name: "Retry saved shortcut", exact: true }).click(); await waitPhase(page, "global")
    check("Retry registers the saved binding without applying an unsaved draft", (await fixtureState(page)).preferences.shortcut === "Ctrl+Alt+Space" && await shortcut(page).inputValue() === "Ctrl+Alt+J" && JSON.stringify(await page.evaluate(() => window.commandShellFixture.registeredShortcuts())) === JSON.stringify(["Ctrl+Alt+Space"]))
    await page.evaluate(() => window.commandShellFixture.updateNavigation())
    await shortcut(page).press("Enter"); await page.getByText("Saved daily preferences. Shortcut availability is shown above.", { exact: true }).waitFor(); await waitPhase(page, "global")
    const state = await fixtureState(page)
    check("Enter saves only edited fields and preserves latest navigation metadata", state.preferences.shortcut === "Ctrl+Alt+J" && state.preferences.previousView === "chat" && state.preferences.previousWorkView === "notes")
    check("Successful replacement releases the exact old owned shortcut", JSON.stringify(await page.evaluate(() => window.commandShellFixture.registeredShortcuts())) === JSON.stringify(["Ctrl+Alt+J"]))
    await shot(page, "ready-dark-desktop")
    // The fixture's query represents the external environment; persist preferences
    // while carrying the resolved-conflict state into the new page.
    await page.goto(`${origin}/tests/fixtures/command-shell.html?shortcut=ready`, { waitUntil: "domcontentloaded" }); await waitPhase(page, "global"); await review(page)
    check("Saved shortcut survives a page reload", await shortcut(page).inputValue() === "Ctrl+Alt+J")
    await page.evaluate(() => window.commandShellFixture.editOtherSettings())
    await page.getByText("Other settings have unsaved changes", { exact: true }).waitFor()
    check("Pending changes in other Settings categories remain clearly actionable", await page.getByRole("button", { name: "Save other settings", exact: true }).isEnabled() && await page.getByRole("button", { name: "Discard other changes", exact: true }).isEnabled())
  })
  await scenario("Press-to-record, cancellation, validation and persistence", "?shortcut=ready", async page => {
    await waitPhase(page, "global"); await review(page)
    await record(page).click(); await waitPhase(page, "paused")
    check("Recording actually releases the saved fixture registration", (await page.evaluate(() => window.commandShellFixture.registeredShortcuts())).length === 0)
    await page.keyboard.press("Control+Alt+K"); await waitPhase(page, "global")
    check("Recorded keys become a draft while the saved shortcut resumes", await shortcut(page).inputValue() === "Ctrl+Alt+K" && (await fixtureState(page)).preferences.shortcut === "Ctrl+Alt+Space" && JSON.stringify(await page.evaluate(() => window.commandShellFixture.registeredShortcuts())) === JSON.stringify(["Ctrl+Alt+Space"]))
    check("Recorder does not open quick capture", await page.getByRole("dialog", { name: "Quick capture", exact: true }).count() === 0)
    await record(page).click(); await waitPhase(page, "paused")
    await page.keyboard.down("Control"); await page.keyboard.down("Alt"); await page.keyboard.press("J"); await page.keyboard.press("Escape"); await page.keyboard.up("Alt"); await page.keyboard.up("Control"); await waitPhase(page, "global")
    check("Escape rolls back a partial recording to the previous draft", await shortcut(page).inputValue() === "Ctrl+Alt+K")
    await record(page).click(); await waitPhase(page, "paused"); await page.keyboard.press("Tab"); await waitPhase(page, "global")
    check("Tab leaves recording and resumes the saved binding", !(await fixtureState(page)).recording)
    await record(page).click(); await waitPhase(page, "paused"); await page.getByRole("button", { name: "Cancel recording", exact: true }).click(); await waitPhase(page, "global")
    check("Cancel recording retains the draft", await shortcut(page).inputValue() === "Ctrl+Alt+K")
    await record(page).click(); await waitPhase(page, "paused"); await page.evaluate(() => window.dispatchEvent(new Event("blur"))); await waitPhase(page, "global")
    check("Losing window focus cancels recording", !(await fixtureState(page)).recording)
    await record(page).click(); await waitPhase(page, "paused"); await route(page, "home"); await waitPhase(page, "global"); await review(page)
    check("Unmounted recorder releases its pause and discards only its unsaved form", !(await fixtureState(page)).recording && await shortcut(page).inputValue() === "Ctrl+Alt+Space")
    const callsBefore = await page.evaluate(() => window.commandShellFixture.calls.filter(call => call.command === "save_daily_preferences").length)
    await shortcut(page).fill("Ctrl+Ctrl+J"); await save(page).click()
    await page.getByText("Use each modifier only once in the shortcut.", { exact: true }).waitFor()
    check("Invalid duplicate modifiers are explained inline", await shortcut(page).getAttribute("aria-invalid") === "true")
    await shortcut(page).fill("Ctrl+Alt+F12"); await save(page).click(); await page.getByText("F12 is reserved by Windows. Choose another key for quick capture.", { exact: true }).waitFor()
    await shortcut(page).fill("Ctrl+Alt+L"); await page.getByLabel("Reminder timezone", { exact: true }).fill("Invalid/Timezone"); await save(page).click(); await page.getByText("Choose a valid timezone, such as Africa/Lagos or UTC.", { exact: true }).waitFor()
    check("Invalid drafts never write preferences", callsBefore === await page.evaluate(() => window.commandShellFixture.calls.filter(call => call.command === "save_daily_preferences").length))
    await page.getByLabel("Reminder timezone", { exact: true }).fill("UTC"); await save(page).click(); await waitPhase(page, "global")
    await page.waitForFunction(() => window.commandShellFixture.shortcutState().preferences.shortcut === "Ctrl+Alt+L")
    check("Valid manual correction recovers without reopening Settings", (await fixtureState(page)).preferences.timezone === "UTC")
  })
  await scenario("Late registrations stay serialized and scoped", "?shortcut=ready", async page => {
    await waitPhase(page, "global"); await review(page)
    await page.evaluate(() => window.commandShellFixture.holdShortcut())
    await shortcut(page).fill("Ctrl+Alt+M"); await save(page).click(); await page.waitForFunction(() => window.commandShellFixture.shortcutPending)
    await shortcut(page).fill("Ctrl+Alt+N"); await save(page).click(); await page.waitForFunction(() => window.commandShellFixture.shortcutState().preferences.shortcut === "Ctrl+Alt+N")
    check("Replacement waits for unresolved native registration", (await fixtureState(page)).status.phase === "checking" && (await page.evaluate(() => window.commandShellFixture.registeredShortcuts())).length === 0)
    await page.evaluate(() => window.commandShellFixture.releaseShortcut()); await waitPhase(page, "global")
    check("Late prior registration is released before current owner becomes ready", JSON.stringify(await page.evaluate(() => window.commandShellFixture.registeredShortcuts())) === JSON.stringify(["Ctrl+Alt+N"]) && (await fixtureState(page)).status.shortcut === "Ctrl+Alt+N")
  })
  await scenario("Notice dismissal, repeated deep links and responsive Settings", "?shortcut=conflict", async page => {
    await waitPhase(page, "unavailable"); await notice(page).waitFor(); await notice(page).getByRole("button", { name: "Dismiss workflow notice", exact: true }).click()
    check("Explicit dismissal keeps failure status available", await notice(page).count() === 0 && (await fixtureState(page)).status.phase === "unavailable")
    await page.reload({ waitUntil: "domcontentloaded" }); await waitPhase(page, "unavailable"); await notice(page).waitFor()
    check("A new page attempts the unresolved binding and notifies honestly", await notice(page).isVisible())
    await notice(page).getByRole("button", { name: "Review shortcut", exact: true }).click(); await shortcut(page).waitFor()
    await page.waitForFunction(() => document.activeElement?.id === "daily-shortcut")
    await page.getByLabel("Reminder timezone", { exact: true }).focus(); await review(page)
    check("Repeated recovery requests refocus the same Settings field", await shortcut(page).evaluate(element => element === document.activeElement))
    for (const theme of ["dark", "bright"]) {
      await page.evaluate(theme => window.commandShellFixture.setTheme(theme), theme)
      for (const width of [1440, 800, 390]) {
        await page.setViewportSize({ width, height: 900 }); await page.emulateMedia({ reducedMotion: "reduce" })
        await shortcut(page).scrollIntoViewIfNeeded()
        check(`Settings shortcut input fits ${theme} ${width}px`, await shortcut(page).evaluate(element => { const r = element.getBoundingClientRect(); return r.width > 80 && r.x >= 0 && r.right <= innerWidth + 1 }))
        check(`Settings has no page overflow ${theme} ${width}px`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
        await shot(page, `settings-${theme}-${width}`)
      }
    }
    await route(page, "home"); await page.reload({ waitUntil: "domcontentloaded" }); await waitPhase(page, "unavailable"); await notice(page).waitFor()
    check("Narrow recovery notice fits the viewport", await notice(page).evaluate(element => { const r = element.getBoundingClientRect(); return r.x >= 0 && r.right <= innerWidth + 1 && r.y >= 0 && r.bottom <= innerHeight }))
    await shot(page, "notice-narrow")
  })
} finally { await browser.close() }
const report = { checks, scenarios, errors, unexpected, screenshots, limits: ["Real compiled FRIDAY components; native shortcut IPC is an isolated deterministic fixture. Does not certify Windows registration."] }
await writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2))
console.log(JSON.stringify({ checks: checks.length, scenarios: scenarios.map(({ name, passed, error }) => ({ name, passed, error })), errors, unexpected, report: path.join(output, "report.json") }))
if (scenarios.some(scenario => !scenario.passed) || errors.length || unexpected.length) process.exitCode = 1
