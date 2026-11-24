import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const out = "scratch/workbench-qa/openui-actions"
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
  assert.deepEqual(errors, [])
  await writeFile(`${out}/result.json`, JSON.stringify({ passed: true, contrast, animation, reducedDuration, errors }, null, 2))
  console.log("OpenUI browser checks passed: event-only copy, current state, failure feedback, keyboard widgets, button contrast, completed timers, neutral idle surfaces and reduced motion.")
} finally {
  await browser.close()
}
