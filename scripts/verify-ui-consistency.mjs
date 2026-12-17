import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const origin = process.argv[4] || "http://127.0.0.1:1447"
const output = process.argv[5] || "scratch/ui-consistency-2026-11-11"
await mkdir(output, { recursive: true })
const errors = [], checks = [], failures = [], evidence = []
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "no-preference" })
const pendingRequests = new Set()
page.on("request", request => pendingRequests.add(request.url()))
page.on("requestfinished", request => pendingRequests.delete(request.url()))
page.on("requestfailed", request => pendingRequests.delete(request.url()))
page.on("pageerror", error => errors.push(error.message))
page.setDefaultTimeout(20000)
page.setDefaultNavigationTimeout(60000)
await page.route("**/v1/audio/speech", route => route.abort())
const check = (name, work) => { try { work(); checks.push(name) } catch (error) { failures.push({ name, error: String(error) }) } }
const luminance = rgba => rgba.slice(0, 3).map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0)
const contrast = (first, second) => { const a = luminance(first), b = luminance(second); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05) }
try {
  for (const theme of ["bright", "dark"]) {
    for (const width of [1440, 1280, 960, 800, 415]) {
      await page.setViewportSize({ width, height: 740 })
      await page.goto(`${origin}/tests/fixtures/ui-consistency.html?theme=${theme}&shell=console`, { waitUntil: "domcontentloaded" })
      await page.getByRole("textbox", { name: "Message FRIDAY" }).waitFor()
      const controls = await page.locator(".workspace-header button").evaluateAll(elements => elements.map(element => {
        const rect = element.getBoundingClientRect(), header = element.closest(".workspace-header").getBoundingClientRect(), target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
        return { label: element.getAttribute("aria-label") || element.textContent, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, headerTop: header.top, headerBottom: header.bottom, viewport: innerWidth, hit: target === element || element.contains(target) }
      }))
      evidence.push({ theme, width, consoleHeaderControls: controls })
      check(`${theme}/${width}: ordinary workspace header contains every reachable control`, () => {
        for (const control of controls) assert.ok(control.hit && control.left >= 0 && control.right <= control.viewport + 1 && control.top >= control.headerTop - 1 && control.bottom <= control.headerBottom + 1, JSON.stringify(control))
      })
      await page.screenshot({ path: `${output}/console-${theme}-${width}.png` })
    }
  }
  for (const theme of ["bright", "dark"]) {
    for (const width of [1440, 800, 415]) {
      await page.setViewportSize({ width, height: 1000 })
      await page.goto(`${origin}/tests/fixtures/ui-consistency.html?theme=${theme}&mode=website`, { waitUntil: "domcontentloaded" })
      const dialog = page.getByRole("dialog", { name: "Build for Business layout check" })
      await dialog.waitFor()
      await page.waitForFunction(() => {
        const element = document.querySelector('[role="dialog"][data-slot="dialog-content"]')
        return element && Number(getComputedStyle(element).opacity) === 1
      })
      const modal = await dialog.evaluate(element => {
        const style = getComputedStyle(element), rect = element.getBoundingClientRect()
        return { background: style.backgroundColor, color: style.color, opacity: style.opacity, left: rect.left, right: rect.right, viewport: innerWidth }
      })
      evidence.push({ theme, width, modal })
      check(`${theme}/${width}: opaque dialog surface`, () => assert.ok(modal.background !== "rgba(0, 0, 0, 0)" && modal.background !== "transparent" && Number(modal.opacity) === 1, JSON.stringify(modal)))
      check(`${theme}/${width}: dialog fits the viewport`, () => assert.ok(modal.left >= 0 && modal.right <= modal.viewport + 1, JSON.stringify(modal)))
      await dialog.getByRole("textbox").first().fill("A retained website brief")
      await page.getByRole("button", { name: "Choose website preset" }).scrollIntoViewIfNeeded()
      await page.screenshot({ path: `${output}/dialog-${theme}-${width}.png` })
      await page.keyboard.press("Escape")
      await dialog.waitFor({ state: "hidden" })
      const shells = await page.locator(".control-room-shell").count()
      check(`${theme}/${width}: Escape dismisses the dialog without leaving control room`, () => assert.equal(shells, 1))
    }
    for (const { width, height } of [{ width: 1440, height: 1000 }, { width: 1280, height: 720 }, { width: 800, height: 740 }, { width: 415, height: 740 }]) {
      await page.setViewportSize({ width, height })
      await page.goto(`${origin}/tests/fixtures/ui-consistency.html?theme=${theme}&mode=settings`, { waitUntil: "domcontentloaded" })
      await page.locator(".provider-detail").waitFor()
      const settingsRail = await page.locator(".rail-utilities").getByRole("button", { name: "Settings", exact: true }).evaluate(element => {
        const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1
        const context = canvas.getContext("2d")
        const rgba = color => { context.clearRect(0, 0, 1, 1); context.fillStyle = color; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data] }
        const label = element.querySelector("span"), icon = element.querySelector("svg")
        const visible = node => { const rect = node.getBoundingClientRect(), style = getComputedStyle(node); return rect.width > 0 && rect.height > 0 && style.visibility === "visible" && Number(style.opacity) === 1 }
        return { selected: element.getAttribute("aria-current"), label: label.textContent, background: rgba(getComputedStyle(element).backgroundColor), text: rgba(getComputedStyle(label).color), stroke: rgba(getComputedStyle(icon).stroke), visible: visible(element) && visible(label) && visible(icon) }
      })
      settingsRail.textContrast = contrast(settingsRail.background, settingsRail.text)
      settingsRail.iconContrast = contrast(settingsRail.background, settingsRail.stroke)
      evidence.push({ theme, width, height, settingsRail })
      check(`${theme}/${width}x${height}: selected Settings rail text and icon stay visible with readable contrast`, () => {
        assert.equal(settingsRail.selected, "page")
        assert.equal(settingsRail.label, "Settings")
        assert.ok(settingsRail.visible, JSON.stringify(settingsRail))
        for (const color of [settingsRail.background, settingsRail.text, settingsRail.stroke]) assert.equal(color[3], 255)
        assert.ok(settingsRail.textContrast >= 4.5 && settingsRail.iconContrast >= 4.5, JSON.stringify(settingsRail))
      })
      const provider = await page.locator(".provider-detail").evaluate(element => {
        const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1
        const context = canvas.getContext("2d")
        const rgba = color => { context.clearRect(0, 0, 1, 1); context.fillStyle = color; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data] }
        const style = getComputedStyle(element)
        return { background: rgba(style.backgroundColor), text: rgba(style.color), labels: [...element.querySelectorAll("label")].map(label => rgba(getComputedStyle(label).color)) }
      })
      evidence.push({ theme, width, height, provider })
      check(`${theme}/${width}x${height}: provider matches the theme and keeps readable labels`, () => {
        assert.equal(provider.background[3], 255)
        for (const color of [provider.text, ...provider.labels]) {
          assert.ok(contrast(provider.background, color) >= 4.5, JSON.stringify(provider))
        }
        assert.ok(theme === "bright" ? provider.background[0] > 200 && provider.text[0] < 100 : provider.background[0] < 80 && provider.text[0] > 160, JSON.stringify(provider))
      })
      const reachability = []
      for (const label of ["Display name", "Base URL", "API mode", "Exact model ID"]) {
        const field = page.getByLabel(label, { exact: true })
        await field.scrollIntoViewIfNeeded()
        await field.focus()
        reachability.push(await field.evaluate(element => {
          const rect = element.getBoundingClientRect(), target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
          return { label: element.closest("label")?.firstChild?.textContent, reachable: target === element || element.contains(target), focused: document.activeElement === element, left: rect.left, right: rect.right, viewport: innerWidth }
        }))
      }
      evidence.push({ theme, width, height, reachability })
      check(`${theme}/${width}x${height}: every provider field remains reachable in the scroll pane`, () => {
        for (const field of reachability) assert.ok(field.reachable && field.focused && field.left >= 0 && field.right <= field.viewport + 1, JSON.stringify(field))
      })
      await page.getByLabel("Exact model ID", { exact: true }).fill("retained-exact-model")
      await page.getByRole("tab", { name: "Credentials", exact: true }).click()
      await page.getByRole("tab", { name: "Connection", exact: true }).click()
      const awaitedModel = await page.getByLabel("Exact model ID", { exact: true }).inputValue()
      check(`${theme}/${width}x${height}: provider tabs retain the exact model draft`, () => assert.equal(awaitedModel, "retained-exact-model"))
      await page.locator(".provider-detail").evaluate(async element => { await Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {}))) })
      await page.screenshot({ path: `${output}/providers-${theme}-${width}x${height}.png` })
    }
    for (const width of [1920, 1440, 1280, 1100, 960, 415]) {
      await page.setViewportSize({ width, height: 1000 })
      await page.goto(`${origin}/tests/fixtures/ui-consistency.html?theme=${theme}`, { waitUntil: "domcontentloaded" })
      await page.getByRole("textbox", { name: "Message FRIDAY" }).waitFor()
      const activities = page.getByRole("group", { name: "Timers and music" })
      const geometry = await activities.evaluate(element => ({ inHeader: Boolean(element.closest(".workspace-header-reference")), sharedHeaderCount: document.querySelectorAll('.workspace-header-reference').length, modeBarCount: document.querySelectorAll('.control-room-mode-bar').length, count: document.querySelectorAll('.live-activities').length, overflow: document.documentElement.scrollWidth > innerWidth }))
      evidence.push({ theme, width, geometry })
      check(`${theme}/${width}: spatial fullscreen keeps one shared activity header`, () => assert.deepEqual(geometry, { inHeader: true, sharedHeaderCount: 1, modeBarCount: 1, count: 1, overflow: false }))
      await page.evaluate(() => { window.__uiFullscreenHeader = document.querySelector(".workspace-header-reference") })
      const controlRoomViews = page.locator(".control-room-mode-bar nav")
      await controlRoomViews.getByRole("button", { name: "Map", exact: true }).click()
      await page.locator('.workspace-content[data-workspace-tab="map"]').waitFor()
      const mapHeaderCount = await page.locator(".workspace-header-reference").count()
      check(`${theme}/${width}: switching to the map preserves one shared header`, () => assert.equal(mapHeaderCount, 1))
      await controlRoomViews.getByRole("button", { name: "Talk", exact: true }).click()
      await page.getByRole("textbox", { name: "Message FRIDAY" }).waitFor()
      const headerStable = await page.evaluate(() => document.querySelector(".workspace-header-reference") === window.__uiFullscreenHeader)
      check(`${theme}/${width}: returning to Talk keeps the existing navbar mounted`, () => assert.equal(headerStable, true))
      await page.evaluate(() => { delete window.__uiFullscreenHeader })
      const headerControls = await page.locator(".control-room-header button").evaluateAll(elements => elements.map(element => {
        const rect = element.getBoundingClientRect(), target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
        return { label: element.getAttribute("aria-label") || element.textContent, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: innerWidth, height: innerHeight, hit: target === element || element.contains(target) }
      }))
      evidence.push({ theme, width, headerControls })
      check(`${theme}/${width}: every header control has its own reachable hit target`, () => {
        for (const control of headerControls) assert.ok(control.hit && control.left >= 0 && control.right <= control.width + 1 && control.top >= 0 && control.bottom <= control.height + 1, JSON.stringify(control))
      })
      await page.getByRole("textbox", { name: "Message FRIDAY" }).fill("Retained local draft")
      await page.getByRole("button", { name: "Timers", exact: true }).click()
      await page.getByRole("dialog", { name: "Timers", exact: true }).waitFor()
      await page.getByRole("button", { name: "Close timers" }).click()
      await page.getByRole("dialog", { name: "Timers", exact: true }).waitFor({ state: "hidden" })
      const draft = await page.getByRole("textbox", { name: "Message FRIDAY" }).inputValue()
      check(`${theme}/${width}: activity controls retain the chat draft`, () => assert.equal(draft, "Retained local draft"))
      await page.screenshot({ path: `${output}/control-room-${theme}-${width}.png` })
    }
  }
  for (const theme of ["bright", "dark"]) {
    for (const width of [1440, 800, 415]) {
      await page.setViewportSize({ width, height: 740 })
      await page.goto(`${origin}/tests/fixtures/ui-consistency.html?theme=${theme}&mode=widgets`, { waitUntil: "domcontentloaded" })
      await page.evaluate(() => { localStorage.removeItem("friday.widgets.v1"); localStorage.removeItem("friday.live-timers.v1") })
      await page.reload({ waitUntil: "domcontentloaded" })
      const draft = page.getByRole("textbox", { name: "Message FRIDAY" })
      await draft.fill("Keep this widget draft")
      const trigger = page.getByRole("button", { name: "Widgets", exact: true })
      await trigger.click()
      const drawer = page.getByRole("dialog", { name: "Widgets", exact: true })
      await drawer.waitFor()
      const animation = await drawer.evaluate(element => element.getAnimations().map(item => ({ duration: item.effect.getTiming().duration, iterations: item.effect.getTiming().iterations, frames: item.effect.getKeyframes() })))
      check(`${theme}/${width}: widget entrance uses finite transform/opacity motion`, () => {
        for (const entry of animation) {
          assert.equal(entry.iterations, 1)
          assert.ok(entry.duration >= 120 && entry.duration <= 220, JSON.stringify(entry))
          for (const frame of entry.frames) for (const key of Object.keys(frame)) assert.ok(["offset", "computedOffset", "easing", "composite", "transform", "opacity"].includes(key), key)
        }
      })
      await drawer.evaluate(async element => { await Promise.all(element.getAnimations({ subtree: true }).map(item => item.finished.catch(() => {}))) })
      const bounds = await drawer.evaluate(element => {
        const rect = element.getBoundingClientRect(), style = getComputedStyle(element)
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: innerWidth, height: innerHeight, background: style.backgroundColor, overflow: document.documentElement.scrollWidth > innerWidth }
      })
      evidence.push({ theme, width, widgetBounds: bounds, widgetAnimation: animation })
      check(`${theme}/${width}: widget drawer stays opaque and within the viewport`, () => assert.ok(bounds.left >= 0 && bounds.right <= bounds.width && bounds.top >= 0 && bounds.bottom <= bounds.height && !bounds.overflow && bounds.background !== "rgba(0, 0, 0, 0)", JSON.stringify(bounds)))
      await drawer.getByRole("checkbox", { name: "Music", exact: true }).uncheck()
      const hiddenMusic = await drawer.getByRole("region", { name: "Music widget", exact: true }).count()
      check(`${theme}/${width}: hiding music removes its widget`, () => assert.equal(hiddenMusic, 0))
      await page.keyboard.press("Escape")
      await drawer.waitFor({ state: "hidden" })
      const restored = await trigger.evaluate(element => document.activeElement === element)
      const retained = await draft.inputValue()
      check(`${theme}/${width}: widget Escape restores focus and retains the draft`, () => assert.ok(restored && retained === "Keep this widget draft"))
      await trigger.click()
      await drawer.waitFor()
      const musicChecked = await drawer.getByRole("checkbox", { name: "Music", exact: true }).isChecked()
      check(`${theme}/${width}: widget preferences survive closing and reopening`, () => assert.equal(musicChecked, false))
      await page.keyboard.press("Escape")
      await drawer.waitFor({ state: "hidden" })
      await page.reload({ waitUntil: "domcontentloaded" })
      await page.getByRole("button", { name: "Widgets", exact: true }).click()
      await drawer.waitFor()
      const reloadedMusic = await drawer.getByRole("checkbox", { name: "Music", exact: true }).isChecked()
      check(`${theme}/${width}: widget preferences survive reload`, () => assert.equal(reloadedMusic, false))
      await drawer.getByRole("checkbox", { name: "Timers", exact: true }).uncheck()
      await drawer.getByRole("checkbox", { name: "Project tasks", exact: true }).uncheck()
      const emptyMessage = await drawer.getByText("Choose a widget above to add it to your drawer.", { exact: true }).isVisible()
      check(`${theme}/${width}: hiding every widget leaves an actionable empty drawer`, () => assert.equal(emptyMessage, true))
      await drawer.getByRole("checkbox", { name: "Timers", exact: true }).check()
      await drawer.getByRole("checkbox", { name: "Project tasks", exact: true }).check()
      await drawer.getByLabel("Minutes", { exact: true }).fill("1")
      await drawer.getByLabel("Label", { exact: true }).fill("UI verification")
      await drawer.getByRole("button", { name: "Start timer", exact: true }).click()
      await drawer.getByRole("button", { name: "Pause UI verification timer", exact: true }).waitFor()
      const visibleDialogs = await page.locator('[role="dialog"]').evaluateAll(elements => elements.filter(element => !element.closest('[aria-hidden="true"]')).map(element => element.getAttribute("aria-label") || element.querySelector("h2")?.textContent))
      check(`${theme}/${width}: starting a drawer timer keeps one active dialog`, () => assert.deepEqual(visibleDialogs, ["Widgets"]))
      await drawer.getByRole("button", { name: "Pause UI verification timer", exact: true }).click()
      await drawer.getByRole("button", { name: "Resume UI verification timer", exact: true }).waitFor()
      const paused = await page.evaluate(() => JSON.parse(localStorage.getItem("friday.live-timers.v1"))[0].status)
      check(`${theme}/${width}: drawer timer controls persist the paused state`, () => assert.equal(paused, "paused"))
      await drawer.getByRole("button", { name: "Cancel UI verification timer", exact: true }).click()
      await drawer.getByRole("button", { name: "Cancel UI verification timer", exact: true }).waitFor({ state: "hidden" })
      const timers = await page.evaluate(() => JSON.parse(localStorage.getItem("friday.live-timers.v1")))
      check(`${theme}/${width}: drawer timer cancellation removes its saved record`, () => assert.deepEqual(timers, []))
      for (let index = 0; index < 12; index++) await page.keyboard.press("Tab")
      const trapped = await drawer.evaluate(element => element.contains(document.activeElement))
      check(`${theme}/${width}: widget keyboard focus stays inside the drawer`, () => assert.equal(trapped, true))
      await drawer.evaluate(async element => { await Promise.all(element.getAnimations({ subtree: true }).map(item => item.finished.catch(() => {}))) })
      await page.screenshot({ path: `${output}/widgets-${theme}-${width}.png` })
      const doneTasks = await drawer.getByRole("button", { name: "Already complete" }).count()
      check(`${theme}/${width}: completed project tasks stay out of the widget`, () => assert.equal(doneTasks, 0))
      await page.evaluate(() => {
        window.addEventListener("friday:open-work-record", event => { globalThis.uiOpenedWorkRecord = event.detail }, { once: true })
      })
      await drawer.getByRole("button", { name: "Review the local delivery To do", exact: true }).click()
      await drawer.waitFor({ state: "hidden" })
      const target = await page.evaluate(() => JSON.parse(JSON.stringify(globalThis.uiOpenedWorkRecord)))
      check(`${theme}/${width}: widget task opens its captured project and task`, () => assert.deepEqual(target, { projectId: "widget-project", view: "tasks", itemId: "widget-task" }))
      const taskEditor = page.getByRole("dialog", { name: "Edit task", exact: true })
      await taskEditor.waitFor()
      const taskTitle = await taskEditor.getByLabel("Title", { exact: true }).inputValue()
      check(`${theme}/${width}: widget navigation shows the selected task editor`, () => assert.equal(taskTitle, "Review the local delivery"))
    }
  }
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.goto(`${origin}/tests/fixtures/ui-consistency.html?mode=widgets`, { waitUntil: "domcontentloaded" })
  await page.getByRole("button", { name: "Widgets", exact: true }).click()
  const reducedDrawer = page.getByRole("dialog", { name: "Widgets", exact: true })
  await reducedDrawer.waitFor()
  const reducedAnimation = await reducedDrawer.evaluate(element => ({ duration: getComputedStyle(element).animationDuration, animations: element.getAnimations().length }))
  check("Reduced motion removes widget drawer movement", () => {
    assert.equal(reducedAnimation.animations, 0)
    assert.ok(parseFloat(reducedAnimation.duration) <= .001, JSON.stringify(reducedAnimation))
  })
  check("No browser exceptions", () => assert.deepEqual(errors, []))
  await writeFile(`${output}/report.json`, JSON.stringify({ checks, failures, errors, evidence }, null, 2))
  console.log(JSON.stringify({ checks, failures, errors }))
  assert.deepEqual(failures, [])
} catch (error) {
  await page.screenshot({ path: `${output}/failure.png` })
  await writeFile(`${output}/failure.json`, JSON.stringify({ error: String(error), checks, failures, errors, pendingRequests: [...pendingRequests], evidence }, null, 2))
  throw error
} finally { await browser.close() }
