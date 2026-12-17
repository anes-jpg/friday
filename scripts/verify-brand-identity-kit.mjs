import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"

const modules = process.argv[2] || "C:/Users/anesx/node_modules"
const require = createRequire(path.resolve(modules, "identity-verifier-loader.js"))
const { chromium } = require("playwright")
const projectRequire = createRequire(path.resolve("package.json"))
const { unzipSync, strFromU8 } = projectRequire("fflate")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1472"
const out = path.resolve(process.argv[5] || "scratch/brand-identity-kit-2026-12-08/rendered")
const pristineOnly = process.argv.includes("--pristine-only")
await mkdir(out, { recursive: true })
const checks = [], errors = [], externalRequests = [], screenshots = [], downloads = [], layouts = [], geometry = [], imageProbes = [], geometryFailures = [], guidelineChecks = [], classicBaseline = [], compositionChecks = [], textContinuityChecks = []
const lifecycle = [], consoleMessages = [], failedRequests = [], documentStates = [], developmentMessages = []
let failureEvidence
const credentialNames = "(?:token|access[-_]?token|refresh[-_]?token|api[-_]?key|key|auth|authorization|password|secret|client[-_]?secret|credential|session[-_]?(?:key|token))"
const credentialField = new RegExp(`^${credentialNames}$`, "i")
const credentialQuery = new RegExp(`([?&]${credentialNames}=)[^&#\\s"']*`, "gi")
const credentialJson = new RegExp(`("${credentialNames}"\\s*:\\s*")[^"]*`, "gi")
const redactDiagnostics = value => {
  if (typeof value === "string") return value.replace(credentialQuery, "$1[redacted]").replace(credentialJson, "$1[redacted]")
  if (Array.isArray(value)) return value.map(redactDiagnostics)
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, credentialField.test(key) ? "[redacted]" : redactDiagnostics(item)]))
  return value
}
const check = (name, value) => { assert.ok(value, name); checks.push(name) }
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true })
const page = await context.newPage()
page.on("pageerror", error => errors.push(error.message))
page.on("request", request => { if (!request.url().startsWith(origin) && /^https?:/.test(request.url())) externalRequests.push(request.url()) })
page.on("console", message => consoleMessages.push({ at: new Date().toISOString(), type: message.type(), text: message.text() }))
page.on("crash", () => lifecycle.push({ at: new Date().toISOString(), event: "crash" }))
page.on("close", () => lifecycle.push({ at: new Date().toISOString(), event: "close" }))
page.on("framenavigated", frame => lifecycle.push({ at: new Date().toISOString(), event: "framenavigated", url: frame.url() }))
page.on("requestfailed", request => failedRequests.push({ at: new Date().toISOString(), url: request.url(), failure: request.failure() }))
page.on("websocket", socket => socket.on("framereceived", event => developmentMessages.push({ at: new Date().toISOString(), url: socket.url(), payload: String(event.payload) })))
page.setDefaultTimeout(20000)
const documentState = async phase => {
  const state = await page.evaluate(() => ({ url: location.href, readyState: document.readyState, wasDiscarded: document.wasDiscarded, navigation: performance.getEntriesByType("navigation").map(entry => ({ type: entry.type, domComplete: entry.domComplete, responseEnd: entry.responseEnd })), contentLength: document.documentElement.outerHTML.length, rootChildren: document.getElementById("root")?.childElementCount, fixture: Boolean(window.rolloutFixture) }))
  documentStates.push({ phase, at: new Date().toISOString(), ...state }); return state
}
const screenshot = async name => { const file = path.join(out, name + ".png"); await page.screenshot({ path: file, fullPage: true }); screenshots.push(file) }
const generatorScreenshot = async name => { const file = path.join(out, name + ".png"); await page.locator(".identity-generator").screenshot({ path: file }); screenshots.push(file) }
const artworkScreenshot = async (source, name) => {
  await documentState(`before-artwork:${name}`)
  const art = await context.newPage()
  try { await art.setContent(source); await art.evaluate(() => document.fonts.ready); const file = path.join(out, name + ".png"); await art.locator("svg").screenshot({ path: file }); screenshots.push(file) }
  finally { await art.close() }
  await documentState(`after-artwork:${name}`)
}
const checkGeometry = (name, result) => { if (result.parseError || result.failures.length) geometryFailures.push(name); else checks.push(name) }
const idle = async () => {
  await page.locator(".brand-studio[aria-busy=false][data-preview-state=idle]").waitFor()
  await page.locator(".identity-generator[aria-busy=false]").waitFor()
  await page.waitForFunction(() => { const image = document.querySelector(".identity-generator-artwork .identity-canvas > img"); return image?.complete && image.naturalWidth > 0 })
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
const readDraft = () => page.evaluate(() => JSON.parse(localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`)).draft)
const currentSvg = () => page.locator(".identity-generator-artwork .identity-canvas > img").evaluate(image => decodeURIComponent(image.src.split(",")[1]))
const saveDownload = async (button, filename) => {
  const pending = page.waitForEvent("download")
  await button.click()
  const download = await pending, file = path.join(out, filename || download.suggestedFilename())
  await download.saveAs(file); downloads.push(file); await idle(); return file
}
const sceneGeometry = async (source, name) => {
  const result = await page.evaluate(async source => {
    const parsed = new DOMParser().parseFromString(source, "image/svg+xml")
    if (parsed.querySelector("parsererror")) return { parseError: parsed.querySelector("parsererror").textContent }
    const host = document.createElement("div")
    host.style.cssText = "position:fixed;left:-20000px;top:0;pointer-events:none"
    const svg = document.importNode(parsed.documentElement, true); host.append(svg); document.body.append(host)
    try {
      await document.fonts.ready
      const viewBox = svg.viewBox.baseVal
      const transformedBounds = (bounds, matrix) => {
        const corners = [[bounds.x, bounds.y], [bounds.x + bounds.width, bounds.y], [bounds.x, bounds.y + bounds.height], [bounds.x + bounds.width, bounds.y + bounds.height]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(matrix))
        return { x: Math.min(...corners.map(point => point.x)), y: Math.min(...corners.map(point => point.y)), right: Math.max(...corners.map(point => point.x)), bottom: Math.max(...corners.map(point => point.y)) }
      }
      const outsideCanvas = bounds => Boolean(bounds && (bounds.x < viewBox.x - 1 || bounds.y < viewBox.y - 1 || bounds.right > viewBox.x + viewBox.width + 1 || bounds.bottom > viewBox.y + viewBox.height + 1))
      const texts = Array.from(svg.querySelectorAll("text"), element => {
        const bounds = element.getBBox(), matrix = element.getCTM()
        const actual = transformedBounds(bounds, matrix)
        const box = element.getAttribute("data-identity-text-box")?.split(/\s+/).map(Number)
        const intended = box?.length === 4 ? transformedBounds({ x: box[0], y: box[1], width: box[2], height: box[3] }, matrix) : null
        // The raw glyph box must fit its own measured text box even when its
        // containing artwork deliberately crops that glyph at a graphic edge.
        const exceedsBox = intended && (actual.x < intended.x - 2 || actual.y < intended.y - 2 || actual.right > intended.right + 2 || actual.bottom > intended.bottom + 2)
        const clips = []
        let visible = actual
        for (let owner = element; owner && owner !== svg.parentElement; owner = owner.parentElement) {
          const reference = owner.getAttribute("clip-path")
          if (!reference) continue
          const clipId = reference.match(/^url\(\s*["']?#([^\s"')]+)["']?\s*\)$/)?.[1]
          const clip = clipId ? Array.from(svg.querySelectorAll("clipPath")).find(candidate => candidate.id === clipId) : null
          const rect = clip?.children.length === 1 && clip.firstElementChild.localName === "rect" ? clip.firstElementChild : null
          // Only explicit user-space rectangular clips are measured. Complex
          // or object-bounding-box clips cannot conceal an overflow failure.
          const supported = Boolean(rect && (!clip.hasAttribute("clipPathUnits") || clip.getAttribute("clipPathUnits") === "userSpaceOnUse"))
          let clipBounds = null
          if (supported) {
            let clipMatrix = owner.getCTM()
            const clipTransform = clip.transform?.baseVal.consolidate()?.matrix, rectTransform = rect.transform.baseVal.consolidate()?.matrix
            if (clipTransform) clipMatrix = clipMatrix.multiply(clipTransform)
            if (rectTransform) clipMatrix = clipMatrix.multiply(rectTransform)
            clipBounds = transformedBounds(rect.getBBox(), clipMatrix)
            if (visible) {
              const intersection = { x: Math.max(visible.x, clipBounds.x), y: Math.max(visible.y, clipBounds.y), right: Math.min(visible.right, clipBounds.right), bottom: Math.min(visible.bottom, clipBounds.bottom) }
              visible = intersection.right > intersection.x && intersection.bottom > intersection.y ? intersection : null
            }
          }
          clips.push({ clipId, supported, bounds: clipBounds })
        }
        return { text: element.textContent, actual, visible, intended, rawOutside: outsideCanvas(actual), outside: outsideCanvas(visible), exceedsBox, clipCount: clips.length, appliedClipCount: clips.filter(clip => clip.supported).length, clips }
      })
      const ids = Array.from(svg.querySelectorAll("[id]"), element => element.id)
      const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index)
      const references = Array.from(svg.querySelectorAll("*"), element => Array.from(element.attributes).flatMap(attribute => {
        const matches = Array.from(attribute.value.matchAll(/url\(\s*#([^\s)]+)\s*\)/g), match => match[1])
        if ((attribute.localName === "href" || attribute.name === "xlink:href") && attribute.value.startsWith("#")) matches.push(attribute.value.slice(1))
        return matches
      })).flat()
      const unresolvedReferences = references.filter(id => !ids.includes(id))
      const graphics = Array.from(svg.querySelectorAll("[data-identity-graphic]"), element => {
        const marker = element.getAttribute("data-identity-graphic"), owner = element.closest("[data-identity-element]")
        const atomic = Boolean(owner) && owner.querySelectorAll("[data-identity-element]").length === 0
        const clipElement = element.hasAttribute("clip-path") ? element : element.querySelector("[clip-path]")
        const clipId = clipElement?.getAttribute("clip-path")?.match(/^url\(#([^)]+)\)$/)?.[1]
        const clip = clipId ? svg.querySelector(`[id="${clipId}"]`) : null
        const clipRect = clip?.querySelector("rect"), bounds = element.getAttribute("data-identity-graphic-bounds")?.split(/\s+/).map(Number)
        let clipBounds = null, outside = false, exceedsBox = false
        if (clipRect && clipElement) {
          const box = clipRect.getBBox(), matrix = clipElement.getCTM()
          const corners = [[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height], [box.x + box.width, box.y + box.height]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(matrix))
          clipBounds = { x: Math.min(...corners.map(point => point.x)), y: Math.min(...corners.map(point => point.y)), right: Math.max(...corners.map(point => point.x)), bottom: Math.max(...corners.map(point => point.y)) }
          outside = clipBounds.x < viewBox.x - 1 || clipBounds.y < viewBox.y - 1 || clipBounds.right > viewBox.x + viewBox.width + 1 || clipBounds.bottom > viewBox.y + viewBox.height + 1
          if (bounds?.length === 4) {
            const boundMatrix = owner.getCTM(), intendedCorners = [[bounds[0], bounds[1]], [bounds[0] + bounds[2], bounds[1]], [bounds[0], bounds[1] + bounds[3]], [bounds[0] + bounds[2], bounds[1] + bounds[3]]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(boundMatrix))
            const intended = { x: Math.min(...intendedCorners.map(point => point.x)), y: Math.min(...intendedCorners.map(point => point.y)), right: Math.max(...intendedCorners.map(point => point.x)), bottom: Math.max(...intendedCorners.map(point => point.y)) }
            exceedsBox = clipBounds.x < intended.x - 1 || clipBounds.y < intended.y - 1 || clipBounds.right > intended.right + 1 || clipBounds.bottom > intended.bottom + 1
          }
        }
        const generated = marker !== "supplied"
        return { marker, atomic, clipId, clipBounds, outside, exceedsBox, failed: !atomic || (generated && (!clipBounds || outside || exceedsBox)) }
      })
      const failures = [...texts.filter(item => item.outside || item.exceedsBox), ...duplicateIds.map(id => ({ duplicateId: id })), ...unresolvedReferences.map(id => ({ unresolvedReference: id })), ...graphics.filter(item => item.failed)]
      return { width: viewBox.width, height: viewBox.height, texts: texts.length, boxes: texts.filter(item => item.intended).length, textGeometry: texts, references: references.length, graphics, failures }
    } finally { host.remove() }
  }, source)
  geometry.push({ name, ...result }); return result
}
const pngProbe = async (file, region) => {
  const bytes = await readFile(file)
  const result = await page.evaluate(async ({ bytes, region }) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/png" }))
    const canvas = document.createElement("canvas"); canvas.width = bitmap.width; canvas.height = bitmap.height
    const context = canvas.getContext("2d"); context.drawImage(bitmap, 0, 0)
    let colors
    if (region) {
      const data = context.getImageData(region.x, region.y, region.width, region.height).data
      const bounds = color => {
        let left = Infinity, top = Infinity, right = -1, bottom = -1, pixels = 0
        for (let y = 0; y < region.height; y++) for (let x = 0; x < region.width; x++) {
          const offset = (y * region.width + x) * 4
          if (color.every((value, i) => data[offset + i] === value) && data[offset + 3] === 255) {
            left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y); pixels++
          }
        }
        return { left, top, right, bottom, pixels, width: right - left + 1, height: bottom - top + 1 }
      }
      colors = { pink: bounds([241, 54, 117]), yellow: bounds([247, 201, 75]) }
    }
    const result = { width: bitmap.width, height: bitmap.height, colors }
    bitmap.close(); canvas.width = 0; canvas.height = 0; return result
  }, { bytes: Array.from(bytes), region })
  imageProbes.push({ file: path.basename(file), ...result }); return result
}
const inspectGuidelines = async files => {
  const manifest = JSON.parse(strFromU8(files["manifest.json"]))
  const expectedImages = [...manifest.scenes.map(item => `scenes/${item.filename}`), ...manifest.photographicApplications.filter(item => item.renderedFile).map(item => item.renderedFile)]
  const demo = path.join(out, "demo")
  await mkdir(demo, { recursive: true })
  for (const [name, bytes] of Object.entries(files)) {
    const file = path.resolve(demo, name)
    if (!file.startsWith(demo + path.sep)) throw new Error("The exported kit contains a path outside its demo folder.")
    await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, bytes)
  }
  const guide = await context.newPage()
  guide.on("pageerror", error => errors.push(`Guidelines: ${error.message}`))
  guide.on("request", request => { if (!request.url().startsWith(origin) && /^https?:/.test(request.url())) externalRequests.push(request.url()) })
  try {
    await guide.setViewportSize({ width: 1440, height: 1100 })
    await guide.goto(pathToFileURL(path.join(demo, "guidelines.html")).href, { waitUntil: "domcontentloaded", timeout: 60000 })
    await guide.waitForFunction(() => Array.from(document.images).every(image => image.complete && image.naturalWidth > 0))
    for (const [index, name] of [[0, "overview"], [1, "color"], [2, "type"], [3, "graphics"]]) {
      const file = path.join(out, `identity-guidelines-${name}.png`); await guide.locator(".page").nth(index).screenshot({ path: file }); screenshots.push(file)
    }
    const screen = await guide.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, chapters: document.querySelectorAll(".page").length, images: Array.from(document.images, image => image.getAttribute("src")) }))
    guidelineChecks.push({ mode: "desktop", ...screen })
    check("The actual exported guidelines load every identity and photographic scene in its own chapter", screen.chapters === 4 + expectedImages.length && isDeepStrictEqual(screen.images, expectedImages) && screen.scrollWidth <= screen.width + 1)
    await guide.setViewportSize({ width: 390, height: 1000 })
    const narrow = await guide.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }))
    guidelineChecks.push({ mode: "narrow", ...narrow })
    check("Exported guidelines have no horizontal overflow on a narrow screen", narrow.scrollWidth <= narrow.width + 1)
    await guide.setViewportSize({ width: 703, height: 1032 }); await guide.emulateMedia({ media: "print" })
    const print = await guide.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, chapters: Array.from(document.querySelectorAll(".page"), element => ({ height: element.getBoundingClientRect().height, width: element.getBoundingClientRect().width, breakAfter: getComputedStyle(element).breakAfter })), overflowing: Array.from(document.querySelectorAll("table,td,th,p,h1,h2,h3,img"), element => ({ text: element.textContent.slice(0, 60), left: element.getBoundingClientRect().left, right: element.getBoundingClientRect().right })).filter(box => box.left < -1 || box.right > innerWidth + 1) }))
    guidelineChecks.push({ mode: "print", ...print })
    check("The printable guidelines keep text and images within paper width", print.scrollWidth <= print.width + 1 && print.overflowing.length === 0 && print.chapters.slice(0, -1).every(chapter => chapter.breakAfter === "page"))
    const printablePageHeight = (297 - 24) * 96 / 25.4
    check("Each printed guideline chapter fits one A4 page without orphaning its footer", print.chapters.every(chapter => chapter.height <= printablePageHeight + 1))
    for (const [index, name] of [[1, "color"], [2, "type"], [3, "graphics"]]) {
      const file = path.join(out, `identity-guidelines-${name}-print.png`); await guide.locator(".page").nth(index).screenshot({ path: file }); screenshots.push(file)
    }
    const pdfFile = path.join(out, "identity-guidelines-print.pdf")
    await guide.pdf({ path: pdfFile, preferCSSPageSize: true, printBackground: true, displayHeaderFooter: false })
    check("Chromium produces an actual guidelines PDF", (await readFile(pdfFile)).subarray(0, 5).toString() === "%PDF-")
  } finally { await guide.close() }
}
let failure
try {
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html", { waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await studio()
  const livePreflight = page.locator(".identity-preflight")
  const preflightSummary = await livePreflight.locator(":scope > summary").innerText()
  check("The identity editor exposes a live preflight summary with explicit check counts", /\d+ passed · \d+ to review · \d+ failed/u.test(preflightSummary))
  await livePreflight.locator(":scope > summary").click()
  const preflightChecks = await livePreflight.locator(".identity-preflight-list").innerText()
  check("The expanded preflight explains canvas edits, supplied-image review and limits", preflightChecks.includes("Saved canvas edits") && preflightChecks.includes("Supplied-image contrast") && preflightChecks.includes("unmeasured") && preflightChecks.includes("All saved canvas edits"))
  await livePreflight.locator(":scope > summary").click()
  const pristineInspector = page.locator(".identity-generator")
  const pristineVisible = {
    name: await pristineInspector.getByLabel("Identity name", { exact: true }).inputValue(),
    headline: await pristineInspector.getByLabel("Campaign headline", { exact: true }).inputValue(),
    accent: await pristineInspector.getByLabel("Accent identity color", { exact: true }).inputValue(),
    paper: await pristineInspector.getByLabel("Paper identity color", { exact: true }).inputValue(),
    ink: await pristineInspector.getByLabel("Ink identity color", { exact: true }).inputValue(),
    typeface: await pristineInspector.getByLabel("Typography").inputValue(),
    mark: await pristineInspector.getByLabel("Symbol concept").inputValue(),
    layoutVersion: await pristineInspector.getByLabel("Composition", { exact: true }).inputValue(),
    direction: await page.locator(".identity-direction-list button[aria-pressed=true] strong").textContent(),
  }
  const pristineBefore = await page.evaluate(() => ({ records: JSON.stringify(window.rolloutFixture.records), calls: window.rolloutFixture.calls.length, count: window.rolloutFixture.generationRequests.length, recovery: localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`) }))
  await page.getByRole("button", { name: "Create original deliverables", exact: true }).click()
  const pristineRequest = await page.evaluate(() => window.rolloutFixture.generationRequests.at(-1))
  const pristineContext = pristineRequest ? JSON.parse(pristineRequest.text.split("\n\n").at(-1)) : null
  const pristineRecipe = pristineContext?.draft.identityRecipe
  const pristineAfter = await page.evaluate(() => ({ records: JSON.stringify(window.rolloutFixture.records), calls: window.rolloutFixture.calls.length, count: window.rolloutFixture.generationRequests.length, recovery: localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`) }))
  check("A pristine primary click captures the visible default recipe in the originating project", Boolean(pristineRecipe) && pristineAfter.count === pristineBefore.count + 1 && pristineRequest.projectId === pristineContext.projectId && pristineContext.projectId === "550e8400-e29b-41d4-a716-446655440001" && pristineRequest.sourceIds.length === 0 && pristineContext.draft.name === "" && pristineRecipe.name === pristineVisible.name)
  check("The pristine request preserves the visible default direction, colors, headline and symbol", pristineVisible.direction === "Signal" && pristineRecipe.direction === "signal" && pristineRecipe.headline === pristineVisible.headline && pristineVisible.headline === "Make room for what comes next." && pristineRecipe.accent.toLowerCase() === pristineVisible.accent && pristineRecipe.paper.toLowerCase() === pristineVisible.paper && pristineRecipe.ink.toLowerCase() === pristineVisible.ink && pristineRecipe.typeface === pristineVisible.typeface && pristineRecipe.mark === pristineVisible.mark)
  check("A new identity visibly selects directional composition and captures it for review", pristineVisible.layoutVersion === "directional" && pristineRecipe.layoutVersion === pristineVisible.layoutVersion)
  check("Opening and generating the pristine recipe writes no recovery, record or native IPC state", pristineBefore.recovery === null && pristineAfter.recovery === null && pristineBefore.records === pristineAfter.records && pristineBefore.calls === pristineAfter.calls)
  check("The pristine primary request has no browser errors or external network requests", errors.length === 0 && externalRequests.length === 0)
  await writeFile(path.join(out, "pristine-generation-request.json"), JSON.stringify({ visible: pristineVisible, captured: pristineContext, before: pristineBefore, after: pristineAfter }, null, 2))
  await generatorScreenshot("identity-pristine-1440")
  if (!pristineOnly) {
  classicBaseline.push(...await page.evaluate(async () => {
    const fixture = await (await fetch("/tests/fixtures/brand-identity-classic-layout-baseline.json")).json()
    const { buildIdentityKit } = await import("/src/lib/brand-identity-kit.ts")
    const source = { name: "Exact original.svg", mime: "image/svg+xml", bytes: new TextEncoder().encode(fixture.original), dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(fixture.original)}` }
    const sha256 = async value => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), byte => byte.toString(16).padStart(2, "0")).join("")
    const results = []
    for (const record of fixture.records) {
      const kit = buildIdentityKit(record.recipe, record.supplied ? source : undefined)
      const canvases = [...kit.scenes, ...kit.logos, ...kit.mockups.flatMap(mockup => mockup.faces.map(face => ({ ...face, id: face.canvasId })))]
      const mismatches = []
      for (const [index, canvas] of canvases.entries()) {
        const actual = { id: canvas.id, svgSha256: await sha256(canvas.svg), elementsSha256: await sha256(JSON.stringify(canvas.elements.map(({ textFit: _textFit, ...legacy }) => legacy))) }
        if (JSON.stringify(actual) !== JSON.stringify(record.canvases[index])) mismatches.push({ actual, expected: record.canvases[index] })
      }
      results.push({ name: record.name, revision: kit.recipe.layoutVersion, canvases: canvases.length, expectedCanvases: record.canvases.length, mismatches })
    }
    return results
  }))
  for (const result of classicBaseline) check(`The saved ${result.name} classic recipe retains every Chromium SVG byte and edit descriptor`, result.revision === "classic" && result.canvases === result.expectedCanvases && result.mismatches.length === 0)
  textContinuityChecks.push(...await page.evaluate(async () => {
    const { buildIdentityKit, defaultIdentityRecipe, IDENTITY_DIRECTIONS } = await import("/src/lib/brand-identity-kit.ts")
    const results = []
    for (const direction of IDENTITY_DIRECTIONS) {
      const recipe = { ...defaultIdentityRecipe("Northstar"), direction: direction.id }
      const latin = buildIdentityKit(recipe)
      const headline = "مساحة لأفكار تستحق أن ترى."
      const arabic = buildIdentityKit({ ...recipe, name: "ورشة الأطلس", tagline: "فكرة واضحة. أثر يبقى.", headline, industry: "استوديو تصميم مستقل" })
      const addresses = kit => kit.scenes.map(scene => scene.elements.map(({ id, kind }) => ({ id, kind })))
      const textLines = (scene, element) => {
        const parsed = new DOMParser().parseFromString(scene.svg, "image/svg+xml")
        return Array.from(parsed.querySelector(`[data-identity-element="${element.id}"]`).querySelectorAll("tspan"), span => span.textContent)
      }
      const arabicLines = [0, 2, 3].map(index => ({ scene: arabic.scenes[index].id, lines: textLines(arabic.scenes[index], arabic.scenes[index].elements.find(element => element.text === headline)) }))
      const headlineTokens = ["W".repeat(150), "未来設計事務所".repeat(20), "مستقبل".repeat(25)].map(headline => {
        const kit = buildIdentityKit({ ...recipe, headline })
        return [0, 2, 3].every(index => textLines(kit.scenes[index], kit.scenes[index].elements.find(element => element.text === headline)).join("") === headline)
      })
      const wholeWordmarks = ["Northstar", "W".repeat(150), "未来設計事務所".repeat(20), "مستقبل".repeat(25)].map(name => {
        const kit = buildIdentityKit({ ...recipe, name })
        return { name, intact: [0, 2, 3].every(index => kit.scenes[index].elements.filter(element => element.kind === "text" && element.text === name).every(element => {
          const lines = textLines(kit.scenes[index], element)
          return lines.length === 1 && lines[0] === name
        })) }
      })
      results.push({ direction: direction.id, stableAddresses: JSON.stringify(addresses(latin)) === JSON.stringify(addresses(arabic)), arabicLines, preservedArabicCopy: arabicLines.every(({ lines }) => lines.join(" ") === headline), balancedArabic: arabicLines.every(({ lines }) => lines.length === 1 || lines.at(-1).trim().split(/\s+/u).length >= 2), preservedNoSpaceHeadlines: headlineTokens.every(Boolean), wholeWordmarks, intactWholeWordmarks: wholeWordmarks.every(item => item.intact), inventedEnglishNavigation: arabic.scenes[2].elements.some(element => /^(Work|About|Contact|Explore|Discover|Get started)$/u.test(element.text ?? "")) })
    }
    return results
  }))
  for (const result of textContinuityChecks) check(`${result.direction} native font layout keeps script-independent edit addresses, intact wordmarks and complete, balanced Arabic copy`, result.stableAddresses && result.preservedArabicCopy && result.balancedArabic && result.preservedNoSpaceHeadlines && result.intactWholeWordmarks && !result.inventedEnglishNavigation)
  const markVariationButtons = page.locator(".identity-mark-variation-grid button")
  const conceptSelect = page.getByLabel("Symbol concept")
  for (const mark of ["orbit", "ribbon", "monogram"]) {
    await conceptSelect.selectOption(mark); await idle()
    check(`${mark} exposes four named visual mark variations`, await markVariationButtons.count() === 4 && await page.locator(".identity-mark-variation-preview svg").count() === 4)
    const rendered = []
    for (let variation = 0; variation < 4; variation++) {
      const button = markVariationButtons.nth(variation)
      await button.click(); await idle()
      const recipe = await readDraft(), svg = await currentSvg()
      check(`${mark} variation ${variation} selects and persists its recipe index`, await button.getAttribute("aria-pressed") === "true" && recipe.identityRecipe.mark === mark && recipe.identityRecipe.markVariation === variation && svg.includes(`data-identity-mark-variant="${variation}"`))
      rendered.push(svg)
    }
    check(`${mark} variations change the visible identity board`, new Set(rendered).size === 4)
  }
  const graphicCases = await page.evaluate(async () => {
    const { buildIdentityKit, defaultIdentityRecipe, IDENTITY_DIRECTIONS, IDENTITY_MARK_VARIATIONS } = await import("/src/lib/brand-identity-kit.ts")
    return ["classic", "directional"].flatMap(layoutVersion => IDENTITY_DIRECTIONS.flatMap(direction => ["orbit", "ribbon", "monogram"].flatMap(mark => IDENTITY_MARK_VARIATIONS[mark].map(variation => {
      const kit = buildIdentityKit({ ...defaultIdentityRecipe("Northstar"), layoutVersion, direction: direction.id, mark, markVariation: variation.index })
      const canvases = [...kit.scenes.filter(scene => ["01-identity-board", "03-digital", "04-campaign"].includes(scene.id)), ...kit.mockups.flatMap(item => item.faces.filter(face => face.id === "top" || item.id === "signboard"))]
      return { name: `${layoutVersion}-${direction.id}-${mark}-${variation.index}`, canvases: canvases.map(canvas => ({ name: "canvasId" in canvas ? canvas.canvasId : canvas.id, svg: canvas.svg })) }
    }))))
  })
  for (const graphicCase of graphicCases) for (const canvas of graphicCase.canvases) {
    const name = `${graphicCase.name}-${canvas.name}`, result = await sceneGeometry(canvas.svg, name)
    checkGeometry(`${name} has valid local references and an atomic, bounded graphic clip`, result)
    check(`${name} contains one generated graphic with a measured clip`, result.graphics?.length === 1 && result.graphics[0].clipBounds !== null && result.graphics[0].atomic)
  }
  console.log("Checked mark-derived graphics on five surfaces for all 72 revision / direction / mark / variation combinations.")
  await page.setViewportSize({ width: 390, height: 1000 })
  const markPickerLayout = await page.evaluate(() => {
    const grid = document.querySelector(".identity-mark-variation-grid")
    const buttons = Array.from(grid?.querySelectorAll("button") || [])
    return { scrollWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth, count: buttons.length, widths: buttons.map(button => button.getBoundingClientRect().width), previews: buttons.map(button => button.querySelector(".identity-mark-variation-preview")?.getBoundingClientRect().width || 0) }
  })
  check("The mark selector remains readable and overflow-free at a narrow viewport", markPickerLayout.scrollWidth <= markPickerLayout.viewportWidth && markPickerLayout.count === 4 && markPickerLayout.widths.every(width => width >= 120) && markPickerLayout.previews.every(width => width >= 44))
  await page.setViewportSize({ width: 1440, height: 1040 })
  await page.locator(".identity-direction-list button").first().click(); await idle()
  const oldName = page.getByLabel("Brand / business name", { exact: true })
  if (await oldName.isVisible()) await oldName.fill("Northstar")
  await studio()
  await page.getByLabel("Identity name", { exact: true }).fill("Northstar")
  await page.getByLabel("Identity name", { exact: true }).fill("")
  await idle()
  check("An empty name is a safe editable draft", await page.getByLabel("Identity name", { exact: true }).inputValue() === "" && await page.locator(".identity-generator-artwork .identity-canvas > img").count() === 1)
  check("An empty name disables kit, SVG, PNG and apply actions", (await Promise.all(["Export editable kit", "Page SVG", "Page PNG", "Apply to brand draft"].map(name => page.getByRole("button", { name, exact: true }).isDisabled()))).every(Boolean))
  await page.getByLabel("Identity name", { exact: true }).fill("Northstar")
  const compositionSelect = page.getByLabel("Composition", { exact: true })
  for (const layoutVersion of ["classic", "directional"]) {
  await compositionSelect.selectOption(layoutVersion); await idle()
  for (let index = 0; index < 3; index++) {
    await page.locator(".identity-direction-list button").nth(index).click(); await idle()
    for (let scene = 0; scene < 6; scene++) {
      await page.locator(".identity-scene-list button").nth(scene).click(); await idle()
      const result = await sceneGeometry(await currentSvg(), `${layoutVersion}-direction-${index + 1}-scene-${scene + 1}`)
      checkGeometry(`${layoutVersion} direction ${index + 1} page ${scene + 1} decodes and stays inside the scene`, result)
    }
    await page.locator(".identity-scene-list button").first().click(); await idle()
    const prefix = layoutVersion === "classic" ? "identity-classic-direction" : "identity-direction"
    await generatorScreenshot(`${prefix}-${index + 1}-1440`)
    await writeFile(path.join(out, `${prefix}-${index + 1}-board.svg`), await currentSvg())
    await artworkScreenshot(await currentSvg(), `${prefix}-${index + 1}-board`)
  }
  }
  console.log("Checked all 36 revision / direction pages.")
  const mainEditor = () => page.locator(".identity-generator-artwork > .identity-canvas-editor")
  const faceEditor = () => page.locator(".identity-face-editor .identity-canvas-editor")
  const layoutEdits = new Map()
  const layoutKey = recipe => recipe.layoutVersion === "classic" ? "classic" : `directional-${recipe.direction}`
  const editComposition = async (copy, offset, hidden = false) => {
    const recipe = (await readDraft()).identityRecipe
    const options = await mainEditor().getByLabel("Canvas element", { exact: true }).locator("option").evaluateAll(elements => elements.map(element => ({ id: element.value, label: element.textContent })))
    const target = options.find(option => option.label === recipe.tagline)
    check(`${layoutKey(recipe)} exposes its current brand line as an editable target`, Boolean(target))
    await mainEditor().getByLabel("Canvas element", { exact: true }).selectOption(target.id)
    await mainEditor().getByRole("button", { name: "Edit selected text", exact: true }).click()
    await mainEditor().getByLabel("Edit canvas text", { exact: true }).fill(copy)
    await mainEditor().getByRole("button", { name: "Apply text", exact: true }).click(); await idle()
    await mainEditor().getByLabel("Element X", { exact: true }).fill(String(offset))
    await mainEditor().getByLabel("Element X", { exact: true }).press("Enter"); await idle()
    if (hidden) { await mainEditor().getByRole("button", { name: "Hide selected element", exact: true }).click(); await idle() }
    const edited = (await readDraft()).identityRecipe, canvasId = await mainEditor().locator(".identity-canvas").getAttribute("data-canvas-id")
    check(`${layoutKey(edited)} stores its own text, movement and visibility edits`, edited.canvasEdits[canvasId][target.id].text === copy && edited.canvasEdits[canvasId][target.id].dx === offset && Boolean(edited.canvasEdits[canvasId][target.id].hidden) === hidden)
    layoutEdits.set(layoutKey(edited), edited.canvasEdits)
    const faceTarget = await faceEditor().getByLabel("Canvas element", { exact: true }).locator("option").evaluateAll(elements => elements.find(element => element.value.startsWith("text-"))?.value)
    await faceEditor().getByLabel("Canvas element", { exact: true }).selectOption(faceTarget)
  }
  await page.getByLabel("Brand line", { exact: true }).fill("A more deliberate way forward."); await idle()
  await compositionSelect.selectOption("classic"); await idle()
  await page.locator(".identity-direction-list button").first().click(); await idle()
  await editComposition("", 17, true)
  await compositionSelect.selectOption("directional"); await idle()
  check("Changing composition clears the previous page and mockup canvas selections", await mainEditor().getByLabel("Canvas element", { exact: true }).inputValue() === "" && await faceEditor().getByLabel("Canvas element", { exact: true }).inputValue() === "")
  for (let index = 0; index < 3; index++) {
    await page.locator(".identity-direction-list button").nth(index).click(); await idle()
    check(`Directional composition ${index + 1} starts with its own clean edit set`, (await readDraft()).identityRecipe.canvasEdits === undefined)
    await editComposition("A more deliberate way forward.", 8 + index)
  }
  const beforeLayoutSwitch = await readDraft()
  await compositionSelect.selectOption("classic"); await idle()
  const afterLayoutSwitch = await readDraft()
  check("Classic composition restores cleared, hidden and moved saved edits", isDeepStrictEqual(afterLayoutSwitch.identityRecipe.canvasEdits, layoutEdits.get("classic")))
  await page.getByRole("button", { name: "Undo brand edit", exact: true }).click(); await idle()
  check("Undo restores composition, all active edits and every archived layout together", isDeepStrictEqual(await readDraft(), beforeLayoutSwitch))
  await page.getByRole("button", { name: "Redo brand edit", exact: true }).click(); await idle()
  check("Redo restores the complete composition switch snapshot", isDeepStrictEqual(await readDraft(), afterLayoutSwitch))
  await page.reload({ waitUntil: "commit", timeout: 60000 }); await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 }); await studio()
  check("Reload restores the selected composition and all four independent edit sets", isDeepStrictEqual(await readDraft(), afterLayoutSwitch) && await compositionSelect.inputValue() === "classic")
  for (const [index, expectedKey] of ["directional-signal", "directional-atelier", "directional-monument"].entries()) {
    await compositionSelect.selectOption("directional"); await idle()
    await page.locator(".identity-direction-list button").nth(index).click(); await idle()
    const recipe = (await readDraft()).identityRecipe
    const result = { key: expectedKey, activeMatches: isDeepStrictEqual(recipe.canvasEdits, layoutEdits.get(expectedKey)), archiveKeys: Object.keys(recipe.canvasEditArchive ?? {}), archivesMatch: Object.entries(recipe.canvasEditArchive ?? {}).every(([key, edits]) => isDeepStrictEqual(edits, layoutEdits.get(key))), selection: await mainEditor().getByLabel("Canvas element", { exact: true }).inputValue(), faceSelection: await faceEditor().getByLabel("Canvas element", { exact: true }).inputValue() }
    compositionChecks.push(result)
    check(`${expectedKey} restores its edits and preserves the other three exact edit archives`, result.activeMatches && result.archivesMatch && result.archiveKeys.length === 3 && !result.archiveKeys.includes(expectedKey) && result.selection === "" && result.faceSelection === "")
    const option = await mainEditor().getByLabel("Canvas element", { exact: true }).locator("option").evaluateAll(elements => elements.find(element => element.value.startsWith("text-"))?.value)
    await mainEditor().getByLabel("Canvas element", { exact: true }).selectOption(option)
  }
  console.log("Checked independent composition edit archives, undo/redo and recovery.")
  await page.getByLabel("Identity name", { exact: true }).fill("Recipe only · Δelta")
  await idle()
  const beforeGeneration = await page.evaluate(() => ({ records: JSON.stringify(window.rolloutFixture.records), calls: window.rolloutFixture.calls.length, count: window.rolloutFixture.generationRequests.length, recovery: localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`) }))
  const generationDraft = await readDraft()
  await page.getByRole("button", { name: "Create original deliverables", exact: true }).click()
  const captured = await page.evaluate(() => window.rolloutFixture.generationRequests.at(-1))
  const capturedContext = JSON.parse(captured.text.split("\n\n").at(-1))
  const afterGeneration = await page.evaluate(() => ({ records: JSON.stringify(window.rolloutFixture.records), calls: window.rolloutFixture.calls.length, count: window.rolloutFixture.generationRequests.length, recovery: localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`) }))
  check("The primary generation action captures the exact unapplied recipe and originating project", afterGeneration.count === beforeGeneration.count + 1 && captured.projectId === capturedContext.projectId && capturedContext.projectId === "550e8400-e29b-41d4-a716-446655440001" && captured.sourceIds.length === 0 && isDeepStrictEqual(capturedContext.draft, { ...generationDraft, brandStudioMode: "identity" }) && capturedContext.draft.name !== capturedContext.draft.identityRecipe.name)
  check("The reviewed generation request preserves its selected layout, active edits and all three edit archives", capturedContext.draft.identityRecipe.layoutVersion === "directional" && capturedContext.draft.identityRecipe.canvasEdits !== undefined && Object.keys(capturedContext.draft.identityRecipe.canvasEditArchive ?? {}).length === 3)
  check("Preparing original deliverables changes no saved record, recovery or native IPC state", beforeGeneration.records === afterGeneration.records && beforeGeneration.calls === afterGeneration.calls && beforeGeneration.recovery === afterGeneration.recovery)
  await page.getByLabel("Identity name", { exact: true }).fill("A later recipe edit")
  check("Later edits preserve the captured generation request", await page.evaluate(text => window.rolloutFixture.generationRequests.at(-1).text === text, captured.text))
  const nameCases = [
    ["ampersand", "Élan & Orbit · Atlas"],
    ["wide-maximum", "W".repeat(160)],
    ["arabic", "أطلس للهوية والتصميم · علامة للمستقبل"],
    ["cjk", "未来設計事務所 · 品牌视觉系统"],
    ["emoji", "🌍 Northstar 🚀 Studio ✨"],
  ]
  for (const [label, name] of nameCases) {
    await page.getByLabel("Identity name", { exact: true }).fill(name); await idle()
    check(`${label} name remains complete in the editable recipe`, (await readDraft()).identityRecipe.name === name)
    for (let scene = 0; scene < 6; scene++) {
      await page.locator(".identity-scene-list button").nth(scene).click(); await idle()
      const result = await sceneGeometry(await currentSvg(), `${label}-scene-${scene + 1}`)
      checkGeometry(`${label} page ${scene + 1} parses and text fits its scene`, result)
    }
  }
  console.log("Checked ampersand, maximum-width, Arabic, CJK and emoji names.")
  const inspector = page.locator(".identity-generator")
  await inspector.getByLabel("Identity name", { exact: true }).fill("Élan & Orbit · أطلس")
  await inspector.getByLabel("Brand line", { exact: true }).fill("Independent design. Clear direction.")
  await inspector.getByLabel("Campaign headline", { exact: true }).fill("Make tomorrow tangible.")
  await inspector.getByLabel("Industry", { exact: true }).fill("Design & brand strategy")
  await inspector.getByLabel("Audience", { exact: true }).fill("Independent businesses with ambitious ideas.")
  await page.locator(".identity-direction-list button").nth(1).click(); await idle()
  await page.locator(".identity-mark-variation-grid button").nth(1).click(); await idle()
  check("The selected mark variation is part of the reviewable brand draft", (await readDraft()).identityRecipe.mark === "ribbon" && (await readDraft()).identityRecipe.markVariation === 1)
  const beforeApply = await readDraft()
  await page.getByRole("button", { name: "Apply to brand draft", exact: true }).click(); await idle()
  const afterApply = await readDraft()
  check("Apply updates the brand name, palette, typography and board facts", afterApply.name === "Élan & Orbit · أطلس" && afterApply.palette.includes(afterApply.identityRecipe.accent) && afterApply.typography.includes("Georgia") && afterApply.board.font === "Georgia" && afterApply.board.baseColor === afterApply.identityRecipe.accent.toLowerCase() && afterApply.board.industry === "Design & brand strategy" && afterApply.board.tagline === "Independent design. Clear direction.")
  await page.getByRole("button", { name: "Undo brand edit", exact: true }).click(); await idle()
  check("Undo restores the entire pre-apply snapshot", JSON.stringify(await readDraft()) === JSON.stringify(beforeApply))
  await page.getByRole("button", { name: "Redo brand edit", exact: true }).click(); await idle()
  check("Redo restores the entire applied snapshot", JSON.stringify(await readDraft()) === JSON.stringify(afterApply))
  await page.reload({ waitUntil: "commit", timeout: 60000 }); await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 }); await studio()
  check("The editable recipe and applied mark variation recover after reload", JSON.stringify(await readDraft()) === JSON.stringify(afterApply) && afterApply.identityRecipe.markVariation === 1 && (await currentSvg()).includes('data-identity-mark-variant="1"') && await page.getByLabel("Identity name", { exact: true }).inputValue() === afterApply.identityRecipe.name)
  console.log("Checked complete apply undo/redo and recovery snapshots.")
  await page.locator(".identity-scene-list button").first().click(); await idle()
  const svgFile = await saveDownload(page.getByRole("button", { name: "Page SVG", exact: true }), "identity-page.svg")
  check("Page SVG is an actual editable SVG with live text", (await readFile(svgFile, "utf8")).includes("<tspan") && !(await sceneGeometry(await readFile(svgFile, "utf8"), "downloaded-page")).parseError)
  const pngFile = await saveDownload(page.getByRole("button", { name: "Page PNG", exact: true }), "identity-page.png")
  const png = await pngProbe(pngFile)
  check("Page PNG has the real 1200 by 1800 scene dimensions", png.width === 1200 && png.height === 1800)
  const kitFile = await saveDownload(page.getByRole("button", { name: "Export editable kit", exact: true }), "identity-editable-kit.zip")
  const files = unzipSync(new Uint8Array(await readFile(kitFile))), names = Object.keys(files)
  check("The actual ZIP includes six SVG pages, logo variants, recipe, tokens, preflight and offline guidelines", names.filter(name => name.startsWith("scenes/")).length === 6 && names.filter(name => name.startsWith("logos/")).length >= 4 && ["recipe.json", "tokens.json", "tokens.css", "preflight.json", "preflight.html", "guidelines.html", "manifest.json", "README.md"].every(name => names.includes(name)))
  const exportedPreflight = JSON.parse(strFromU8(files["preflight.json"]))
  const exportedManifest = JSON.parse(strFromU8(files["manifest.json"]))
  check("The ZIP manifest binds the exported report status and checks to its standalone files", exportedManifest.preflight.json === "preflight.json" && exportedManifest.preflight.html === "preflight.html" && exportedManifest.preflight.status === exportedPreflight.status && isDeepStrictEqual(exportedManifest.preflight.counts, exportedPreflight.counts))
  check("The ZIP preserves exact recipe values and palette tokens", JSON.stringify(JSON.parse(strFromU8(files["recipe.json"]))) === JSON.stringify(afterApply.identityRecipe) && JSON.parse(strFromU8(files["tokens.json"])).colors.accent === afterApply.identityRecipe.accent)
  await generatorScreenshot("identity-client-brief-1440")
  await artworkScreenshot(await currentSvg(), "identity-client-brief-board")
  await inspectGuidelines(files)
  const wideLogo = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><path fill="#f13675" d="M0 0H200V100H0Z"/><path fill="#f7c94b" d="M200 0H400V100H200Z"/></svg>'
  await board()
  await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "wide-original.svg", mimeType: "image/svg+xml", buffer: Buffer.from(wideLogo) })
  await page.getByRole("status").filter({ hasText: "wide-original.svg imported and checked" }).waitFor()
  await studio()
  check("The identity shows the original-logo preservation note", await page.locator(".identity-original-note").isVisible())
  const originalKitFile = await saveDownload(page.getByRole("button", { name: "Export editable kit", exact: true }), "identity-kit-with-original.zip")
  const originalFiles = unzipSync(new Uint8Array(await readFile(originalKitFile)))
  check("The ZIP retains the supplied original logo byte for byte", Buffer.from(originalFiles["originals/original-logo.svg"]).equals(Buffer.from(wideLogo)))
  check("Every supplied-logo page embeds the original asset", Object.entries(originalFiles).filter(([name]) => name.startsWith("scenes/")).every(([, bytes]) => strFromU8(bytes).includes('data-identity-asset="original"')))
  const originalPng = await saveDownload(page.getByRole("button", { name: "Page PNG", exact: true }), "identity-with-wide-original.png")
  const originalRegion = await page.evaluate(source => {
    const parsed = new DOMParser().parseFromString(source, "image/svg+xml")
    const original = parsed.querySelector('use[data-identity-asset="original"]')
    return Object.fromEntries(["x", "y", "width", "height"].map(name => [name, Number(original.getAttribute(name))]))
  }, await currentSvg())
  check("The supplied-logo pixel probe follows its real composition placement", Object.values(originalRegion).every(Number.isFinite) && originalRegion.width > 0 && originalRegion.height > 0)
  const originalProbe = await pngProbe(originalPng, originalRegion)
  const pink = originalProbe.colors.pink, yellow = originalProbe.colors.yellow
  check("The rendered original logo retains both exact source colors", pink.pixels > 1000 && yellow.pixels > 1000)
  check("The rendered wide original retains its four-to-one aspect ratio", Math.abs((yellow.right - pink.left + 1) / Math.max(pink.height, yellow.height) - 4) < .15 && Math.abs(pink.width - yellow.width) <= 2)
  await generatorScreenshot("identity-original-1440")
  await writeFile(path.join(out, "identity-with-original-board.svg"), await currentSvg())
  await artworkScreenshot(await currentSvg(), "identity-with-original-board")
  const application = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400"><path fill="#f13675" d="M0 0H300V400H0Z"/><path fill="#f7c94b" d="M300 0H600V400H300Z"/></svg>'
  await board()
  await page.getByLabel("Import application image", { exact: true }).setInputFiles({ name: "finished-application.svg", mimeType: "image/svg+xml", buffer: Buffer.from(application) })
  await page.getByRole("status").filter({ hasText: "finished-application.svg imported and checked" }).waitFor()
  await studio()
  check("One finished application adds a seventh kit page", await page.locator(".identity-scene-list button").count() === 7)
  await page.locator(".identity-scene-list button").nth(6).click(); await idle()
  const gallerySvg = await currentSvg(), galleryGeometry = await sceneGeometry(gallerySvg, "supplied-application-gallery")
  checkGeometry("The supplied application gallery parses and its labels fit their boxes", galleryGeometry)
  check("The gallery embeds one supplied application with contain placement", gallerySvg.includes('data-identity-asset="application"') && gallerySvg.includes('preserveAspectRatio="xMidYMid meet"'))
  const applicationKit = await saveDownload(page.getByRole("button", { name: "Export editable kit", exact: true }), "identity-kit-with-application.zip")
  const applicationFiles = unzipSync(new Uint8Array(await readFile(applicationKit)))
  check("The application ZIP has seven pages and the byte-exact supplied artwork", Object.keys(applicationFiles).filter(name => name.startsWith("scenes/")).length === 7 && Buffer.from(applicationFiles["originals/application-01.svg"]).equals(Buffer.from(application)))
  check("The application ZIP retains its original filename and source logo", JSON.parse(strFromU8(applicationFiles["manifest.json"])).applications[0].originalName === "finished-application.svg" && Buffer.from(applicationFiles["originals/original-logo.svg"]).equals(Buffer.from(wideLogo)))
  const galleryPng = await saveDownload(page.getByRole("button", { name: "Page PNG", exact: true }), "identity-application-gallery.png")
  const galleryProbe = await pngProbe(galleryPng, { x: 64, y: 220, width: 1272, height: 360 })
  check("The gallery PNG retains actual 1400 by 680 page dimensions", galleryProbe.width === 1400 && galleryProbe.height === 680)
  check("The gallery preserves the application's exact colors and three-to-two proportions", galleryProbe.colors.pink.pixels > 90000 && galleryProbe.colors.yellow.pixels > 90000 && Math.abs((galleryProbe.colors.yellow.right - galleryProbe.colors.pink.left + 1) / Math.max(galleryProbe.colors.pink.height, galleryProbe.colors.yellow.height) - 1.5) < .05)
  await generatorScreenshot("identity-application-gallery-1440")
  await writeFile(path.join(out, "identity-application-gallery.svg"), gallerySvg)
  await artworkScreenshot(gallerySvg, "identity-application-gallery-artwork")
  await page.locator(".identity-scene-list button").first().click(); await idle()
  for (const width of [1440, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 1040 }); await idle()
    const layout = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, generatorWidth: document.querySelector(".identity-generator").getBoundingClientRect().width }))
    layouts.push(layout)
    check(`${width}px has no document horizontal overflow`, layout.scrollWidth <= width + 1)
    await screenshot(`identity-layout-${width}`)
    if (width === 1440 || width === 390) await generatorScreenshot(`identity-generator-${width}`)
  }
  await page.setViewportSize({ width: 1440, height: 1040 }); await idle()
  const draftBeforeSave = await readDraft()
  await page.getByRole("button", { name: "Confirm facts & save", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Brand facts reviewed and saved" }).waitFor()
  check("Save persists the identity recipe and supplied original metadata in the canonical brand", await page.evaluate(expected => { const saved = window.rolloutFixture.readBrand(); return JSON.stringify(saved.identityRecipe) === JSON.stringify(expected.identityRecipe) && saved.board.logo.sha256 === expected.board.logo.sha256 && saved.board.applications[0].sha256 === expected.board.applications[0].sha256 && saved.reviewedRevision === saved.revision }, draftBeforeSave))
  await page.reload({ waitUntil: "commit", timeout: 60000 }); await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 }); await studio()
  check("A saved identity and original-logo preview reopen after reload", await page.getByLabel("Identity name", { exact: true }).inputValue() === draftBeforeSave.identityRecipe.name && await page.locator(".identity-original-note").isVisible() && await page.locator(".identity-scene-list button").count() === 7)
  check("No browser page exceptions", errors.length === 0)
  check("No external network requests", externalRequests.length === 0)
  check(`All rendered text, graphic clips and local references fit their intended canvas (${geometry.length} artwork probes)`, geometryFailures.length === 0)
  }
} catch (error) {
  failure = error.stack || String(error)
  failureEvidence = await documentState("failure").catch(error => ({ inspectionError: String(error), url: page.url(), closed: page.isClosed() }))
  await writeFile(path.join(out, "failure.html"), await page.content()).catch(() => {})
  await screenshot("failure").catch(() => {})
}
finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify(redactDiagnostics({ result: failure ? "failed" : "passed", checks: checks.length, names: checks, errors, externalRequests, lifecycle, consoleMessages, failedRequests, developmentMessages, documentStates, failureEvidence, classicBaseline, compositionChecks, textContinuityChecks, layouts, geometry, geometryFailures, imageProbes, guidelineChecks, screenshots: screenshots.map(file => path.relative(process.cwd(), file).replaceAll("\\", "/")), downloads, failure, limits: ["Isolated Chromium fixture mocks native storage and clipboard; this does not certify installed Windows or Android behavior.", "The PDF is Chromium print evidence from the actual exported HTML; FRIDAY's identity handoff exports HTML/SVG and native printer behavior remains separate."] }), null, 2))
  await browser.close()
}
if (failure) { console.error(failure); process.exitCode = 1 } else console.log(`Passed ${checks.length} identity browser checks; ${screenshots.length} screenshots; ${downloads.length} actual exports.`)
