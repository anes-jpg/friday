import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage({ viewport: { width: 184, height: 22 }, reducedMotion: "no-preference" })
const output = process.argv[5] || "scratch/notch-desktop-2026-12-01/browser", checks = [], errors = []
await mkdir(output, { recursive: true })
page.on("pageerror", error => errors.push(error.message))
page.setDefaultTimeout(15000)
const send = (event, payload) => page.evaluate(({ event, payload }) => window.notchFixture.send(event, payload), { event, payload })
const configuration = () => page.evaluate(() => window.notchFixture.configurations.at(-1))
const resize = async () => {
  // React effects and the native resize event arrive on separate turns.
  await page.waitForTimeout(30)
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const input = await configuration()
    assert(input, "Native configuration is published")
    await page.setViewportSize({ width: input.width, height: input.height })
    await page.waitForTimeout(220)
    const settled = await configuration(), viewport = page.viewportSize()
    if (settled.width === viewport.width && settled.height === viewport.height) return settled
  }
  throw new Error("Native configuration and viewport did not converge")
}
const geometry = async () => {
  const input = await resize()
  assert(input.regions.every(region => region.x >= 0 && region.y >= 0 && region.width > 0 && region.height > 0 && region.x + region.width <= input.width + 1 && region.y + region.height <= input.height + 1), JSON.stringify(input))
  const bounds = await page.locator("#friday-notch-details, .friday-notch-plugin-preview").evaluateAll(elements => elements.map(element => {
    const rect = element.getBoundingClientRect()
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: innerWidth, height: innerHeight }
  }))
  assert(bounds.every(rect => rect.left >= 0 && rect.top >= 0 && rect.right <= rect.width && rect.bottom <= rect.height), JSON.stringify(bounds))
  return input
}
try {
  await page.goto(`${process.argv[4] || "http://127.0.0.1:1447"}/tests/fixtures/notch-native.html`, { waitUntil: "networkidle", timeout: 90000 })
  await page.waitForFunction(() => window.notchFixture?.configurations.length && window.notchFixture.receipts.some(receipt => receipt.command === "plugin:event|listen" && receipt.args.event === "friday:notch-availability"))
  let input = await configuration()
  assert.equal(input.width, 184); assert.equal(input.height, 22); assert.deepEqual(input.regions, [])
  const sensor = await page.locator(".friday-notch-reveal-zone").evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return { x: bounds.x, width: bounds.width, height: bounds.height }
  })
  assert.deepEqual(sensor, { x: 12, width: 160, height: 22 }, "The tucked DOM sensor matches native viewport-minus24 geometry")
  const backgrounds = await page.evaluate(() => [document.documentElement, document.body, document.getElementById("root")].map(element => getComputedStyle(element).backgroundColor))
  assert(backgrounds.every(background => background === "rgba(0, 0, 0, 0)"), JSON.stringify(backgrounds))
  checks.push("Tucked island publishes an empty click-through viewport with a small sensor")

  await send("friday:notch-pointer", { inside: true })
  await page.waitForFunction(() => document.querySelector(".friday-notch")?.dataset.expanded === "true")
  input = await geometry()
  assert.equal(input.width, 480); assert.equal(input.regions.length, 1)
  checks.push("Global cursor entry expands the island; settled content region fits its resized viewport")
  await page.screenshot({ path: `${output}/island-expanded.png`, fullPage: true })

  await page.getByRole("button", { name: "Show voice and task status", exact: true }).click()
  await page.waitForFunction(() => window.notchFixture.configurations.at(-1)?.height === 560)
  input = await geometry()
  assert.equal(input.regions.length, 2)
  const initialDetailsHeight = input.regions[1].height
  const liveViewport = page.viewportSize()
  await page.evaluate(() => window.notchFixture.live())
  await page.getByText("Prepare the approved folder", { exact: true }).waitFor()
  await page.evaluate(() => window.notchFixture.grow())
  await page.waitForFunction(previousHeight => {
    const input = window.notchFixture.configurations.at(-1)
    const panel = document.querySelector("#friday-notch-details")
    const region = input?.regions[1]
    if (!panel || !region) return false
    const bounds = panel.getBoundingClientRect()
    return region.height > previousHeight + 20 && Math.abs(region.y + region.height - bounds.bottom) <= 1
  }, initialDetailsHeight)
  assert.deepEqual(page.viewportSize(), liveViewport, "Live detail growth does not need a native viewport resize")
  checks.push("Live details growth refreshes its native input region without resizing the viewport")
  assert.equal(await page.getByRole("textbox").count(), 0)
  assert.equal(await page.getByRole("button", { name: "Send edited instruction" }).count(), 0)
  await page.getByRole("button", { name: "Review in conversation", exact: true }).click()
  await page.waitForFunction(() => window.notchFixture.receipts.some(receipt => receipt.command === "plugin:event|emit_to" && receipt.args?.event === "friday:notch-action"))
  const instruction = await page.evaluate(() => window.notchFixture.receipts.findLast(receipt => receipt.command === "plugin:event|emit_to" && receipt.args?.event === "friday:notch-action"))
  assert.equal(instruction.args.target.label, "main"); assert.equal(instruction.args.payload.type, "instruction"); assert.equal(instruction.args.payload.owner.threadId, "original")
  checks.push("Live turn mirrors authoritative text and routes review to the original instruction in main")

  await send("friday:notch-availability", { suppressed: true })
  await page.waitForFunction(() => document.querySelector(".friday-notch")?.dataset.visible === "false")
  assert.equal(await page.locator("#friday-notch-details").count(), 0)
  input = await resize(); assert.deepEqual(input.regions, [])
  checks.push("FRIDAY foreground suppression closes the details and clears input regions")
  await send("friday:notch-availability", { suppressed: false })
  await page.evaluate(() => window.notchFixture.send("friday:notch-state", { orb: "idle", micMuted: false, chatWork: null, paletteOpen: false,
    notch: { enabled: true, revealOnHover: true, revealOnActivity: true, revealOnCustomEvent: true, position: "center", topOffset: 8, hideDelayMs: 500 },
    utteranceOwner: null, utterance: { heard: "", partial: "", plan: [], doing: null, result: null, awaiting: null } }))

  await send("friday:notch-pointer", { inside: true }); await resize()
  await page.getByRole("button", { name: "Show voice and task status", exact: true }).click(); await resize()
  await page.mouse.move(1, 559)
  await send("friday:notch-pointer", { inside: false })
  await page.waitForFunction(() => document.querySelector(".friday-notch")?.dataset.visible === "false")
  assert.equal(await page.locator("#friday-notch-details").count(), 0)
  checks.push("Global cursor leave closes a clicked details panel after the configured delay")

  for (const position of ["left", "center", "right"]) {
    await page.evaluate(position => window.notchFixture.position(position, 32), position)
    await send("friday:notch-pointer", { inside: true })
    await geometry()
    await page.getByRole("button", { name: "Show voice and task status", exact: true }).click()
    input = await geometry()
    assert.equal(input.height, 560); assert.equal(page.viewportSize().height, 560); assert.equal(input.regions.length, 2)
    await page.screenshot({ path: `${output}/island-${position}-details.png`, fullPage: true })
    await send("friday:notch-availability", { suppressed: true }); await resize()
    await send("friday:notch-availability", { suppressed: false })
  }
  checks.push("Left, center and right detail panels keep measured input inside the viewport at maximum offset")

  await page.mouse.move(1, 1)
  for (const update of [{ revealOnCustomEvent: false }, { hideDelayMs: 1500 }]) {
    await page.evaluate(() => { window.notchFixture.behavior({ revealOnActivity: false, revealOnCustomEvent: true, hideDelayMs: 500 }); window.notchFixture.activity(false) })
    await send("friday:hide-notch")
    await resize()
    await send("friday:reveal-notch", { durationMs: 1200 })
    await page.waitForFunction(() => document.querySelector(".friday-notch")?.dataset.expanded === "true")
    await page.evaluate(value => window.notchFixture.behavior(value), update)
    await page.waitForFunction(() => document.querySelector(".friday-notch")?.dataset.visible === "false", undefined, { timeout: 2500 })
    input = await resize()
    assert.equal(input.width, 184); assert.deepEqual(input.regions, [])
    checks.push("A finite custom reveal still expires after changing " + ("hideDelayMs" in update ? "the hide-delay setting" : "the custom-event preference") + "; listener re-registration cannot strand it expanded")
  }

  await page.evaluate(() => window.notchFixture.behavior({ revealOnActivity: true, revealOnCustomEvent: true, hideDelayMs: 500 }))
  await page.evaluate(() => window.notchFixture.activity(true))
  await page.waitForFunction(() => document.querySelector(".friday-notch")?.dataset.expanded === "true")
  await page.evaluate(() => window.notchFixture.activity(false))
  await page.waitForFunction(() => document.querySelector(".friday-notch")?.dataset.active === "false")
  await page.waitForTimeout(30)
  await page.evaluate(() => window.notchFixture.behavior({ hideDelayMs: 1500 }))
  await page.waitForFunction(() => document.querySelector(".friday-notch")?.dataset.visible === "false", undefined, { timeout: 2000 })
  input = await resize()
  assert.equal(input.width, 184); assert.deepEqual(input.regions, [])
  checks.push("The post-activity reveal retains its finite expiry when hide-delay settings change after work becomes idle")

  await page.evaluate(() => { window.notchFixture.behavior({ hideDelayMs: 500 }); window.notchFixture.activity(true) })
  await page.waitForFunction(() => document.querySelector(".friday-notch")?.dataset.expanded === "true")
  await send("friday:hide-notch")
  await page.waitForFunction(() => document.querySelector(".friday-notch")?.dataset.visible === "false")
  await page.evaluate(() => window.notchFixture.behavior({ hideDelayMs: 1000 }))
  await page.waitForTimeout(250)
  assert.equal(await page.locator(".friday-notch").getAttribute("data-visible"), "false")
  await page.evaluate(() => window.notchFixture.behavior({ revealOnActivity: false }))
  await page.waitForTimeout(30)
  await page.evaluate(() => window.notchFixture.behavior({ revealOnActivity: true }))
  await page.waitForTimeout(250)
  assert.equal(await page.locator(".friday-notch").getAttribute("data-visible"), "false")
  checks.push("Explicitly dismissed activity stays tucked across hide-delay and activity-preference changes")
  await page.evaluate(() => window.notchFixture.activity(false))
  await page.waitForTimeout(600)
  input = await resize()
  assert.equal(input.width, 184); assert.deepEqual(input.regions, [])
  checks.push("Explicit Hide dismisses active work and its later idle transition cannot reopen the island")

  await page.evaluate(() => window.notchFixture.activity(true))
  await page.waitForFunction(() => document.querySelector(".friday-notch")?.dataset.expanded === "true")
  await page.evaluate(() => window.notchFixture.activity(false))
  await page.waitForFunction(() => document.querySelector(".friday-notch")?.dataset.active === "false")
  await send("friday:hide-notch")
  await page.waitForFunction(() => document.querySelector(".friday-notch")?.dataset.visible === "false")
  await page.waitForTimeout(600)
  input = await resize()
  assert.equal(input.width, 184); assert.deepEqual(input.regions, [])
  checks.push("A fresh activity can reveal again, and explicit Hide cancels its post-activity linger")
  // Exercise the real Notch component and dedicated cross-window publisher.
  // These synthetic package saves are UI evidence, not native persistence.
  await page.evaluate(() => window.notchFixture.cards(true))
  await page.waitForTimeout(100)
  assert.equal(await page.locator(".friday-notch").getAttribute("data-visible"), "false")
  checks.push("Saving plugin cards does not reveal the tucked island")

  await send("friday:notch-pointer", { inside: true }); await resize()
  await page.getByRole("region", { name: "Enabled command island widgets", exact: true }).waitFor()
  assert.equal(await page.getByText("Saved plugin card", { exact: true }).count(), 1)
  let pluginCards = page.getByRole("region", { name: "Enabled command island widgets", exact: true })
  assert.equal(await pluginCards.locator("button,a,input,select,textarea,script,img").count(), 0)
  input = await geometry()
  assert.equal(await page.getByRole("button", { name: "Show voice and task status", exact: true }).getAttribute("aria-expanded"), "false")
  assert.equal(input.regions.length, 2)
  checks.push("Enabled saved cards appear after one Notch reveal with a measured native input region and no actionable controls")

  for (const position of ["left", "center", "right"]) {
    await page.evaluate(position => window.notchFixture.position(position, 32), position)
    input = await geometry()
    assert.equal(input.height, 296)
    await page.screenshot({ path: `${output}/island-plugin-cards-${position}.png`, fullPage: true })
  }
  await page.evaluate(() => window.notchFixture.position("center", 8))
  await geometry()
  checks.push("The first-reveal card tray stays inside the Notch viewport at left, center and right positions with the maximum offset")

  await page.getByRole("button", { name: "Show voice and task status", exact: true }).click()
  await page.locator("#friday-notch-details").waitFor()
  assert.equal(await page.getByRole("region", { name: "Enabled command island widgets", exact: true }).count(), 1)
  await geometry()
  await page.getByRole("button", { name: "Hide voice and task status", exact: true }).click()
  await pluginCards.waitFor()
  checks.push("Opening the existing voice drawer keeps saved cards available and returns them to the first-reveal tray when closed")

  await page.evaluate(() => window.notchFixture.cards(false))
  await pluginCards.waitFor({ state: "detached" })
  await page.evaluate(() => window.notchFixture.cards(true, "Updated saved card"))
  await page.getByText("Updated saved card", { exact: true }).waitFor()
  await page.evaluate(() => window.notchFixture.cards(true, '<script>window.fakeApproval=true</script>'))
  await page.getByText('<script>window.fakeApproval=true</script>', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.fakeApproval), undefined)
  checks.push("Disable removes cards; saved edits replace text and executable-looking copy stays inert")

  await page.evaluate(() => window.notchFixture.cards(true, "A".repeat(80), 8, "Long saved copy. ".repeat(35)))
  await page.locator("[data-surface-id=island-card-7]").waitFor()
  input = await geometry()
  assert.equal(input.height, 560)
  const cardOverflow = await page.locator(".friday-notch-plugin-preview").evaluate(element => {
    return { horizontal: element.scrollWidth > element.clientWidth + 1, bounded: element.scrollHeight > element.clientHeight && element.clientHeight < innerHeight }
  })
  assert.equal(cardOverflow.horizontal, false); assert.equal(cardOverflow.bounded, true)
  await page.screenshot({ path: output + "/island-plugin-cards.png", fullPage: true })
  await page.evaluate(() => window.notchFixture.uninstallCards())
  await pluginCards.waitFor({ state: "detached" })
  checks.push("Maximum package cards wrap inside bounded details scrolling; uninstall removes the slot")

  assert.deepEqual(errors, [])
  await writeFile(`${output}/report.json`, JSON.stringify({ checks, errors }, null, 2))
  console.log(JSON.stringify({ passed: checks.length, checks, errors }, null, 2))
} catch (error) {
  await page.screenshot({ path: `${output}/failure.png`, fullPage: true }).catch(() => {})
  await writeFile(`${output}/failure.json`, JSON.stringify({ checks, errors, error: String(error) }, null, 2))
  throw error
} finally { await browser.close() }
