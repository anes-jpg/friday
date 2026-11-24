import assert from "node:assert/strict"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { chromium } from "file:///C:/Users/anesx/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs"

const output = fileURLToPath(new URL("./studio/", import.meta.url))
const origin = process.env.AIR_STUDIO_URL || "http://127.0.0.1:1430"
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: "C:/Users/anesx/.cache/hyperframes/chrome/chrome-headless-shell/win64-152.0.7977.30/chrome-headless-shell-win64/chrome-headless-shell.exe" })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
page.setDefaultTimeout(15000)
const errors = [], evidence = { layouts: [], interactions: [] }
page.on("pageerror", error => errors.push(error.message))

async function openStudio(theme = "daylight", width = 1440, height = 1000) {
  await page.setViewportSize({ width, height })
  await page.goto(`${origin}/?theme=${theme}&view=studio`, { waitUntil: "networkidle" })
  await page.getByRole("region", { name: "Film editor", exact: true }).waitFor()
  await page.evaluate(() => document.fonts.ready)
}

async function collectLayout(theme, width) {
  const layout = await page.evaluate(() => {
    const rect = selector => { const element = document.querySelector(selector), box = element.getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, height: box.height, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth } }
    const interactiveOverflow = [...document.querySelectorAll('.studio-view button,.studio-view input,.studio-view textarea,.studio-view select')].filter(element => {
      const box = element.getBoundingClientRect(), style = getComputedStyle(element)
      return style.display !== "none" && box.width > 0 && (box.left < -1 || box.right > innerWidth + 1)
    }).map(element => element.getAttribute("aria-label") || element.textContent)
    return { viewport: innerWidth, body: document.body.scrollWidth, studio: rect(".studio-view"), frame: rect(".studio-preview-frame"), stage: rect(".studio-stage"), inspector: rect(".studio-inspector"), interactiveOverflow }
  })
  evidence.layouts.push({ theme, width, ...layout })
  await page.screenshot({ path: `${output}/${theme}-${width}.png` })
  if (width < 600) {
    await page.locator(".studio-inspector").scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${output}/${theme}-${width}-inspector.png` })
    await page.locator(".studio-timeline").scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${output}/${theme}-${width}-timeline.png` })
  }
  return layout
}

try {
  for (const theme of ["daylight", "nightfall", "bloom"]) {
    for (const [width, height] of [[1440, 1000], [390, 844]]) {
      await openStudio(theme, width, height)
      const layout = await collectLayout(theme, width)
      assert.ok(layout.body <= width, `Page overflow: ${theme} ${width}`)
      assert.deepEqual(layout.interactiveOverflow, [], `Interactive overflow: ${theme} ${width}`)
      assert.ok(layout.frame.width > 150 && layout.frame.height > 100, `Missing frame: ${theme} ${width}`)
      assert.ok(Math.abs(layout.frame.width / layout.frame.height - 16 / 9) < .015, `Distorted landscape: ${JSON.stringify(layout.frame)}`)
    }
  }
  await openStudio()
  const studio = page.locator(".studio-view")
  const clips = studio.locator(".studio-timeline-clip")
  const caption = studio.getByLabel("Main caption", { exact: true })
  await studio.getByLabel("Film title", { exact: true }).fill("A thoughtful summer story")
  await caption.fill("A quiet beginning.\nA wider world.")
  await studio.getByLabel("Small detail", { exact: true }).fill("LOCAL STUDIO CHECK")
  await studio.getByLabel("Placement", { exact: true }).selectOption("center")
  assert.equal(await studio.locator(".studio-scene-caption h2").innerText(), "A quiet beginning.\nA wider world.")
  assert.ok(await studio.locator(".studio-caption-center").count())
  await studio.getByRole("button", { name: "Hide captions", exact: true }).click()
  assert.equal(await studio.locator(".studio-scene-caption").count(), 0)
  await studio.getByRole("button", { name: "Show captions", exact: true }).click()
  await studio.getByRole("tab", { name: "Text", exact: true }).click()
  await studio.getByRole("button", { name: /A moment to pause/ }).click()
  assert.equal(await caption.inputValue(), "Nothing to rush.")
  await studio.getByRole("tab", { name: "Media", exact: true }).click()
  evidence.interactions.push("Title, caption, kicker, placement, caption visibility and text presets")

  for (const [label, ratio] of [["9:16", 9 / 16], ["1:1", 1], ["16:9", 16 / 9]]) {
    await studio.getByRole("button", { name: label, exact: true }).click()
    const box = await studio.locator(".studio-preview-frame").boundingBox()
    assert.ok(box.width > 100 && box.height > 100, `Missing ${label} frame`)
    assert.ok(Math.abs(box.width / box.height - ratio) < .015, `Wrong ${label} ratio: ${JSON.stringify(box)}`)
    await page.screenshot({ path: `${output}/aspect-${label.replace(":", "-")}.png` })
  }
  evidence.interactions.push("Landscape, portrait and square preview dimensions")

  await studio.getByRole("tab", { name: "Scene", exact: true }).click()
  await studio.getByRole("button", { name: "Lengthen selected scene", exact: true }).click()
  assert.equal(await clips.first().getAttribute("data-duration"), "7")
  await studio.getByRole("button", { name: "Shorten selected scene", exact: true }).click()
  await studio.getByRole("button", { name: "Split scene", exact: true }).click()
  assert.equal(await clips.count(), 5)
  assert.equal(await clips.first().getAttribute("data-duration"), "3")
  await studio.getByRole("button", { name: "Later", exact: true }).click()
  assert.equal(await clips.nth(1).getAttribute("aria-pressed"), "true")
  assert.equal(await studio.getByLabel("Scrub story preview").inputValue(), "3")
  await studio.getByRole("button", { name: "Remove scene", exact: true }).click()
  assert.equal(await clips.count(), 4)
  await studio.getByRole("button", { name: "Undo last studio edit", exact: true }).click()
  assert.equal(await clips.count(), 5)
  await studio.locator(".studio-asset").last().click()
  assert.equal(await clips.count(), 6)
  evidence.interactions.push("Duration, split, reorder, remove, undo and adding existing media")

  await studio.getByRole("button", { name: "Return to beginning", exact: true }).click()
  await studio.getByRole("button", { name: "Play story preview", exact: true }).click()
  await page.waitForTimeout(3400)
  await studio.getByRole("button", { name: "Pause story preview", exact: true }).click()
  const paused = Number(await studio.getByLabel("Scrub story preview").inputValue())
  assert.ok(paused >= 3, `Preview did not cross the scene boundary: ${paused}`)
  const sceneDurations = await clips.evaluateAll(elements => elements.map(el => Number(el.dataset.duration)))
  let elapsed = 0
  const pausedIndex = sceneDurations.findIndex(seconds => { elapsed += seconds; return paused < elapsed })
  assert.equal(await clips.nth(pausedIndex).getAttribute("aria-pressed"), "true")
  await page.waitForTimeout(250)
  assert.equal(Number(await studio.getByLabel("Scrub story preview").inputValue()), paused)
  const scrub = studio.getByLabel("Scrub story preview")
  await scrub.focus()
  await scrub.press("End")
  assert.equal(await clips.last().getAttribute("aria-pressed"), "true")
  await scrub.press("ArrowLeft")
  await studio.getByRole("button", { name: "Play story preview", exact: true }).click()
  await studio.getByRole("button", { name: "Play story preview", exact: true }).waitFor()
  assert.equal(await clips.last().getAttribute("aria-pressed"), "true")
  evidence.interactions.push("Playback crosses scene boundary, pauses without a jump, keyboard scrub and completion selection")

  await studio.getByRole("button", { name: "Export", exact: true }).click()
  await studio.getByRole("dialog", { name: "Export your story" }).waitFor()
  await page.keyboard.press("Escape")
  assert.equal(await studio.getByRole("dialog", { name: "Export your story" }).count(), 0)
  assert.equal(await studio.getByRole("button", { name: "Export", exact: true }).evaluate(el => document.activeElement === el), true)
  await studio.getByRole("button", { name: "Export", exact: true }).click()
  const jsonPromise = page.waitForEvent("download")
  await studio.getByRole("button", { name: /Story project Scenes/ }).click()
  const jsonDownload = await jsonPromise
  await jsonDownload.saveAs(`${output}/story.json`)
  const saved = JSON.parse(await readFile(`${output}/story.json`, "utf8"))
  assert.equal(saved.format, "friday-air-story-v1")
  assert.equal(saved.draft.title, "A thoughtful summer story")
  assert.equal(saved.draft.clips.length, 6)
  const expectedCaption = await studio.locator(".studio-scene-caption h2").innerText()
  await studio.getByRole("button", { name: "9:16", exact: true }).click()
  await studio.getByRole("button", { name: "Export", exact: true }).click()
  const svgPromise = page.waitForEvent("download")
  await studio.getByRole("button", { name: /Current frame Editable/ }).click()
  const svgDownload = await svgPromise
  await svgDownload.saveAs(`${output}/frame.svg`)
  const svg = await readFile(`${output}/frame.svg`, "utf8")
  assert.ok(svg.includes('width="900"') && svg.includes('height="1600"'))
  const parsed = await page.evaluate(source => { const doc = new DOMParser().parseFromString(source, "image/svg+xml"); return { errors: doc.querySelectorAll("parsererror").length, text: doc.querySelectorAll("text").length, content: [...doc.querySelectorAll("text")].map(el => el.textContent).join(" ") } }, svg)
  assert.equal(parsed.errors, 0)
  assert.ok(parsed.text > 1)
  assert.ok(parsed.content.includes(expectedCaption.replace(/\s+/g, " ")))
  evidence.interactions.push("Export keyboard dismissal/focus, downloadable project content and valid standalone portrait SVG")

  await studio.locator('input[type="file"]').setInputFiles({ name: "Local moment.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=", "base64") })
  await studio.getByRole("button", { name: /Local moment/ }).waitFor()
  await studio.getByRole("button", { name: /Local moment/ }).click()
  assert.equal(await clips.count(), 7)
  assert.ok((await studio.locator(".studio-preview-frame image").getAttribute("href")).startsWith("data:image/png;base64,"))
  await studio.getByRole("tab", { name: "Audio", exact: true }).click()
  await studio.getByRole("button", { name: "Remove mood track", exact: true }).first().click()
  assert.ok(await studio.locator(".studio-audio-track.is-muted").count())
  evidence.interactions.push("Local image upload/add and explicit visual mood toggle")

  await page.emulateMedia({ reducedMotion: "reduce" })
  const motion = await studio.getByRole("button", { name: "Export", exact: true }).evaluate(el => getComputedStyle(el).transitionDuration)
  assert.equal(motion, "0s")
  evidence.interactions.push("Reduced-motion transition collapse")
  assert.deepEqual(errors, [])
  evidence.pageErrors = errors
  evidence.status = "passed"
  console.log(JSON.stringify(evidence, null, 2))
} catch (error) {
  evidence.status = "failed"
  evidence.error = error.stack
  evidence.pageErrors = errors
  await page.screenshot({ path: `${output}/failure.png` })
  console.error(error)
  process.exitCode = 1
} finally {
  await writeFile(`${output}/evidence.json`, JSON.stringify(evidence, null, 2))
  await browser.close()
}
