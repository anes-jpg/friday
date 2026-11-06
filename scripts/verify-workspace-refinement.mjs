import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const origin = process.argv[4] || "http://127.0.0.1:4173"
await mkdir("scratch/workbench-qa", { recursive: true })
const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" })
await context.addInitScript(() => {
  localStorage.setItem("friday_onboarded_v1_0", "true")
  if (!localStorage.getItem("refinement-fixture")) {
    localStorage.setItem("refinement-fixture", "true")
    const timestamp = new Date().toISOString()
    localStorage.setItem("friday-project-workspace-v2", JSON.stringify({ version: 2, activeId: "qa", projects: [{ id: "qa", name: "Workspace layout QA", kind: "code", status: "active", tags: [], responseLanguage: "auto", created_at: timestamp, updated_at: timestamp }], items: [{ id: "qa-task", projectId: "qa", type: "task", title: "Verify task actions remain reachable beside the AI work dock", status: "todo" }] }))
    localStorage.setItem("friday-workbench-v1", JSON.stringify({ version: 1, documents: [], closed: [], mainId: null, sideId: null, selectedSkills: [], layout: { direction: "horizontal", ratio: 5, explorer: false, dock: false, dockTab: "activity", maximized: "none" } }))
  }
})
const page = await context.newPage()
page.setDefaultTimeout(20000)
const errors = []
page.on("pageerror", error => errors.push(error.message))
async function assertWelcomeFits() {
  const welcome = await page.locator(".talk-welcome").boundingBox()
  const scroll = await page.locator(".talk-scroll").boundingBox()
  const composer = await page.locator(".talk-composer").boundingBox()
  assert(welcome && scroll && composer, "The welcome, scroll area and composer must be visible")
  assert(welcome.y >= scroll.y - 1 && welcome.y + welcome.height <= scroll.y + scroll.height + 1,
    `Welcome must fit its chat scroll area: ${JSON.stringify({ welcome, scroll })}`)
  assert(scroll.y + scroll.height <= composer.y + 1, "Welcome must not overlap the composer")
}
try {
  await page.goto(`${origin}/?surface=console`, { waitUntil: "domcontentloaded", timeout: 90000 })
  await page.getByRole("navigation", { name: "FRIDAY workspaces" }).getByRole("button", { name: "Talk", exact: true }).click()
  await page.getByRole("heading", { name: "Ready when you are.", exact: true }).waitFor()
  assert.equal(await page.locator('.wb-main [role="tablist"]').count(), 0)
  for (const selector of [".talk-welcome", ".talk-composer"]) {
    const box = await page.locator(selector).boundingBox()
    assert(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 1281 && box.y + box.height <= 721, `${selector} must fit the viewport`)
  }
  await assertWelcomeFits()
  await page.screenshot({ path: "scratch/workbench-qa/refined-talk.png" })
  await page.getByRole("button", { name: "Open command palette", exact: true }).click()
  const palette = page.getByRole("dialog", { name: "FRIDAY command palette", exact: true })
  await palette.waitFor()
  const bounds = await palette.boundingBox()
  await page.screenshot({ path: "scratch/workbench-qa/refined-palette.png" })
  assert(bounds && bounds.width <= 561 && bounds.y >= 0 && bounds.y + bounds.height <= 720, JSON.stringify(bounds))
  assert.equal(await palette.locator('[cmdk-item]').first().evaluate(element => getComputedStyle(element).textTransform), "none")
  await palette.getByRole("combobox").fill("no-match-for-this-command-123")
  await palette.getByText("No matching command.", { exact: true }).waitFor()
  await palette.getByRole("combobox").fill("Skills")
  await page.screenshot({ path: "scratch/workbench-qa/refined-palette.png" })
  await page.keyboard.press("Escape")
  await page.locator('input[aria-label="Open workspace files"]').setInputFiles({ name: "source.md", mimeType: "text/markdown", buffer: Buffer.from("# Source\n\nThe conversation remains usable alongside this file.") })
  await page.getByRole("heading", { name: "Source", exact: true }).waitFor()
  await page.getByRole("button", { name: "AI work", exact: true }).click()
  await page.getByRole("complementary", { name: "AI work panel", exact: true }).waitFor()
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const composer = page.locator(".talk-composer textarea")
  await composer.fill("A draft in a narrow chat pane")
  await assertWelcomeFits()
  await page.screenshot({ path: "scratch/workbench-qa/refined-split.png" })
  await page.setViewportSize({ width: 800, height: 740 })
  assert.equal(await page.getByRole("complementary", { name: "AI work panel", exact: true }).count(), 0)
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await composer.fill("Still editable at compact size")
  await assertWelcomeFits()
  await page.screenshot({ path: "scratch/workbench-qa/refined-compact.png" })
  await page.getByRole("button", { name: "Close source.md", exact: true }).click()
  await page.getByRole("navigation", { name: "FRIDAY workspaces" }).getByRole("button", { name: "Settings", exact: true }).click()
  await page.getByRole("button", { name: "Android companion", exact: true }).click()
  await page.getByRole("heading", { name: "Pair from the Windows app", exact: true }).waitFor()
  await page.screenshot({ path: "scratch/workbench-qa/refined-companion.png" })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.getByRole("navigation", { name: "FRIDAY workspaces" }).getByRole("button", { name: "Work", exact: true }).click()
  await page.getByRole("button", { name: "Today", exact: true }).click()
  await page.getByRole("button", { name: "AI work", exact: true }).click()
  await page.getByRole("heading", { name: "What’s next", exact: true }).waitFor()
  assert.equal(await page.locator(".work-center-grid").evaluate(element => getComputedStyle(element).gridTemplateColumns.split(" ").length), 1)
  assert(await page.getByRole("textbox", { name: "New task", exact: true }).evaluate(element => element.clientWidth >= 180), "Task input must retain a useful width beside the dock")
  assert(await page.locator(".work-queue").evaluate(element => element.scrollWidth <= element.clientWidth + 1), "Task queue controls must not be clipped")
  await page.screenshot({ path: "scratch/workbench-qa/refined-work.png" })
  assert.deepEqual(errors, [])
  console.log("PASS: compact welcome, Watermelon command palette, split-pane composer, responsive dock and task queue, companion browser state, no page errors")
} catch (error) {
  await page.screenshot({ path: "scratch/workbench-qa/refinement-failure.png" })
  throw error
} finally { await browser.close() }
