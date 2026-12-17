import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir } from "node:fs/promises"

const packageRoot = process.argv[2]
const executablePath = process.argv[3]
const origin = process.argv[4] || "http://127.0.0.1:4175"
assert(packageRoot && executablePath, "Usage: node scripts/verify-folder-workspace-grid.mjs <node_modules> <chromium executable> [origin]")
const { chromium } = createRequire(resolve(packageRoot, "../package.json"))("playwright")
const output = "scratch/folder-workspace-grid-2026-11-28"
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1680, height: 960 }, reducedMotion: "reduce" })
const page = await context.newPage()
page.setDefaultTimeout(15_000)
const errors = []
page.on("pageerror", error => errors.push(error.message))
await context.addInitScript(() => {
  const timestamp = new Date().toISOString()
  const project = (id, name, kind) => ({ id, name, directive: `${name} project brief`, kind, status: "active", tags: [], instructions: "", responseLanguage: "en", contextLinks: [], providerId: "", expanded: true, created_at: timestamp, updated_at: timestamp })
  const projects = [project("alpha", "Alpha Design", "design"), project("beta", "Beta Engineering", "code")]
  localStorage.setItem("friday_onboarded_v1_0", "true")
  localStorage.setItem("friday-project-workspace-v2", JSON.stringify({ version: 2, activeId: "alpha", projects, items: [
    { id: "alpha-task", projectId: "alpha", type: "task", title: "Review the landing page", description: "Check the mobile layout and interaction states.", status: "in-progress", priority: "high" },
    { id: "alpha-note", projectId: "alpha", type: "note", title: "Product direction", description: "Keep the work calm and legible.", status: "todo" },
    { id: "beta-task", projectId: "beta", type: "task", title: "Update API tests", status: "todo" },
    { id: "beta-note", projectId: "beta", type: "note", title: "Engineering notes", description: "Beta only.", status: "todo" },
  ] }))
  localStorage.setItem("friday-workbench-v1", JSON.stringify({ version: 1, documents: [], closed: [], mainId: null, sideId: null, layout: { direction: "horizontal", ratio: 5, explorer: false, dock: false, dockTab: "activity", maximized: "none" }, selectedSkills: [], snapshots: [] }))
  sessionStorage.setItem("friday-work-view", "overview")
})

try {
  await page.goto(`${origin}/?surface=console`, { waitUntil: "domcontentloaded", timeout: 90_000 })
  await page.locator(".command-folder-actions").getByRole("button", { name: /View all/ }).click()
  await page.locator(".folder-card").first().click()
  await page.locator(".project-heading h2").getByText("Alpha Design", { exact: true }).waitFor()
  assert.equal(await page.locator(".workspace-body > .workspace-local-nav").count(), 0, "An opened folder should not retain the app-wide tab strip")
  assert.equal(await page.locator(".workspace-route-menu").count(), 0, "An opened folder should not retain a redundant route menu")
  assert.equal(await page.locator(".project-switcher").count(), 0, "An open folder must not show a duplicate folder rail")
  assert.equal(await page.locator(".project-list").count(), 0)
  assert.equal(await page.locator(".project-home-grid").count(), 1)
  assert(await page.locator(".project-main").evaluate(element => element.clientWidth > 1_200), "The opened folder should use the available workspace width")
  assert.equal(await page.locator(".project-tool-card").count(), 8, "The first view should focus on eight folder-specific primary tools")
  assert.equal(await page.locator(".project-home-status .project-status-task").count(), 1, "The side rail should surface real open work")
  await page.screenshot({ path: `${output}/workspace-desktop.png`, fullPage: true })
  await page.getByRole("button", { name: /^All tools/ }).click()
  assert.equal(await page.locator(".project-tool-card").count(), 15, "All real tool routes should remain reachable")
  await page.getByRole("button", { name: "Power tools", exact: true }).click()
  const recentWork = page.locator(".project-recent-grid")
  assert.equal(await recentWork.getByRole("button", { name: /Product direction/ }).count(), 1)
  assert.equal(await recentWork.getByRole("button", { name: /Engineering notes/ }).count(), 0, "Recent work must stay scoped to its folder")
  assert.equal(await recentWork.getByText("Review the landing page", { exact: true }).count(), 1)
  assert.equal(await recentWork.getAttribute("data-count"), "2", "Real recent items should use the available gallery width")
  await page.locator(".project-tools-section").scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${output}/workspace-tools.png` })
  await page.locator(".project-recent-section").scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${output}/workspace-recent.png` })
  await page.locator(".project-heading").scrollIntoViewIfNeeded()

  await page.getByRole("button", { name: "Create", exact: true }).click()
  assert(await page.locator(".project-tool-card").filter({ hasText: "Builder" }).count())
  assert.equal(await page.locator(".project-tool-card").filter({ hasText: "Files" }).count(), 0)
  await page.getByRole("button", { name: /^All tools/ }).click()
  await page.locator(".project-tool-card").filter({ hasText: "Tasks" }).click()
  await page.locator(".project-items-view").getByRole("heading", { name: "Tasks", exact: true }).waitFor()
  await page.getByRole("button", { name: "Back to workspace", exact: true }).click()
  await page.locator(".project-recent-card").filter({ hasText: "Review the landing page" }).click()
  await page.locator(".project-item-dialog").waitFor()
  await page.keyboard.press("Escape")

  await page.getByRole("button", { name: "Workspace tools", exact: true }).click()
  await page.locator(".project-breadcrumb button").click()
  await page.getByRole("button", { name: "Open folder Beta Engineering", exact: true }).click()
  await page.locator(".project-heading h2").getByText("Beta Engineering", { exact: true }).waitFor()
  assert.equal(await page.getByRole("button", { name: "Power tools", exact: true }).getAttribute("aria-pressed"), "true", "The tool filter must reset when changing folders")
  assert.equal(await page.locator(".project-recent-grid").getByRole("button", { name: /Review the landing page/ }).count(), 0)
  assert.equal(await page.locator(".project-recent-grid").getByRole("button", { name: /Product direction/ }).count(), 0)
  assert.equal(await page.locator(".project-recent-grid").getByRole("button", { name: /Update API tests/ }).count(), 1)
  await page.locator(".project-breadcrumb button").click()
  await page.getByRole("button", { name: "Open folder Alpha Design", exact: true }).click()
  await page.locator(".project-heading h2").getByText("Alpha Design", { exact: true }).waitFor()

  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `No horizontal overflow at ${viewport.width}px`)
    assert.equal(await page.locator(".project-switcher").count(), 0)
    if (viewport.width === 390) {
      assert.equal(await page.locator(".project-tool-grid").evaluate(element => getComputedStyle(element).gridTemplateColumns.split(" ").length), 1, "Tool cards should stack in one column on a phone")
      await page.screenshot({ path: `${output}/workspace-phone.png`, fullPage: true })
    }
  }
  assert.deepEqual(errors, [], "The folder workspace should not emit runtime errors")
  console.log("PASS: folder-first workspace, actual tool routes, scoped recent work, category filters, folder changes, and desktop/mobile overflow.")
} catch (error) {
  await page.screenshot({ path: `${output}/failure.png`, fullPage: true })
  throw error
} finally {
  await context.close()
  await browser.close()
}
