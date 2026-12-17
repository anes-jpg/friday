import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { isDeepStrictEqual } from "node:util"

const modules = process.argv[2] || "C:/Users/anesx/node_modules"
const require = createRequire(path.resolve(modules, "canvas-visibility-verifier-loader.js"))
const { chromium } = require("playwright")
const { unzipSync, strFromU8 } = createRequire(path.resolve("package.json"))("fflate")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1481"
const out = path.resolve(process.argv[5] || "D:/friday-brand-canvas-visibility-2026-12-14")
await mkdir(out, { recursive: true })

const checks = [], errors = [], externalRequests = [], screenshots = [], downloads = [], extractedReports = [], observations = []
const check = (name, value) => { assert.ok(value, name); checks.push(name) }
const hash = source => createHash("sha256").update(source).digest("hex")
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true })
const page = await context.newPage()
page.setDefaultTimeout(30000)
page.on("pageerror", error => errors.push(error.message))
page.on("request", request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(origin)) externalRequests.push(request.url()) })
const main = () => page.locator(".identity-generator-artwork > .identity-canvas-editor")
const face = () => page.locator(".identity-face-editor .identity-canvas-editor")
const quality = () => page.locator(".identity-preflight")
const visibilityRow = () => quality().locator(".identity-preflight-list > li").filter({ hasText: "Edited content visibility" })
const currentSvg = editor => editor.locator(".identity-canvas > img").evaluate(image => decodeURIComponent(image.src.split(",")[1]))
const canvasId = editor => editor.locator(".identity-canvas").getAttribute("data-canvas-id")
const recipe = () => page.evaluate(() => JSON.parse(localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`))?.draft.identityRecipe)
const patchFor = async (canvas, id) => (await recipe()).canvasEdits?.[canvas]?.[id]
const options = editor => editor.getByLabel("Canvas element", { exact: true }).locator("option").evaluateAll(elements => elements.map(element => ({ id: element.value, label: element.textContent })))
const select = async (editor, id) => { await editor.getByLabel("Canvas element", { exact: true }).selectOption(id) }
const bounds = (editor, id) => editor.locator(`[data-element-id="${id}"]`).evaluate(element => Object.fromEntries(["x", "y", "width", "height"].map(name => [name, Number(element.getAttribute(name))])))
const dimensions = editor => editor.locator(".identity-canvas-overlay").evaluate(element => ({ width: element.viewBox.baseVal.width, height: element.viewBox.baseVal.height }))
const idle = async () => {
  await page.locator(".brand-studio[aria-busy=false]").waitFor()
  await page.locator(".identity-generator[aria-busy=false]").waitFor()
  await page.waitForFunction(() => {
    const image = document.querySelector(".identity-generator-artwork .identity-canvas > img")
    return image?.complete && image.naturalWidth > 0
  })
}
const studio = async () => {
  if (!await page.locator(".brand-studio").count()) {
    const tab = page.getByRole("tab", { name: "Studio", exact: true })
    if (await tab.count()) await tab.click()
    else await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  }
  if (!await page.locator(".identity-generator").count()) await page.locator(".brand-studio-rail").getByRole("button", { name: "Identity", exact: true }).click()
  await idle()
}
const number = async (editor, label, value) => {
  const input = editor.getByLabel(`Element ${label}`, { exact: true })
  await input.fill(String(value)); await input.press("Enter"); await idle()
}
const reset = async editor => { await editor.getByRole("button", { name: "Reset selected element", exact: true }).click(); await idle() }
const expectStatus = async status => { await visibilityRow().locator(`:scope[data-status="${status}"]`).waitFor() }
const screenshot = async (target, name) => {
  const file = path.join(out, `${name}.png`)
  await target.screenshot({ path: file }); screenshots.push(file)
}
const saveDownload = async (button, name) => {
  const pending = page.waitForEvent("download")
  await button.click()
  const download = await pending, file = path.join(out, name || download.suggestedFilename())
  await download.saveAs(file); downloads.push(file); await idle(); return file
}
const group = (source, id) => page.evaluate(({ source, id }) => {
  const parsed = new DOMParser().parseFromString(source, "image/svg+xml")
  const element = parsed.querySelector(`[data-identity-element="${id}"]`)
  return { parseError: Boolean(parsed.querySelector("parsererror")), transform: element?.getAttribute("transform"), display: element?.getAttribute("display"), svg: element?.outerHTML, text: element?.textContent }
}, { source, id })
const rasterComparison = async (file, source) => {
  const bytes = Array.from(await readFile(file))
  return page.evaluate(async ({ bytes, source }) => {
    const actual = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/png" }))
    const url = URL.createObjectURL(new Blob([source], { type: "image/svg+xml;charset=utf-8" }))
    const expected = new Image(), actualCanvas = document.createElement("canvas"), expectedCanvas = document.createElement("canvas")
    try {
      expected.src = url; await expected.decode()
      actualCanvas.width = expectedCanvas.width = actual.width; actualCanvas.height = expectedCanvas.height = actual.height
      const left = actualCanvas.getContext("2d"), right = expectedCanvas.getContext("2d")
      left.drawImage(actual, 0, 0); right.drawImage(expected, 0, 0, actual.width, actual.height)
      const a = left.getImageData(0, 0, actual.width, actual.height).data, b = right.getImageData(0, 0, actual.width, actual.height).data
      let differentPixels = 0
      for (let index = 0; index < a.length; index += 4) if (a[index] !== b[index] || a[index + 1] !== b[index + 1] || a[index + 2] !== b[index + 2] || a[index + 3] !== b[index + 3]) differentPixels++
      return { width: actual.width, height: actual.height, expectedWidth: expected.naturalWidth, expectedHeight: expected.naturalHeight, differentPixels }
    } finally { actual.close(); URL.revokeObjectURL(url); actualCanvas.width = expectedCanvas.width = 0; actualCanvas.height = expectedCanvas.height = 0 }
  }, { bytes, source })
}

let failure
try {
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html?binaryAssets=1", { waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  const identityName = "Canvas & Orbit <HQ>"
  await page.getByLabel("Brand / business name", { exact: true }).fill(identityName)
  await studio()
  await page.getByLabel("Reference template", { exact: true }).selectOption(""); await idle()
  await page.getByLabel("Identity name", { exact: true }).fill(identityName); await idle()
  await quality().locator(":scope > summary").click()
  await expectStatus("pass")
  check("The live quality review includes a passing canvas-visibility check before edits", await visibilityRow().count() === 1)

  const firstCanvas = await canvasId(main()), originalSvg = await currentSvg(main()), originalRecipe = await recipe(), layers = await options(main())
  const text = layers.find(item => item.id.startsWith("text-") && item.label === identityName) || layers.find(item => item.id.startsWith("text-"))
  check("The actual generated page exposes a selectable text layer", Boolean(text))
  await select(main(), text.id)
  const base = await bounds(main(), text.id), size = await dimensions(main())
  await number(main(), "X", 10000)
  await expectStatus("warn")
  const moved = await bounds(main(), text.id), editedSvg = await currentSvg(main()), editedRecipe = await recipe(), editedGroup = await group(editedSvg, text.id)
  const measurements = visibilityRow().getByText("Measurements and method", { exact: true })
  const concise = await visibilityRow().innerText()
  check("Review identifies the layer and recovery without exposing technical IDs", concise.includes(text.label) && concise.includes("Bring onto page") && !concise.includes(text.id))
  await measurements.press("Enter")
  check("Moving visible text entirely off-page produces a labelled live warning with reset guidance", moved.x >= size.width && (await visibilityRow().innerText()).includes("entirely outside") && (await visibilityRow().innerText()).includes(firstCanvas) && (await visibilityRow().innerText()).includes(text.id) && (await visibilityRow().innerText()).includes(text.label) && (await visibilityRow().innerText()).includes("Reset selected element"))
  await measurements.press("Space")
  check("The keyboard closes the measurements without hiding the recovery action", !(await visibilityRow().innerText()).includes(text.id) && await visibilityRow().getByRole("button", { name: "Show element" }).isVisible())
  check("The warning retains the source transform and original text", (await patchFor(firstCanvas, text.id)).dx === 10000 && editedGroup.transform.includes("translate(10000 0)") && editedGroup.text.includes(identityName) && !editedGroup.parseError)
  check("The warning leaves SVG and PNG export actions available", await page.getByRole("button", { name: "Page SVG", exact: true }).isEnabled() && await page.getByRole("button", { name: "Page PNG", exact: true }).isEnabled() && await page.getByRole("button", { name: "Export editable kit", exact: true }).isEnabled())

  const locate = visibilityRow().getByRole("button", { name: "Show element", exact: true })
  check("An off-page element has a keyboard-accessible shortcut", await locate.count() === 1)
  await page.locator(".identity-scene-list button").nth(1).click()
  await idle()
  await page.evaluate(() => {
    document.addEventListener("focusin", function captureLayer(event) {
      if (!event.target.matches('.identity-generator-artwork select[aria-label="Canvas element"]')) return
      window.layerOnFocus = event.target.value
      document.removeEventListener("focusin", captureLayer)
    })
  })
  await locate.press("Space")
  await idle()
  check("Focus announces the intended layer on arrival", await page.evaluate(() => window.layerOnFocus) === text.id)
  check("Show element recovers an off-page layer without moving it", await canvasId(main()) === firstCanvas && await main().getByLabel("Canvas element", { exact: true }).inputValue() === text.id && await currentSvg(main()) === editedSvg && isDeepStrictEqual(await recipe(), editedRecipe))
  const bringBack = editor => editor.getByRole("button", { name: "Bring onto page", exact: true })
  check("A fully displaced layer has no misleading corner handle", !await main().locator(".identity-canvas-resize").count())
  await bringBack(main()).press("Enter"); await idle(); await expectStatus("pass")
  check("Keyboard recovery restores the page and focus without leaving a redundant action", await currentSvg(main()) === originalSvg && !await bringBack(main()).count() && await main().getByLabel("Canvas element", { exact: true }).evaluate(control => document.activeElement === control))
  await page.getByRole("button", { name: "Undo brand edit", exact: true }).click(); await idle(); await expectStatus("warn")
  check("One undo restores the entire off-page edit and warning", isDeepStrictEqual(await recipe(), editedRecipe) && await currentSvg(main()) === editedSvg && await bringBack(main()).isVisible())
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1040 }); await idle()
    for (const theme of ["dark", "light"]) {
      if ((await page.locator("html").getAttribute("class") || "").split(/\s+/).includes("light") !== (theme === "light")) await page.getByRole("button", { name: "Fixture theme", exact: true }).click()
      const layout = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }))
      const warning = await visibilityRow().evaluate(element => ({ rootLight: document.documentElement.classList.contains("light"), width: element.getBoundingClientRect().width, scrollWidth: element.scrollWidth, color: getComputedStyle(element).color, muted: getComputedStyle(element).getPropertyValue("--ink-muted").trim(), plate: getComputedStyle(element).getPropertyValue("--content-plate").trim() }))
      observations.push({ layout, rootThemeSetting: theme, warning })
      check(`${width}px under the ${theme} setting has no document overflow and retains the warning`, warning.rootLight === (theme === "light") && layout.scrollWidth <= layout.width + 1 && await visibilityRow().isVisible())
      await screenshot(visibilityRow(), `warning-${width}-${theme}`)
      if (theme === "dark") await screenshot(main(), `editor-${width}-${theme}`)
    }
  }
  await page.setViewportSize({ width: 1440, height: 1040 })
  if ((await page.locator("html").getAttribute("class") || "").split(/\s+/).includes("light")) await page.getByRole("button", { name: "Fixture theme", exact: true }).click()
  await idle()
  check("Reviewing the warning at both root theme settings and sizes does not mutate canvas data", await currentSvg(main()) === editedSvg && isDeepStrictEqual(await recipe(), editedRecipe))

  const svgFile = await saveDownload(page.getByRole("button", { name: "Page SVG", exact: true }), "off-page.svg")
  check("The actual SVG download preserves the exact off-page artwork", await readFile(svgFile, "utf8") === editedSvg)
  const pngFile = await saveDownload(page.getByRole("button", { name: "Page PNG", exact: true }), "off-page.png")
  const png = await rasterComparison(pngFile, editedSvg); observations.push({ png })
  check("The actual PNG renders the unchanged edited SVG pixel for pixel", png.differentPixels === 0 && png.width === size.width && png.height === size.height)
  const zipFile = await saveDownload(page.getByRole("button", { name: "Export editable kit", exact: true }), "off-page-kit.zip")
  const files = unzipSync(new Uint8Array(await readFile(zipFile)))
  const report = JSON.parse(strFromU8(files["preflight.json"])), manifest = JSON.parse(strFromU8(files["manifest.json"])), archivedRecipe = JSON.parse(strFromU8(files["recipe.json"]))
  const review = report.checks.find(item => item.id === "canvas-visibility"), html = strFromU8(files["preflight.html"])
  check("The actual ZIP includes the same warning with page, element and bounds details", review?.status === "warn" && review.title === "Edited content visibility" && review.details.some(detail => detail.includes(firstCanvas) && detail.includes(text.id) && detail.includes(text.label) && detail.includes(String(moved.x))))
  check("The exported finding retains its exact navigation target and readable label", review.targets?.length === 1 && review.targets[0].canvasId === firstCanvas && review.targets[0].elementId === text.id && review.targets[0].label.includes(text.label))
  check("The exported warning safely escapes user text in standalone HTML", html.includes("canvas-visibility") && html.includes("Canvas &amp; Orbit &lt;HQ&gt;") && !html.includes("Canvas & Orbit <HQ>"))
  check("Manifest preflight paths, status and counts match the archived report", manifest.preflight.json === "preflight.json" && manifest.preflight.html === "preflight.html" && manifest.preflight.status === report.status && isDeepStrictEqual(manifest.preflight.counts, report.counts))
  check("ZIP export leaves the complete canvas recipe and source SVG unchanged", isDeepStrictEqual(archivedRecipe, editedRecipe) && strFromU8(files[`scenes/${firstCanvas}.svg`]) === editedSvg && await currentSvg(main()) === editedSvg && isDeepStrictEqual(await recipe(), editedRecipe))
  const standaloneReport = path.join(out, "exported-preflight.html")
  await writeFile(standaloneReport, html); extractedReports.push(standaloneReport)
  const reportPage = await context.newPage()
  await reportPage.goto(pathToFileURL(standaloneReport).href)
  const reportRow = reportPage.locator("tr").filter({ hasText: "canvas-visibility" })
  check("The standalone exported report renders the warning and literal identity name", await reportRow.count() === 1 && (await reportRow.innerText()).includes("warn") && (await reportPage.locator("h1").innerText()) === identityName)
  await screenshot(reportRow, "exported-warning-row")
  await reportPage.close()
  observations.push({ page: firstCanvas, text, base, size, moved, originalSvgSha256: hash(originalSvg), editedSvgSha256: hash(editedSvg), archivedSvgSha256: hash(strFromU8(files[`scenes/${firstCanvas}.svg`])), visibility: review, manifestPreflight: manifest.preflight })
  console.log("Checked live warning, responsive themes, actual SVG/PNG/ZIP exports and offline report.")

  await reset(main()); await expectStatus("pass")
  check("Existing selected-element reset clears the warning and restores the original SVG", !await patchFor(firstCanvas, text.id) && await currentSvg(main()) === originalSvg && isDeepStrictEqual(await recipe(), originalRecipe))
  await number(main(), "X", -100); await expectStatus("pass")
  const partial = await bounds(main(), text.id)
  check("A deliberate crop has no recovery action", !await bringBack(main()).count())
  check("An intentional partial crop remains passing and its source edit is retained", partial.x < 0 && partial.x + partial.width > 0 && (await patchFor(firstCanvas, text.id)).dx === -100)
  await number(main(), "X", 10000); await expectStatus("warn")
  await main().getByRole("button", { name: "Hide selected element", exact: true }).click(); await idle(); await expectStatus("pass")
  check("Hidden off-page text is excluded without discarding its transform", (await patchFor(firstCanvas, text.id)).hidden === true && (await patchFor(firstCanvas, text.id)).dx === 10000 && (await group(await currentSvg(main()), text.id)).display === "none")
  await main().getByRole("button", { name: "Show selected element", exact: true }).click(); await idle(); await expectStatus("warn")
  check("Showing the same off-page text restores its warning", (await patchFor(firstCanvas, text.id)).dx === 10000 && !(await patchFor(firstCanvas, text.id)).hidden)
  await main().getByRole("button", { name: "Reset page edits", exact: true }).click(); await idle(); await expectStatus("pass")
  check("Existing page reset also clears the warning and restores all page artwork", await currentSvg(main()) === originalSvg && !((await recipe()).canvasEdits?.[firstCanvas]))

  await page.locator(".identity-photographic-gallery[aria-busy=false]").waitFor()
  const faceCanvas = await canvasId(face()), faceOriginal = await currentSvg(face()), faceText = (await options(face())).find(item => item.id.startsWith("text-"))
  check("The real mockup exposes editable print-face text", Boolean(faceText))
  await select(face(), faceText.id); await number(face(), "Y", 10000); await expectStatus("warn")
  await measurements.click()
  const faceDetail = await visibilityRow().innerText()
  await measurements.click()
  check("Moving print-face text off its own page is included in live review", faceDetail.includes(faceCanvas) && faceDetail.includes(faceText.id) && (await patchFor(faceCanvas, faceText.id)).dy === 10000)
  await number(face(), "X", 34); await number(face(), "scale", 125)
  await face().getByRole("button", { name: "Edit selected text", exact: true }).click()
  const draft = face().getByLabel("Edit canvas text", { exact: true })
  await draft.fill("Printed on site")
  check("An unfinished edit locks position recovery", await bringBack(face()).isDisabled())
  await draft.press("Control+Enter"); await idle()
  const movedFace = await recipe()
  await bringBack(face()).click(); await idle(); await expectStatus("pass")
  const correction = await patchFor(faceCanvas, faceText.id)
  check("Recovering the sign preserves copy, scale and the in-bounds position", correction.dx === 34 && correction.dy === undefined && correction.scale === 1.25 && correction.text === "Printed on site" && await currentSvg(main()) === originalSvg)
  await page.getByRole("button", { name: "Undo brand edit", exact: true }).click(); await idle(); await expectStatus("warn")
  check("Undo restores all sign edits", isDeepStrictEqual(await recipe(), movedFace))
  await reset(face()); await expectStatus("pass")
  check("Print-face reset removes only its edit and restores its artwork", !await patchFor(faceCanvas, faceText.id) && await currentSvg(face()) === faceOriginal && await currentSvg(main()) === originalSvg)
  await page.locator(".identity-logo-list button").first().click(); await idle()
  const logoCanvas = await canvasId(main()), logoLayer = (await options(main())).find(item => item.id.startsWith("text-"))
  check("The full signature has a text layer", Boolean(logoLayer))
  await select(main(), logoLayer.id); await number(main(), "Y", 10000); await expectStatus("warn")
  await page.locator(".identity-scene-list button").first().click(); await idle()
  await select(main(), text.id); await number(main(), "X", 10000)
  check("Both warnings remain individually addressable", await locate.count() === 2)
  const multiRecipe = await recipe()
  await visibilityRow().locator(".identity-review-targets li").nth(1).getByRole("button", { name: "Show element" }).click(); await idle()
  check("The logo shortcut selects its own layer with two warnings", await canvasId(main()) === logoCanvas && await main().getByLabel("Canvas element", { exact: true }).inputValue() === logoLayer.id && isDeepStrictEqual(await recipe(), multiRecipe))
  await bringBack(main()).click(); await idle(); await expectStatus("warn")
  check("Recovering the logo keeps the remaining shortcut", await locate.count() === 1)
  await locate.click(); await idle()
  check("The remaining shortcut returns to the board layer", await canvasId(main()) === firstCanvas && await main().getByLabel("Canvas element", { exact: true }).inputValue() === text.id)
  await reset(main()); await expectStatus("pass")
  check("Resolving both removes shortcuts and restores the saved recipe", !await locate.count() && isDeepStrictEqual(await recipe(), originalRecipe))
  await screenshot(visibilityRow(), "reset-passing-review")
  check("No app-page exceptions", errors.length === 0)
  check("No app-page external network requests", externalRequests.length === 0)
} catch (error) {
  failure = error.stack || String(error)
  await page.screenshot({ path: path.join(out, "failure.png"), fullPage: true }).catch(() => {})
} finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", checks: checks.length, names: checks, errors, externalRequests, observations, screenshots, downloads, extractedReports, failure, limits: ["Isolated Chromium fixture mocks native persistence and clipboard; this does not certify the installed Windows release.", "Exception and network listeners cover the app page only, not the standalone report page.", "The fixture toggles the real root light class. Existing Brand Studio scoped tokens retain a dark palette under both root theme settings; identical row screenshots do not certify a separate light studio design.", "The exported report can include unrelated pre-existing recipe or palette failures; canvas-visibility is independently asserted as a warning.", "This verifies geometric visibility of explicitly edited content, not actual opaque pixels, language shaping or final print quality.", "Hidden content and partial crops are exercised in the real editor; unit tests cover all page edges, eligible kinds and inactive-template exclusions."] }, null, 2))
  await browser.close()
}
if (failure) { console.error(failure); process.exitCode = 1 }
else console.log(`Passed ${checks.length} canvas visibility browser checks; ${screenshots.length} screenshots; ${downloads.length} actual downloads; ${extractedReports.length} extracted reports.`)
