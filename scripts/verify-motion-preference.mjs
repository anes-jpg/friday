import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const out = "scratch/workbench-qa"
await mkdir(out, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" })
const origin = process.argv[4] || "http://127.0.0.1:1420"
const errors = []
page.on("pageerror", e => errors.push(e.message))
page.setDefaultTimeout(20000)
await page.addInitScript(() => localStorage.setItem("friday_onboarded_v1_0", "true"))
const rail = page.getByRole("navigation", { name: "FRIDAY navigation" })
async function chooseMotion(mode) {
  await rail.getByRole("button", { name: "Settings", exact: true }).click()
  await page.getByRole("button", { name: "Appearance", exact: true }).click()
  await page.getByLabel("Motion preference", { exact: true }).selectOption(mode)
  await page.getByRole("button", { name: "Save changes", exact: true }).click()
  await page.getByText("Changes saved", { exact: true }).waitFor()
}
async function showTalk() {
  await rail.getByRole("button", { name: "Home", exact: true }).click()
  await page.locator('.workspace-content[data-workspace-tab="home"]').waitFor()
  await page.evaluate(() => {
    const trigger = document.querySelector('.rail-destinations button[aria-label="Talk"]')
    if (!(trigger instanceof HTMLButtonElement)) throw new Error("Talk navigation is not mounted")
    const samples = []
    let sampling = false
    const stop = () => {
      sampling = false
      delete window.__fridayRouteMotionFinish
      const positions = samples.map(sample => sample.y)
      const opacities = samples.map(sample => sample.opacity)
      return {
        active: samples.some(sample => sample.active),
        movement: Math.max(...positions) - Math.min(...positions),
        opacityRange: Math.max(...opacities) - Math.min(...opacities),
        nested: [...new Set(samples.flatMap(sample => sample.nested))],
      }
    }
    const sample = () => {
      if (!sampling) return
      const element = document.querySelector(".workspace-route")
      if (element) {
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
      requestAnimationFrame(sample)
    }
    window.__fridayRouteMotionFinish = stop
    trigger.addEventListener("click", () => { sampling = true; requestAnimationFrame(sample) }, { once: true, capture: true })
  })
  await rail.getByRole("button", { name: "Talk", exact: true }).click()
  await page.getByRole("heading", { name: "Ready when you are.", exact: true }).waitFor()
  await page.waitForTimeout(220)
  return page.evaluate(() => window.__fridayRouteMotionFinish?.() ?? { active: false, movement: 0, opacityRange: 0, nested: [] })
}
async function scrollMode() {
  return page.locator(".talk-scroll").getAttribute("data-scroll-mode")
}
async function entrance() {
  return page.locator(".talk-welcome-actions").evaluate(element => ({
    name: getComputedStyle(element).animationName,
    duration: getComputedStyle(element).animationDuration,
  }))
}
async function utilityMotion() {
  return page.evaluate(() => {
    const host = document.querySelector(".friday-workspace")
    if (!host) throw new Error("FRIDAY workspace shell is not mounted")
    const spinner = document.createElement("div")
    spinner.className = "animate-spin"
    host.append(spinner)
    const pulse = document.createElement("div")
    pulse.className = "animate-pulse"
    host.append(pulse)
    const press = document.createElement("button")
    press.type = "button"
    press.className = "transition-all active:scale-95"
    host.append(press)
    const componentPress = document.createElement("button")
    componentPress.type = "button"
    componentPress.className = "transition-[transform,opacity] active:scale-[.97]"
    host.append(componentPress)
    const folderCard = document.createElement("button")
    folderCard.type = "button"
    folderCard.className = "folder-card"
    host.append(folderCard)
    const folderRecords = document.createElement("div")
    folderRecords.className = "folder-record-list"
    const folderRecord = document.createElement("button")
    folderRecord.type = "button"
    folderRecords.append(folderRecord)
    host.append(folderRecords)
    const overlay = document.createElement("div")
    overlay.setAttribute("data-friday-motion", "overlay")
    overlay.setAttribute("data-state", "open")
    host.append(overlay)
    const notch = document.querySelector(".friday-notch-main")
    if (!notch) throw new Error("FRIDAY command island must remain mounted")
    const result = {
      spinner: { name: getComputedStyle(spinner).animationName, iterations: getComputedStyle(spinner).animationIterationCount },
      pulse: { name: getComputedStyle(pulse).animationName, iterations: getComputedStyle(pulse).animationIterationCount },
      press: { properties: getComputedStyle(press).transitionProperty, duration: getComputedStyle(press).transitionDuration },
      componentPress: { properties: getComputedStyle(componentPress).transitionProperty, duration: getComputedStyle(componentPress).transitionDuration },
      folderCard: { properties: getComputedStyle(folderCard).transitionProperty, duration: getComputedStyle(folderCard).transitionDuration },
      folderRecord: { properties: getComputedStyle(folderRecord).transitionProperty, duration: getComputedStyle(folderRecord).transitionDuration },
      overlay: { name: getComputedStyle(overlay).animationName, duration: getComputedStyle(overlay).animationDuration },
      notch: { properties: getComputedStyle(notch).transitionProperty, duration: getComputedStyle(notch).transitionDuration },
    }
    spinner.remove()
    pulse.remove()
    press.remove()
    componentPress.remove()
    folderCard.remove()
    folderRecords.remove()
    overlay.remove()
    return result
  })
}
async function startupMotion(targetPage = page) {
  const computed = await targetPage.evaluate(() => {
    const shell = document.createElement("main")
    shell.className = "friday-workspace is-starting"
    const mark = document.createElement("div")
    mark.className = "shell-startup-mark"
    const content = document.createElement("section")
    content.className = "workspace-content"
    shell.append(mark, content)
    document.body.append(shell)
    const markStyle = getComputedStyle(mark)
    const contentStyle = getComputedStyle(content)
    const result = {
      markDuration: markStyle.animationDuration,
      markDelay: markStyle.animationDelay,
      shellDuration: contentStyle.animationDuration,
      shellDelay: contentStyle.animationDelay,
    }
    shell.remove()
    return result
  })
  const toSeconds = value => value.split(",").map(time => Number.parseFloat(time) || 0)
  const endTime = (durations, delays) => Math.max(...durations.map((duration, index) => duration + (delays[index] ?? delays[0] ?? 0))) * 1000
  return {
    markMs: endTime(toSeconds(computed.markDuration), toSeconds(computed.markDelay)),
    shellMs: endTime(toSeconds(computed.shellDuration), toSeconds(computed.shellDelay)),
  }
}
async function fullscreenRevealMotion() {
  const shellBefore = await page.evaluate(() => ({
    workspace: document.querySelector(".friday-workspace"),
    header: document.querySelector(".workspace-header-reference"),
  }))
  assert(shellBefore.workspace && shellBefore.header, "The standard workspace header should be mounted before the fullscreen handoff")
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("friday:fullscreen-ready")))
  await page.waitForTimeout(220)
  const fullscreen = await page.evaluate(() => ({
    curtain: Boolean(document.querySelector(".fullscreen-reveal")),
    workspace: document.querySelector(".friday-workspace"),
    header: document.querySelector(".workspace-header-reference"),
    headers: document.querySelectorAll(".workspace-header-reference").length,
  }))
  assert.equal(fullscreen.curtain, false, "Entering fullscreen keeps controls clear without an opaque transition curtain")
  assert.equal(fullscreen.workspace, shellBefore.workspace, "Fullscreen keeps the existing workspace mounted")
  assert.equal(fullscreen.header, shellBefore.header, "Fullscreen keeps the same familiar navbar mounted")
  assert.equal(fullscreen.headers, 1, "Fullscreen shows a single workspace navbar")
  // This is only the browser fallback. The native companion is outside FRIDAY
  // and does not need to sit above FRIDAY's fullscreen handoff animation.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("friday:hide-notch")))
  await page.waitForFunction(() => document.querySelector('.friday-notch[data-visible="false"]'))
  await revealBrowserNotch()
  const interaction = await page.locator(".friday-notch-main").evaluate(main => {
    const bounds = main.getBoundingClientRect()
    const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    return {
      revealSettled: !document.querySelector(".fullscreen-reveal"),
      visible: bounds.width > 0 && bounds.height > 0 && bounds.top >= 0 && bounds.left >= 0 && bounds.bottom <= innerHeight && bounds.right <= innerWidth,
      hitTested: Boolean(hit && main.contains(hit)),
      enabled: main instanceof HTMLButtonElement && !main.disabled,
      bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
    }
  })
  assert.equal(interaction.revealSettled, true, "Notch interaction runs after the fullscreen handoff settles")
  assert.equal(interaction.visible, true, "An explicitly revealed browser notch fits the viewport")
  assert.equal(interaction.hitTested, true, "The explicitly revealed notch receives pointer input")
  assert.equal(interaction.enabled, true, "The browser notch action remains enabled")
  await page.getByRole("button", { name: "Show voice and task status", exact: true }).click()
  await page.locator("#friday-notch-details").waitFor({ state: "visible" })
  await page.getByRole("button", { name: "Close FRIDAY status details", exact: true }).click()
  await page.locator("#friday-notch-details").waitFor({ state: "detached" })
  await page.screenshot({ path: `${out}/fullscreen-notch.png` })
  return { ...fullscreen, interaction }
}
async function revealBrowserNotch() {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("friday:reveal-notch", { detail: { durationMs: 30000 } })))
  await page.waitForFunction(() => document.querySelector('.friday-notch[data-visible="true"][data-expanded="true"]'))
  await page.waitForTimeout(180)
}
async function verifyBrowserNotchLayout(screenshotName) {
  const result = await page.evaluate(() => {
    const root = document.querySelector(".friday-app-root")
    const notch = document.querySelector(".friday-notch")
    const shell = root?.querySelector(":scope > .friday-workspace, :scope > .control-room-shell")
    if (!root || !notch || !shell) throw new Error("The app root, shell and browser notch fallback must be mounted")
    const rootBounds = root.getBoundingClientRect()
    const notchBounds = notch.getBoundingClientRect()
    return {
      paddingTop: Number.parseFloat(getComputedStyle(root).paddingTop),
      shellTop: shell.getBoundingClientRect().top,
      rootTop: rootBounds.top,
      withinViewport: notchBounds.top >= 0 && notchBounds.left >= 0 && notchBounds.bottom <= innerHeight && notchBounds.right <= innerWidth,
      fullscreen: Boolean(document.fullscreenElement),
    }
  })
  assert.equal(result.paddingTop, 0, "The desktop companion does not reserve chrome inside FRIDAY")
  assert.equal(result.shellTop, result.rootTop, "The app shell fills its available top edge")
  assert.equal(result.withinViewport, true, "The explicitly revealed browser fallback fits the viewport")
  await page.screenshot({ path: `${out}/${screenshotName}.png` })
  return result
}
async function fullscreenApiNotch() {
  await revealBrowserNotch()
  const normalNotch = await verifyBrowserNotchLayout("normal-notch-layout")
  const normalBounds = await page.locator(".friday-notch").boundingBox()
  assert(normalBounds, "The browser fallback must be explicitly revealed before fullscreen")
  const supported = await page.evaluate(() => {
    if (!document.documentElement.requestFullscreen) return false
    const button = document.createElement("button")
    button.type = "button"
    button.textContent = "Enter fullscreen test"
    button.id = "fullscreen-notch-test-trigger"
    button.addEventListener("click", () => { void document.documentElement.requestFullscreen() }, { once: true })
    document.body.append(button)
    return true
  })
  assert.equal(supported, true, "The browser supports the Fullscreen API needed to exercise the notch fallback")
  await page.locator("#fullscreen-notch-test-trigger").click()
  await page.waitForFunction(() => document.fullscreenElement === document.documentElement)
  await page.locator("#fullscreen-notch-test-trigger").evaluate(element => element.remove())
  await revealBrowserNotch()
  const fullscreenNotch = await verifyBrowserNotchLayout("fullscreen-notch-layout")
  const result = await page.evaluate(() => {
    const notch = document.querySelector(".friday-notch")
    if (!notch) throw new Error("The command island must remain mounted during document fullscreen")
    const bounds = notch.getBoundingClientRect()
    const point = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)
    return {
      visible: bounds.top >= 0 && bounds.left >= 0 && bounds.bottom <= innerHeight && bounds.right <= innerWidth,
      hitTested: Boolean(point && notch.contains(point)),
      mainAction: notch.querySelector(".friday-notch-main") instanceof HTMLButtonElement,
      zIndex: Number(getComputedStyle(notch).zIndex),
      fullscreen: Boolean(document.fullscreenElement),
    }
  })
  assert.equal(result.fullscreen, true, "The viewport check must run while the document is actually fullscreen")
  assert.equal(result.visible, true, "The command island stays within the actual fullscreen viewport")
  assert.equal(result.hitTested, true, "The command island remains the top hit-tested control in actual fullscreen")
  assert.equal(result.mainAction, true, "The main command remains interactive in actual fullscreen")
  assert(result.zIndex > 0, "The command island keeps its positive overlay layer in actual fullscreen")
  const collapsedBounds = await page.locator(".friday-notch").boundingBox()
  assert.equal(collapsedBounds.y, normalBounds.y, "Fullscreen keeps the notch at the same top inset")
  assert.equal(collapsedBounds.width, normalBounds.width, "Fullscreen keeps the notch width unchanged")
  assert.equal(collapsedBounds.height, normalBounds.height, "Fullscreen keeps the notch height unchanged")
  const detailsToggle = page.getByRole("button", { name: "Show voice and task status" })
  await detailsToggle.click()
  const detailPanel = page.locator("#friday-notch-details")
  await detailPanel.waitFor({ state: "visible" })
  const detailState = await page.evaluate(() => {
    const notch = document.querySelector(".friday-notch")
    const toggle = document.querySelector(".friday-notch-details-toggle")
    const panel = document.querySelector("#friday-notch-details")
    if (!notch || !toggle || !panel) throw new Error("The voice/work details must open from the notch")
    return {
      expanded: toggle.getAttribute("aria-expanded"),
      panelWithinViewport: panel.getBoundingClientRect().bottom <= innerHeight,
      fullscreen: Boolean(document.fullscreenElement),
    }
  })
  const expandedBounds = await page.locator(".friday-notch").boundingBox()
  assert.equal(detailState.fullscreen, true, "The details panel should be exercised in fullscreen")
  assert.equal(detailState.expanded, "true", "The notch detail toggle announces its expanded state")
  assert.deepEqual(expandedBounds, collapsedBounds, "Opening details does not resize or move the revealed notch shell")
  assert.equal(detailState.panelWithinViewport, true, "The work details stay inside the fullscreen viewport")
  await page.screenshot({ path: `${out}/fullscreen-notch-details.png` })
  await page.keyboard.press("Escape")
  await detailPanel.waitFor({ state: "detached" })
  await page.getByRole("button", { name: "Show voice and task status" }).click()
  await detailPanel.waitFor({ state: "visible" })
  await page.locator("body").click({ position: { x: 4, y: page.viewportSize().height - 4 } })
  await detailPanel.waitFor({ state: "detached" })
  await page.evaluate(() => document.exitFullscreen())
  await page.waitForFunction(() => document.fullscreenElement === null)
  // Motion deliberately blocks layout projection for 250ms after width changes.
  // Let the fullscreen resize settle before measuring unrelated rail movement.
  await page.waitForTimeout(320)
  return { ...result, normalNotch, fullscreenNotch }
}
try {
  await page.goto(`${origin}/?surface=console`, { waitUntil: "domcontentloaded", timeout: 90000 })
  const systemReducedRoute = await showTalk()
  assert.equal(systemReducedRoute.active, false, "System must respect the browser reduction request")
  assert.deepEqual(systemReducedRoute.nested, [], "A route entrance must not animate its panels a second time")
  await chooseMotion("full")
  const fullRoute = await showTalk()
  assert.equal(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches), true)
  assert.equal(fullRoute.active, true, "Explicit Full must animate the route itself under OS reduction")
  assert(fullRoute.movement > 1 && fullRoute.opacityRange > 0.1, "Full route entrance must produce visible compositor motion")
  assert.deepEqual(fullRoute.nested, [], "Full route motion uses one arrival cue instead of nested panel entrances")
  const startup = await startupMotion()
  assert(startup.markMs <= 360 && startup.shellMs <= 300, "Startup movement must finish within a brief, predictable reveal")
  await page.waitForFunction(() => document.querySelector(".talk-scroll")?.getAttribute("data-scroll-mode") === "smooth")
  assert.equal(await scrollMode(), "smooth", "Explicit Full must enable smooth scrolling under OS reduction")
  const fullUtilities = await utilityMotion()
  assert.equal(fullUtilities.spinner.name, "friday-state-feedback", "Loading utilities use a finite state-entry acknowledgement")
  assert.equal(fullUtilities.spinner.iterations, "1", "The persistent pending label carries state without perpetual motion")
  assert.equal(fullUtilities.pulse.name, "friday-state-feedback", "Active pulse utilities share finite state feedback")
  assert.equal(fullUtilities.pulse.iterations, "1", "Active state feedback stops after its entry acknowledgement")
  assert(fullUtilities.press.properties.split(",").map(value => value.trim()).includes("scale"), "Press scale must animate as a compositor transform")
  assert.equal(fullUtilities.press.duration, "0.18s")
  assert(fullUtilities.componentPress.properties.split(",").map(value => value.trim()).includes("scale"), "The shared button component press scale must animate")
  const allowedMotionProperties = new Set(["transform", "scale", "opacity"])
  for (const [name, target] of [["folder card", fullUtilities.folderCard], ["folder record", fullUtilities.folderRecord]]) {
    const properties = target.properties.split(",").map(value => value.trim())
    assert(properties.includes("transform") && properties.every(property => allowedMotionProperties.has(property)), `${name} may animate only compositor properties`)
    const durationMs = Number.parseFloat(target.duration) * 1000
    assert(durationMs >= 120 && durationMs <= 220, `${name} feedback duration must stay inside 120–220ms`)
  }
  assert.equal(fullUtilities.overlay.name, "friday-overlay-in", "Popover, select, and tooltip content must have a real entrance animation")
  assert.equal(fullUtilities.overlay.duration, "0.16s")
  assert(fullUtilities.notch.properties.split(",").map(value => value.trim()).includes("transform"), "The command island keeps bounded interaction motion")
  assert(fullUtilities.notch.duration.split(",").every(value => value.trim() === "0.16s"), "The command island keeps each transition inside the shared 160ms cue")
  const fullscreen = await fullscreenRevealMotion()
  const fullscreenApi = await fullscreenApiNotch()
  const samples = await page.evaluate(async () => {
    document.querySelector('.rail-destinations button[aria-label="Apps"]').click()
    const frames = []
    for (let i = 0; i < 24; i++) {
      await new Promise(requestAnimationFrame)
      const marker = document.querySelector('.rail-destinations button[aria-current="page"] .wm-navigation-selection')
      frames.push({ y: marker?.getBoundingClientRect().y, time: performance.now() })
    }
    return frames
  })
  const positions = samples.map(f => f.y).filter(y => typeof y === "number")
  const navigationMovement = Math.max(...positions) - Math.min(...positions)
  assert(navigationMovement > 8, `Explicit Full must restore actual Motion movement, not just CSS metadata (observed ${navigationMovement}px)`)
  await showTalk()
  await page.getByRole("group", { name: "FRIDAY quick actions" }).getByRole("button", { name: "Open command palette", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "FRIDAY command palette", exact: true })
  await dialog.waitFor()
  assert.equal(await dialog.evaluate(e => getComputedStyle(e).animationName), "friday-modal-enter")
  await page.keyboard.press("Escape")
  await dialog.waitFor({ state: "detached" })
  await page.reload({ waitUntil: "domcontentloaded", timeout: 90000 })
  const reloadedFullRoute = await showTalk()
  assert.equal(reloadedFullRoute.active, true, "Full must survive a reload")
  assert.deepEqual(reloadedFullRoute.nested, [])
  await chooseMotion("reduced")
  const reducedRoute = await showTalk()
  assert.equal(reducedRoute.active, false, "Explicit Reduced must skip route movement")
  assert.deepEqual(reducedRoute.nested, [])
  await page.waitForFunction(() => document.querySelector(".talk-scroll")?.getAttribute("data-scroll-mode") === "native")
  assert.equal(await scrollMode(), "native", "Explicit Reduced must use native scrolling when OS motion is enabled")
  await page.emulateMedia({ reducedMotion: "no-preference" })
  assert.equal((await entrance()).name, "none", "Explicit Reduced must still win when OS motion is enabled")
  const reducedUtilities = await utilityMotion()
  assert.equal(reducedUtilities.spinner.name, "none", "Explicit Reduced must stop CSS loading motion even when OS motion is enabled")
  assert.equal(reducedUtilities.pulse.name, "none", "Explicit Reduced must stop CSS pulse motion even when OS motion is enabled")
  assert.equal(reducedUtilities.componentPress.properties, "none", "Explicit Reduced must stop control transitions")
  assert.equal(reducedUtilities.folderCard.properties, "none", "Explicit Reduced must stop folder card transitions")
  assert.equal(reducedUtilities.folderRecord.properties, "none", "Explicit Reduced must stop folder record transitions")
  assert.equal(reducedUtilities.overlay.name, "none", "Explicit Reduced must disable overlay transitions")
  assert.equal(reducedUtilities.notch.properties, "none", "Explicit Reduced must disable command island transitions")
  await chooseMotion("system")
  const systemFullRoute = await showTalk()
  assert.equal(systemFullRoute.active, true)
  assert.deepEqual(systemFullRoute.nested, [])
  await page.waitForFunction(() => document.querySelector(".talk-scroll")?.getAttribute("data-scroll-mode") === "smooth")
  await page.emulateMedia({ reducedMotion: "reduce" })
  const updatedSystemRoute = await showTalk()
  assert.equal(updatedSystemRoute.active, false, "System must update when the browser preference changes")
  await page.waitForFunction(() => document.querySelector(".talk-scroll")?.getAttribute("data-scroll-mode") === "native")
  assert.deepEqual(errors, [])
  await writeFile(`${out}/motion-preference.json`, JSON.stringify({ samples, startup, fullscreen, fullscreenApi, errors }, null, 2))
  console.log("PASS: System/Full/Reduced, actual navigation and press movement, loading indicators, Lenis/native scroll switching, shared fullscreen workspace/navbar, explicitly revealed Fullscreen API notch fallback, CSS/dialog entrances under OS reduction, reload persistence, live system changes")
} catch (error) {
  await page.screenshot({ path: `${out}/motion-preference-failure.png` })
  throw error
} finally { await browser.close() }
