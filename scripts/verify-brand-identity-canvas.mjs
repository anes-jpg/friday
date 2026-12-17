import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"

const modules = process.argv[2] || "C:/Users/anesx/node_modules"
const require = createRequire(path.resolve(modules, "identity-canvas-verifier-loader.js"))
const { chromium } = require("playwright")
const { unzipSync, strFromU8 } = createRequire(path.resolve("package.json"))("fflate")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1472"
const out = path.resolve(process.argv[5] || "scratch/brand-identity-canvas-2026-12-09/rendered")
await mkdir(out, { recursive: true })

const checks = [], errors = [], externalRequests = [], screenshots = [], downloads = [], observations = []
const check = (name, value) => { assert.ok(value, name); checks.push(name) }
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true })
const page = await context.newPage()
page.setDefaultTimeout(20000)
page.on("pageerror", error => errors.push(error.message))
page.on("request", request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(origin)) externalRequests.push(request.url()) })
const main = () => page.locator(".identity-generator-artwork > .identity-canvas-editor")
const face = () => page.locator(".identity-face-editor .identity-canvas-editor")
const canvasId = editor => editor.locator(".identity-canvas").getAttribute("data-canvas-id")
const currentSvg = editor => editor.locator(".identity-canvas > img").evaluate(image => decodeURIComponent(image.src.split(",")[1]))
const readDraft = () => page.evaluate(() => JSON.parse(localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`))?.draft)
const recipe = async () => (await readDraft()).identityRecipe
const patchFor = async (canvas, element) => (await recipe()).canvasEdits?.[canvas]?.[element]
const idle = async () => {
  await page.locator(".brand-studio[aria-busy=false][data-preview-state=idle]").waitFor()
  await page.locator(".identity-generator[aria-busy=false]").waitFor()
  await page.waitForFunction(() => {
    const image = document.querySelector(".identity-generator-artwork .identity-canvas > img")
    return image?.complete && image.naturalWidth > 0
  })
}
const section = name => page.locator(".brand-studio-rail").getByRole("button", { name, exact: true })
const board = async () => {
  await section("Board").click()
  await page.locator(".brand-studio[aria-busy=false][data-preview-state=ready]").waitFor()
}
const studio = async () => {
  if (!await page.locator(".brand-studio").count()) {
    const tab = page.getByRole("tab", { name: "Studio", exact: true })
    if (await tab.count()) await tab.click()
    else await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  }
  await section("Identity").click()
  await idle()
}
const screenshot = async name => {
  const file = path.join(out, name + ".png")
  await page.screenshot({ path: file, fullPage: true }); screenshots.push(file)
}
const editorScreenshot = async (editor, name) => {
  const file = path.join(out, name + ".png")
  await editor.screenshot({ path: file }); screenshots.push(file)
}
const options = editor => editor.getByLabel("Canvas element", { exact: true }).locator("option").evaluateAll(elements => elements.map(element => ({ id: element.value, label: element.textContent })))
const select = async (editor, id) => { await editor.getByLabel("Canvas element", { exact: true }).selectOption(id) }
const number = async (editor, label, value) => {
  const input = editor.getByLabel(`Element ${label}`, { exact: true })
  await input.fill(String(value)); await input.press("Enter"); await idle()
}
const measureArtwork = stage => stage.evaluate(async frame => {
    const image = frame.querySelector("img")
    await image.decode()
    const art = image.getBoundingClientRect(), selection = frame.querySelector("svg").getBoundingClientRect()
    const aligned = ["top", "left", "width", "height"].every(key => Math.abs(art[key] - selection[key]) < 1)
    return { width: frame.clientWidth, height: frame.clientHeight, artWidth: art.width, artHeight: art.height, aligned, overflow: document.documentElement.scrollWidth - innerWidth, scrollLeft: frame.scrollLeft, scrollTop: frame.scrollTop, scrollWidth: frame.scrollWidth, scrollHeight: frame.scrollHeight }
})
const checkPageGallery = async () => {
  const gallery = page.getByRole("group", { name: "Kit pages", exact: true })
  const pages = gallery.getByRole("button")
  const before = await recipe()
  for (const width of [988, 390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 740 : 950 })
    await page.evaluate(() => document.fonts.ready)
    const tiles = await pages.evaluateAll(items => items.map(item => {
      const title = item.querySelector("strong").firstChild
      const range = document.createRange()
      const split = [...title.textContent.matchAll(/[a-z]+/gi)].some(word => {
        range.setStart(title, word.index)
        range.setEnd(title, word.index + word[0].length)
        return range.getClientRects().length > 1
      })
      return { width: item.clientWidth, split, overflow: item.scrollWidth - item.clientWidth }
    }))
    check("Page titles fit without splitting words at " + width, tiles.length >= 6 && tiles.every(tile => !tile.split && tile.overflow <= 1 && tile.width >= 126))
    await editorScreenshot(gallery, "pages-" + width)
    for (const index of [0, 1]) {
      await pages.nth(index).click(); await idle()
      const fitted = await measureArtwork(main().locator(".identity-preview-stage"))
      observations.push({ width, tiles, index, fitted })
      check((index ? "Landscape" : "Portrait") + " preview fits with aligned controls at " + width, fitted.aligned && fitted.overflow <= 1 && fitted.height <= 780 && fitted.scrollHeight <= fitted.height + 1 && fitted.scrollWidth <= fitted.width + 1 && Math.abs(fitted.artWidth - fitted.width) < 1 && Math.abs(fitted.artHeight - fitted.height) < 1 && (index ? fitted.artWidth > fitted.artHeight : fitted.artHeight > fitted.artWidth))
    }
  }
  await pages.first().click(); await idle()
  await page.setViewportSize({ width: 1440, height: 1040 })
  check("Browsing and resizing keep the entire recipe intact", isDeepStrictEqual(await recipe(), before))
}
const checkSurface = async (name, width) => {
  const stage = face().locator(".identity-preview-stage")
  const measure = () => measureArtwork(stage)
  const fitted = await measure(), original = await currentSvg(face()), before = await recipe()
  const description = name + " at " + width + "px"
  check(description + " fits the entire surface without surplus stage space", fitted.height <= 560 && Math.abs(fitted.artWidth - fitted.width) < 1 && Math.abs(fitted.artHeight - fitted.height) < 1 && fitted.aligned && fitted.overflow <= 1)
  await editorScreenshot(face(), name + "-fit-" + width)
  const layer = (await options(face())).find(item => item.id.startsWith("text-"))
  await select(face(), layer.id)
  await face().getByRole("button", { name: "Enlarge surface" }).press("Enter")
  const enlarged = await measure()
  observations.push({ name, width, fitted, enlarged })
  check(description + " can scroll across the full artwork width", Math.abs(enlarged.scrollWidth - enlarged.artWidth) < 1)
  check(description + " enlarges inside the panel with aligned hit targets", enlarged.artWidth > fitted.artWidth && enlarged.aligned && enlarged.overflow <= 1 && enlarged.height <= 560)
  if (name === "front" && width === 390) {
    const target = face().locator('[data-element-id="' + layer.id + '"]')
    await stage.scrollIntoViewIfNeeded()
    const frame = await stage.boundingBox(), box = await target.boundingBox()
    const startX = box.x + box.width / 2, startY = box.y + box.height / 2
    check("Zoom keeps the selected packaging text in the narrow viewport", startX > frame.x && startX < frame.x + frame.width && startY > frame.y && startY < frame.y + frame.height)
    await page.mouse.move(startX, startY); await page.mouse.down()
    await page.mouse.move(startX + 12, startY + 6, { steps: 4 }); await page.mouse.up(); await idle()
    const movement = await patchFor(await canvasId(face()), layer.id)
    check("Dragging in a scrolled preview maps screen pixels back to design coordinates", Math.abs(movement.dx - 12 * 1600 / enlarged.artWidth) < .2 && Math.abs(movement.dy - 6 * 1600 / enlarged.artWidth) < .2)
    await page.getByRole("button", { name: "Undo brand edit", exact: true }).click(); await idle()
    await face().getByRole("button", { name: "Edit selected text", exact: true }).click()
    const draft = face().getByLabel("Edit canvas text", { exact: true })
    await draft.fill("Local surface draft")
    const editorFits = await stage.evaluate(frame => {
      const box = frame.getBoundingClientRect()
      return [...frame.querySelectorAll("textarea, button")].every(control => {
        const child = control.getBoundingClientRect()
        return child.left >= box.left && child.right <= box.right && child.top >= box.top && child.bottom <= box.bottom && child.height >= 32
      })
    })
    check("Text mode fits the editor and its controls into the narrow panel", editorFits && await draft.evaluate(control => document.activeElement === control))
    await editorScreenshot(face(), "front-draft-390")
    await page.getByRole("button", { name: /Illuminated signboard/ }).click()
    check("Scene navigation preserves the pending text and focus", await canvasId(face()) === "mockup-shipping-box-front" && await draft.inputValue() === "Local surface draft" && await draft.evaluate(control => document.activeElement === control))
    check("Surface navigation stays disabled until the inline edit settles", await page.getByRole("button", { name: "Package side", exact: true }).isDisabled() && await draft.inputValue() === "Local surface draft" && await draft.evaluate(control => document.activeElement === control))
    await draft.press("Escape")
    check("Cancelling restores detail view", await face().getByRole("button", { name: "Fit surface" }).isVisible())
  }
  await face().getByRole("button", { name: "Fit surface" }).press("Space")
  const restored = await measure()
  check(description + " returns to fit without changing artwork or history state", isDeepStrictEqual(fitted, restored) && isDeepStrictEqual(await recipe(), before) && await currentSvg(face()) === original)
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
  // Separate positioned tspans represent wrapped lines; a line break reads as a space.
  const spans = element ? Array.from(element.querySelectorAll("tspan")) : []
  return { parseError: Boolean(parsed.querySelector("parsererror")), text: spans.length ? spans.map(span => span.textContent).join(" ") : element?.textContent, transform: element?.getAttribute("transform"), display: element?.getAttribute("display"), svg: element?.outerHTML, scripts: parsed.querySelectorAll("script").length }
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
      for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) differentPixels++
      return { width: actual.width, height: actual.height, expectedWidth: expected.naturalWidth, expectedHeight: expected.naturalHeight, differentPixels }
    } finally { actual.close(); URL.revokeObjectURL(url); actualCanvas.width = expectedCanvas.width = 0; actualCanvas.height = expectedCanvas.height = 0 }
  }, { bytes, source })
}

let failure
try {
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html?binaryAssets=1", { waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await page.getByLabel("Brand / business name", { exact: true }).fill("Northstar Canvas")
  await studio()
  await page.getByLabel("Identity name", { exact: true }).fill("Northstar Canvas"); await idle()
  await checkPageGallery()
  const firstCanvas = await canvasId(main()), originalSvg = await currentSvg(main()), layers = await options(main())
  const text = layers.find(item => item.id.startsWith("text-") && item.label === "Northstar Canvas") || layers.find(item => item.id.startsWith("text-"))
  const artwork = layers.find(item => item.id.startsWith("artwork-")), shape = layers.find(item => item.id.startsWith("shape-") && item.label !== "Canvas background")
  check("The initial reference exposes selectable text, shape and artwork layers", Boolean(text && artwork && shape) && await main().locator("[data-element-id]").count() === layers.length - 1)
  const beforeCancel = await recipe()
  await main().locator(`[data-element-id="${text.id}"]`).dblclick()
  const pendingText = main().getByLabel("Edit canvas text", { exact: true })
  await pendingText.fill("Discard this canvas draft")
  for (const [label, destination] of [["page", page.locator(".identity-scene-list button").nth(1)], ["logo", page.locator(".identity-logo-list button").first()], ["section", section("Board")]]) {
    await destination.click()
    check("An unfinished edit retains text, page and focus on " + label + " navigation", await pendingText.isVisible() && await pendingText.inputValue() === "Discard this canvas draft" && await pendingText.evaluate(control => document.activeElement === control) && await canvasId(main()) === firstCanvas)
  }
  check("Editing text locks Typography", await page.getByRole("combobox", { name: "Typography", exact: true }).isDisabled())
  for (const label of ["Identity name", "Reference template", "Brand line", "Import mapped PSD scenes"]) {
    check("Editing text locks " + label, await page.getByLabel(label, { exact: true }).isDisabled())
  }
  for (const name of ["Undo brand edit", "Save draft", "Confirm facts & save", "Export editable kit", "Page PNG", "Apply to brand draft", "Design profile", "Bakery identity"]) {
    check("Editing text locks " + name, await page.getByRole("button", { name, exact: true }).isDisabled())
  }
  check("Editing the board locks the separate photographic canvas", await face().getByLabel("Canvas element", { exact: true }).isDisabled())
  await page.setViewportSize({ width: 390, height: 740 })
  await main().locator(".identity-canvas-compact-edit").waitFor()
  check("Resizing keeps text and focus in the compact editor", await pendingText.inputValue() === "Discard this canvas draft" && await pendingText.evaluate(control => document.activeElement === control))
  await pendingText.press("Escape")
  await page.setViewportSize({ width: 1440, height: 1040 }); await idle()
  check("Cancel releases system edits and export", await page.getByLabel("Identity name", { exact: true }).isEnabled() && await page.getByRole("button", { name: "Page PNG", exact: true }).isEnabled())
  check("Cancelling inline text preserves both recipe and artwork", isDeepStrictEqual(await recipe(), beforeCancel) && await currentSvg(main()) === originalSvg)

  await select(main(), text.id)
  await main().locator(".identity-canvas-overlay").focus()
  await page.keyboard.press("Enter")
  const editedText = "Canvas & Orbit · أطلس <team>"
  await main().getByLabel("Edit canvas text", { exact: true }).fill(editedText)
  await main().getByLabel("Edit canvas text", { exact: true }).press("Control+Enter"); await idle()
  const textGroup = await group(await currentSvg(main()), text.id)
  check("Keyboard canvas editing changes live SVG text and safely escapes markup", (await patchFor(firstCanvas, text.id)).text === editedText && textGroup.text === editedText && !textGroup.parseError && textGroup.scripts === 0 && textGroup.svg.includes("&lt;team&gt;"))
  check("A canvas text override leaves the kit-wide identity name intact", (await recipe()).name === "Northstar Canvas")

  const beforeDrag = await recipe(), beforeDragSvg = await currentSvg(main())
  const target = main().locator(`[data-element-id="${text.id}"]`)
  await target.scrollIntoViewIfNeeded()
  const box = await target.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 28, box.y + box.height / 2 + 18, { steps: 6 })
  check("Dragging previews artwork without writing intermediate history", isDeepStrictEqual(await recipe(), beforeDrag) && await currentSvg(main()) !== beforeDragSvg)
  await page.mouse.up(); await idle()
  const afterDrag = await recipe(), moved = await patchFor(firstCanvas, text.id)
  check("Pointer release commits the move to the actual template recipe", moved.dx > 0 && moved.dy > 0 && (await group(await currentSvg(main()), text.id)).transform.includes(`translate(${moved.dx} ${moved.dy})`))
  await page.getByRole("button", { name: "Undo brand edit", exact: true }).click(); await idle()
  check("One undo restores the entire pre-drag recipe", isDeepStrictEqual(await recipe(), beforeDrag))
  await page.getByRole("button", { name: "Redo brand edit", exact: true }).click(); await idle()
  check("One redo restores the completed drag", isDeepStrictEqual(await recipe(), afterDrag))

  await select(main(), text.id)
  await number(main(), "X", 42); await number(main(), "Y", 27); await number(main(), "scale", 125)
  await main().getByLabel("Element color", { exact: true }).fill("#d24673"); await idle()
  const propertyPatch = await patchFor(firstCanvas, text.id), propertyGroup = await group(await currentSvg(main()), text.id)
  check("Position, scale and color controls change the selected live SVG element", propertyPatch.dx === 42 && propertyPatch.dy === 27 && propertyPatch.scale === 1.25 && propertyPatch.fill === "#d24673" && propertyGroup.transform.includes("scale(1.25)") && propertyGroup.svg.includes('fill="#d24673"'))
  const beforeResize = await recipe()
  const handle = main().locator(".identity-canvas-resize")
  await handle.scrollIntoViewIfNeeded()
  const handleBox = await handle.boundingBox()
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2); await page.mouse.down()
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 24, handleBox.y + handleBox.height / 2 + 12, { steps: 5 }); await page.mouse.up(); await idle()
  check("The canvas corner handle resizes the selected live element", (await patchFor(firstCanvas, text.id)).scale > 1.25)
  await page.getByRole("button", { name: "Undo brand edit", exact: true }).click(); await idle()
  check("A corner resize is one reversible edit", isDeepStrictEqual(await recipe(), beforeResize))
  const beforeNudge = await recipe()
  await main().locator(".identity-canvas-overlay").focus(); await page.keyboard.press("Shift+ArrowRight"); await idle()
  check("Arrow-key nudging moves the selected element in canvas units", (await patchFor(firstCanvas, text.id)).dx === 52)
  await page.getByRole("button", { name: "Undo brand edit", exact: true }).click(); await idle()
  check("Nudging has its own reversible history step", isDeepStrictEqual(await recipe(), beforeNudge))
  await main().getByRole("button", { name: "Hide selected element", exact: true }).click(); await idle()
  check("Hiding removes the target and retains hidden live SVG content", (await patchFor(firstCanvas, text.id)).hidden === true && await main().locator(`[data-element-id="${text.id}"]`).count() === 0 && (await group(await currentSvg(main()), text.id)).display === "none")
  await main().getByRole("button", { name: "Show selected element", exact: true }).click(); await idle()
  check("Showing restores the element with its text and geometry intact", !(await patchFor(firstCanvas, text.id)).hidden && (await patchFor(firstCanvas, text.id)).text === editedText && await main().locator(`[data-element-id="${text.id}"]`).count() === 1)

  await select(main(), shape.id); await main().getByLabel("Element color", { exact: true }).fill("#5374a6"); await idle()
  check("A generated shape can be independently recolored", (await patchFor(firstCanvas, shape.id)).fill === "#5374a6" && (await group(await currentSvg(main()), shape.id)).svg.includes("#5374a6"))
  await select(main(), artwork.id); await number(main(), "scale", 80)
  check("Generated artwork supports an independent scale override", (await patchFor(firstCanvas, artwork.id)).scale === .8)
  const beforeReset = await recipe()
  await main().getByRole("button", { name: "Reset selected element", exact: true }).click(); await idle()
  check("Reset removes only the selected override", !await patchFor(firstCanvas, artwork.id) && (await patchFor(firstCanvas, text.id)).text === editedText && (await patchFor(firstCanvas, shape.id)).fill === "#5374a6")
  await page.getByRole("button", { name: "Undo brand edit", exact: true }).click(); await idle()
  check("Element reset is reversible", isDeepStrictEqual(await recipe(), beforeReset))
  await editorScreenshot(main(), "canvas-edited-1440")
  console.log("Checked inline text, pointer move/resize, properties and history.")

  const firstEditedSvg = await currentSvg(main()), beforePage = await recipe()
  await page.locator(".identity-scene-list button").nth(1).click(); await idle()
  const secondCanvas = await canvasId(main()), secondOriginalSvg = await currentSvg(main()), secondLayers = await options(main()), secondText = secondLayers.find(item => item.id.startsWith("text-"))
  check("Opening another template keeps its original text and geometry", firstCanvas !== secondCanvas && !secondOriginalSvg.includes(editedText) && isDeepStrictEqual(await recipe(), beforePage))
  await select(main(), secondText.id); await main().getByRole("button", { name: "Edit selected text", exact: true }).click()
  await main().getByLabel("Edit canvas text", { exact: true }).fill("Second template only")
  await main().getByRole("button", { name: "Apply text", exact: true }).click(); await idle()
  check("A second template stores its own isolated element edit", (await patchFor(secondCanvas, secondText.id)).text === "Second template only" && (await patchFor(firstCanvas, text.id)).text === editedText)
  await page.locator(".identity-scene-list button").first().click(); await idle()
  check("Returning to the first template restores its complete edited artwork", await currentSvg(main()) === firstEditedSvg)

  await page.locator(".identity-photographic-gallery[aria-busy=false]").waitFor()
  const faceCanvas = await canvasId(face()), faceLayers = await options(face()), faceText = faceLayers.find(item => item.id.startsWith("text-"))
  const photographBefore = await page.locator(".identity-photographic-frame > img").getAttribute("src")
  await select(face(), faceText.id); await face().getByRole("button", { name: "Edit selected text", exact: true }).click()
  await face().getByLabel("Edit canvas text", { exact: true }).fill("Scene face edited on canvas")
  await face().getByLabel("Edit canvas text", { exact: true }).press("Control+Enter"); await idle()
  await page.locator(".identity-photographic-gallery[aria-busy=false]").waitFor()
  const faceSvg = await currentSvg(face())
  check("Editing a mockup face regenerates the photograph and retains its live SVG", (await patchFor(faceCanvas, faceText.id)).text === "Scene face edited on canvas" && (await group(faceSvg, faceText.id)).text === "Scene face edited on canvas" && await page.locator(".identity-photographic-frame > img").getAttribute("src") !== photographBefore)
  check("Mockup face edits leave the page canvas untouched", await currentSvg(main()) === firstEditedSvg)
  await editorScreenshot(face(), "mockup-face-edited-1440")
  const faceFile = await saveDownload(page.locator(".identity-editable-faces").getByRole("button", { name: "Export selected SVG", exact: true }), "edited-mockup-face.svg")
  check("The face SVG download equals the edited on-screen artwork", await readFile(faceFile, "utf8") === faceSvg)

  await page.getByRole("button", { name: /Sculpted shipping box/ }).click()
  await page.getByRole("button", { name: "Package front", exact: true }).click()
  const smallFaceCanvas = await canvasId(face()), smallFaceText = (await options(face())).find(item => item.id.startsWith("text-"))
  await face().locator(`[data-element-id="${smallFaceText.id}"]`).dblclick()
  const inlineBounds = await face().locator(".identity-canvas-text-editor").evaluate(element => { const canvas = element.closest(".identity-canvas").getBoundingClientRect(), editor = element.getBoundingClientRect(); return { top: editor.top - canvas.top, bottom: editor.bottom - canvas.top, height: canvas.height, fontSize: parseFloat(getComputedStyle(element.querySelector("textarea")).fontSize) } })
  check("The inline text editor fits a short packaging face with readable controls", inlineBounds.top >= 0 && inlineBounds.bottom <= inlineBounds.height && inlineBounds.fontSize >= 16)
  await face().getByLabel("Edit canvas text", { exact: true }).fill("Package front edited")
  await face().getByRole("button", { name: "Apply text", exact: true }).click(); await idle()
  check("Inline editing applies on a short packaging surface", (await patchFor(smallFaceCanvas, smallFaceText.id)).text === "Package front edited")
  await editorScreenshot(face(), "package-front-edited-1440")
  await page.getByRole("button", { name: /Illuminated signboard/ }).click()
  await page.locator(".identity-photographic-gallery[aria-busy=false]").waitFor()
  check("Switching photographic scenes restores the separate signboard artwork", await currentSvg(face()) === faceSvg)
  console.log("Checked isolated page and photographic face edits.")

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 740 : 1040 })
    await page.getByRole("button", { name: "Enlarge identity preview", exact: true }).click()
    const pageWidth = await main().locator(".identity-preview-stage").evaluate(stage => [stage.scrollWidth, stage.querySelector("img").clientWidth])
    check("Enlarged page canvas remains reachable at both edges at " + width + "px", pageWidth[0] === pageWidth[1])
    await page.getByRole("button", { name: "Fit identity preview", exact: true }).click()
    await checkSurface("signboard", width)
    await page.getByRole("button", { name: /Sculpted shipping box/ }).click()
    for (const surface of ["lid", "front", "side"]) {
      await page.getByRole("button", { name: "Package " + surface, exact: true }).click()
      await checkSurface(surface, width)
    }
    await page.getByRole("button", { name: /Illuminated signboard/ }).click()
  }
  await page.setViewportSize({ width: 1440, height: 1040 })
  console.log("Checked surface fit, zoom, text controls and pointer coordinates.")

  const retained = await recipe()
  await page.reload({ waitUntil: "commit", timeout: 60000 }); await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 }); await studio()
  check("Reload recovers edits for both template pages and mockup faces", isDeepStrictEqual(await recipe(), retained) && await currentSvg(main()) === firstEditedSvg && await currentSvg(face()) === faceSvg)

  const svgFile = await saveDownload(page.getByRole("button", { name: "Page SVG", exact: true }), "edited-template.svg")
  check("Page SVG exports the exact edited canvas artwork", await readFile(svgFile, "utf8") === firstEditedSvg)
  const pngFile = await saveDownload(page.getByRole("button", { name: "Page PNG", exact: true }), "edited-template.png")
  const png = await rasterComparison(pngFile, firstEditedSvg); observations.push({ png })
  check("Page PNG matches the edited SVG pixel for pixel at native dimensions", png.differentPixels === 0 && png.width === png.expectedWidth && png.height === png.expectedHeight)
  const zipFile = await saveDownload(page.getByRole("button", { name: "Export editable kit", exact: true }), "edited-identity-kit.zip")
  const files = unzipSync(new Uint8Array(await readFile(zipFile)))
  check("The ZIP preserves the complete per-element recipe", isDeepStrictEqual(JSON.parse(strFromU8(files["recipe.json"])), retained))
  check("The ZIP contains the exact edited page and face SVGs", strFromU8(files[`scenes/${firstCanvas}.svg`]) === firstEditedSvg && Object.entries(files).some(([name, bytes]) => name.startsWith("mockups/artwork/") && strFromU8(bytes) === faceSvg))
  console.log("Checked recovered drafts and exact SVG/PNG/ZIP exports.")

  await page.evaluate(() => {
    const original = HTMLImageElement.prototype.decode
    let release
    const held = new Promise(resolve => { release = resolve })
    window.canvasVerifierDecode = { original, release }
    HTMLImageElement.prototype.decode = function () { return held.then(() => original.call(this)) }
  })
  await select(main(), text.id)
  await page.getByRole("button", { name: "Page PNG", exact: true }).click()
  await page.locator(".identity-generator[aria-busy=true]").waitFor()
  check("Export locks canvas layer, text, geometry and color controls", await main().getByLabel("Canvas element", { exact: true }).isDisabled() && await main().getByRole("button", { name: "Edit selected text", exact: true }).isDisabled() && await main().getByLabel("Element X", { exact: true }).isDisabled() && await main().getByLabel("Element color", { exact: true }).isDisabled())
  await main().locator(".identity-canvas-overlay").focus(); await page.keyboard.press("Delete")
  check("Keyboard editing is rejected while export owns the draft", isDeepStrictEqual(await recipe(), retained))
  await page.getByRole("button", { name: "Cancel export", exact: true }).click()
  await page.evaluate(() => { const gate = window.canvasVerifierDecode; HTMLImageElement.prototype.decode = gate.original; gate.release(); delete window.canvasVerifierDecode }); await idle()
  check("Cancelling export restores controls without changing canvas edits", !await main().getByLabel("Canvas element", { exact: true }).isDisabled() && isDeepStrictEqual(await recipe(), retained))

  await page.getByRole("button", { name: "Confirm facts & save", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Brand facts reviewed and saved" }).waitFor()
  const savedRecipe = await page.evaluate(() => window.rolloutFixture.readBrand().identityRecipe)
  check("Canonical save retains the exact editable template recipe", isDeepStrictEqual(savedRecipe, retained))
  await select(main(), text.id); await number(main(), "X", 91)
  await page.getByRole("button", { name: "Reopen saved brand", exact: true }).click()
  await page.getByRole("button", { name: "Discard draft & reopen", exact: true }).click(); await idle()
  check("Reopening the saved brand discards only the unfinished canvas edit", await currentSvg(main()) === firstEditedSvg && isDeepStrictEqual(await page.evaluate(() => window.rolloutFixture.readBrand().identityRecipe), retained))
  await page.reload({ waitUntil: "commit", timeout: 60000 }); await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 }); await studio()
  check("A canonical brand reopens with its edited page and mockup face after reload", await currentSvg(main()) === firstEditedSvg && await currentSvg(face()) === faceSvg)

  const application = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400"><path fill="#f13675" d="M0 0H300V400H0Z"/><path fill="#f7c94b" d="M300 0H600V400H300Z"/></svg>'
  await board()
  await page.getByLabel("Import application image", { exact: true }).setInputFiles({ name: "canvas-source.svg", mimeType: "image/svg+xml", buffer: Buffer.from(application) })
  await page.getByRole("status").filter({ hasText: "canvas-source.svg imported and checked" }).waitFor()
  await studio()
  await page.locator(".identity-scene-list button").last().click(); await idle()
  const galleryCanvas = await canvasId(main()), image = (await options(main())).find(item => item.id.startsWith("image-"))
  await select(main(), image.id); await number(main(), "X", 32); await number(main(), "scale", 70)
  check("A supplied image exposes placement controls while retaining its original artwork", (await patchFor(galleryCanvas, image.id)).dx === 32 && (await patchFor(galleryCanvas, image.id)).scale === .7 && await main().getByLabel("Element color", { exact: true }).count() === 0 && (await currentSvg(main())).includes('preserveAspectRatio="xMidYMid meet"'))
  const imageZip = await saveDownload(page.getByRole("button", { name: "Export editable kit", exact: true }), "edited-image-placement-kit.zip")
  const imageFiles = unzipSync(new Uint8Array(await readFile(imageZip)))
  check("Moving and scaling a supplied image preserves its byte-exact source in export", Buffer.from(imageFiles["originals/application-01.svg"]).equals(Buffer.from(application)) && strFromU8(imageFiles[`scenes/${galleryCanvas}.svg`]) === await currentSvg(main()))

  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1040 }); await idle()
    const layout = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }))
    observations.push({ layout })
    check(`${width}px retains an editable canvas without document overflow`, layout.scrollWidth <= layout.width + 1 && await main().getByLabel("Canvas element", { exact: true }).isVisible())
    await editorScreenshot(main(), `canvas-image-${width}`)
  }
  await page.emulateMedia({ reducedMotion: "reduce" })
  const reduced = await main().locator(".identity-canvas-target").first().evaluate(element => ({ duration: getComputedStyle(element).transitionDuration, animation: getComputedStyle(element).animationName }))
  observations.push({ reducedMotion: reduced })
  check("Reduced motion leaves canvas targets static", reduced.animation === "none" && reduced.duration.split(",").every(value => parseFloat(value) <= .00001))
  check("No browser page exceptions", errors.length === 0)
  check("No external network requests", externalRequests.length === 0)
} catch (error) { failure = error.stack || String(error); await screenshot("failure").catch(() => {}) }
finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", checks: checks.length, names: checks, errors, externalRequests, observations, screenshots, downloads, failure, limits: ["Isolated Chromium fixture mocks native storage and clipboard; this does not certify the installed Windows release.", "Parent onChange rejection is not exposed by this fixture; export locking and cancellation are exercised through the real UI.", "Imported imagery is tested as a movable, scalable original image; this does not claim that flattened source pixels become editable paths."] }, null, 2))
  await browser.close()
}
if (failure) { console.error(failure); process.exitCode = 1 }
else console.log(`Passed ${checks.length} identity canvas browser checks; ${screenshots.length} screenshots; ${downloads.length} actual exports.`)
