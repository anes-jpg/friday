import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const origin = process.argv[4] || "http://127.0.0.1:1446"
const errors = []

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, reducedMotion: "no-preference" })
  page.on("pageerror", error => errors.push(error.message))
  await page.goto(`${origin}/tests/fixtures/motion-ai.html`, { waitUntil: "domcontentloaded" })
  const gauge = page.getByTestId("shared-gauge")
  const spectrum = page.getByTestId("shared-spectrum")
  const singleSpectrum = page.getByTestId("single-spectrum")
  await gauge.getByRole("progressbar").waitFor()

  const transitions = await page.locator('[data-slot=select-trigger],[data-slot=checkbox],[data-slot=scroll-area-viewport],[data-slot=scroll-area-scrollbar]').evaluateAll(elements => elements.map(element => {
    const style = getComputedStyle(element)
    return { slot: element.getAttribute("data-slot"), properties: style.transitionProperty, duration: style.transitionDuration, easing: style.transitionTimingFunction }
  }))
  for (const transition of transitions) {
    assert(transition.properties.split(",").every(property => ["none", "transform", "scale", "opacity"].includes(property.trim())), JSON.stringify(transition))
    if (transition.properties !== "none") {
      assert.equal(transition.duration, "0.18s", JSON.stringify(transition))
      assert.equal(transition.easing, "cubic-bezier(0.22, 1, 0.36, 1)", JSON.stringify(transition))
    }
  }

  await page.getByRole("combobox", { name: "Shared select" }).click()
  await page.getByRole("option", { name: "Second option" }).click()
  assert.equal(await page.getByRole("combobox", { name: "Shared select" }).innerText(), "Second option")
  const checkbox = page.getByRole("checkbox", { name: "Shared checkbox" })
  await checkbox.focus()
  await page.keyboard.press("Space")
  assert.equal(await checkbox.getAttribute("aria-checked"), "true")

  await page.getByRole("slider", { name: "Test level" }).focus()
  await page.keyboard.press("End")
  assert.equal(await gauge.getByRole("progressbar").getAttribute("aria-valuenow"), "50")
  assert.equal(await gauge.locator("[data-current-value]").innerText(), "50")
  assert.equal(await gauge.locator("circle[style]").count(), 0)
  assert.equal(await gauge.locator("svg").evaluate(element => element.getAnimations({ subtree: true }).length), 0)

  await page.evaluate(() => window.motionQa.audio(0.9, true))
  assert.equal(await spectrum.locator("rect").count(), 24)
  assert.equal(await singleSpectrum.locator("rect").count(), 1)
  assert.equal(await singleSpectrum.locator("rect").getAttribute("height"), "14")
  assert.equal(await spectrum.locator("[style]").count(), 0)
  assert.equal(await spectrum.evaluate(element => element.getAnimations({ subtree: true }).length), 0)

  await page.emulateMedia({ reducedMotion: "reduce" })
  await spectrum.locator("svg").waitFor({ state: "detached" })
  await page.evaluate(() => window.motionQa.mode("full"))
  await spectrum.locator("svg").waitFor()
  assert.equal(await spectrum.locator("rect").count(), 24)
  await page.evaluate(() => window.motionQa.mode("reduced"))
  await spectrum.locator("svg").waitFor({ state: "detached" })
  await page.emulateMedia({ reducedMotion: "no-preference" })
  assert.equal(await spectrum.locator("svg").count(), 0)

  await page.evaluate(() => { window.motionQa.mode("full"); window.motionQa.audio(Number.POSITIVE_INFINITY, true) })
  await spectrum.locator("svg").waitFor()
  assert(await spectrum.innerText().then(value => value.includes("RMS 0%")))
  await page.evaluate(() => window.motionQa.audio(1, false))
  assert(await spectrum.locator("rect").evaluateAll(elements => elements.every(element => element.getAttribute("height") === "2")))

  const notification = page.locator(".friday-toaster [data-sonner-toast]").filter({ hasText: "Shared notification" })
  const toastTransitions = []
  async function auditNotification(label, reduced) {
    const values = await notification.locator("*").evaluateAll(elements => elements.map(element => {
      const style = getComputedStyle(element)
      return { tag: element.tagName, properties: style.transitionProperty, duration: style.transitionDuration, easing: style.transitionTimingFunction }
    }))
    assert(values.length >= 4, `${label}: expected notification content and all three controls`)
    for (const value of values) {
      const instant = value.duration.split(",").every(duration => Number.parseFloat(duration) <= 0.0001)
      if (reduced) {
        assert(instant, `${label}: ${JSON.stringify(value)}`)
        continue
      }
      if (instant) continue
      assert(value.properties.split(",").every(property => ["none", "transform", "opacity"].includes(property.trim())), `${label}: ${JSON.stringify(value)}`)
      assert.equal(value.duration, "0.16s", `${label}: ${JSON.stringify(value)}`)
      assert.equal(value.easing, "cubic-bezier(0.22, 1, 0.36, 1)", `${label}: ${JSON.stringify(value)}`)
    }
    toastTransitions.push({ label, values })
  }
  await page.getByRole("button", { name: "Show shared notification", exact: true }).click()
  await notification.waitFor()
  await auditNotification("Full", false)
  await page.emulateMedia({ reducedMotion: "reduce" })
  await auditNotification("Full overrides OS reduction", false)
  await page.evaluate(() => window.motionQa.mode("system"))
  await auditNotification("System follows OS reduction", true)
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await auditNotification("System follows OS animation", false)
  await page.evaluate(() => window.motionQa.mode("reduced"))
  await auditNotification("Reduced", true)
  await page.evaluate(() => window.motionQa.mode("full"))
  await mkdir("scratch/shared-motion-controls", { recursive: true })
  await page.screenshot({ path: "scratch/shared-motion-controls/notification-controls.png" })
  await notification.getByRole("button", { name: "Review notification", exact: true }).focus()
  await page.keyboard.press("Enter")
  await notification.waitFor({ state: "detached" })
  assert.equal(await page.getByLabel("Shared notification actions").innerText(), "1")
  await page.getByRole("button", { name: "Show shared notification", exact: true }).click()
  await notification.getByRole("button", { name: "Later", exact: true }).click()
  await notification.waitFor({ state: "detached" })
  assert.equal(await page.getByLabel("Shared notification actions").innerText(), "0")
  await page.getByRole("button", { name: "Show shared notification", exact: true }).click()
  await notification.locator("[data-close-button]").click()
  await notification.waitFor({ state: "detached" })

  const swipes = []
  for (const scenario of [
    { label: "Full overrides OS reduction", mode: "full", os: "reduce", reduced: false },
    { label: "System", mode: "system", os: "no-preference", reduced: false },
    { label: "System follows OS reduction", mode: "system", os: "reduce", reduced: true },
    { label: "Reduced", mode: "reduced", os: "no-preference", reduced: true },
  ]) {
    await page.emulateMedia({ reducedMotion: scenario.os })
    await page.evaluate(mode => window.motionQa.mode(mode), scenario.mode)
    await page.getByRole("button", { name: "Show shared notification", exact: true }).click()
    await notification.waitFor()
    await page.waitForTimeout(240)
    const box = await notification.boundingBox()
    assert(box, `${scenario.label}: notification must have a pointer target`)
    const direction = await notification.getAttribute("data-x-position") === "left" ? -1 : 1
    const start = { x: box.x + Math.min(48, box.width / 4), y: box.y + 8 }
    const originX = await notification.evaluate(element => new DOMMatrixReadOnly(getComputedStyle(element).transform).m41)

    // Real pointer movement must follow the cursor directly, then return on a small, slow drag.
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    assert.equal(await notification.getAttribute("data-swiping"), "true")
    await page.mouse.move(start.x + direction * 20, start.y, { steps: 5 })
    const drag = await notification.evaluate(element => {
      const style = getComputedStyle(element)
      return { properties: style.transitionProperty, duration: style.transitionDuration, amount: Number.parseFloat(element.style.getPropertyValue("--swipe-amount-x")), x: new DOMMatrixReadOnly(style.transform).m41 }
    })
    assert.equal(drag.properties, "none", `${scenario.label}: drag must not trail the pointer`)
    assert(Math.abs(drag.amount - direction * 20) <= 1, `${scenario.label}: ${JSON.stringify(drag)}`)
    assert(Math.abs(drag.x - originX - drag.amount) <= 1, `${scenario.label}: ${JSON.stringify(drag)}`)
    await page.waitForTimeout(240)
    await page.mouse.up()
    assert.equal(await notification.getAttribute("data-swiping"), "false")
    assert.equal(await notification.getAttribute("data-removed"), "false")
    await page.waitForTimeout(240)
    assert.equal(await notification.evaluate(element => element.style.getPropertyValue("--swipe-amount-x")), "0px")

    // Observe the actual swipe-out produced by Sonner after a real pointer release.
    await notification.evaluate(element => {
      window.motionSwipeSnapshot = null
      const observer = new MutationObserver(() => {
        if (element.getAttribute("data-swipe-out") !== "true") return
        const style = getComputedStyle(element)
        window.motionSwipeSnapshot = {
          direction: element.getAttribute("data-swipe-direction"),
          animation: style.animationName,
          duration: style.animationDuration,
          easing: style.animationTimingFunction,
          animations: element.getAnimations({ subtree: true }).map(animation => ({
            name: animation.animationName || "",
            state: animation.playState,
            timing: animation.effect.getTiming(),
            frames: animation.effect.getKeyframes(),
          })),
        }
        observer.disconnect()
      })
      observer.observe(element, { attributes: true, attributeFilter: ["data-swipe-out"] })
    })
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    assert.equal(await notification.getAttribute("data-swiping"), "true")
    await page.mouse.move(start.x + direction * 96, start.y, { steps: 8 })
    await page.mouse.up()
    await page.waitForFunction(() => window.motionSwipeSnapshot !== null)
    const exit = await page.evaluate(() => window.motionSwipeSnapshot)
    assert.equal(exit.direction, direction > 0 ? "right" : "left", `${scenario.label}: ${JSON.stringify(exit)}`)
    if (scenario.reduced) {
      assert.equal(exit.animation, "none", `${scenario.label}: ${JSON.stringify(exit)}`)
      assert.equal(exit.animations.filter(animation => animation.state === "running").length, 0, `${scenario.label}: reduced swipe must not animate`)
    } else {
      assert.equal(exit.duration, "0.16s", `${scenario.label}: ${JSON.stringify(exit)}`)
      assert.equal(exit.easing, "cubic-bezier(0.22, 1, 0.36, 1)", `${scenario.label}: ${JSON.stringify(exit)}`)
      const swipe = exit.animations.find(animation => animation.name.startsWith("swipe-out-"))
      assert(swipe, `${scenario.label}: expected a real swipe exit animation: ${JSON.stringify(exit)}`)
      assert.equal(swipe.timing.duration, 160)
      assert.equal(swipe.timing.iterations, 1)
      for (const frame of swipe.frames) {
        assert(Object.keys(frame).every(key => ["offset", "computedOffset", "easing", "composite", "transform", "opacity"].includes(key)), `${scenario.label}: ${JSON.stringify(frame)}`)
      }
    }
    await notification.waitFor({ state: "detached" })
    assert.equal(await page.getByLabel("Shared notification actions").innerText(), "0", `${scenario.label}: swiping must not invoke action or cancel`)
    swipes.push({ label: scenario.label, drag, exit })
  }
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await page.evaluate(() => window.motionQa.mode("full"))
  await page.getByRole("button", { name: "Show pending notification", exact: true }).click()
  const pendingNotification = page.locator('.friday-toaster [data-sonner-toast][data-type=loading]')
  await pendingNotification.waitFor()
  assert.equal(await pendingNotification.locator(".sonner-loading-bar").count(), 0, "FRIDAY must use its finite loading icon")
  await page.waitForTimeout(250)
  assert.equal(await pendingNotification.evaluate(element => element.getAnimations({ subtree: true }).filter(animation => animation.playState === "running").length), 0, "Pending notification feedback must settle while its status remains visible")
  await page.getByRole("button", { name: "Dismiss shared notifications", exact: true }).click()
  await pendingNotification.waitFor({ state: "detached" })
  const idle = await page.evaluate(async () => {
    let calls = 0
    const original = requestAnimationFrame
    window.requestAnimationFrame = callback => { calls++; return original(callback) }
    await new Promise(resolve => setTimeout(resolve, 400))
    window.requestAnimationFrame = original
    return { calls, running: document.getAnimations().filter(animation => animation.playState === "running").length }
  })
  assert.deepEqual(idle, { calls: 0, running: 0 })
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ result: "passed", transitions, toastTransitions, swipes, idle, errors, checks: ["Select and Checkbox retain keyboard behavior", "Shared controls avoid paint transitions", "Circular gauge updates SVG attributes and correct percentages", "Spectrum honors System/Full/Reduced live", "Single-bar and invalid audio data remain finite", "Notification descendants use finite compositor transitions in Full/System/Reduced", "Notification review, cancel and close remain usable", "Real notification drags follow the pointer and cancel below the swipe threshold", "Real notification swipes dismiss with finite Full/System or instant Reduced motion", "Pending notifications retain status without looping animation", "Idle utilities schedule no animation frames"] }))
} finally {
  await browser.close()
}
