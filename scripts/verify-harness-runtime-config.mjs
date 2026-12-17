import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const [moduleRoot, executablePath, origin, evidence] = process.argv.slice(2)
if (!moduleRoot || !executablePath || !origin || !evidence) throw new Error("Pass cached Playwright modules, Chromium, owned loopback origin and a fresh evidence directory.")
const url = new URL(origin)
if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || url.port === "1420" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) throw new Error("Use an owned loopback test origin.")
await mkdir(evidence, { recursive: false })
const { chromium } = createRequire(path.resolve(moduleRoot, "fixture-loader.cjs"))("playwright")
const browser = await chromium.launch({ executablePath, headless: true })
const checks = [], errors = [], external = [], unexpectedRequests = [], captures = []
const check = (label, value) => { assert.ok(value, label); checks.push(label) }
const standard = { schemaVersion: 1, contextWindowTokens: 32768, maxOutputTokens: 4096, compactionThresholdPercent: 80, retainRecentPercent: 16 }
const custom = { ...standard, contextWindowTokens: 65536 }
let failure, page, context
async function open() {
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", serviceWorkers: "block" })
  await context.route("**/*", route => {
    const request = route.request(), target = new URL(request.url())
    if (target.origin !== url.origin) { external.push(target.origin); return route.abort() }
    if (!["document", "script", "stylesheet", "font", "image"].includes(request.resourceType())) { unexpectedRequests.push({ url: target.pathname, type: request.resourceType() }); return route.abort() }
    return route.continue()
  })
  page = await context.newPage()
  page.on("pageerror", error => errors.push(error.message))
  page.setDefaultTimeout(15000)
  await page.goto(url.origin + "/tests/fixtures/harness-runtime-config.html", { waitUntil: "domcontentloaded", timeout: 30000 })
  await page.waitForFunction(() => window.harnessRuntimeConfigFixture?.snapshot().ready)
  await page.evaluate(() => document.fonts.ready)
}
const settings = () => page.getByTestId("runtime-config-settings")
const panel = () => page.getByTestId("runtime-config-panel")
const limitsCard = () => settings().locator('[aria-labelledby="harness-settings-limits-title"]')
const field = (scope, label) => scope.getByRole("textbox", { name: label, exact: true })
const contextField = scope => field(scope, "Context window (tokens)")
const replyField = scope => field(scope, "Reply limit (tokens)")
const save = () => limitsCard().getByRole("button", { name: "Save working limits", exact: true })
const create = () => panel().getByRole("button", { name: "Create session", exact: true })
const snapshot = () => page.evaluate(() => window.harnessRuntimeConfigFixture.snapshot())
const openDraft = () => panel().getByRole("button", { name: "Create a new Harness session", exact: true }).click()
const createdCalls = state => state.calls.filter(call => call.command === "dsh_session_create")
async function expectField(scope, label, value) { assert.equal(await field(scope, label).inputValue(), value, label) }
async function capture(name, locator) {
  await locator.scrollIntoViewIfNeeded()
  const geometry = await locator.evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return { viewport: innerWidth, width: bounds.width, x: bounds.x, right: bounds.right,
      overflow: element.scrollWidth > element.clientWidth + 1,
      inputs: [...element.querySelectorAll(".harness-runtime-field input")].map(input => {
        const box = input.getBoundingClientRect()
        return { label: input.labels?.[0]?.textContent, x: box.x, right: box.right, width: box.width,
          descriptionPresent: (input.getAttribute("aria-describedby") || "").split(" ").filter(Boolean).every(id => document.getElementById(id)) }
      }) }
  })
  check(name + " fields fit their visible host", geometry.x >= -1 && geometry.right <= geometry.viewport + 1 && !geometry.overflow && geometry.inputs.every(input => input.x >= geometry.x - 1 && input.right <= geometry.right + 1 && input.width > 0 && input.descriptionPresent))
  const screenshot = path.join(evidence, name + ".png")
  await locator.screenshot({ path: screenshot })
  captures.push({ name, screenshot, geometry })
}
try {
  await open()
  check("Settings starts at standard limits without saving or invoking native work", await contextField(limitsCard()).inputValue() === "32768" && (await snapshot()).stored === null && createdCalls(await snapshot()).length === 0)
  check("Unchanged settings cannot save", await save().isDisabled())
  await panel().locator(".harness-runtime-summary > summary").click()
  check("Saved conversation shows its own read-only custom limits", (await panel().locator(".harness-runtime-summary").innerText()).includes("65,536 context") && await panel().locator(".harness-runtime-summary input").count() === 0)
  check("Matching runtime enables the saved-session Resume control", await panel().getByRole("button", { name: "Resume", exact: true }).isEnabled())
  await capture("desktop-dark-settings", limitsCard())

  for (const value of ["", "1e5", "32768.5", "16383", "1049600"]) {
    await contextField(limitsCard()).fill(value)
    check("Invalid context draft cannot save: " + JSON.stringify(value), await save().isDisabled() && await contextField(limitsCard()).getAttribute("aria-invalid") === "true" && (await snapshot()).stored === null)
  }
  await contextField(limitsCard()).fill("16384")
  await replyField(limitsCard()).fill("8192")
  check("Coupled pressure-budget failure is visible and cannot save", await save().isDisabled() && (await limitsCard().innerText()).includes("less than 4,096 tokens") && (await snapshot()).stored === null)
  await limitsCard().getByRole("button", { name: "Use standard limits", exact: true }).click()
  await expectField(limitsCard(), "Reply limit (tokens)", "4096")

  await openDraft()
  await expectField(panel(), "Context window (tokens)", "32768")
  await contextField(limitsCard()).fill("65536")
  await save().click()
  await page.waitForFunction(() => window.harnessRuntimeConfigFixture.snapshot().preferences.defaultRuntimeConfig?.contextWindowTokens === 65536)
  check("Saved defaults persist exact complete custom policy", JSON.stringify(JSON.parse((await snapshot()).stored).defaultRuntimeConfig) === JSON.stringify(custom))
  check("An already-open session draft keeps its captured limits", await contextField(panel()).inputValue() === "32768")
  await panel().getByRole("button", { name: "Cancel", exact: true }).click()
  await openDraft()
  check("A later draft captures the newly saved defaults", await contextField(panel()).inputValue() === "65536")
  await field(panel(), "Session name").fill("Captured custom limits")
  await contextField(panel()).fill("")
  check("Invalid session draft cannot create a native record", await create().isDisabled() && createdCalls(await snapshot()).length === 0)
  await contextField(panel()).fill("131072")
  await page.evaluate(() => window.harnessRuntimeConfigFixture.refuseNextCreate())
  await create().click()
  await panel().getByText("Error: Synthetic creation refused; draft retained.", { exact: true }).waitFor()
  check("Creation failure preserves the edited name and limits", await field(panel(), "Session name").inputValue() === "Captured custom limits" && await contextField(panel()).inputValue() === "131072")
  check("Failed creation changes no saved conversation", (await snapshot()).sessions.length === 1)
  await create().click()
  await panel().getByRole("heading", { name: "Captured custom limits", exact: true }).waitFor()
  check("Successful creation sends a complete captured immutable policy", createdCalls(await snapshot()).every(call => call.args.params.runtimeConfig?.contextWindowTokens === 131072) && (await snapshot()).sessions[1].runtimeConfig.contextWindowTokens === 131072)
  check("New saved session reports mismatch instead of borrowing another runtime", await panel().getByRole("button", { name: "Resume", exact: true }).isDisabled() && (await panel().innerText()).includes("another runtime configuration"))
  await openDraft()
  await contextField(panel()).fill("262144")
  check("Later form edits cannot change the earlier saved policy", (await snapshot()).sessions[1].runtimeConfig.contextWindowTokens === 131072)
  await panel().getByRole("button", { name: "Cancel", exact: true }).click()
  await limitsCard().getByRole("button", { name: "Use standard limits", exact: true }).click()
  await save().click()
  await openDraft()
  await field(panel(), "Session name").fill("Standard limits")
  await create().click()
  await panel().getByRole("heading", { name: "Standard limits", exact: true }).waitFor()
  check("Standard limits are omitted from native create identity", !Object.hasOwn(createdCalls(await snapshot()).at(-1).args.params, "runtimeConfig"))
  check("Resetting defaults preserves every older saved policy", (await snapshot()).sessions[0].runtimeConfig.contextWindowTokens === 65536 && (await snapshot()).sessions[1].runtimeConfig.contextWindowTokens === 131072)

  await page.evaluate(() => { window.harnessRuntimeConfigFixture.selectSaved(); window.harnessRuntimeConfigFixture.replaceSavedPolicy({ schemaVersion: 1, contextWindowTokens: 65536 }) })
  await panel().getByText(/This conversation has unreadable working limits/).waitFor()
  check("Malformed saved limits stay visible and block resume and prompt send", await panel().getByRole("button", { name: "Resume", exact: true }).isDisabled() && await panel().getByRole("button", { name: "Send prompt", exact: true }).isDisabled())
  await page.evaluate(config => window.harnessRuntimeConfigFixture.replaceSavedPolicy(config), standard)
  await panel().getByText(/This conversation has unreadable working limits/).waitFor()
  check("Noncanonical explicit defaults are refused for existing saved records", await panel().getByRole("button", { name: "Resume", exact: true }).isDisabled())
  await page.evaluate(config => window.harnessRuntimeConfigFixture.replaceSavedPolicy(config), custom)
  await page.evaluate(() => window.harnessRuntimeConfigFixture.injectInvalidPreference())
  await limitsCard().getByText(/Saved working limits are invalid/).waitFor()
  await page.evaluate(() => window.harnessRuntimeConfigFixture.updateDisplayPreference())
  check("Unrelated preference saves preserve unreadable stored limits and warning", JSON.stringify(JSON.parse((await snapshot()).stored).defaultRuntimeConfig) === JSON.stringify({ contextWindowTokens: 65536 }) && Boolean((await snapshot()).recovery))
  await save().click()
  check("An explicit working-limits save clears invalid preference recovery", (await snapshot()).recovery === null && JSON.parse((await snapshot()).stored).defaultRuntimeConfig === null)
  await contextField(limitsCard()).fill("65536")
  await page.evaluate(() => window.harnessRuntimeConfigFixture.failStorage(true))
  await save().click()
  await limitsCard().getByText("These limits are active for new drafts in this app session, but could not be saved.", { exact: true }).waitFor()
  check("Blocked storage keeps limits active in memory with an honest warning", (await snapshot()).preferences.defaultRuntimeConfig.contextWindowTokens === 65536 && Boolean((await snapshot()).persistenceIssue) && JSON.parse((await snapshot()).stored).defaultRuntimeConfig === null)
  await openDraft()
  check("Storage failure still applies active limits to the next draft", await contextField(panel()).inputValue() === "65536")
  await page.evaluate(() => window.harnessRuntimeConfigFixture.failStorage(false))
  await save().click()
  check("Retry persists limits and clears the storage failure", !(await snapshot()).persistenceIssue && JSON.parse((await snapshot()).stored).defaultRuntimeConfig.contextWindowTokens === 65536)
  await capture("desktop-dark-session-draft", panel().locator(".dsh-create-session"))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => { document.documentElement.classList.replace("dark", "light"); document.documentElement.dataset.theme = "light" })
  check("Narrow capture uses the actual light-theme tokens", await page.evaluate(() => {
    const surface = getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim().split(/\s+/)
    return document.documentElement.dataset.theme === "light" && Number.parseFloat(surface.at(-1)) > 80
  }))
  await capture("narrow-light-settings", limitsCard())
  await capture("narrow-light-session-draft", panel().locator(".dsh-create-session"))
  const firstState = await snapshot()
  check("Only audited native reads and synthetic session creation occurred", firstState.unexpected.length === 0 && firstState.calls.every(call => !/start|stop|send|prompt|install|repair|submit|execute/.test(call.command)))
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => window.harnessRuntimeConfigFixture?.snapshot().ready)
  check("Saved future-session limits survive an actual page reload", await contextField(limitsCard()).inputValue() === "65536")
  check("Reload does not create or start a session", createdCalls(await snapshot()).length === 0 && (await snapshot()).unexpected.length === 0)
  check("No external or application data network requests", external.length === 0 && unexpectedRequests.length === 0)
  check("No browser exceptions", errors.length === 0)
} catch (error) {
  failure = error
  if (page) await page.screenshot({ path: path.join(evidence, "failure.png"), fullPage: true }).catch(() => {})
} finally {
  await writeFile(path.join(evidence, "report.json"), JSON.stringify({ passed: checks.length, checks, errors, external, unexpectedRequests, captures, failure: failure?.message || null,
    scope: "Compiled actual Harness Settings/Panel with synthetic native IPC. No runtime start, provider call or Windows acceptance." }, null, 2))
  await browser.close()
}
if (failure) throw failure
console.log(`PASS ${checks.length} Harness working-limits browser checks`)
