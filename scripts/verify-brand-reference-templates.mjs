import { createRequire } from "node:module"
import { access, mkdir, readFile, writeFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import path from "node:path"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"

const modules = process.argv[2] || "C:/Users/anesx/node_modules"
const require = createRequire(path.resolve(modules, "reference-template-verifier-loader.js"))
const { chromium } = require("playwright")
const { unzipSync, strFromU8 } = createRequire(path.resolve("package.json"))("fflate")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1472"
const out = path.resolve(process.argv[5] || "scratch/brand-reference-templates-2026-12-10/rendered-v1")
await mkdir(out, { recursive: true })

const checks = [], errors = [], externalRequests = [], failedRequests = [], consoleMessages = [], screenshots = [], downloads = [], templates = [], layouts = [], lifecycle = [], revisionEvidence = []
const check = (name, value) => { assert.ok(value, name); checks.push(name) }
const sourcePaths = ["src/lib/brand-reference-templates.ts", "src/lib/brand-identity-kit.ts", "src/lib/brand-identity-canvas.ts", "src/lib/brand-identity-preflight.ts", "src/components/project/BrandIdentityGenerator.tsx", "src/styles/brand-identity-generator.css", "tests/fixtures/brand-client-rollout.html", "scripts/verify-brand-reference-templates.mjs"]
const hashInputs = async () => Object.fromEntries(await Promise.all(sourcePaths.map(async file => [file, createHash("sha256").update(await readFile(file)).digest("hex")])))
const inputsBefore = await hashInputs()
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true })
const page = await context.newPage()
page.setDefaultTimeout(20000)
page.on("pageerror", error => errors.push(error.message))
page.on("request", request => { if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== new URL(origin).origin) externalRequests.push(request.url()) })
page.on("requestfailed", request => failedRequests.push({ url: request.url(), failure: request.failure() }))
page.on("console", message => consoleMessages.push({ type: message.type(), text: message.text() }))
page.on("crash", () => lifecycle.push({ event: "crash", at: new Date().toISOString() }))
page.on("framenavigated", frame => { if (frame === page.mainFrame()) lifecycle.push({ event: "navigation", url: frame.url(), at: new Date().toISOString() }) })
const main = () => page.locator(".identity-generator-artwork > .identity-canvas-editor")
const generator = () => page.locator(".identity-generator")
const canvasId = () => main().locator(".identity-canvas").getAttribute("data-canvas-id")
const currentSvg = () => main().locator(".identity-canvas > img").evaluate(image => decodeURIComponent(image.src.split(",")[1]))
const readDraft = () => page.evaluate(() => JSON.parse(localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`))?.draft)
const recipe = async () => (await readDraft()).identityRecipe
const withoutTemplate = value => { const { referenceTemplateId: _referenceTemplateId, referenceTemplateVersion: _referenceTemplateVersion, ...rest } = value; return rest }
const layoutFor = (template, version) => version === 1 ? { version, title: template.title, description: template.description, slots: template.slots } : template.layouts?.find(layout => layout.version === version)
const canvasFor = (template, version) => `reference-${template.id}${version === 1 ? "" : `-v${version}`}`
const idle = async () => {
  await page.locator(".brand-studio[aria-busy=false][data-preview-state=ready]").waitFor()
  await page.locator(".identity-generator[aria-busy=false]").waitFor()
  await page.waitForFunction(() => { const image = document.querySelector(".identity-generator-artwork .identity-canvas > img"); return image?.complete && image.naturalWidth > 0 })
}
const studio = async () => {
  if (!await page.locator(".brand-studio").count()) {
    const tab = page.getByRole("tab", { name: "Studio", exact: true })
    if (await tab.count()) await tab.click()
    else await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  }
  await idle()
}
const choose = async id => { await page.getByLabel("Reference template", { exact: true }).selectOption(id); await idle() }
const chooseLayout = async version => { await page.getByLabel("Template layout", { exact: true }).selectOption(String(version)); await idle() }
const screenshot = async name => { const file = path.join(out, `${name}.png`); await page.locator(".identity-generator").screenshot({ path: file }); screenshots.push(file); return file }
const download = async (label, name) => {
  const pending = page.waitForEvent("download")
  await page.getByRole("button", { name: label, exact: true }).click()
  const item = await pending, file = path.join(out, name)
  await item.saveAs(file); downloads.push(file); await idle(); return file
}
const layers = () => main().getByLabel("Canvas element", { exact: true }).locator("option").evaluateAll(options => options.map(option => ({ id: option.value, label: option.textContent })))
const selectLayer = id => main().getByLabel("Canvas element", { exact: true }).selectOption(id)
const number = async (label, value) => { const control = main().getByLabel(`Element ${label}`, { exact: true }); await control.fill(String(value)); await control.press("Enter"); await idle() }
const svgInspection = source => page.evaluate(source => {
  const parsed = new DOMParser().parseFromString(source, "image/svg+xml"), svg = parsed.documentElement
  const mounted = document.importNode(svg, true)
  mounted.setAttribute("style", "position:fixed;left:-20000px;top:0;pointer-events:none")
  document.body.append(mounted)
  const applicationShapes = [...mounted.querySelectorAll("[data-application-shape]")].map(element => {
    const box = element.getBBox(), slotId = element.closest("[data-reference-slot]").getAttribute("data-reference-slot")
    return { shape: element.getAttribute("data-application-shape"), slotId, x: box.x, y: box.y, width: box.width, height: box.height }
  })
  const bag = mounted.querySelector('[data-reference-slot="bag-application"]')
  const bagBody = bag?.querySelector('[data-identity-element^="artwork-"] path')
  const bagName = bag?.querySelector("text"), bagNameBox = bagName?.getBBox()
  const bagPrint = bagNameBox ? {
    x: bagNameBox.x, y: bagNameBox.y, width: bagNameBox.width, height: bagNameBox.height,
    inside: Boolean(bagBody && [
      { x: bagNameBox.x, y: bagNameBox.y },
      { x: bagNameBox.x + bagNameBox.width, y: bagNameBox.y },
      { x: bagNameBox.x, y: bagNameBox.y + bagNameBox.height },
      { x: bagNameBox.x + bagNameBox.width, y: bagNameBox.y + bagNameBox.height },
    ].every(point => bagBody.isPointInFill(point))),
  } : undefined
  const packagingPrints = [...mounted.querySelectorAll('[data-reference-role="application"]')].flatMap(panel => {
    const slotId = panel.getAttribute("data-reference-slot")
    if (!/bag|product|merchandise|packaging/.test(slotId) || panel.querySelector("[data-reference-application-role], image")) return []
    const body = panel.querySelector('[data-identity-element^="artwork-"] path')
    const label = panel.querySelector("text"), bounds = label?.getBBox()
    if (!bounds) return []
    return [{ slotId, x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, inside: Boolean(body && [
      { x: bounds.x, y: bounds.y }, { x: bounds.x + bounds.width, y: bounds.y },
      { x: bounds.x, y: bounds.y + bounds.height }, { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
      { x: bounds.x + bounds.width / 2, y: bounds.y }, { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height },
    ].every(point => body.isPointInFill(point))) }]
  })
  const applicationContexts = [...mounted.querySelectorAll("[data-reference-context]")].map(element => {
    const box = element.getBBox(), slotId = element.closest("[data-reference-slot]").getAttribute("data-reference-slot")
    const elements = [...element.querySelectorAll("[data-identity-element]")].map(node => {
      const bounds = node.getBBox(), text = node.querySelector("text"), lines = text ? [...text.querySelectorAll("tspan")] : []
      return { id: node.getAttribute("data-identity-element"), x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, transform: node.getAttribute("transform"), fill: node.querySelector("[fill]")?.getAttribute("fill"), text: lines.length ? lines.map(line => line.textContent).join(" ") : text?.textContent }
    })
    return { context: element.getAttribute("data-reference-context"), slotId, x: box.x, y: box.y, width: box.width, height: box.height, elements }
  })
  mounted.remove()
  const ids = [...parsed.querySelectorAll("[id]")].map(element => element.id)
  const references = [...parsed.querySelectorAll("*")].flatMap(element => [...element.attributes].flatMap(attribute => {
    const values = [...attribute.value.matchAll(/url\(\s*#([^\s)]+)\s*\)/g)].map(match => match[1])
    if (attribute.localName === "href" && attribute.value.startsWith("#")) values.push(attribute.value.slice(1))
    return values
  }))
  return { parseError: Boolean(parsed.querySelector("parsererror")), width: Number(svg.getAttribute("width")), height: Number(svg.getAttribute("height")), slots: parsed.querySelectorAll("[data-reference-slot]").length, editable: parsed.querySelectorAll("[data-identity-element]").length, text: parsed.querySelectorAll("text").length, vectors: parsed.querySelectorAll("path,rect,circle,ellipse,polygon").length, scripts: parsed.querySelectorAll("script,foreignObject").length, duplicateIds: ids.filter((id, index) => ids.indexOf(id) !== index), unresolved: references.filter(id => !ids.includes(id)), externalImages: [...parsed.querySelectorAll("image")].map(image => image.getAttribute("href")).filter(value => value && !value.startsWith("data:")), applicationShapes, bagPrint, packagingPrints, applicationContexts }
}, source)
const rasterComparison = async (file, source) => page.evaluate(async ({ bytes, source }) => {
  const actual = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/png" }))
  const url = URL.createObjectURL(new Blob([source], { type: "image/svg+xml;charset=utf-8" }))
  const image = new Image(), actualCanvas = document.createElement("canvas"), expectedCanvas = document.createElement("canvas")
  try {
    image.src = url; await image.decode()
    actualCanvas.width = expectedCanvas.width = actual.width; actualCanvas.height = expectedCanvas.height = actual.height
    const left = actualCanvas.getContext("2d"), right = expectedCanvas.getContext("2d")
    left.drawImage(actual, 0, 0); right.drawImage(image, 0, 0, actual.width, actual.height)
    const a = left.getImageData(0, 0, actual.width, actual.height).data, b = right.getImageData(0, 0, actual.width, actual.height).data
    let differentPixels = 0, maxChannelDelta = 0
    for (let offset = 0; offset < a.length; offset += 4) {
      const delta = Math.max(Math.abs(a[offset] - b[offset]), Math.abs(a[offset + 1] - b[offset + 1]), Math.abs(a[offset + 2] - b[offset + 2]), Math.abs(a[offset + 3] - b[offset + 3]))
      if (delta) { differentPixels++; maxChannelDelta = Math.max(maxChannelDelta, delta) }
    }
    return { width: actual.width, height: actual.height, expectedWidth: image.naturalWidth, expectedHeight: image.naturalHeight, differentPixels, maxChannelDelta }
  } finally { actual.close(); URL.revokeObjectURL(url); actualCanvas.width = expectedCanvas.width = 0; actualCanvas.height = expectedCanvas.height = 0 }
}, { bytes: [...await readFile(file)], source })
const geometry = async (phase, width) => {
  const result = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, generatorWidth: document.querySelector(".identity-generator").getBoundingClientRect().width, controls: [...document.querySelectorAll(".identity-reference-control select,.identity-reference-control button")].map(element => ({ width: element.getBoundingClientRect().width, left: element.getBoundingClientRect().left, right: element.getBoundingClientRect().right })) }))
  layouts.push({ phase, ...result })
  check(`${phase} fits ${width}px with usable reference controls`, result.scrollWidth <= width + 1 && result.controls.every(control => control.width >= 80 && control.left >= -1 && control.right <= width + 1))
}
const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]))
const relativeLink = file => path.relative(out, file).split(path.sep).map(encodeURIComponent).join("/")
let failure, catalog = [], zipEvidence, inputsAfter
try {
  await page.goto(`${origin}/tests/fixtures/brand-client-rollout.html?binaryAssets=1`, { waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await page.getByLabel("Brand / business name", { exact: true }).fill("Northstar Studio")
  await studio()
  for (const [label, value] of [["Identity name", "Northstar Studio"], ["Brand line", "Clear ideas. Lasting identity."], ["Campaign headline", "Good work deserves a clear identity."], ["Industry", "Independent design studio"], ["Audience", "Independent businesses building their next chapter."]]) { await generator().getByLabel(label, { exact: true }).fill(value); await idle() }
  for (const [label, value] of [["Accent", "#dc5e3c"], ["Paper", "#f4f3ed"], ["Ink", "#222831"]]) { await generator().getByLabel(`${label} identity color`, { exact: true }).fill(value); await idle() }
  const baseCanvas = await canvasId(), baseText = (await layers()).find(item => item.id.startsWith("text-") && item.label === "Northstar Studio")
  check("The existing identity has an editable name before choosing a reference", Boolean(baseText))
  await selectLayer(baseText.id); await number("X", 9)
  const baseline = await recipe()
  catalog = await page.evaluate(async () => (await import("/src/lib/brand-reference-templates.ts")).IDENTITY_REFERENCE_TEMPLATES)
  check("The real editor lists all twelve reference templates and None", catalog.length === 12 && await page.getByLabel("Reference template", { exact: true }).locator("option").count() === 13)
  for (const template of catalog) {
    await choose(template.id)
    const selected = await recipe(), version = selected.referenceTemplateVersion ?? 1, layout = layoutFor(template, version), expectedCanvasId = canvasFor(template, version), source = await currentSvg()
    check(`${template.id}: selected layout version is available`, Boolean(layout))
    check(`${template.id}: selection preserves copy, palette, direction, composition and all canvas edits`, isDeepStrictEqual(withoutTemplate(selected), withoutTemplate(baseline)))
    const details = (await page.locator(".identity-reference-details").innerText()).replace(/\s+/g, " ").trim(), sourceFilename = template.sourceFile.replace(/\s+/g, " ").trim()
    check(`${template.id}: choosing opens its actual editable canvas and source attribution`, await canvasId() === expectedCanvasId && details.includes(sourceFilename) && (!template.layouts?.length || await page.getByLabel("Template layout", { exact: true }).inputValue() === String(version)))
    const inspection = await svgInspection(source)
    check(`${template.id} v${version}: self-contained editable SVG retains every reference panel`, !inspection.parseError && inspection.width === template.width && inspection.height === template.height && inspection.slots === layout.slots.length && inspection.editable > layout.slots.length && inspection.text > 0 && inspection.vectors > 0 && inspection.scripts === 0 && inspection.duplicateIds.length === 0 && inspection.unresolved.length === 0 && inspection.externalImages.length === 0)
    if (version >= 2 && ["elevate", "retech", "premium-mockup"].includes(template.id)) {
      const expectedPrints = template.id === "premium-mockup" ? 2 : 1
      check(`${template.id} v${version}: names remain inside every tapered packaging face`, inspection.packagingPrints.length === expectedPrints && inspection.packagingPrints.every(print => print.inside))
    }
    if (template.id === "inova") {
      const bottle = inspection.applicationShapes.find(shape => shape.shape === "reusable-bottle")
      check(`INOVA v${version} bottle silhouette stays inside its panel with positive painted bounds`, Boolean(bottle && bottle.width > 0 && bottle.height > 0 && bottle.x >= 0 && bottle.y >= 0))
      if (version >= 2) check(`INOVA v${version} bottle silhouette uses a tall, product-scale proportion`, Boolean(bottle && bottle.width / bottle.height >= .3 && bottle.width / bottle.height <= .56))
      if (version >= 2) check(`INOVA v${version} bag print stays inside the tapered face`, inspection.bagPrint?.inside === true)
      const expectedShapes = version >= 2 ? ["reusable-bottle", "t-shirt"] : ["reusable-bottle", "crewneck"]
      check(`INOVA v${version} bottle and apparel silhouettes match their roles and stay inside their panels`, inspection.applicationShapes.length === 2 && expectedShapes.every(role => inspection.applicationShapes.some(shape => shape.shape === role)) && inspection.applicationShapes.every(shape => {
        const slot = layout.slots.find(slot => slot.id === shape.slotId)
        return slot && [shape.x, shape.y, shape.width, shape.height].every(Number.isFinite) && shape.width > 0 && shape.height > 0 && shape.x >= slot.x && shape.y >= slot.y && shape.x + shape.width <= slot.x + slot.width + .01 && shape.y + shape.height <= slot.y + slot.height + .01
      }))
      if (version === 3) {
        const expectedContexts = [["card-application", "paired-cards", 5], ["signage-application", "architectural-sign", 6], ["mobile-application", "app-icon-device", 6]]
        check("INOVA v3 exposes exactly its three distinct editable application contexts", inspection.applicationContexts.length === expectedContexts.length && expectedContexts.every(([slotId, context, planeCount]) => {
          const actual = inspection.applicationContexts.find(item => item.slotId === slotId && item.context === context)
          const slot = layout.slots.find(item => item.id === slotId)
          return actual && slot && actual.elements.filter(item => item.id.startsWith("shape-")).length === planeCount && actual.elements.some(item => item.id.startsWith("text-")) && actual.x >= slot.x - .01 && actual.y >= slot.y - .01 && actual.x + actual.width <= slot.x + slot.width + .01 && actual.y + actual.height <= slot.y + slot.height + .01
        }))
        check("INOVA v3 context material and printing nodes have separate unique editable addresses", inspection.applicationContexts.every(item => item.elements.every(node => [node.x, node.y, node.width, node.height].every(Number.isFinite) && node.width > 0 && node.height > 0)) && new Set(inspection.applicationContexts.flatMap(item => item.elements.map(node => node.id))).size === inspection.applicationContexts.reduce((count, item) => count + item.elements.length, 0))
      }
    }
    const svg = await download("Page SVG", `${expectedCanvasId}.svg`)
    check(`${template.id} v${version}: actual SVG export matches the visible artwork byte for byte`, await readFile(svg, "utf8") === source)
    const png = await download("Page PNG", `${expectedCanvasId}.png`), raster = await rasterComparison(png, source)
    // Separate Chromium raster paths can shift a few antialiased edge pixels. Keep the allowance below 0.005% of the page, with at most a two-level channel delta.
    const maxDifferentPixels = Math.max(16, Math.ceil(template.width * template.height * 0.00005))
    const rasterMatches = raster.width === template.width && raster.height === template.height && raster.expectedWidth === template.width && raster.expectedHeight === template.height && raster.differentPixels <= maxDifferentPixels && raster.maxChannelDelta <= 2
    if (!rasterMatches) throw new Error(`${template.id}: exported PNG and SVG raster differ: ${JSON.stringify(raster)}`)
    check(`${template.id} v${version}: actual PNG export matches the SVG render at template dimensions`, rasterMatches)
    const original = path.resolve("wanted result", template.sourceFile)
    check(`${template.id}: original reference link stays inside wanted result`, path.dirname(original) === path.resolve("wanted result"))
    await access(original)
    const ui = await screenshot(`reference-${template.id}-v${version}-desktop`)
    await page.setViewportSize({ width: 390, height: 1000 }); await idle(); await geometry(`${template.id} v${version}`, 390)
    const narrow = await screenshot(`reference-${template.id}-v${version}-narrow`)
    await page.setViewportSize({ width: 1440, height: 1040 }); await idle()
    templates.push({ ...template, svg, png, original, ui, narrow, inspection, raster })
    console.log(`Rendered and exported ${template.id} v${version}.`)
  }

  const inova = catalog.find(template => template.id === "inova")
  check("INOVA is available for explicit v1 and v2 canvas switching", Boolean(inova?.layouts?.some(layout => layout.version === 2)))
  await choose("inova")
  await chooseLayout(1)
  const inovaV1Before = await recipe(), inovaV1Canvas = await canvasId(), inovaV1Text = (await layers()).find(item => item.id.startsWith("text-"))
  check("Selecting INOVA v1 preserves the original unversioned canvas address", inovaV1Before.referenceTemplateVersion === 1 && inovaV1Canvas === "reference-inova" && Boolean(inovaV1Text))
  await main().locator(`[data-element-id="${inovaV1Text.id}"]`).dblclick()
  await main().getByLabel("Edit canvas text", { exact: true }).fill("INOVA saved in first layout")
  await main().getByRole("button", { name: "Apply text", exact: true }).click(); await idle()
  const inovaV1Edited = await recipe(), inovaV1Svg = await currentSvg()
  check("INOVA v1 edit is stored under its legacy canvas key", inovaV1Edited.canvasEdits?.["reference-inova"]?.[inovaV1Text.id]?.text === "INOVA saved in first layout")
  await chooseLayout(2)
  const inovaV2Canvas = await canvasId(), inovaV2Before = await recipe(), inovaV2Text = (await layers()).find(item => item.id.startsWith("text-"))
  check("Switching to INOVA v2 opens a separate canvas and retains the v1 edit", inovaV2Canvas === "reference-inova-v2" && inovaV2Before.referenceTemplateVersion === 2 && isDeepStrictEqual(inovaV2Before.canvasEdits, inovaV1Edited.canvasEdits) && await currentSvg() !== inovaV1Svg && Boolean(inovaV2Text))
  await main().locator(`[data-element-id="${inovaV2Text.id}"]`).dblclick()
  await main().getByLabel("Edit canvas text", { exact: true }).fill("INOVA saved in second layout")
  await main().getByRole("button", { name: "Apply text", exact: true }).click(); await idle()
  const inovaV2Edited = await recipe(), inovaV2Svg = await currentSvg()
  check("INOVA v2 edit is saved independently under its revision-specific key", inovaV2Edited.canvasEdits?.["reference-inova-v2"]?.[inovaV2Text.id]?.text === "INOVA saved in second layout" && inovaV2Edited.canvasEdits?.["reference-inova"]?.[inovaV1Text.id]?.text === "INOVA saved in first layout")
  await chooseLayout(1)
  check("Switching back restores the exact v1 artwork and edit", await canvasId() === "reference-inova" && await currentSvg() === inovaV1Svg && isDeepStrictEqual((await recipe()).canvasEdits, inovaV2Edited.canvasEdits))
  await chooseLayout(2)
  check("Returning to v2 restores its exact artwork and independent edit", await canvasId() === "reference-inova-v2" && await currentSvg() === inovaV2Svg)
  const inovaSvgFile = await download("Page SVG", "reference-inova-v2.svg")
  check("INOVA v2 actual SVG download preserves its edited master", await readFile(inovaSvgFile, "utf8") === inovaV2Svg)
  const inovaArchive = await download("Export editable kit", "inova-v2-editable-kit.zip"), inovaFiles = unzipSync(new Uint8Array(await readFile(inovaArchive)))
  const inovaMetadata = JSON.parse(strFromU8(inovaFiles["reference-template.json"])), inovaManifest = JSON.parse(strFromU8(inovaFiles["manifest.json"]))
  check("INOVA v2 ZIP metadata points at the selected revision and exact editable SVG", inovaMetadata.layoutVersion === 2 && inovaMetadata.canvasId === "reference-inova-v2" && inovaMetadata.artwork === "scenes/reference-inova-v2.svg" && strFromU8(inovaFiles[inovaMetadata.artwork]) === inovaV2Svg && isDeepStrictEqual(inovaMetadata.slots, layoutFor(inova, 2).slots) && inovaManifest.graphicSystem.referenceTemplateLayoutVersion === 2 && inovaManifest.graphicSystem.referenceTemplateCanvasId === "reference-inova-v2" && isDeepStrictEqual(inovaManifest.graphicSystem.referenceTemplate.slots, inovaMetadata.slots) && inovaManifest.scenes.some(scene => scene.id === "reference-inova-v2"))
  const inovaBeforeReload = await readDraft()
  await page.reload({ waitUntil: "commit", timeout: 60000 }); await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 }); await studio()
  check("Reload restores selected INOVA v2 plus independent v1/v2 edits", isDeepStrictEqual(await readDraft(), inovaBeforeReload) && await canvasId() === "reference-inova-v2" && await currentSvg() === inovaV2Svg && (await recipe()).canvasEdits?.["reference-inova"]?.[inovaV1Text.id]?.text === "INOVA saved in first layout")
  revisionEvidence.push({ version: 2, svg: inovaSvgFile, archive: inovaArchive, metadata: inovaMetadata, recipe: inovaV2Edited })

  check("INOVA offers a separately versioned contextual-application layout", Boolean(inova.layouts?.some(layout => layout.version === 3)))
  await chooseLayout(3)
  const inovaV3Before = await recipe(), inovaV3InitialSvg = await currentSvg(), inovaV3InitialInspection = await svgInspection(inovaV3InitialSvg)
  check("INOVA v3 opens its own canvas and preserves all existing v1/v2 edits", await canvasId() === "reference-inova-v3" && inovaV3Before.referenceTemplateVersion === 3 && isDeepStrictEqual(inovaV3Before.canvasEdits, inovaV2Edited.canvasEdits))
  const contextEdits = []
  for (const [label, contextName, dx, dy, fill] of [["Business card front", "paired-cards", 3, 2, "#ded9d1"], ["Exterior sign face", "architectural-sign", -3, 2, "#343b44"], ["Application icon tile", "app-icon-device", 2, -3, "#c15946"]]) {
    const element = (await layers()).find(item => item.label === label)
    const contextNode = inovaV3InitialInspection.applicationContexts.find(item => item.context === contextName)?.elements.find(item => item.id === element?.id)
    check(`INOVA v3 ${label} is a separately selectable material inside the expected context`, Boolean(element && contextNode?.id.startsWith("shape-")))
    await selectLayer(element.id)
    await number("X", dx); await number("Y", dy)
    await main().getByLabel("Element color", { exact: true }).fill(fill); await idle()
    const updated = await recipe(), patch = updated.canvasEdits?.["reference-inova-v3"]?.[element.id]
    const rendered = (await svgInspection(await currentSvg())).applicationContexts.find(item => item.context === contextName)?.elements.find(item => item.id === element.id)
    check(`INOVA v3 ${label} position and material edits reach the saved recipe and actual SVG`, patch?.dx === dx && patch.dy === dy && patch.fill === fill && rendered?.fill === fill && rendered.transform?.startsWith(`translate(${dx} ${dy})`))
    check(`INOVA v3 ${label} edits preserve the complete v1 and v2 edit maps`, isDeepStrictEqual(updated.canvasEdits?.["reference-inova"], inovaV2Edited.canvasEdits?.["reference-inova"]) && isDeepStrictEqual(updated.canvasEdits?.["reference-inova-v2"], inovaV2Edited.canvasEdits?.["reference-inova-v2"]))
    contextEdits.push({ label, context: contextName, id: element.id, dx, dy, fill })
  }
  const contextText = inovaV3InitialInspection.applicationContexts.find(item => item.context === "app-icon-device")?.elements.find(item => item.id.startsWith("text-"))
  check("INOVA v3 device context exposes live editable printing", Boolean(contextText))
  await selectLayer(contextText.id)
  await main().getByRole("button", { name: "Edit selected text", exact: true }).click()
  await main().getByLabel("Edit canvas text", { exact: true }).fill("Northstar app study")
  await main().getByRole("button", { name: "Apply text", exact: true }).click(); await idle()
  const inovaV3Edited = await recipe(), inovaV3Svg = await currentSvg(), inovaV3Inspection = await svgInspection(inovaV3Svg)
  check("INOVA v3 material edits and device printing coexist in its independent canvas", inovaV3Edited.canvasEdits?.["reference-inova-v3"]?.[contextText.id]?.text === "Northstar app study" && contextEdits.every(item => isDeepStrictEqual(inovaV3Edited.canvasEdits?.["reference-inova-v3"]?.[item.id], { dx: item.dx, dy: item.dy, fill: item.fill })) && inovaV3Inspection.applicationContexts.find(item => item.context === "app-icon-device")?.elements.some(item => item.id === contextText.id && item.text === "Northstar app study"))
  await chooseLayout(1)
  check("INOVA v1 remains byte-exact after contextual material and text edits", await canvasId() === "reference-inova" && await currentSvg() === inovaV1Svg)
  await chooseLayout(2)
  check("INOVA v2 remains byte-exact after contextual material and text edits", await canvasId() === "reference-inova-v2" && await currentSvg() === inovaV2Svg)
  await chooseLayout(3)
  check("Returning to INOVA v3 restores exact contextual artwork and all saved revisions", await canvasId() === "reference-inova-v3" && await currentSvg() === inovaV3Svg && isDeepStrictEqual(await recipe(), inovaV3Edited))
  const inovaV3SvgFile = await download("Page SVG", "reference-inova-v3-edited.svg")
  check("INOVA v3 actual SVG export preserves every contextual edit byte for byte", await readFile(inovaV3SvgFile, "utf8") === inovaV3Svg)
  const inovaV3PngFile = await download("Page PNG", "reference-inova-v3-edited.png"), inovaV3Raster = await rasterComparison(inovaV3PngFile, inovaV3Svg)
  check("INOVA v3 actual PNG export matches the edited contextual SVG at exact board dimensions", inovaV3Raster.width === inova.width && inovaV3Raster.height === inova.height && inovaV3Raster.expectedWidth === inova.width && inovaV3Raster.expectedHeight === inova.height && inovaV3Raster.differentPixels <= Math.max(16, Math.ceil(inova.width * inova.height * 0.00005)) && inovaV3Raster.maxChannelDelta <= 2)
  const inovaV3Archive = await download("Export editable kit", "inova-v3-contextual-editable-kit.zip"), inovaV3Files = unzipSync(new Uint8Array(await readFile(inovaV3Archive)))
  const inovaV3Metadata = JSON.parse(strFromU8(inovaV3Files["reference-template.json"])), inovaV3Manifest = JSON.parse(strFromU8(inovaV3Files["manifest.json"])), inovaV3ExportedRecipe = JSON.parse(strFromU8(inovaV3Files["recipe.json"]))
  const inovaV3ManifestScene = inovaV3Manifest.scenes.find(scene => scene.id === "reference-inova-v3")
  check("INOVA v3 actual ZIP retains its exact recipe, context metadata and editable SVG", isDeepStrictEqual(inovaV3ExportedRecipe, inovaV3Edited) && inovaV3Metadata.layoutVersion === 3 && inovaV3Metadata.canvasId === "reference-inova-v3" && inovaV3Metadata.artwork === "scenes/reference-inova-v3.svg" && strFromU8(inovaV3Files[inovaV3Metadata.artwork]) === inovaV3Svg && isDeepStrictEqual(inovaV3Metadata.slots, layoutFor(inova, 3).slots) && inovaV3Manifest.graphicSystem.referenceTemplateLayoutVersion === 3 && inovaV3Manifest.graphicSystem.referenceTemplateCanvasId === "reference-inova-v3" && isDeepStrictEqual(inovaV3Manifest.graphicSystem.referenceTemplate.slots, inovaV3Metadata.slots))
  check("INOVA v3 ZIP scene preserves each material node and the live edited device text", Boolean(inovaV3ManifestScene) && contextEdits.every(item => inovaV3ManifestScene.elements.some(element => element.id === item.id && element.label === item.label && element.kind === "shape" && element.fill === item.fill)) && inovaV3ManifestScene.elements.some(element => element.id === contextText.id && element.kind === "text" && element.text === "Northstar app study"))
  const inovaV3BeforeReload = await readDraft()
  await page.reload({ waitUntil: "commit", timeout: 60000 }); await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 }); await studio()
  check("Reload restores selected INOVA v3 and the exact independent v1/v2/v3 recipe", isDeepStrictEqual(await readDraft(), inovaV3BeforeReload) && await canvasId() === "reference-inova-v3" && await currentSvg() === inovaV3Svg && isDeepStrictEqual(await recipe(), inovaV3Edited))
  for (const [version, expectedSvg] of [[1, inovaV1Svg], [2, inovaV2Svg], [3, inovaV3Svg]]) {
    await chooseLayout(version)
    check(`Reload retains exact saved INOVA v${version} artwork independently`, await currentSvg() === expectedSvg)
  }
  const inovaV3Screenshot = await screenshot("reference-inova-v3-contexts-edited")
  revisionEvidence.push({ version: 3, svg: inovaV3SvgFile, png: inovaV3PngFile, archive: inovaV3Archive, screenshot: inovaV3Screenshot, metadata: inovaV3Metadata, recipe: inovaV3Edited, contexts: inovaV3Inspection.applicationContexts, contextEdits, raster: inovaV3Raster })

  await choose(catalog[0].id)
  const beforePalette = await recipe()
  await page.getByRole("button", { name: "Use template palette", exact: true }).click(); await idle()
  const afterPalette = await recipe()
  check("Explicit palette adoption updates only accent, paper and ink", isDeepStrictEqual(afterPalette, { ...beforePalette, accent: catalog[0].accent, paper: catalog[0].paper, ink: catalog[0].ink }))
  await page.getByRole("button", { name: "Undo board edit", exact: true }).click(); await idle()
  check("Undo reverses the complete explicit palette adoption", isDeepStrictEqual(await recipe(), beforePalette))
  await page.getByRole("button", { name: "Redo board edit", exact: true }).click(); await idle()
  check("Redo reapplies the complete explicit palette adoption", isDeepStrictEqual(await recipe(), afterPalette))

  const text = (await layers()).find(item => item.id.startsWith("text-") && item.label === "Northstar Studio")
  check("The reference signature exposes live editable text", Boolean(text))
  await main().locator(`[data-element-id="${text.id}"]`).dblclick()
  const editedText = "Northstar & Orbit <studio>"
  await main().getByLabel("Edit canvas text", { exact: true }).fill(editedText)
  await main().getByRole("button", { name: "Apply text", exact: true }).click(); await idle()
  await number("X", 17); await number("Y", 11)
  await main().getByLabel("Element color", { exact: true }).fill("#d24673"); await idle()
  const edited = await recipe(), editedSvg = await currentSvg(), referenceCanvas = await canvasId(), patch = edited.canvasEdits?.[referenceCanvas]?.[text.id]
  check("Double-click editing, moving and recoloring persist independently in the reference page", patch?.text === editedText && patch.dx === 17 && patch.dy === 11 && patch.fill === "#d24673" && edited.name === baseline.name && isDeepStrictEqual(edited.canvasEdits[baseCanvas], baseline.canvasEdits[baseCanvas]))
  check("Edited reference SVG escapes user text and retains editable vectors", editedSvg.includes("&lt;studio&gt;") && editedSvg.includes("#d24673") && (await svgInspection(editedSvg)).scripts === 0)
  await screenshot("reference-serro-edited")
  await choose(catalog[1].id)
  check("Switching references keeps both template and prior canvas edits", isDeepStrictEqual((await recipe()).canvasEdits, edited.canvasEdits) && !(await currentSvg()).includes("&lt;studio&gt;"))
  await choose(catalog[0].id)
  check("Returning to a reference restores its exact edited SVG", isDeepStrictEqual(await recipe(), edited) && await currentSvg() === editedSvg)
  await page.getByRole("button", { name: "Undo board edit", exact: true }).click(); await idle()
  check("Undo restores the previous template selection without losing edits", (await recipe()).referenceTemplateId === catalog[1].id && await canvasId() === canvasFor(catalog[1], (await recipe()).referenceTemplateVersion ?? 1) && isDeepStrictEqual((await recipe()).canvasEdits, edited.canvasEdits))
  await page.getByRole("button", { name: "Redo board edit", exact: true }).click(); await idle()
  check("Redo restores the selected template and its saved page edits", isDeepStrictEqual(await recipe(), edited) && await canvasId() === referenceCanvas)
  await choose("")
  check("None removes only the reference selection and retains every saved edit", isDeepStrictEqual(await recipe(), withoutTemplate(edited)) && !String(await canvasId()).startsWith("reference-"))
  await choose(catalog[0].id)
  const beforeReload = await readDraft()
  await page.reload({ waitUntil: "commit", timeout: 60000 }); await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 }); await studio()
  check("Reload recovers the exact draft and opens its selected reference with edits", isDeepStrictEqual(await readDraft(), beforeReload) && await canvasId() === referenceCanvas && await currentSvg() === editedSvg && await page.getByLabel("Reference template", { exact: true }).inputValue() === catalog[0].id)
  const editedSvgFile = await download("Page SVG", "reference-serro-edited.svg")
  check("The edited actual SVG export preserves all visible canvas changes", await readFile(editedSvgFile, "utf8") === editedSvg)
  const archive = await download("Export editable kit", "reference-template-editable-kit.zip"), files = unzipSync(new Uint8Array(await readFile(archive)))
  const exportedRecipe = JSON.parse(strFromU8(files["recipe.json"])), metadata = JSON.parse(strFromU8(files["reference-template.json"])), manifest = JSON.parse(strFromU8(files["manifest.json"]))
  check("The actual ZIP recipe matches the exact recovered selected template and edits", isDeepStrictEqual(exportedRecipe, edited))
  check("The actual ZIP includes matching reference metadata, artwork and manifest scene", metadata.id === catalog[0].id && metadata.sourceFile === catalog[0].sourceFile && metadata.canvasId === referenceCanvas && metadata.artwork === `scenes/${referenceCanvas}.svg` && strFromU8(files[metadata.artwork]) === editedSvg && manifest.scenes.some(scene => scene.id === referenceCanvas && scene.elements.some(element => element.id === text.id && element.text === editedText)))
  check("The actual ZIP keeps reference photos and logos out of the template assets", metadata.treatment.includes("Original reference logos") && !Object.keys(files).some(name => catalog.some(template => name.endsWith(template.sourceFile))))
  zipEvidence = { archive, files: Object.keys(files), metadata, recipe: exportedRecipe }
  for (const width of [1920, 1536, 390]) { await page.setViewportSize({ width, height: 1080 }); await idle(); await geometry("recovered reference", width); await screenshot(`reference-recovered-${width}`) }
  check("The reference caption makes the omitted source artwork explicit", (await page.locator(".identity-artwork-caption").allTextContents()).some(text => text.includes("Original reference logos, photographs and lettering are not included")))
  check("No browser page exceptions", errors.length === 0)
  check("No external network requests", externalRequests.length === 0)
  check("No failed browser requests", failedRequests.length === 0)
  inputsAfter = await hashInputs()
  check("Verified source files stayed unchanged during the browser run", isDeepStrictEqual(inputsBefore, inputsAfter))
} catch (error) {
  failure = error.stack || String(error)
  await screenshot("failure").catch(() => {})
} finally {
  const gallery = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>FRIDAY editable reference templates</title><style>body{margin:0;padding:32px;font:16px/1.6 system-ui,sans-serif;color:#e9edf3;background:#15191f}main{max-width:1500px;margin:auto}h1{font-size:28px;line-height:1.2}p{max-width:80ch}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:24px}article{min-width:0;padding:20px;border:1px solid #3e4652;border-radius:16px;background:#202630}h2{font-size:19px}img{display:block;width:100%;height:540px;object-fit:contain;object-position:top;background:#101317}a{color:#bed3fa}nav{display:flex;flex-wrap:wrap;gap:12px}small{display:block;overflow-wrap:anywhere}</style><main><h1>Editable reference templates</h1><p>Actual BrandKit exports using the same Northstar Studio identity and palette. Each source reference is linked for comparison. Reference photographs, logos and lettering are not included. Text, shapes and generated graphics are editable; supplied images retain their original image content.</p><p>Browser result: ${failure ? "failed — inspect report.json" : "passed"}. This fixture verifies browser editing and exports; native storage and clipboard are mocked.</p><section>${templates.map(template => `<article><h2>${escapeHtml(template.title)}</h2><p>${escapeHtml(template.description)}</p><a href="${relativeLink(template.svg)}"><img loading="lazy" src="${relativeLink(template.png)}" alt="${escapeHtml(template.title)} exported from FRIDAY BrandKit"></a><nav><a href="${relativeLink(template.original)}">Original reference</a><a href="${relativeLink(template.svg)}">Editable SVG</a><a href="${relativeLink(template.png)}">Actual PNG</a><a href="${relativeLink(template.ui)}">Desktop editor</a><a href="${relativeLink(template.narrow)}">Narrow editor</a></nav><small>${escapeHtml(template.sourceFile)}</small></article>`).join("")}</section></main></html>`
  await writeFile(path.join(out, "index.html"), gallery)
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", checks: checks.length, names: checks, errors, externalRequests, failedRequests, consoleMessages, lifecycle, inputsBefore, inputsAfter, templates, layouts, screenshots, downloads, zipEvidence, revisionEvidence, failure, limits: ["Isolated Chromium fixture mocks native storage and clipboard; installed Windows behavior is not certified.", "References inform original editable layout compositions. Original reference logos, photographs and lettering are not template assets.", "System fonts are used in this fixture; destination SVG editor font compatibility and production readiness require separate review.", "The fixture does not expose a rejecting parent recipe callback; disabled controls are covered by focused UI tests."] }, null, 2))
  await browser.close()
}
if (failure) { console.error(failure); process.exitCode = 1 }
else console.log(`Passed ${checks.length} reference-template browser checks; ${templates.length} rendered templates; ${screenshots.length} screenshots; ${downloads.length} actual exports.`)
