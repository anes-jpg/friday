import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const [moduleRoot, executablePath, origin, outputPath] = process.argv.slice(2)
if (!moduleRoot || !executablePath || !origin || !outputPath) throw new Error("Usage: node scripts/verify-library-workflow.mjs <existing-playwright-node_modules> <chromium-exe> <origin> <output>")
const { chromium } = createRequire(path.resolve(moduleRoot, "library-workflow-loader.js"))("playwright")
const output = path.resolve(outputPath)
await mkdir(output, { recursive: true })
const checks = [], errors = [], externalRequests = [], observations = []
const check = (label, value) => { assert.ok(value, label); checks.push(label); console.log(label) }
const browser = await chromium.launch({ executablePath, headless: true })
const cases = [
  { name: "1920", width: 1920, height: 1080, scale: 1 },
  { name: "1536-125pct", width: 1536, height: 864, scale: 1.25 },
  { name: "1280", width: 1280, height: 720, scale: 1 },
  { name: "390", width: 390, height: 900, scale: 1 },
]
const favoriteKeys = ["extension:cited-research", "mcp:connected-notes", "connector:deepwiki", "registry:io.fixture/notes", "app:Fixture.Editor2!App"]
const forbidden = ["mcp_save", "mcp_remove", "mcp_connect", "mcp_disconnect", "mcp_oauth_start", "mcp_oauth_open", "mcp_oauth_signout", "submit_utterance", "mcp_read_resource", "mcp_get_prompt", "mcp_call", "app_open", "focus_window"]
const statusOptions = new Map([["all", "All items"], ["installed", "Installed"], ["active", "Active"], ["pending", "Pending setup"], ["favorites", "Favorites"], ["updates", "Updates"]])
const statusTabs = page => page.getByRole("group", { name: "Library status filters", exact: true })
const statusSelect = page => page.getByRole("combobox", { name: "Library status", exact: true })
async function setStatus(page, value) {
  const label = statusOptions.get(value)
  assert.ok(label, `Unknown Library status: ${value}`)
  const tabs = statusTabs(page)
  if (await tabs.isVisible()) {
    const button = tabs.getByRole("button", { name: label, exact: true })
    await button.click()
    assert.equal(await button.getAttribute("aria-pressed"), "true", `${label}: visible status button selected`)
  } else {
    const select = statusSelect(page)
    await select.selectOption(value)
    assert.equal(await select.inputValue(), value, `${label}: visible status selector selected`)
  }
}
const categories = page => page.getByRole("navigation", { name: "Filter library", exact: true })
const views = page => page.getByRole("group", { name: "Library view", exact: true })
const card = (page, name) => page.locator("article.market-card").filter({ has: page.getByRole("heading", { name, exact: true }) })
const category = (page, name) => categories(page).getByRole("button", { name: new RegExp(`^${name}(?:,|$)`) })
async function start(testCase, theme) {
  const context = await browser.newContext({ viewport: { width: testCase.width, height: testCase.height }, deviceScaleFactor: testCase.scale, reducedMotion: "reduce" })
  await context.route("**/*", async route => {
    const url = new URL(route.request().url())
    if (["http:", "https:"].includes(url.protocol) && url.origin !== new URL(origin).origin) {
      externalRequests.push(url.href)
      await route.abort("blockedbyclient")
    } else await route.continue()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on("pageerror", error => errors.push(error.message))
  await page.goto(`${origin}/tests/fixtures/library-workflow.html?theme=${theme}`, { waitUntil: "domcontentloaded", timeout: 120000 })
  await page.waitForFunction(() => window.libraryFixture?.snapshot().ready)
  await page.getByRole("heading", { name: "Library", exact: true }).waitFor()
  return { context, page }
}
async function bounds(page, label) {
  const measured = await page.locator(".marketplace-workspace").evaluate(element => {
    const controls = [...element.querySelectorAll(".market-toolbar button,.market-display-toolbar button,.market-display-toolbar select,.market-index button")]
      .filter(control => control.getClientRects().length).map(control => { const rect = control.getBoundingClientRect(); return { name: control.getAttribute("aria-label") || control.textContent?.trim(), x: rect.x, width: rect.width } })
    const rect = element.getBoundingClientRect()
    return { viewport: innerWidth, documentWidth: document.documentElement.scrollWidth, x: rect.x, width: rect.width, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, controls }
  })
  check(`${label}: page and Library fit horizontally`, measured.documentWidth <= measured.viewport + 1 && measured.scrollWidth <= measured.clientWidth + 1 && measured.x >= -1 && measured.x + measured.width <= measured.viewport + 1)
  check(`${label}: essential controls remain within the viewport`, measured.controls.every(control => control.width > 0 && control.x >= -1 && control.x + control.width <= measured.viewport + 1))
  observations.push({ label, ...measured })
}
async function keyboardFocus(page, label) {
  await page.getByRole("combobox", { name: "Sort library names", exact: true }).focus()
  await page.keyboard.press("Tab")
  const focus = await page.evaluate(() => {
    const active = document.activeElement
    if (!(active instanceof HTMLElement)) return null
    const computed = getComputedStyle(active), rect = active.getBoundingClientRect()
    return { label: active.getAttribute("aria-label"), visible: active.matches(":focus-visible"), outline: computed.outlineStyle, width: Number.parseFloat(computed.outlineWidth), x: rect.x, right: rect.right }
  })
  check(`${label}: keyboard reaches a visibly focused layout control`, focus?.label === "Grid view" && focus.visible && focus.outline !== "none" && focus.width > 0 && focus.x >= 0 && focus.right <= await page.evaluate(() => innerWidth))
}
async function assertSafe(page, label) {
  const snapshot = await page.evaluate(() => window.libraryFixture.snapshot())
  assert.deepEqual(snapshot.unexpected, [], `${label}: unexpected fixture operation`)
  assert.deepEqual(snapshot.calls.filter(call => forbidden.includes(call.command)), [], `${label}: native side effect requested`)
  assert.ok(snapshot.calls.every(call => ["extension_list", "extension_save", "mcp_list", "mcp_registry", "mcp_oauth_status", "desktop_app_inventory", "list_windows", "workspace_select", "get_active_thread"].includes(call.command)), `${label}: command allowlist`)
  return snapshot
}
let currentPage
try {
  const { context, page } = await start(cases[0], "dark")
  currentPage = page
  const labels = await statusTabs(page).isVisible() ? await statusTabs(page).getByRole("button").allTextContents() : await statusSelect(page).locator("option").allTextContents()
  assert.deepEqual(labels, ["All items", "Installed", "Active", "Pending setup", "Favorites", "Updates"])
  check("all six lifecycle statuses are available", labels.length === 6)
  // Blank All items is a bounded overview. Use the real search drilldown to
  // reach exact catalog/registry entries rather than expecting every item there.
  const search = page.getByRole("textbox", { name: "Search library", exact: true })
  await search.fill("Cited research")
  await card(page, "Cited research").getByRole("button", { name: "Add Cited research to favorites", exact: true }).click()
  await search.fill("DeepWiki")
  await card(page, "DeepWiki").getByRole("button", { name: "Add DeepWiki to favorites", exact: true }).click()
  await search.fill("Fixture registry notes")
  await page.getByRole("heading", { name: "Fixture registry notes", exact: true }).waitFor()
  await card(page, "Fixture registry notes").getByRole("button", { name: "Add Fixture registry notes to favorites", exact: true }).click()
  await search.fill("")
  await setStatus(page, "installed")
  check("Installed includes saved packages absent from the catalog", await card(page, "Imported notes").count() === 1)
  await card(page, "Connected notes").getByRole("button", { name: "Add Connected notes to favorites", exact: true }).click()
  const app = page.getByRole("list", { name: "Installed apps", exact: true }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Fixture Editor 2", exact: true }) })
  await app.getByRole("button", { name: "Add Fixture Editor 2 to favorites", exact: true }).click()
  await setStatus(page, "active")
  check("Active includes enabled packages and live or connecting MCPs", await card(page, "Cited research").count() === 1 && await card(page, "Project checks").count() === 1 && await card(page, "Connected notes").count() === 1 && await card(page, "Connecting calendar").count() === 1 && await card(page, "Partial discovery").count() === 1)
  check("Active excludes disabled packages and disconnected services", await card(page, "Reviewed coding").count() === 0 && await card(page, "Saved documents").count() === 0 && await page.getByRole("list", { name: "Installed apps", exact: true }).count() === 0)
  await page.getByText("Atlas brief — Fixture Editor", { exact: true }).waitFor()
  await setStatus(page, "pending")
  check("Pending setup includes disabled packages, offline and partial-discovery services", await card(page, "Reviewed coding").count() === 1 && await card(page, "Saved documents").count() === 1 && await card(page, "Service needing attention").count() === 1 && await card(page, "Partial discovery").count() === 1 && await card(page, "Connected notes").count() === 0)
  await setStatus(page, "updates")
  const packageCards = page.getByRole("region", { name: "Skills catalog", exact: true }).locator("article.market-card")
  check("Updates only offers a newer release from the exact installed source", await packageCards.count() === 1 && await card(page, "Cited research").count() === 1 && await card(page, "Web studio").count() === 0)
  await page.getByText("MCP servers do not report package update availability here. Manage a saved connection to inspect its current service details.", { exact: true }).waitFor()
  await page.getByText("Windows app update availability is not reported. Check for updates in the app or its store.", { exact: true }).waitFor()
  await card(page, "Cited research").getByRole("button", { name: "Review update", exact: true }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByText(/1\.0\.0/).first().waitFor()
  await dialog.getByRole("button", { name: "Save replacement", exact: true }).click()
  await dialog.waitFor({ state: "hidden" })
  const updated = await page.evaluate(() => window.libraryFixture.snapshot())
  const savedPackage = updated.packages.find(item => item.id === "cited-research")
  check("reviewed update saves disabled and advances the existing revision", savedPackage?.version === "1.0.0" && savedPackage.enabled === false && updated.extensionRevision === 8 && updated.calls.filter(call => call.command === "extension_save").length === 1 && updated.calls.find(call => call.command === "extension_save")?.args.revision === 7)
  await setStatus(page, "updates")
  check("saved update disappears from available updates", await card(page, "Cited research").count() === 0)
  await setStatus(page, "all")
  await category(page, "Plugins").click()
  await page.getByRole("button", { name: "Create plugin", exact: true }).click()
  const authoring = page.getByRole("dialog")
  await authoring.getByLabel("Name", { exact: true }).fill("Workspace pulse")
  await authoring.getByLabel("ID", { exact: true }).fill("workspace-pulse")
  await authoring.getByLabel("Instructions", { exact: true }).fill("Keep this workspace signal visible and explain it in the next reviewed turn.")
  await authoring.getByRole("button", { name: "Add UI surface", exact: true }).click()
  await authoring.getByLabel("Title", { exact: true }).fill("Workspace pulse")
  await authoring.getByLabel("Visible copy", { exact: true }).fill("A safe declarative status surface authored inside FRIDAY.")
  await authoring.getByRole("button", { name: "Install", exact: true }).click()
  await authoring.waitFor({ state: "hidden" })
  const authored = await page.evaluate(() => window.libraryFixture.snapshot())
  const authoredPackage = authored.packages.find(item => item.id === "workspace-pulse")
  check("in-app extension authoring saves a disabled package with a declarative surface", authoredPackage?.enabled === false && authoredPackage?.surfaces?.[0]?.title === "Workspace pulse" && authoredPackage?.surfaces?.[0]?.slot === "workbench")
  await setStatus(page, "favorites")
  await page.getByRole("heading", { name: "Fixture registry notes", exact: true }).waitFor()
  check("Favorites combines package, connection, vendor, registry and installed app", await card(page, "Cited research").count() === 1 && await card(page, "Connected notes").count() === 1 && await card(page, "DeepWiki").count() === 1 && await card(page, "Fixture registry notes").count() === 1 && await page.getByRole("heading", { name: "Fixture Editor 2", exact: true }).count() === 1)
  await page.getByRole("textbox", { name: "Search library", exact: true }).fill("Cited")
  check("search intersects favorites without exposing unrelated packages", await card(page, "Cited research").count() === 1 && await card(page, "Connected notes").count() === 0 && await page.getByRole("heading", { name: "Fixture Editor 2", exact: true }).count() === 0)
  await page.getByRole("textbox", { name: "Search library", exact: true }).fill("")
  await setStatus(page, "installed")
  await page.getByRole("combobox", { name: "Sort library names", exact: true }).selectOption("desc")
  await page.getByRole("button", { name: "List view", exact: true }).click()
  const skillNames = await page.getByRole("region", { name: "Skills catalog", exact: true }).locator("article.market-card h3").allTextContents()
  assert.deepEqual(skillNames, ["Web studio", "Reviewed coding", "Imported notes", "Cited research"])
  await category(page, "Windows apps").click()
  await page.getByRole("button", { name: "Manage Connected notes", exact: true }).click()
  await dialog.getByRole("heading", { name: "Connected notes", exact: true }).waitFor()
  await dialog.getByRole("button", { name: /Connected notes read-only tool/ }).waitFor()
  await page.keyboard.press("Escape")
  check("Manage routes to the exact saved connection without changing credentials", await category(page, "MCPs").getAttribute("aria-pressed") === "true" && await views(page).getByRole("button", { name: "Installed", exact: true }).getAttribute("aria-current") === "page")
  await assertSafe(page, "workflow-before-reload")
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => window.libraryFixture?.snapshot().ready)
  const restored = await page.evaluate(() => window.libraryFixture.snapshot())
  assert.deepEqual([...restored.preferences.favorites].sort(), [...favoriteKeys].sort())
  check("reload restores five favorite kinds, sort and layout, with session status reset", restored.preferences.sort === "desc" && restored.preferences.layout === "list" && restored.preferences.status === "all" && restored.packages.find(item => item.id === "cited-research")?.enabled === false)
  await setStatus(page, "favorites")
  await page.getByRole("heading", { name: "Fixture registry notes", exact: true }).waitFor()
  await page.screenshot({ path: path.join(output, "workflow-favorites-list-dark-1920.png") })
  await assertSafe(page, "workflow")
  check("no action, app launch, connection or external request was dispatched", true)
  await context.close()
  for (const theme of ["dark", "bright"]) for (const testCase of cases) {
    const scenario = await start(testCase, theme)
    currentPage = scenario.page
    const label = `${theme}-${testCase.name}`
    await setStatus(scenario.page, "installed")
    await scenario.page.getByRole("heading", { name: "Fixture Editor 2", exact: true }).waitFor()
    await bounds(scenario.page, `${label}-grid`)
    await keyboardFocus(scenario.page, label)
    await scenario.page.getByRole("heading", { name: "Library", exact: true }).scrollIntoViewIfNeeded()
    await scenario.page.screenshot({ path: path.join(output, `${label}-installed-grid.png`) })
    await scenario.page.getByRole("button", { name: "List view", exact: true }).click()
    await category(scenario.page, "Skills").click()
    await bounds(scenario.page, `${label}-list`)
    await scenario.page.getByRole("heading", { name: "Library", exact: true }).scrollIntoViewIfNeeded()
    await scenario.page.screenshot({ path: path.join(output, `${label}-installed-list.png`) })
    await assertSafe(scenario.page, label)
    await scenario.context.close()
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(externalRequests, [])
  await writeFile(path.join(output, "report.json"), JSON.stringify({ checks, observations, errors, externalRequests, evidence: "Real SkillsTab and Library components/stores with synthetic native IPC. No live account, registry request, provider, process launch or tool execution." }, null, 2))
  console.log(`${checks.length} Library workflow checks passed; eight theme/viewport combinations captured`)
} catch (failure) {
  if (currentPage && !currentPage.isClosed()) {
    await currentPage.screenshot({ path: path.join(output, "failure.png"), fullPage: true }).catch(() => {})
    await writeFile(path.join(output, "failure.html"), await currentPage.content()).catch(() => {})
  }
  await writeFile(path.join(output, "failure.json"), JSON.stringify({ error: String(failure), checks, observations, errors, externalRequests }, null, 2))
  throw failure
} finally { await browser.close() }
