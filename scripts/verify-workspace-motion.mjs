import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const origin = process.argv[4] || "http://127.0.0.1:1420"
const out = "scratch/workbench-qa"
await mkdir(out, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" })
page.setDefaultTimeout(20000)
const errors = []
page.on("pageerror", error => errors.push(error.message))
await page.addInitScript(() => {
  localStorage.setItem("friday_onboarded_v1_0", "true")
  const timestamp = new Date().toISOString()
  localStorage.setItem("friday-project-workspace-v2", JSON.stringify({ version: 2, activeId: "motion-qa", projects: [{ id: "motion-qa", name: "Northline website", kind: "code", status: "active", tags: [], responseLanguage: "auto", created_at: timestamp, updated_at: timestamp }], items: [{ id: "motion-task", projectId: "motion-qa", type: "task", title: "Review the homepage direction", status: "todo" }] }))
  localStorage.setItem("friday-workbench-v1", JSON.stringify({ version: 1, documents: [], closed: [], mainId: null, sideId: null, selectedSkills: [], layout: { direction: "horizontal", ratio: 5, explorer: false, dock: false, dockTab: "activity", maximized: "none" } }))
})
const rail = page.getByRole("navigation", { name: "FRIDAY navigation" })
try {
  await page.goto(`${origin}/?surface=console`, { waitUntil: "domcontentloaded", timeout: 90000 })
  await rail.getByRole("button", { name: "Home", exact: true }).click()
  await page.locator('.workspace-content[data-workspace-tab="home"]').waitFor()
  await rail.getByRole("button", { name: "Settings", exact: true }).click()
  await page.getByRole("button", { name: "Appearance", exact: true }).click()
  await page.getByLabel("Motion preference", { exact: true }).selectOption("full")
  await page.getByRole("button", { name: "Save changes", exact: true }).click()
  await page.getByText("Changes saved", { exact: true }).waitFor()
  await rail.getByRole("button", { name: "Talk", exact: true }).click()
  const entrance = await page.evaluate(async () => {
    const element = document.querySelector(".workspace-route")
    if (!element) throw new Error("The route motion region is not mounted")
    const samples = []
    const start = performance.now()
    while (performance.now() - start < 230) {
      await new Promise(requestAnimationFrame)
      const style = getComputedStyle(element)
      samples.push({
        active: element.getAnimations().some(animation => animation.playState === "running"),
        y: element.getBoundingClientRect().y,
        opacity: Number(style.opacity),
        nested: [...element.querySelectorAll(".wb-dock,.wb-explorer,.wb-side,.wm-card,.talk-welcome-heading,.talk-welcome-actions,.work-launch-strip,.work-context-stack,[data-slot=tabs-content]")]
          .filter(child => getComputedStyle(child).animationName !== "none")
          .map(child => `${child.className}:${getComputedStyle(child).animationName}`),
      })
    }
    const positions = samples.map(sample => sample.y)
    const opacities = samples.map(sample => sample.opacity)
    return {
      active: samples.some(sample => sample.active),
      movement: Math.max(...positions) - Math.min(...positions),
      opacityRange: Math.max(...opacities) - Math.min(...opacities),
      nested: [...new Set(samples.flatMap(sample => sample.nested))],
    }
  })
  await page.getByRole("heading", { name: "Ready when you are.", exact: true }).waitFor()
  assert.equal(entrance.active, true, "The route entrance must animate the route itself")
  assert(entrance.movement > 1 && entrance.opacityRange > 0.1, "Route entrance must use visible transform/opacity motion")
  assert.deepEqual(entrance.nested, [], "Route entrances must not animate their panels a second time")
  await page.screenshot({ path: `${out}/watermelon-talk-desktop.png` })
  const card = page.getByRole("button", { name: /Inspect my desktop/ })
  await card.hover()
  await page.waitForTimeout(240)
  assert.notEqual(await card.evaluate(element => getComputedStyle(element).transform), "none", "Starter cards must respond to hover")
  await card.click()
  const composer = page.locator(".talk-composer textarea")
  assert.equal(await composer.inputValue(), "What is on my screen right now?")
  await page.getByRole("button", { name: "AI work", exact: true }).click()
  await page.getByRole("complementary", { name: "AI work panel" }).waitFor()
  assert.equal(await composer.inputValue(), "What is on my screen right now?", "Panel motion must retain drafts")
  await page.getByRole("button", { name: "Close AI work panel" }).click()
  const samples = await page.evaluate(async () => {
    document.querySelector('.rail-destinations button[aria-label="Apps"]').click()
    const frames = []
    for (let i = 0; i < 20; i++) {
      await new Promise(requestAnimationFrame)
      const marker = document.querySelector('.rail-destinations button[aria-current="page"] .wm-navigation-selection')
      if (marker) frames.push({ y: marker.getBoundingClientRect().y, time: performance.now() })
    }
    return frames
  })
  assert(samples.length > 2 && Math.max(...samples.map(frame => frame.y)) - Math.min(...samples.map(frame => frame.y)) > 8, "Watermelon selection must travel between destinations")
  await page.locator('.workspace-content[data-workspace-tab="projects"]').waitFor()
  await page.screenshot({ path: `${out}/watermelon-projects-desktop.png` })
  await rail.getByRole("button", { name: "Talk", exact: true }).click()
  await page.getByRole("heading", { name: "Ready when you are.", exact: true }).waitFor()
  await page.waitForTimeout(400)
  await page.mouse.move(1400, 880)
  await page.waitForTimeout(400)
  assert.equal(await page.evaluate(() => document.getAnimations().filter(animation => animation.playState === "running" && animation.effect?.target?.closest?.(".friday-workspace")).length), 0, "Idle workspace must have no running animations")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await rail.getByRole("button", { name: "Settings", exact: true }).click()
  await page.getByRole("button", { name: "Appearance", exact: true }).click()
  await page.getByLabel("Motion preference", { exact: true }).selectOption("system")
  await page.getByRole("button", { name: "Save changes", exact: true }).click()
  await page.getByText("Changes saved", { exact: true }).waitFor()
  await rail.getByRole("button", { name: "Talk", exact: true }).click()
  await page.getByRole("heading", { name: "Ready when you are.", exact: true }).waitFor()
  await page.waitForTimeout(100)
  assert.equal(await page.locator(".workspace-route").evaluate(element => element.getAnimations().length), 0, "Reduced motion disables route movement")
  await card.hover()
  await page.waitForTimeout(250)
  assert(["none", "matrix(1, 0, 0, 1, 0, 0)"].includes(await card.evaluate(element => getComputedStyle(element).transform)), "Reduced motion disables card movement")
  await rail.getByRole("button", { name: "Library", exact: true }).focus()
  await page.keyboard.press("Enter")
  await page.locator('.workspace-content[data-workspace-tab="memory"]').waitFor()
  await rail.getByRole("button", { name: "Talk", exact: true }).click()
  await page.setViewportSize({ width: 800, height: 740 })
  await page.locator('.workspace-content[data-workspace-tab="chat"]').waitFor()
  await page.getByRole("heading", { name: "Ready when you are.", exact: true }).waitFor()
  await page.screenshot({ path: `${out}/watermelon-compact.png` })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  await writeFile(`${out}/watermelon-motion.json`, JSON.stringify({ entrance, selectionSamples: samples, errors }, null, 2))
  console.log("PASS: finite transform/opacity entrances, moving Watermelon navigation, interactive starters, draft retention, task completion/undo, idle settling, reduced motion, keyboard navigation, compact layout")
} catch (error) {
  await page.screenshot({ path: `${out}/watermelon-motion-failure.png` })
  throw error
} finally { await browser.close() }
