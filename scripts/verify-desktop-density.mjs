import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"

const { chromium } = createRequire(path.resolve(process.argv[2], "desktop-density-loader.js"))("playwright")
const origin = process.argv[4], out = path.resolve(process.argv[5]), baselineFile = process.argv[6]
await mkdir(out, { recursive: true })
const baseline = baselineFile ? JSON.parse(await readFile(baselineFile, "utf8")) : null
const browser = await chromium.launch({ executablePath: process.argv[3], headless: true })
const observations = [], checks = [], errors = []
const check = (name, passed) => { assert.ok(passed, name); checks.push(name); console.log(name) }
async function seedFixture(page) {
  await page.waitForFunction(() => Boolean(window.commandShellFixture), null, { timeout: 120000 })
  await page.evaluate(() => window.commandShellFixture.seedReferenceWorkspace())
  await page.waitForFunction(() => window.commandShellFixture?.state().ready, null, { timeout: 120000 })
}
const cases = [{ name: "1080p", width: 1920, height: 1080, scale: 1 }, { name: "1080p-125pct", width: 1536, height: 864, scale: 1.25 }, { name: "laptop", width: 1280, height: 720, scale: 1 }, { name: "narrow", width: 390, height: 900, scale: 1 }]
async function measure(page, name, route) {
  const metrics = await page.evaluate(() => {
    const bounds = selector => {
      const element = document.querySelector(selector)
      if (!element || !element.getClientRects().length) return null
      const rect = element.getBoundingClientRect(), style = getComputedStyle(element)
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, padding: style.padding, fontSize: style.fontSize, lineHeight: style.lineHeight }
    }
    const folderGrid = document.querySelector(".folder-grid")
    return { viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio }, scrollWidth: document.documentElement.scrollWidth, shell: bounds(".friday-workspace"), rail: bounds(".instrument-rail"), header: bounds(".workspace-header"), content: bounds(".workspace-content"), projectMain: bounds(".project-main"), switcher: bounds(".project-switcher"), dock: bounds(".wb-dock"), settings: bounds(".settings-scroll"), settingsIndex: bounds(".settings-index"), home: bounds(".command-center-content"), workflows: bounds(".command-workflow-grid"), homeHeading: bounds(".command-home-heading h1"), firstWorkflow: bounds(".command-workflow"), talkHeading: bounds(".talk-welcome h1"), folderDirectory: bounds(".folder-directory"), folderGrid: bounds(".folder-grid"), folderColumns: folderGrid ? getComputedStyle(folderGrid).gridTemplateColumns.split(" ").length : 0, homeWidgets: bounds(".command-home-widgets"), marketplace: bounds(".marketplace-workspace"), marketGrid: bounds(".market-grid") }
  })
  observations.push({ name, route, ...metrics })
  await page.screenshot({ path: path.join(out, name + "-" + route + ".png") })
  check(name + " " + route + " fits the viewport horizontally", metrics.scrollWidth <= metrics.viewport.width + 1)
  if (baseline && metrics.viewport.width >= 1100) {
    const previous = baseline.observations.find(item => item.name === name && item.route === route)
    check(name + " " + route + " uses a compact desktop header", metrics.header.height <= 56)
    if (previous) check(name + " " + route + " reclaims vertical workspace", metrics.content.height >= previous.content.height + 16)
    if (route === "projects") {
      check(name + " main project area grows", metrics.projectMain.width >= previous.projectMain.width + 48)
      check(name + " AI work stays bounded", !metrics.dock || metrics.dock.width <= 288)
    }
    if (route === "home") check(name + " workflow cards move above the fold", metrics.workflows.y + Math.min(metrics.workflows.height, 170) <= metrics.viewport.height - 16)
  }
}
let failure
try {
  for (const size of cases) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, reducedMotion: "reduce" })
    const page = await context.newPage(); page.setDefaultTimeout(30000)
    page.on("pageerror", error => errors.push(error.message))
    await page.goto(origin + "/tests/fixtures/command-shell.html", { waitUntil: "commit" })
    await seedFixture(page)
    await page.getByRole("heading", { name: "What should I take care of?", exact: true }).waitFor()
    check(size.name + " startup intro respects reduced-motion preference", await page.locator(".shell-startup-mark").count() === 0)
    check(size.name + " fullscreen and control-room actions remain available", await page.getByRole("button", { name: "Enter fullscreen", exact: true }).count() === 1 && await page.getByRole("button", { name: "Enter spatial control room", exact: true }).count() === 1)
    check(size.name + " Home includes real music and timer instruments", await page.getByRole("region", { name: "Music", exact: true }).count() === 1 && await page.getByRole("region", { name: "Focus timer", exact: true }).count() === 1)
    await measure(page, size.name, "home")
    const rail = page.getByRole("navigation", { name: "FRIDAY navigation", exact: true })
    await rail.getByRole("button", { name: "Apps", exact: true }).click()
    await page.locator('.workspace-content[data-workspace-tab="projects"][aria-busy="false"]').waitFor()
    await page.locator(".project-main").waitFor()
    await measure(page, size.name, "projects")
    check(size.name + " folder directory is the Work landing surface", await page.locator(".folder-directory").isVisible())
    check(size.name + " folder cards are rendered from workspace records", await page.locator(".folder-card").count() > 0)
    await page.getByRole("button", { name: "Open folder Atelier Atlas · أطلس", exact: true }).click()
    await page.getByRole("heading", { name: "Atelier Atlas · أطلس", exact: true }).waitFor()
    await page.getByRole("heading", { name: "What needs doing?", exact: true }).waitFor()
    check(size.name + " opening a folder reaches its existing project hub", await page.locator(".folder-directory").count() === 0)
    await page.getByRole("button", { name: "Folders", exact: true }).click()
    await page.locator(".folder-directory").waitFor()
    await page.waitForFunction(() => window.commandShellFixture.state().preferences.previousWorkView === "directory")
    check(size.name + " folder navigation saves a valid Work preference without a validation banner", await page.locator(".project-error").count() === 0)
    await page.evaluate(() => sessionStorage.setItem("friday-work-view", "today"))
    await page.reload({ waitUntil: "commit" })
    await seedFixture(page)
    await page.getByRole("navigation", { name: "FRIDAY navigation", exact: true }).getByRole("button", { name: "Apps", exact: true }).click()
    await page.locator(".folder-directory").waitFor()
    check(size.name + " saved Today preference opens the folder directory after relaunch", await page.locator(".folder-directory").isVisible())
    await page.locator(".folder-directory-heading").getByRole("button", { name: "Today", exact: true }).click()
    await page.getByRole("heading", { name: "Make progress.", exact: true }).waitFor()
    check(size.name + " Today work queue remains available", await page.locator(".work-command-center").isVisible())
    await page.getByRole("button", { name: "Folders", exact: true }).click()
    await page.locator(".folder-directory").waitFor()
    await rail.getByRole("button", { name: "Library", exact: true }).click()
    await page.getByRole("navigation", { name: "Library views", exact: true }).getByRole("button", { name: "Extensions", exact: true }).click()
    await page.locator(".marketplace-workspace").waitFor()
    const categories = page.getByRole("navigation", { name: "Filter library", exact: true })
    const catalogView = page.getByRole("group", { name: "Library view", exact: true })
    const categoryNames = ["All items", /^Skills(?:,|$)/, /^Plugins(?:,|$)/, /^MCPs(?:,|$)/, "Windows apps"]
    const categoryCounts = await Promise.all(categoryNames.map(name => categories.getByRole("button", { name, exact: typeof name === "string" }).count()))
    check(size.name + " Library search, categories and views remain available", await page.getByRole("textbox", { name: "Search library", exact: true }).isVisible() && await categories.getByRole("button").count() === 5 && categoryCounts.every(count => count === 1) && await catalogView.getByRole("button").count() === 2 && await catalogView.getByRole("button", { name: "Marketplace", exact: true }).isVisible() && await catalogView.getByRole("button", { name: "Installed", exact: true }).isVisible())
    await measure(page, size.name, "library")
    await rail.getByRole("button", { name: "Settings", exact: true }).click()
    await page.locator(".settings-workspace").waitFor()
    await page.getByRole("navigation", { name: "Settings categories", exact: true }).getByRole("button", { name: "Daily workflow", exact: true }).click()
    await page.getByLabel("Quick capture shortcut", { exact: true }).waitFor()
    await measure(page, size.name, "settings")
    await rail.getByRole("button", { name: "Talk", exact: true }).click()
    await page.getByRole("textbox", { name: "Message FRIDAY", exact: true }).waitFor()
    await measure(page, size.name, "talk")
    await page.evaluate(() => window.commandShellFixture.setTheme("bright"))
    await measure(page, size.name + "-light", "talk")
    if (baseline && size.width >= 1100) {
      await page.evaluate(() => window.commandShellFixture.setTheme("dark"))
      await rail.getByRole("button", { name: "Apps", exact: true }).click()
      await page.getByRole("button", { name: "Open folder Atelier Atlas · أطلس", exact: true }).click()
      await page.locator(".project-main").getByRole("button", { name: /^Brand kit/ }).click()
      await page.getByLabel("Brand / business name", { exact: true }).fill("Desktop density · أطلس")
      await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
      await page.locator('.brand-studio[data-preview-state="ready"]').waitFor()
      await measure(page, size.name, "brand")
      const position = await page.locator(".brand-board-stage").evaluate(element => ({ top: element.getBoundingClientRect().top, bottom: innerHeight }))
      check(size.name + " board is visible before the setup galleries", position.top < position.bottom - 160)
      const previousWidth = await page.locator(".project-main").evaluate(element => element.getBoundingClientRect().width)
      await page.getByRole("button", { name: "Close AI work panel", exact: true }).click()
      await measure(page, size.name, "brand-undocked")
      check(size.name + " closing AI work gives the main editor its width", await page.locator(".project-main").evaluate(element => element.getBoundingClientRect().width) >= previousWidth + 280)
      check(size.name + " changing the layout retains the exact board draft", await page.getByLabel("Board wordmark", { exact: true }).inputValue() === "Desktop density · أطلس")
    }
    await context.close()
  }
  const skipContext = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "no-preference" })
  const skipPage = await skipContext.newPage(); skipPage.setDefaultTimeout(30000)
  skipPage.on("pageerror", error => errors.push(error.message))
  await skipPage.goto(origin + "/tests/fixtures/command-shell.html", { waitUntil: "commit" })
  await seedFixture(skipPage)
  await skipPage.locator(".shell-startup-mark").waitFor()
  check("normal startup animates the supplied FRIDAY logo", await skipPage.locator(".shell-startup-mark img").getAttribute("src") === "/friday-logo.svg")
  await skipPage.getByRole("button", { name: "Skip intro", exact: true }).click()
  await skipPage.locator(".shell-startup-mark").waitFor({ state: "hidden" })
  check("startup skip leaves fullscreen and app navigation available", await skipPage.getByRole("button", { name: "Enter fullscreen", exact: true }).count() === 1 && await skipPage.getByRole("button", { name: "Enter spatial control room", exact: true }).count() === 1)
  await skipContext.close()
  const autoContext = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "no-preference" })
  const autoPage = await autoContext.newPage(); autoPage.setDefaultTimeout(30000)
  autoPage.on("pageerror", error => errors.push(error.message))
  await autoPage.goto(origin + "/tests/fixtures/command-shell.html", { waitUntil: "commit" })
  await seedFixture(autoPage)
  await autoPage.locator(".shell-startup-mark").waitFor()
  await autoPage.locator(".shell-startup-mark").waitFor({ state: "hidden", timeout: 2000 })
  check("startup intro settles automatically without blocking the app", await autoPage.getByRole("button", { name: "Enter fullscreen", exact: true }).count() === 1)
  await autoContext.close()
  check("No desktop density page errors", errors.length === 0)
} catch (error) { failure = error.stack || String(error) }
finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", observations, checks, errors, failure, scope: "Real shell/components with isolated native mocks; CSS and physical scaled viewport sizes recorded separately." }, null, 2))
  await browser.close()
}
if (failure) throw new Error(failure)
