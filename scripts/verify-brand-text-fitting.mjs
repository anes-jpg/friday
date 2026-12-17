import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { isDeepStrictEqual } from "node:util"

const modules = process.argv[2] || "C:/Users/anesx/node_modules"
const require = createRequire(path.resolve(modules, "text-fitting-verifier-loader.js"))
const { chromium } = require("playwright")
const { unzipSync, strFromU8 } = createRequire(path.resolve("package.json"))("fflate")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1482"
const out = path.resolve(process.argv[5] || "D:/friday-brand-text-fitting-2026-12-14")
await mkdir(out, { recursive: true })

const checks = [], errors = [], consoleErrors = [], externalRequests = [], screenshots = [], downloads = [], extractedReports = [], observations = [], observedPages = []
const check = (name, value) => { assert.ok(value, name); checks.push(name) }
const hash = source => createHash("sha256").update(source).digest("hex")
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true })
context.on("request", request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(origin)) externalRequests.push(request.url()) })
context.on("page", observed => {
  observedPages.push(observed)
  observed.on("pageerror", error => errors.push({ page: observed.url(), message: error.message }))
  observed.on("console", message => { if (message.type() === "error") consoleErrors.push({ page: observed.url(), message: message.text() }) })
})
const page = await context.newPage()
page.setDefaultTimeout(30000)
const main = () => page.locator(".identity-generator-artwork > .identity-canvas-editor")
const face = () => page.locator(".identity-face-editor .identity-canvas-editor")
const properties = editor => editor.getByLabel("Selected element properties", { exact: true })
const quality = () => page.locator(".identity-preflight")
const fittingRow = () => quality().locator(".identity-preflight-list > li").filter({ hasText: "Text fitting" })
const currentSvg = editor => editor.locator(".identity-canvas > img").evaluate(image => decodeURIComponent(image.src.split(",")[1]))
const canvasId = editor => editor.locator(".identity-canvas").getAttribute("data-canvas-id")
const recipe = () => page.evaluate(() => JSON.parse(localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`))?.draft.identityRecipe)
const patchFor = async (canvas, id) => (await recipe()).canvasEdits?.[canvas]?.[id]
const options = editor => editor.getByLabel("Canvas element", { exact: true }).locator("option").evaluateAll(elements => elements.map(element => ({ id: element.value, label: element.textContent })))
const select = async (editor, id) => { await editor.getByLabel("Canvas element", { exact: true }).selectOption(id) }
const idle = async () => {
  await page.locator(".brand-studio[aria-busy=false]").waitFor()
  await page.locator(".identity-generator[aria-busy=false]").waitFor()
  await page.waitForFunction(() => { const image = document.querySelector(".identity-generator-artwork .identity-canvas > img"); return image?.complete && image.naturalWidth > 0 })
}
const studio = async () => {
  if (!await page.locator(".brand-studio").count()) await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  if (!await page.locator(".identity-generator").count()) await page.locator(".brand-studio-rail").getByRole("button", { name: "Identity", exact: true }).click()
  await idle()
}
const number = async (editor, label, value) => { const input = editor.getByLabel(`Element ${label}`, { exact: true }); await input.fill(String(value)); await input.press("Enter"); await idle() }
const editText = async (editor, value) => {
  await editor.getByRole("button", { name: "Edit selected text", exact: true }).click()
  await editor.getByLabel("Edit canvas text", { exact: true }).fill(value)
  await editor.getByRole("button", { name: "Apply text", exact: true }).click(); await idle()
}
const reset = async editor => { await editor.getByRole("button", { name: "Reset selected element", exact: true }).click(); await idle() }
const expectStatus = async status => { await fittingRow().locator(`:scope[data-status="${status}"]`).waitFor() }
const screenshot = async (target, name) => { const file = path.join(out, `${name}.png`); await target.screenshot({ path: file }); screenshots.push(file) }
const saveDownload = async (button, name) => {
  const pending = page.waitForEvent("download"); await button.click()
  const download = await pending, file = path.join(out, name || download.suggestedFilename())
  await download.saveAs(file); downloads.push(file); await idle(); return file
}
const textGroup = (source, id) => page.evaluate(({ source, id }) => {
  const parsed = new DOMParser().parseFromString(source, "image/svg+xml"), group = parsed.querySelector(`[data-identity-element="${id}"]`), text = group?.querySelector("text")
  return { parseError: Boolean(parsed.querySelector("parsererror")), transform: group?.getAttribute("transform"), display: group?.getAttribute("display"), svg: group?.outerHTML, text: group?.textContent, fontSize: Number(text?.getAttribute("font-size")), lineCount: text?.querySelectorAll("tspan").length, scripts: parsed.querySelectorAll("script").length }
}, { source, id })
const rasterComparison = async (file, source) => {
  const bytes = Array.from(await readFile(file))
  return page.evaluate(async ({ bytes, source }) => {
    const actual = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/png" })), expected = new Image()
    const url = URL.createObjectURL(new Blob([source], { type: "image/svg+xml;charset=utf-8" })), aCanvas = document.createElement("canvas"), bCanvas = document.createElement("canvas")
    try {
      expected.src = url; await expected.decode()
      aCanvas.width = bCanvas.width = actual.width; aCanvas.height = bCanvas.height = actual.height
      const left = aCanvas.getContext("2d"), right = bCanvas.getContext("2d")
      left.drawImage(actual, 0, 0); right.drawImage(expected, 0, 0, actual.width, actual.height)
      const a = left.getImageData(0, 0, actual.width, actual.height).data, b = right.getImageData(0, 0, actual.width, actual.height).data
      let differentPixels = 0
      for (let index = 0; index < a.length; index += 4) if (a[index] !== b[index] || a[index + 1] !== b[index + 1] || a[index + 2] !== b[index + 2] || a[index + 3] !== b[index + 3]) differentPixels++
      return { width: actual.width, height: actual.height, expectedWidth: expected.naturalWidth, expectedHeight: expected.naturalHeight, differentPixels }
    } finally { actual.close(); URL.revokeObjectURL(url); aCanvas.width = bCanvas.width = 0; aCanvas.height = bCanvas.height = 0 }
  }, { bytes, source })
}

let failure
try {
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html?binaryAssets=1", { waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  const identityName = "Text & Orbit <HQ>"
  await page.getByLabel("Brand / business name", { exact: true }).fill(identityName)
  await studio()
  await page.getByLabel("Reference template", { exact: true }).selectOption(""); await idle()
  await page.getByLabel("Identity name", { exact: true }).fill(identityName); await idle()
  await quality().locator(":scope > summary").click(); await expectStatus("pass")
  const firstCanvas = await canvasId(main()), originalSvg = await currentSvg(main()), originalRecipe = await recipe()
  const label = (await options(main())).find(item => item.label === "01 / Ink")
  check("The default board exposes the original Ink label and a passing fitting check", firstCanvas === "01-identity-board" && label?.id === "text-138e4my-1")
  await select(main(), label.id)
  const originalGroup = await textGroup(originalSvg, label.id)
  check("Selected properties distinguish fitted and template text size at baseline", originalGroup.fontSize === 13 && (await properties(main()).innerText()).includes("Fitted size 13 · Template 13 · Scale 100%"))

  const longCopy = "W".repeat(2000)
  await editText(main(), longCopy); await expectStatus("warn")
  const measurements = fittingRow().getByText("Measurements and method", { exact: true })
  const concise = await fittingRow().innerText()
  check("Review identifies the layer and recovery without exposing technical IDs", concise.includes(label.label) && concise.includes("Text shrank from 13 to 0.61") && !concise.includes(label.id))
  await measurements.press("Enter")
  const tinySvg = await currentSvg(main()), tinyRecipe = await recipe(), tiny = await textGroup(tinySvg, label.id), warning = await fittingRow().innerText(), tinyProperties = await properties(main()).innerText()
  check("Editing 2000 wide letters reproduces the actual 0.61px SVG size with all source text retained", tiny.fontSize === .61 && tiny.text === longCopy && !tiny.parseError && tiny.scripts === 0 && (await patchFor(firstCanvas, label.id)).text === longCopy)
  check("The properties show the actual fitted size beside the template and scale in canvas units", tinyProperties.includes("Fitted size 0.61 · Template 13 · Scale 100%") && tinyProperties.includes("Text size after scale 0.61 canvas units."))
  check("Live fitting warning identifies the exact page and element with measured size", warning.includes(firstCanvas) && warning.includes(label.id) && warning.includes("0.61") && warning.includes("13"))
  await measurements.press("Space")
  check("The keyboard closes the measurements without hiding the recovery action", !(await fittingRow().innerText()).includes(label.id) && await fittingRow().getByRole("button", { name: "Show element" }).isVisible())
  check("Opening the review does not rewrite fitted source or recipe", await currentSvg(main()) === tinySvg && isDeepStrictEqual(await recipe(), tinyRecipe))
  check("A fitting warning leaves SVG PNG and kit export available", await page.getByRole("button", { name: "Page SVG", exact: true }).isEnabled() && await page.getByRole("button", { name: "Page PNG", exact: true }).isEnabled() && await page.getByRole("button", { name: "Export editable kit", exact: true }).isEnabled())
  observations.push({ page: firstCanvas, element: label, tiny: { fontSize: tiny.fontSize, lineCount: tiny.lineCount, properties: tinyProperties, warning }, tinySvgSha256: hash(tinySvg) })

  const locate = fittingRow().getByRole("button", { name: "Show element", exact: true })
  check("Each fitting finding offers direct navigation", await locate.count() === 1)
  check("Actionable checks come first and name each layer for screen readers", await locate.evaluate(button => {
    const detail = document.getElementById(button.getAttribute("aria-describedby"))
    return button.closest("[data-check]").matches(":first-child") && detail?.textContent.includes("01 / Ink")
  }))
  await page.locator(".identity-logo-list button").first().click()
  await idle()
  check("Switched away from the flagged page", await canvasId(main()) !== firstCanvas)
  await locate.press("Enter")
  await idle()
  const layer = main().getByLabel("Canvas element", { exact: true })
  check("Enter selects and focuses the exact layer on its page", await canvasId(main()) === firstCanvas && await layer.inputValue() === label.id && await layer.evaluate(control => document.activeElement === control))
  check("Showing an element preserves its complete recipe and SVG", isDeepStrictEqual(await recipe(), tinyRecipe) && await currentSvg(main()) === tinySvg)
  await layer.selectOption("")
  await locate.click()
  check("A repeated request reselects the same element", await layer.inputValue() === label.id)
  await main().getByRole("button", { name: "Edit selected text", exact: true }).click()
  const unsaved = main().getByLabel("Edit canvas text", { exact: true })
  await unsaved.fill("Unapplied changes")
  await locate.click()
  check("Review navigation keeps an unfinished inline edit and returns focus", await unsaved.inputValue() === "Unapplied changes" && await unsaved.evaluate(control => document.activeElement === control) && isDeepStrictEqual(await recipe(), tinyRecipe))
  await unsaved.press("Escape")
  await page.getByRole("button", { name: "Undo brand edit", exact: true }).click(); await idle()
  check("One undo goes straight back to the original text", isDeepStrictEqual(await recipe(), originalRecipe))
  await page.getByRole("button", { name: "Redo brand edit", exact: true }).click(); await idle()
  check("One redo restores the exact text edit", isDeepStrictEqual(await recipe(), tinyRecipe))
  await locate.click()
  await number(main(), "scale", 200); await expectStatus("warn")
  const scaled = await textGroup(await currentSvg(main()), label.id), scaledProperties = await properties(main()).innerText()
  check("Outer scale doubles the displayed effective text size while preserving renderer font size", scaled.fontSize === .61 && scaled.transform.includes("scale(2)") && (await patchFor(firstCanvas, label.id)).scale === 2 && scaledProperties.includes("Fitted size 0.61 · Template 13 · Scale 200%") && scaledProperties.includes("Text size after scale 1.22 canvas units."))
  observations.push({ scaledProperties, fittedSize: scaled.fontSize, transform: scaled.transform })
  await number(main(), "scale", 100); await expectStatus("warn")
  check("Restoring 100 percent scale preserves the exact fitted text source", await currentSvg(main()) === tinySvg && isDeepStrictEqual(await recipe(), tinyRecipe))

  const escapedCopy = "<HQ> & " + "W".repeat(1993)
  await editText(main(), escapedCopy); await expectStatus("warn")
  const exportedSvg = await currentSvg(main()), exportedRecipe = await recipe(), exportedGroup = await textGroup(exportedSvg, label.id)
  check("The warning handles editable markup-like text as literal source", exportedGroup.svg.includes("&lt;HQ&gt;") && exportedGroup.svg.includes("&amp;") && exportedGroup.scripts === 0 && (await patchFor(firstCanvas, label.id)).text === escapedCopy)
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1040 }); await idle()
    for (const theme of ["dark", "light"]) {
      if ((await page.locator("html").getAttribute("class") || "").split(/\s+/).includes("light") !== (theme === "light")) await page.getByRole("button", { name: "Fixture theme", exact: true }).click()
      const layout = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, rootLight: document.documentElement.classList.contains("light") }))
      const row = await fittingRow().evaluate(element => ({ width: element.getBoundingClientRect().width, scrollWidth: element.scrollWidth, color: getComputedStyle(element).color, plate: getComputedStyle(element).getPropertyValue("--content-plate").trim(), muted: getComputedStyle(element).getPropertyValue("--ink-muted").trim() }))
      observations.push({ rootThemeSetting: theme, layout, warning: row })
      check(`${width}px root ${theme} setting retains properties and warning without document overflow`, layout.rootLight === (theme === "light") && layout.scrollWidth <= layout.width + 1 && row.scrollWidth <= row.width + 1 && await properties(main()).isVisible() && await fittingRow().isVisible())
      await screenshot(fittingRow(), `warning-${width}-${theme}`)
      if (theme === "dark") {
        await screenshot(properties(main()), `properties-${width}-${theme}`)
        await screenshot(main(), `editor-${width}-${theme}`)
      }
    }
  }
  await page.setViewportSize({ width: 1440, height: 1040 })
  if ((await page.locator("html").getAttribute("class") || "").split(/\s+/).includes("light")) await page.getByRole("button", { name: "Fixture theme", exact: true }).click()
  await idle()
  check("Viewport and root theme changes preserve the text edit exactly", await currentSvg(main()) === exportedSvg && isDeepStrictEqual(await recipe(), exportedRecipe))

  const svgFile = await saveDownload(page.getByRole("button", { name: "Page SVG", exact: true }), "fitted-label.svg")
  check("Actual SVG download equals the live fitted artwork exactly", await readFile(svgFile, "utf8") === exportedSvg)
  const pngFile = await saveDownload(page.getByRole("button", { name: "Page PNG", exact: true }), "fitted-label.png")
  const png = await rasterComparison(pngFile, exportedSvg); observations.push({ png })
  check("Actual PNG renders the unchanged fitted SVG pixel for pixel", png.differentPixels === 0 && png.width === png.expectedWidth && png.height === png.expectedHeight)
  const zipFile = await saveDownload(page.getByRole("button", { name: "Export editable kit", exact: true }), "fitted-label-kit.zip")
  const files = unzipSync(new Uint8Array(await readFile(zipFile))), report = JSON.parse(strFromU8(files["preflight.json"])), manifest = JSON.parse(strFromU8(files["manifest.json"]))
  const review = report.checks.find(item => item.id === "typography-fitting"), html = strFromU8(files["preflight.html"]), descriptor = manifest.scenes.find(item => item.id === firstCanvas)?.elements.find(item => item.id === label.id)
  check("The actual ZIP contains the measured fitting warning and correct page address", review?.status === "warn" && review.details.some(detail => detail.includes(firstCanvas) && detail.includes(label.id) && detail.includes(String(exportedGroup.fontSize))))
  check("The exported finding retains its exact navigation target and readable label", review.targets?.length === 1 && review.targets[0].canvasId === firstCanvas && review.targets[0].elementId === label.id && review.targets[0].label.includes(label.label))
  check("Manifest descriptors export the same fitted size and line count as SVG", descriptor?.fontSize === 13 && descriptor?.textFit?.fontSize === exportedGroup.fontSize && descriptor.textFit.lineCount === exportedGroup.lineCount && typeof descriptor.textFit.fitsHeight === "boolean")
  check("ZIP recipe and scene SVG preserve the complete source edit exactly", isDeepStrictEqual(JSON.parse(strFromU8(files["recipe.json"])), exportedRecipe) && strFromU8(files[`scenes/${firstCanvas}.svg`]) === exportedSvg && await currentSvg(main()) === exportedSvg && isDeepStrictEqual(await recipe(), exportedRecipe))
  check("Preflight manifest paths status and counts match the actual report", manifest.preflight.json === "preflight.json" && manifest.preflight.html === "preflight.html" && manifest.preflight.status === report.status && isDeepStrictEqual(manifest.preflight.counts, report.counts))
  check("Standalone report safely escapes the identity name and retains the stable warning address", html.includes("Text &amp; Orbit &lt;HQ&gt;") && !html.includes("Text & Orbit <HQ>") && html.includes(label.id) && html.includes("01 / Ink"))
  const standaloneReport = path.join(out, "exported-preflight.html"); await writeFile(standaloneReport, html); extractedReports.push(standaloneReport)
  const reportPage = await context.newPage(); await reportPage.goto(pathToFileURL(standaloneReport).href)
  const reportRow = reportPage.locator("tr").filter({ hasText: "typography-fitting" })
  const offlineWarning = await reportRow.innerText()
  check("Offline exported report renders the literal identity and independently addressed fitting warning", await reportPage.locator("h1").innerText() === identityName && offlineWarning.includes("warn") && offlineWarning.includes(firstCanvas) && offlineWarning.includes(label.id) && offlineWarning.includes(String(exportedGroup.fontSize)))
  await screenshot(reportRow, "offline-fitting-warning"); await reportPage.close()
  observations.push({ exportedGroup: { fontSize: exportedGroup.fontSize, lineCount: exportedGroup.lineCount }, descriptor, fittingReview: review, manifestPreflight: manifest.preflight, liveSvgSha256: hash(exportedSvg), archivedSvgSha256: hash(strFromU8(files[`scenes/${firstCanvas}.svg`])) })
  console.log("Checked fitted size, scale, responsive properties and actual SVG/PNG/ZIP reports.")

  await main().getByRole("button", { name: "Hide selected element", exact: true }).click(); await idle(); await expectStatus("pass")
  check("Hiding shrunken text removes the warning and preserves its source", (await patchFor(firstCanvas, label.id)).hidden === true && (await patchFor(firstCanvas, label.id)).text === escapedCopy && (await textGroup(await currentSvg(main()), label.id)).display === "none")
  await main().getByRole("button", { name: "Show selected element", exact: true }).click(); await idle(); await expectStatus("warn")
  check("Showing shrunken text restores its fitting warning", !(await patchFor(firstCanvas, label.id)).hidden && (await patchFor(firstCanvas, label.id)).text === escapedCopy)
  await reset(main()); await expectStatus("pass")
  check("Existing reset restores the original label size and unmodified recipe", await currentSvg(main()) === originalSvg && isDeepStrictEqual(await recipe(), originalRecipe) && (await properties(main()).innerText()).includes("Fitted size 13 · Template 13 · Scale 100%"))
  await editText(main(), "É نور"); await expectStatus("pass")
  check("Short Unicode text is retained without an extreme fitting warning", (await patchFor(firstCanvas, label.id)).text === "É نور" && (await textGroup(await currentSvg(main()), label.id)).fontSize === 13)
  await number(main(), "X", -36); await expectStatus("pass")
  check("A partial position edit on normal Unicode text does not cause a fitting warning", (await patchFor(firstCanvas, label.id)).dx === -36 && (await patchFor(firstCanvas, label.id)).text === "É نور")
  await reset(main()); await expectStatus("pass")
  await page.locator(".identity-photographic-gallery[aria-busy=false]").waitFor()
  const faceCanvas = await canvasId(face()), faceOriginal = await currentSvg(face()), faceText = (await options(face())).find(item => item.id.startsWith("text-"))
  check("The photographic mockup exposes independently addressed print text", Boolean(faceText) && faceCanvas !== firstCanvas)
  await select(face(), faceText.id); await editText(face(), longCopy); await expectStatus("warn")
  await measurements.click()
  const faceWarning = await fittingRow().innerText(), fittedFace = await textGroup(await currentSvg(face()), faceText.id)
  await measurements.click()
  check("Mockup text fitting uses its own canvas address and source copy", faceWarning.includes(faceCanvas) && faceWarning.includes(faceText.id) && (await patchFor(faceCanvas, faceText.id)).text === longCopy && fittedFace.fontSize > 0 && await currentSvg(main()) === originalSvg)
  const faceRecipe = await recipe()
  await page.locator(".identity-photographic-scenes > button").nth(1).click()
  check("Switched to another mockup before reviewing", await canvasId(face()) !== faceCanvas)
  await locate.click()
  await page.waitForFunction(expected => document.querySelector(".identity-face-editor .identity-canvas")?.dataset.canvasId === expected, faceCanvas)
  const faceSelect = face().getByLabel("Canvas element", { exact: true })
  check("A mockup finding restores its own surface, selection and focus", await canvasId(face()) === faceCanvas && await faceSelect.inputValue() === faceText.id && await faceSelect.evaluate(control => document.activeElement === control) && isDeepStrictEqual(await recipe(), faceRecipe))
  await screenshot(properties(face()), "mockup-face-fitting-properties")
  await reset(face()); await expectStatus("pass")
  check("Mockup reset clears its warning and restores both original artworks", await currentSvg(face()) === faceOriginal && await currentSvg(main()) === originalSvg && !await patchFor(faceCanvas, faceText.id))
  await screenshot(fittingRow(), "reset-fitting-pass")
  check("No page exceptions on the app or opened offline report", errors.length === 0)
  check("No console errors on the app or opened offline report", consoleErrors.length === 0)
  check("No external HTTP requests from the observed browser context", externalRequests.length === 0)
} catch (error) { failure = error.stack || String(error); await page.screenshot({ path: path.join(out, "failure.png"), fullPage: true }).catch(() => {}) }
finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", checks: checks.length, names: checks, errors, consoleErrors, externalRequests, observations, screenshots, downloads, extractedReports, listenerScope: { observedPageCount: observedPages.length, pageErrors: "Every page opened in this browser context, including the standalone file report.", httpRequests: "Context request events for HTTP(S) only; Vite HMR WebSocket traffic is not counted." }, failure, limits: ["The isolated Chromium fixture mocks native persistence and clipboard; the installed Windows release is not certified.", "Existing Brand Studio scoped tokens retain the dark palette under both real root theme settings; identical captures do not prove a distinct light studio design.", "Text fitting is renderer metadata in canvas units; it does not establish physical print size, glyph coverage, language shaping or destination legibility.", "The exported overall report may fail for unrelated required-copy or palette checks; typography-fitting is independently asserted as a warning."] }, null, 2))
  await browser.close()
}
if (failure) { console.error(failure); process.exitCode = 1 }
else console.log(`Passed ${checks.length} text fitting browser checks; ${screenshots.length} screenshots; ${downloads.length} actual downloads; ${extractedReports.length} extracted report.`)
