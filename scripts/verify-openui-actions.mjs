import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const out = process.argv[5] || "scratch/workbench-qa/openui-actions"
await mkdir(out, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1080, height: 1000 }, reducedMotion: "no-preference" })
const errors = []
page.on("pageerror", error => errors.push(error.message))
await page.addInitScript(() => {
  window.clipboardWrites = []
  window.failClipboard = false
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => {
    if (window.failClipboard) throw new Error("clipboard denied")
    window.clipboardWrites.push(text)
  } } })
})
try {
  await page.goto(`${process.argv[4] || "http://127.0.0.1:1421"}/tests/fixtures/openui-actions.html`, { waitUntil: "domcontentloaded", timeout: 90_000 })
  const copy = page.getByRole("button", { name: "Copy amount", exact: true })
  await copy.waitFor()
  const contrast = await copy.evaluate(element => {
    const luminance = color => {
      const channels = color.match(/[\d.]+/g).slice(0, 3).map(value => Number(value) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
      return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722
    }
    const foreground = luminance(getComputedStyle(element.querySelector("span")).color)
    const background = luminance(getComputedStyle(element).backgroundColor)
    return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05)
  })
  assert(contrast >= 4.5, `Generated button contrast is ${contrast}`)
  assert.deepEqual(await page.evaluate(() => window.clipboardWrites), [])
  await page.getByText("14", { exact: true }).waitFor()
  await copy.click()
  assert.deepEqual(await page.evaluate(() => window.clipboardWrites), ["7"])
  const slider = page.getByRole("slider", { name: "Amount", exact: true })
  await slider.focus()
  await slider.press("ArrowRight")
  await copy.click()
  assert.deepEqual(await page.evaluate(() => window.clipboardWrites), ["7", "8"])
  await page.evaluate(() => { window.failClipboard = true })
  await copy.click()
  await page.getByRole("alert").filter({ hasText: "Could not copy" }).waitFor()
  await page.getByRole("button", { name: "Set done", exact: true }).click()
  await page.getByText("true", { exact: true }).waitFor()
  assert.equal(await page.getByRole("button", { name: "Unsupported", exact: true }).isDisabled(), true)

  const flashcard = page.locator("button[aria-expanded]").filter({ hasText: "What is seven plus seven?" })
  await flashcard.focus()
  assert.equal(await flashcard.getAttribute("aria-expanded"), "false")
  const animation = await flashcard.locator(":scope > span").evaluate(element => {
    const style = getComputedStyle(element)
    return { duration: style.transitionDuration, property: style.transitionProperty, timing: style.transitionTimingFunction }
  })
  assert.equal(animation.duration, "0.18s")
  assert(animation.property.split(", ").every(property => ["transform", "translate", "scale", "rotate"].includes(property)))
  assert.equal(animation.timing, "cubic-bezier(0.22, 1, 0.36, 1)")
  await flashcard.press("Enter")
  assert.equal(await flashcard.getAttribute("aria-expanded"), "true")
  assert((await flashcard.ariaSnapshot()).includes("Fourteen"))
  assert(!(await flashcard.ariaSnapshot()).includes("What is seven plus seven?"))
  await flashcard.press("Space")
  assert.equal(await flashcard.getAttribute("aria-expanded"), "false")

  const sort = page.getByRole("button", { name: "Name", exact: true })
  await sort.focus()
  await sort.press("Enter")
  assert.equal(await page.getByRole("columnheader", { name: "Name", exact: true }).getAttribute("aria-sort"), "ascending")
  assert((await page.locator("tbody tr").first().textContent()).includes("Alpha"))
  await sort.press("Space")
  assert.equal(await page.getByRole("columnheader", { name: "Name", exact: true }).getAttribute("aria-sort"), "descending")
  assert((await page.locator("tbody tr").first().textContent()).includes("Beta"))
  const second = page.getByRole("button", { name: "Second", exact: true })
  await second.focus()
  await second.press("Enter")
  assert.equal(await second.getAttribute("aria-pressed"), "true")
  assert.equal(await page.getByRole("button", { name: "First", exact: true }).getAttribute("aria-pressed"), "false")

  const bento = page.locator(".watermelon-surface")
  await bento.hover()
  assert.equal(await bento.locator("[style]").count(), 0)
  assert.equal(await page.locator(".openui-surface .animate-spin").count(), 0)
  const gradients = await bento.evaluate(element => [element, ...element.querySelectorAll("*")].filter(node => getComputedStyle(node).backgroundImage.includes("gradient")).length)
  assert.equal(gradients, 0)
  await page.screenshot({ path: `${out}/keyboard-and-neutral-widgets.png`, fullPage: true })
  await page.emulateMedia({ reducedMotion: "reduce" })
  const reducedDuration = await flashcard.locator(":scope > span").evaluate(element => parseFloat(getComputedStyle(element).transitionDuration))
  assert(reducedDuration < 0.001)

  await page.getByRole("textbox", { name: "Generated source" }).fill('root = Button(label="Named copy", action=@CopyToClipboard("named"))')
  await page.evaluate(() => { window.failClipboard = false })
  await page.getByRole("button", { name: "Named copy", exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.clipboardWrites), ["7", "8", "named"])
  await page.getByRole("textbox", { name: "Generated source" }).fill('root = Timer(1, "Short timer")')
  await page.getByRole("button", { name: "Start timer", exact: true }).click()
  const activeTimerColor = await page.getByRole("button", { name: "Pause timer", exact: true }).evaluate(element => getComputedStyle(element).color)
  await page.waitForFunction(() => document.querySelector('button[aria-label="Start timer"]')?.disabled === true)
  const completedTimerColor = await page.getByRole("button", { name: "Start timer", exact: true }).evaluate(element => getComputedStyle(element).color)
  assert.notEqual(activeTimerColor, completedTimerColor)
  await page.getByRole("button", { name: "Reset timer", exact: true }).click()
  assert.equal(await page.getByRole("button", { name: "Start timer", exact: true }).isEnabled(), true)

  const sourceInput = page.getByRole("textbox", { name: "Generated source", exact: true })
  const sourceA = '$amount = 2\nroot = Col([Title("State A"), Slider($amount, 0, 10, 1, "Retained amount")])'
  const sourceB = '$amount = 5\nroot = Col([Title("State B"), Slider($amount, 0, 10, 1, "Retained amount")])'
  await sourceInput.fill(sourceA)
  const retained = page.getByRole("slider", { name: "Retained amount", exact: true })
  await retained.focus()
  await retained.press("ArrowRight")
  assert.equal(await retained.inputValue(), "3")
  await page.getByRole("button", { name: "Unmount generated view", exact: true }).click()
  await page.getByRole("button", { name: "Mount generated view", exact: true }).click()
  assert.equal(await retained.inputValue(), "3", "same source state survives renderer remount")
  await sourceInput.fill(sourceB)
  assert.equal(await retained.inputValue(), "5", "different sources have isolated state")
  await sourceInput.fill(sourceA)
  assert.equal(await retained.inputValue(), "3")
  await page.getByRole("button", { name: "Reset state values", exact: true }).click()
  assert.equal(await retained.inputValue(), "2")

  await page.getByRole("checkbox", { name: "Streaming source", exact: true }).check()
  await sourceInput.fill('root = Text("unfinished')
  await page.getByRole("status").filter({ hasText: "Building the generated view" }).waitFor()
  await page.getByRole("heading", { name: "State A", exact: true }).waitFor()
  assert.equal(await retained.inputValue(), "2", "incomplete stream retains last complete view")
  await page.getByRole("checkbox", { name: "Streaming source", exact: true }).uncheck()
  await page.getByRole("alert").filter({ hasText: "could not be completed" }).waitFor()
  await page.getByRole("heading", { name: "State A", exact: true }).waitFor()
  await sourceInput.fill('root = Col([Text("mismatch")]]')
  await page.getByRole("alert").filter({ hasText: "mismatched brackets" }).waitFor()
  await sourceInput.fill('root = Text("Recovered generated view")')
  await page.getByText("Recovered generated view", { exact: true }).waitFor()
  assert.equal(await page.locator(".openui-surface [role=alert]").count(), 0)
  await sourceInput.fill('root = UnrecognizedWidget(children=[Text("Readable fallback")])')
  await page.getByText("Component: UnrecognizedWidget", { exact: true }).waitFor()
  await page.getByText("Readable fallback", { exact: true }).waitFor()

  await sourceInput.fill('root = Col([Text(0), Text(false)])')
  assert.equal(await page.locator(".openui-surface p").filter({ hasText: /^0$/ }).count(), 1, "zero is readable generated content")
  assert.equal(await page.locator(".openui-surface p").filter({ hasText: /^false$/ }).count(), 1, "false is readable generated content")

  const copyCode = page.getByRole("button", { name: "Copy OpenUI code", exact: true })
  await page.evaluate(() => { window.failClipboard = true })
  await copyCode.click()
  await page.getByRole("alert").filter({ hasText: "Could not copy" }).waitFor()
  await page.evaluate(() => { window.failClipboard = false })
  await copyCode.click()
  await page.getByRole("status").filter({ hasText: "Source code copied to clipboard" }).waitFor()
  assert.equal(await page.getByRole("alert").filter({ hasText: "Could not copy" }).count(), 0, "successful retry clears old clipboard error")
  await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined }) })
  await copyCode.click()
  await page.getByRole("alert").filter({ hasText: "Could not copy" }).waitFor()
  assert.deepEqual(errors, [], "missing clipboard reports a readable error without throwing")
  await page.getByRole("button", { name: "Toggle raw source code", exact: true }).click()
  assert.equal(await page.locator(".openui-surface pre").textContent(), await sourceInput.inputValue())

  for (const action of ["Copy OpenUI code", "Delayed action"]) {
    for (const outcome of ["resolve", "reject"]) {
      await sourceInput.fill(`root = Col([Title("Old ${action} ${outcome}"), Button("Delayed action", @CopyToClipboard("old source"))])`)
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => new Promise((resolve, reject) => {
          window.completeClipboard = outcome => outcome === "resolve" ? resolve() : reject(new Error("old source clipboard denied"))
        }) } })
      })
      await page.getByRole("button", { name: action, exact: true }).click()
      const currentTitle = `Current source after ${action} ${outcome}`
      await sourceInput.fill(`root = Title("${currentTitle}")`)
      await page.getByRole("heading", { name: currentTitle, exact: true }).waitFor()
      await page.evaluate(async outcome => {
        window.completeClipboard(outcome)
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      }, outcome)
      assert.equal(await page.locator(".openui-surface [role=alert], .openui-surface [role=status]").count(), 0, `${action} ${outcome} from an old source cannot change current feedback`)
      assert.equal(await page.getByText("Copied", { exact: true }).count(), 0)
    }
  }

  const token = "UnbrokenGeneratedContent".repeat(15)
  const longSource = `root = Col([Title("${token}", "${token}", "${token}"), Text("${token}"), Card("${token}", "${token}", Text("${token}")), Flashcard("${token}", "${token}", "${token}")])`
  const layouts = []
  for (const width of [288, 360, 768]) {
    await page.setViewportSize({ width, height: 1000 })
    await sourceInput.fill(longSource)
    await page.getByRole("heading", { name: token, exact: true }).first().waitFor()
    const layout = await inspectLayout(page)
    layouts.push({ viewportWidth: width, ...layout })
    await page.screenshot({ path: `${out}/long-content-${width}.png`, fullPage: true })
    assert.deepEqual(layout.clipped, [], `generated controls and long prose fit ${width}px viewport`)
    assert(layout.flashFaces.every(face => face.scrollWidth <= face.clientWidth + 1 && face.scrollHeight <= face.clientHeight + 1), `flashcard content fits at ${width}px`)
    const longFlashcard = page.locator("button[aria-expanded]")
    if (await longFlashcard.getAttribute("aria-expanded") === "true") await longFlashcard.press("Enter")
    await longFlashcard.focus()
    await longFlashcard.press("Enter")
    assert.equal(await longFlashcard.getAttribute("aria-expanded"), "true")
    await page.screenshot({ path: `${out}/long-flashcard-${width}.png`, fullPage: true })
  }

  const touchContext = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, reducedMotion: "reduce" })
  let touch
  try {
    const touchPage = await touchContext.newPage()
    touchPage.on("pageerror", error => errors.push(error.message))
    await touchPage.goto(`${process.argv[4] || "http://127.0.0.1:1421"}/tests/fixtures/openui-actions.html`, { waitUntil: "domcontentloaded", timeout: 90_000 })
    await touchPage.getByRole("button", { name: "Set done", exact: true }).tap()
    await touchPage.getByText("true", { exact: true }).waitFor()
    const touchFlashcard = touchPage.locator("button[aria-expanded]")
    await touchFlashcard.tap()
    assert.equal(await touchFlashcard.getAttribute("aria-expanded"), "true")
    await touchPage.getByRole("button", { name: "Second", exact: true }).tap()
    assert.equal(await touchPage.getByRole("button", { name: "Second", exact: true }).getAttribute("aria-pressed"), "true")
    touch = await inspectLayout(touchPage)
    assert.deepEqual(touch.clipped, [], "touch viewport controls are visible")
    await touchPage.screenshot({ path: `${out}/touch-412.png`, fullPage: true })
  } finally { await touchContext.close() }
  assert.deepEqual(errors, [])
  await writeFile(`${out}/result.json`, JSON.stringify({ passed: true, contrast, animation, reducedDuration, layouts, touch, errors, scope: "Compiled frontend fixture; touch/mobile emulation is not Android or Windows native acceptance." }, null, 2))
  console.log("OpenUI browser checks passed: event-only actions, clipboard rejection/recovery/unavailability, retained and isolated state, stream recovery, fallback source, keyboard widgets, narrow content, touch controls and reduced motion.")
} catch (error) {
  await page.screenshot({ path: `${out}/failure.png`, fullPage: true }).catch(() => {})
  await writeFile(`${out}/result.json`, JSON.stringify({ passed: false, error: String(error), errors }, null, 2))
  throw error
} finally {
  await browser.close()
}

function inspectLayout(targetPage) {
  return targetPage.locator(".openui-surface").evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return {
      width: bounds.width,
      clipped: [...element.querySelectorAll("button, h2, h3, p")].map(node => {
        const rect = node.getBoundingClientRect()
        return { tag: node.tagName, name: (node.getAttribute("aria-label") || node.textContent).slice(0, 60), left: rect.left, right: rect.right, scrollWidth: node.scrollWidth, clientWidth: node.clientWidth }
      }).filter(node => node.left < bounds.left - 1 || node.right > bounds.right + 1 || node.scrollWidth > node.clientWidth + 1),
      flashFaces: [...element.querySelectorAll("button[aria-expanded] > span > span")].map(face => ({ clientHeight: face.clientHeight, scrollHeight: face.scrollHeight, clientWidth: face.clientWidth, scrollWidth: face.scrollWidth })),
    }
  })
}
