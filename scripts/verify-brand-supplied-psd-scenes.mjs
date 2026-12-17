import { createRequire } from "node:module"
import { mkdir, readFile, writeFile, stat } from "node:fs/promises"
import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import path from "node:path"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"

const modules = process.argv[2] || "C:/Users/anesx/node_modules"
const require = createRequire(path.resolve(modules, "supplied-psd-verifier-loader.js"))
const { chromium } = require("playwright")
const { unzipSync, strFromU8 } = createRequire(path.resolve("package.json"))("fflate")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1475"
const out = path.resolve(process.argv[5] || "scratch/brand-supplied-psd-scenes-2026-12-12/browser")
if (!process.argv[6]) throw new Error("Pass the exact prepared local scene-pack ZIP as the sixth argument.")
const packPath = path.resolve(process.argv[6])
const inventoryPath = path.resolve(process.argv[7] || "scratch/brand-mockup-archive-review-2026-12-12/inventory.json")
await mkdir(out, { recursive: true })
await mkdir(path.join(out, "renders"), { recursive: true })
await mkdir(path.join(out, "faces"), { recursive: true })
await mkdir(path.join(out, "boards"), { recursive: true })
const checks = [], errors = [], failedRequests = [], externalRequests = [], consoleMessages = [], scenes = [], boards = [], screenshots = [], downloads = [], footprint = [], servedSources = []
const check = (name, value) => { assert.ok(value, name); checks.push(name) }
const sha = bytes => createHash("sha256").update(bytes).digest("hex")
const hashFile = async file => { const digest = createHash("sha256"); for await (const chunk of createReadStream(file)) digest.update(chunk); return digest.digest("hex") }
const inventory = JSON.parse(await readFile(inventoryPath, "utf8"))
// A failed browser attempt can reuse its exact archive baseline; a successful run
// still rehashes every original archive at the final no-drift gate.
const archiveBaselinePath = process.argv[8] && path.resolve(process.argv[8])
const archiveBaseline = archiveBaselinePath ? JSON.parse(await readFile(archiveBaselinePath, "utf8")) : undefined
const sourceArchivePaths = new Set(inventory.map(archive => path.join("wanted result", "mockups", archive.archive)))
const inputPaths = ["src/lib/brand-identity-kit.ts", "src/lib/brand-reference-templates.ts", "src/lib/brand-reference-mockups.ts", "src/lib/brand-mockup-scene-library.ts", "src/lib/brand-mockup-perspective.ts", "src/lib/brand-identity-canvas.ts", "src/lib/brand-identity-preflight.ts", "src/components/project/BrandIdentityGenerator.tsx", "src/components/project/BrandIdentityCanvas.tsx", "src/components/project/BrandIdentityMockups.tsx", "src/styles/brand-identity-generator.css", "src/styles/brand-identity-canvas.css", "tests/fixtures/brand-client-rollout.tsx", "tests/fixtures/brand-client-rollout.html", "scripts/verify-brand-supplied-psd-scenes.mjs", packPath, inventoryPath]
inputPaths.push("src/components/project/BrandStudio.tsx", ...inventory.map(archive => path.join("wanted result", "mockups", archive.archive)))
const hashInputs = async (reuseArchiveBaseline = false) => {
  const entries = []
  for (const file of inputPaths) {
    const inherited = reuseArchiveBaseline && sourceArchivePaths.has(file) && archiveBaseline?.sourceArchiveHashes?.[file]
    if (inherited) assert.match(inherited, /^[a-f0-9]{64}$/, `Invalid archive baseline: ${file}`)
    entries.push([file, inherited || await hashFile(file)])
  }
  return Object.fromEntries(entries)
}
console.log("Verifying source files, prepared pack and original archive hashes…")
const inputsBefore = await hashInputs(Boolean(archiveBaseline))
const packBytes = new Uint8Array(await readFile(packPath)), packed = unzipSync(packBytes)
const packManifest = JSON.parse(strFromU8(packed["manifest.json"]))
const originals = inventory.flatMap(archive => (archive.entries || []).filter(entry => /\.(?:psd|psb)$/i.test(entry.name) && !entry.name.startsWith("__MACOSX/") && !path.posix.basename(entry.name).startsWith("._")).map(entry => ({ archive: archive.archive, psd: entry.name, bytes: entry.bytes })))
const invalidSourceArchives = inventory.filter(archive => archive.error).map(archive => ({ archive: archive.archive, bytes: archive.bytes, error: archive.error }))
const expectedPsdCount = 40
check("The supplied inventory contains exactly 40 real PSD scene files", originals.length === expectedPsdCount)
check("The prepared pack maps all 40 readable supplied PSDs exactly once", packManifest.format === "friday-mockup-scene-pack" && packManifest.version === 1 && packManifest.scenes.length === expectedPsdCount && new Set(packManifest.scenes.map(scene => `${path.basename(scene.sourceArchive)}\0${scene.sourcePsd}`)).size === expectedPsdCount && originals.every(original => packManifest.scenes.some(scene => path.basename(scene.sourceArchive) === original.archive && scene.sourcePsd === original.psd)))
const references = new Map()
for (const scene of packManifest.scenes) {
  check(`${scene.id}: at least one declared editable print face`, scene.faces.length > 0)
  for (const reference of [scene.plate, ...scene.faces.flatMap(face => face.mask ? [face.mask] : [])]) {
    check(`${scene.id}: image ${reference.file} has its exact declared SHA-256`, Boolean(packed[reference.file]) && sha(packed[reference.file]) === reference.sha256)
    references.set(reference.file, reference.sha256)
  }
  for (const face of scene.faces.filter(face => face.mask)) check(`${scene.id}/${face.id}: the print mask is an RGBA PNG with a real alpha channel`, packed[face.mask.file][25] === 6)
}
check("The scene pack has exactly its manifest, plates and masks, without PSD or unrelated files", Object.keys(packed).length === references.size + 1 && Object.keys(packed).every(file => file === "manifest.json" || references.has(file)) && !Object.keys(packed).some(file => /\.(psd|psb|exe|js|html)$/i.test(file)))
for (const [file, bytes] of Object.entries(packed)) footprint.push({ file, bytes: bytes.length, sha256: sha(bytes) })
const archiveHashes = {}
for (const archive of inventory) {
  const file = path.join("wanted result", "mockups", archive.archive), info = await stat(file), hash = inputsBefore[file]
  check(`Original archive unchanged: ${archive.archive}`, info.size === archive.bytes && packManifest.scenes.filter(scene => path.basename(scene.sourceArchive) === archive.archive).every(scene => scene.sourceArchiveSha256 === hash))
  archiveHashes[file] = hash
}
const browser = await chromium.launch({ headless: true, executablePath })
console.log("Source footprint verified. Opening isolated BrandKit browser fixture…")
const context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, acceptDownloads: true })
const page = await context.newPage()
page.setDefaultTimeout(120000)
const pendingRequests = new Map(), bootstrapTimings = [], requestTimings = []
page.on("request", request => pendingRequests.set(request, Date.now()))
const requestEnded = request => {
  const started = pendingRequests.get(request)
  if (started !== undefined) requestTimings.push({ url: request.url(), milliseconds: Date.now() - started })
  pendingRequests.delete(request)
}
page.on("requestfinished", requestEnded)
page.on("requestfailed", requestEnded)
page.on("pageerror", error => errors.push(error.message))
page.on("requestfailed", request => failedRequests.push({ url: request.url(), failure: request.failure() }))
page.on("request", request => { if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== new URL(origin).origin) externalRequests.push(request.url()) })
page.on("console", message => consoleMessages.push({ type: message.type(), text: message.text() }))
const main = () => page.locator(".identity-generator-artwork > .identity-canvas-editor")
const faceEditor = () => page.getByRole("region", { name: "Edit reference mockup artwork", exact: true })
const faceCanvas = () => faceEditor().locator(".identity-canvas-editor")
const svgOf = locator => locator.locator(".identity-canvas > img").evaluate(image => decodeURIComponent(image.src.split(",")[1]))
const currentSvg = () => svgOf(main())
const readDraft = () => page.evaluate(() => JSON.parse(localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`))?.draft)
const recipe = async () => {
  const draft = await readDraft()
  assert.ok(draft?.identityRecipe, "A real editor change must persist the initially derived identity recipe before verification")
  return draft.identityRecipe
}
const idle = async () => {
  await page.locator(".brand-studio[aria-busy=false][data-preview-state=idle]").waitFor()
  await page.locator(".identity-generator[aria-busy=false]").waitFor()
  await page.waitForFunction(() => { const image = document.querySelector(".identity-generator-artwork > .identity-canvas-editor .identity-canvas > img"); return image?.complete && image.naturalWidth > 0 })
}
const studio = async () => {
  if (!await page.locator(".brand-studio").count()) {
    const tab = page.getByRole("tab", { name: "Studio", exact: true })
    if (await tab.count()) await tab.click()
    else await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  }
  await page.locator(".brand-studio-rail").getByRole("button", { name: "Identity", exact: true }).click()
  await idle()
}
const verifyPrintEditor = async (item, face, width) => {
  const label = face.width + " × " + face.height + " at " + width
  await page.setViewportSize({ width, height: width === 390 ? 740 : 980 })
  const sceneTabs = faceEditor().getByRole("group", { name: "Reference mockup scenes", exact: true })
  await sceneTabs.getByRole("button", { name: item.title, exact: true }).first().click()
  const faces = faceEditor().getByRole("group", { name: "Reference print surfaces", exact: true })
  if (item.faces.length > 4) await faces.getByRole("combobox").selectOption(face.id)
  else await faces.getByRole("button").nth(item.faces.indexOf(face)).click()
  const editor = faceCanvas(), stage = editor.locator(".identity-preview-stage")
  const before = await recipe(), source = await svgOf(editor)
  const measure = () => stage.evaluate(async frame => {
    const image = frame.querySelector("img")
    await image.decode()
    const art = image.getBoundingClientRect(), overlay = frame.querySelector("svg").getBoundingClientRect()
    const aligned = ["width", "height", "left", "top"].every(key => Math.abs(art[key] - overlay[key]) < 1)
    return { width: frame.clientWidth, height: frame.clientHeight, artWidth: art.width, artHeight: art.height, aligned, scrollWidth: frame.scrollWidth, scrollHeight: frame.scrollHeight, overflow: document.documentElement.scrollWidth - innerWidth }
  })
  const fitted = await measure()
  check(label + " selects the intended imported print face", await editor.locator(".identity-canvas").getAttribute("data-canvas-id") === face.canvasId)
  check(label + " fits without stretching or overflowing", fitted.aligned && fitted.overflow <= 1 && fitted.height <= 560 && fitted.width > 0 && Math.abs(fitted.width - fitted.artWidth) < 1 && Math.abs(fitted.height - fitted.artHeight) < 1 && Math.abs(fitted.artHeight * face.width / face.height - fitted.artWidth) < 1)
  const selector = editor.getByLabel("Canvas element", { exact: true })
  const textId = await selector.locator("option").evaluateAll(options => options.find(option => option.value.startsWith("text-"))?.value)
  await selector.selectOption(textId)
  const properties = editor.getByLabel("Selected element properties", { exact: true })
  check(label + " pairs each property with its value and shows readable text measurements", await properties.evaluate(panel => {
    const summary = panel.querySelector('[aria-label="Selected text fitting"]')?.textContent
    const fields = [...panel.querySelectorAll("label")]
    return summary?.includes("Fitted size") && !/\d+\.\d{3}/.test(summary) && fields.length >= 3 && fields.every(field => {
      const caption = field.querySelector("span").getBoundingClientRect(), input = field.querySelector("input").getBoundingClientRect()
      return caption.right <= input.left && caption.bottom > input.top && caption.top < input.bottom && field.scrollWidth <= field.clientWidth + 1
    })
  }))
  await editor.getByRole("button", { name: "Enlarge surface" }).press("Enter")
  const enlarged = await measure()
  const reachable = await stage.evaluate(frame => {
    frame.scrollLeft = frame.scrollWidth
    frame.scrollTop = frame.scrollHeight
    const image = frame.querySelector("img").getBoundingClientRect(), bounds = frame.getBoundingClientRect()
    return Math.abs(image.right - bounds.left - frame.clientLeft - frame.clientWidth) <= 1 && Math.abs(image.bottom - bounds.top - frame.clientTop - frame.clientHeight) <= 1
  })
  check(label + " reaches the bottom right corner with aligned hit targets", enlarged.aligned && enlarged.artWidth > fitted.artWidth && enlarged.overflow <= 1 && reachable)
  await editor.getByRole("button", { name: "Edit selected text", exact: true }).click()
  const draft = editor.getByLabel("Edit canvas text", { exact: true })
  await draft.fill("Pending print change")
  const file = path.join(out, "print-" + face.width + "-" + face.height + "-" + width + ".png")
  await editor.screenshot({ path: file }); screenshots.push(file)
  check(label + " has a usable text editor", await stage.evaluate(frame => {
    const bounds = frame.getBoundingClientRect(), box = frame.querySelector("textarea").getBoundingClientRect()
    return box.width >= 160 && box.height >= 48 && [...frame.querySelectorAll("textarea,button")].every(control => {
      const child = control.getBoundingClientRect()
      return child.left >= bounds.left && child.right <= bounds.right && child.top >= bounds.top && child.bottom <= bounds.bottom
    })
  }))
  await page.locator(".identity-logo-list button").first().click()
  check(label + " preserves pending edits across attempted logo navigation", await draft.inputValue() === "Pending print change" && await draft.evaluate(control => control === document.activeElement))
  await draft.press("Escape")
  await editor.getByRole("button", { name: "Fit surface" }).press("Space")
  check(label + " returns to the same artwork without writing edits", isDeepStrictEqual(await measure(), fitted) && await svgOf(editor) === source && isDeepStrictEqual(await recipe(), before))
}
const download = async (label, filename) => {
  const pending = page.waitForEvent("download")
  await page.getByRole("button", { name: label, exact: true }).click()
  const item = await pending, file = path.join(out, filename)
  await item.saveAs(file); downloads.push(file); await idle(); return file
}
const screenshot = async name => { const file = path.join(out, `${name}.png`); await page.locator(".identity-generator").screenshot({ path: file }); screenshots.push(file); return file }
const inspectSvg = source => page.evaluate(source => {
  const parsed = new DOMParser().parseFromString(source, "image/svg+xml"), svg = parsed.documentElement
  const ids = [...parsed.querySelectorAll("[id]")].map(node => node.id)
  const refs = [...parsed.querySelectorAll("*")].flatMap(node => [...node.attributes].flatMap(attribute => [...attribute.value.matchAll(/url\(\s*#([^\s)]+)\s*\)/g)].map(match => match[1])))
  return { parseError: Boolean(parsed.querySelector("parsererror")), width: Number(svg.getAttribute("width")), height: Number(svg.getAttribute("height")), photos: [...parsed.querySelectorAll("[data-reference-mockup]")].map(node => ({ id: node.getAttribute("data-reference-mockup"), href: node.getAttribute("href"), x: Number(node.getAttribute("x")), y: Number(node.getAttribute("y")), width: Number(node.getAttribute("width")), height: Number(node.getAttribute("height")) })), externalImages: [...parsed.querySelectorAll("image")].map(node => node.getAttribute("href")).filter(href => href && !href.startsWith("data:") && !href.startsWith("#")), scripts: parsed.querySelectorAll("script,foreignObject").length, duplicateIds: ids.filter((id, index) => ids.indexOf(id) !== index), unresolved: refs.filter(id => !ids.includes(id)), liveText: parsed.querySelectorAll("text").length }
}, source)
const rasterDifference = (left, right) => page.evaluate(async ({ left, right }) => {
  const load = async source => { const image = new Image(); image.src = source.startsWith("<svg") ? URL.createObjectURL(new Blob([source], { type: "image/svg+xml" })) : source; await image.decode(); return image }
  const a = await load(left), b = await load(right), one = document.createElement("canvas"), two = document.createElement("canvas")
  one.width = two.width = a.naturalWidth; one.height = two.height = a.naturalHeight
  const settings = source => source.startsWith("<svg") && source.includes('data-reference-mockup="') ? { willReadFrequently: true } : undefined
  const l = one.getContext("2d", settings(left)), r = two.getContext("2d", settings(right)); l.drawImage(a, 0, 0); r.drawImage(b, 0, 0, one.width, one.height)
  const x = l.getImageData(0, 0, one.width, one.height).data, y = r.getImageData(0, 0, one.width, one.height).data
  let differentPixels = 0, maxChannelDelta = 0, minX = one.width, minY = one.height, maxX = -1, maxY = -1
  for (let offset = 0; offset < x.length; offset += 4) { const delta = Math.max(Math.abs(x[offset] - y[offset]), Math.abs(x[offset + 1] - y[offset + 1]), Math.abs(x[offset + 2] - y[offset + 2]), Math.abs(x[offset + 3] - y[offset + 3])); if (delta) { differentPixels++; maxChannelDelta = Math.max(maxChannelDelta, delta); const pixel = offset / 4, px = pixel % one.width, py = Math.floor(pixel / one.width); minX = Math.min(minX, px); minY = Math.min(minY, py); maxX = Math.max(maxX, px); maxY = Math.max(maxY, py) } }
  if (a.src.startsWith("blob:")) URL.revokeObjectURL(a.src); if (b.src.startsWith("blob:")) URL.revokeObjectURL(b.src)
  return { width: one.width, height: one.height, expectedWidth: b.naturalWidth, expectedHeight: b.naturalHeight, differentPixels, maxChannelDelta, changedBounds: { minX, minY, maxX, maxY } }
}, { left, right })
let failure, inputsAfter, uiEvidence, kitEvidence, recipeBeforeReload
const waitForFixture = async phase => {
  const started = Date.now()
  try {
    await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
    bootstrapTimings.push({ phase, milliseconds: Date.now() - started })
  } catch (failure) {
    const diagnostic = {
      phase, milliseconds: Date.now() - started,
      pending: [...pendingRequests].map(([request, at]) => ({ url: request.url(), milliseconds: Date.now() - at })),
      slowest: [...requestTimings].sort((a, b) => b.milliseconds - a.milliseconds).slice(0, 20),
      document: await page.evaluate(() => ({ readyState: document.readyState, rootText: document.getElementById("root")?.textContent?.slice(0, 1500), modules: [...document.querySelectorAll('script[type="module"]')].map(script => script.src) })).catch(error => ({ error: String(error) })),
    }
    bootstrapTimings.push(diagnostic)
    await writeFile(path.join(out, `fixture-${phase}-diagnostic.json`), JSON.stringify(diagnostic, null, 2))
    throw failure
  }
}
try {
  await page.goto(`${origin}/tests/fixtures/brand-client-rollout.html?binaryAssets=1`, { waitUntil: "commit", timeout: 60000 })
  await waitForFixture("initial")
  for (const file of inputPaths.filter(file => /\.(ts|tsx|css)$/.test(file))) {
    const served = await page.evaluate(async ({ file, url }) => file.startsWith("tests/")
      ? (await fetch(url)).text()
      : (await import(/* @vite-ignore */ url)).default, { file, url: `/${file}?raw&verification=20261212` })
    const source = await readFile(file, "utf8")
    check(`Served source matches disk: ${file}`, served === source)
    servedSources.push({ file, sha256: sha(source) })
  }
  await page.getByLabel("Brand / business name", { exact: true }).fill("Northstar Studio")
  await studio()
  await page.getByLabel("Identity name", { exact: true }).fill("Northstar Studio"); await idle()
  await page.getByLabel("Brand line", { exact: true }).fill("Clear ideas. Lasting identity."); await idle()
  check("A real identity edit persists the displayed recipe before local-scene import", (await recipe()).tagline === "Clear ideas. Lasting identity.")
  await page.getByLabel("Import mapped PSD scenes", { exact: true }).setInputFiles(packPath)
  console.log("Importing the complete scene pack through the actual editor…")
  await page.getByText(`${expectedPsdCount} mapped scenes. Prepared scene packs keep the original photography and print mappings on this device.`, { exact: true }).waitFor()
  await idle()
  const stored = await page.evaluate(async () => (await import("/src/lib/brand-mockup-scene-library.ts")).listLocalMockupScenes())
  check("UI pack import persists all 40 complete local scene descriptors", stored.length === expectedPsdCount && isDeepStrictEqual(stored.map(({ printAreas, ...scene }) => scene).sort((a, b) => a.id.localeCompare(b.id)), [...packManifest.scenes].sort((a, b) => a.id.localeCompare(b.id))))
  const activeRecipe = await recipe()
  check("New identities use visible print areas", activeRecipe.localPrintLayout === "visible-v1")
  for (const source of stored) {
    console.log(`Render ${scenes.length + 1}/${expectedPsdCount}: ${source.sourcePsd}`)
    const render = await page.evaluate(async ({ id, recipe, printAreas }) => {
      const library = await import("/src/lib/brand-mockup-scene-library.ts"), engine = await import("/src/lib/brand-identity-kit.ts")
      const saved = await library.readLocalMockupScene(id, new AbortController().signal, true)
      if (saved.scene.faces.some(face => JSON.stringify(saved.scene.printAreas[face.id]) !== JSON.stringify(printAreas[face.id]))) throw new Error("Stored print layout differs from verified image masks for " + id)
      const kit = engine.buildIdentityKit(recipe, undefined, [], undefined, undefined, {}, [saved.scene]), item = kit.mockups.find(item => item.localSceneId === id)
      if (!item) throw new Error(`Local scene absent from identity kit: ${id}`)
      const blob = await engine.renderIdentityMockupPng(item, new AbortController().signal), bitmap = await createImageBitmap(blob)
      const canvas = document.createElement("canvas"); canvas.width = bitmap.width; canvas.height = bitmap.height
      const ctx = canvas.getContext("2d"); ctx.drawImage(bitmap, 0, 0); const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      let opaquePixels = 0, nonWhitePixels = 0
      for (let offset = 0; offset < pixels.length; offset += 4) { if (pixels[offset + 3]) opaquePixels++; if (pixels[offset] < 250 || pixels[offset + 1] < 250 || pixels[offset + 2] < 250) nonWhitePixels++ }
      const coverage = new Uint8Array(canvas.width * canvas.height), maskStatistics = []
      const temporary = document.createElement("canvas"); temporary.width = canvas.width; temporary.height = canvas.height
      const temporaryContext = temporary.getContext("2d")
      for (const [faceId, mask] of Object.entries(saved.masks)) {
        const image = await createImageBitmap(mask); temporaryContext.clearRect(0, 0, canvas.width, canvas.height); temporaryContext.drawImage(image, 0, 0); image.close()
        const maskPixels = temporaryContext.getImageData(0, 0, canvas.width, canvas.height).data
        let transparentPixels = 0, opaqueMaskPixels = 0, partialPixels = 0
        for (let offset = 3; offset < maskPixels.length; offset += 4) {
          const alpha = maskPixels[offset]
          if (alpha === 0) transparentPixels++
          else { coverage[(offset - 3) / 4] = 1; if (alpha === 255) opaqueMaskPixels++; else partialPixels++ }
        }
        maskStatistics.push({ faceId, transparentPixels, opaquePixels: opaqueMaskPixels, partialPixels })
      }
      const plateImage = await createImageBitmap(saved.plate); temporaryContext.clearRect(0, 0, canvas.width, canvas.height); temporaryContext.drawImage(plateImage, 0, 0); plateImage.close()
      const originalPixels = temporaryContext.getImageData(0, 0, canvas.width, canvas.height).data
      const allFacesMasked = saved.scene.faces.every(face => Boolean(saved.masks[face.id]))
      let insideChangedPixels = 0, outsidePixels = 0, outsideChangedPixels = 0, outsideMaxDelta = 0
      for (let offset = 0; offset < pixels.length; offset += 4) {
        const delta = Math.max(Math.abs(pixels[offset] - originalPixels[offset]), Math.abs(pixels[offset + 1] - originalPixels[offset + 1]), Math.abs(pixels[offset + 2] - originalPixels[offset + 2]), Math.abs(pixels[offset + 3] - originalPixels[offset + 3]))
        if (coverage[offset / 4]) { if (delta > 2) insideChangedPixels++ }
        else { outsidePixels++; outsideMaxDelta = Math.max(outsideMaxDelta, delta); if (delta > 2) outsideChangedPixels++ }
      }
      temporary.width = temporary.height = 0
      const base64 = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1]); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob) })
      bitmap.close()
      return { id, title: item.title, width: canvas.width, height: canvas.height, bytes: blob.size, base64, opaquePixels, nonWhitePixels, plateBytes: saved.plate.size, maskBytes: Object.fromEntries(Object.entries(saved.masks).map(([id, blob]) => [id, blob.size])), maskStatistics, paintBoundary: { performed: allFacesMasked, exteriorCheckPerformed: allFacesMasked && outsidePixels > 0, insideChangedPixels, outsidePixels, outsideChangedPixels, outsideMaxDelta }, faces: item.faces.map(face => ({ id: face.id, canvasId: face.canvasId, width: face.width, height: face.height, quad: face.quad, mesh: face.mesh, svg: face.svg, elements: face.elements })) }
    }, { id: source.id, recipe: activeRecipe, printAreas: source.printAreas })
    for (const face of render.faces) {
      const area = source.printAreas?.[face.id]
      if (!area) continue
      const artwork = face.elements.filter(element => element.kind !== "shape")
      check(source.id + "/" + face.id + ": initial artwork stays within the visible print area", artwork.length > 0 && artwork.every(element => element.x >= face.width * area.left && element.x + element.width <= face.width * (area.left + area.width) && element.y >= face.height * area.top && element.y + element.height <= face.height * (area.top + area.height)))
    }
    await writeFile(path.join(out, "renders", `${source.id}-metrics.json`), JSON.stringify({ id: source.id, maskStatistics: render.maskStatistics, paintBoundary: render.paintBoundary }, null, 2))
    check(`${source.id}: real photographic PNG is complete and nonblank at exact declared dimensions`, render.width === source.width && render.height === source.height && render.bytes > 0 && render.opaquePixels > source.width * source.height * .9 && render.nonWhitePixels > source.width * source.height * .01)
    check(`${source.id}: every declared PSD face reaches the editable kit with unique canvas ids`, isDeepStrictEqual(render.faces.map(face => face.id), source.faces.map(face => face.id)) && new Set(render.faces.map(face => face.canvasId)).size === source.faces.length)
    check(`${source.id}: every supplied print mask has both transparent and printable alpha pixels`, render.maskStatistics.every(mask => mask.transparentPixels > 0 && mask.opaquePixels + mask.partialPixels > 0))
    if (render.paintBoundary.performed) {
      check(`${source.id}: real artwork changes the declared print surfaces`, render.paintBoundary.insideChangedPixels > 0)
      if (render.paintBoundary.exteriorCheckPerformed) check(`${source.id}: pixels outside the supplied alpha-mask union remain unchanged`, render.paintBoundary.outsideChangedPixels === 0)
    }
    const file = path.join(out, "renders", `${source.id}.png`), bytes = Buffer.from(render.base64, "base64")
    await writeFile(file, bytes)
    for (const face of render.faces) { check(`${source.id}/${face.id}: editable surface SVG is valid`, !(await inspectSvg(face.svg)).parseError && !face.svg.includes("<script") && !face.svg.includes("<foreignObject")); await writeFile(path.join(out, "faces", `${source.id}-${face.id}.svg`), face.svg) }
    const { base64: _base64, ...metadata } = render
    scenes.push({ ...metadata, file, sha256: sha(bytes), source, faces: render.faces.map(({ svg: _svg, ...face }) => ({ ...face, file: path.join(out, "faces", `${source.id}-${face.id}.svg`) })) })
    await writeFile(path.join(out, "progress.json"), JSON.stringify({ rendered: scenes.length, expected: expectedPsdCount, last: source.id }, null, 2))
  }
  const faceCanvasIds = scenes.flatMap(scene => scene.faces.map(face => face.canvasId))
  check("Every supplied scene face has an independent persisted canvas id", new Set(faceCanvasIds).size === faceCanvasIds.length)
  const catalog = await page.evaluate(async () => (await import("/src/lib/brand-reference-templates.ts")).IDENTITY_REFERENCE_TEMPLATES)
  for (const template of catalog) {
    await page.getByLabel("Reference template", { exact: true }).selectOption(template.id); await idle()
    const svg = await currentSvg(), inspection = await inspectSvg(svg), expected = (template.layouts?.at(-1)?.slots || template.slots).filter(slot => slot.mockupId)
    check(`${template.id}: latest reference displays every expected embedded supplied photo`, inspection.photos.length === expected.length && inspection.photos.every(photo => photo.href.startsWith("data:image/png;base64,")) && !svg.includes("Preparing supplied mockup") && !inspection.parseError && !inspection.scripts && !inspection.externalImages.length && !inspection.duplicateIds.length && !inspection.unresolved.length)
    check(`${template.id}: photographic page SVG export is guarded and vector-only SVG export remains available`, await page.getByRole("button", { name: "Page SVG", exact: true }).isDisabled() === (expected.length > 0))
    if (!expected.length) { const vectorFile = await download("Page SVG", `boards/${template.id}-download.svg`); check(`${template.id}: actual editable vector page download matches its current canvas`, await readFile(vectorFile, "utf8") === svg) }
    const file = await download("Page PNG", `boards/${template.id}.png`)
    await writeFile(path.join(out, "boards", `${template.id}.svg`), svg)
    const pngBytes = await readFile(file)
    if (template.id === "premium-mockup") {
      const repeated = await download("Page PNG", "boards/premium-mockup-repeat.png")
      check("Repeated Premium Mockup exports preserve identical PNG bytes", pngBytes.equals(await readFile(repeated)))
    }
    const raster = await rasterDifference(`data:image/png;base64,${pngBytes.toString("base64")}`, svg)
    check(`${template.id}: actual page PNG matches its current photographic SVG (${JSON.stringify(raster)})`, raster.width === template.width && raster.height === template.height && raster.expectedWidth === template.width && raster.expectedHeight === template.height && raster.differentPixels <= Math.max(16, Math.ceil(template.width * template.height * .00005)) && raster.maxChannelDelta <= 2)
    boards.push({ id: template.id, title: template.title, file, svg: path.join(out, "boards", `${template.id}.svg`), inspection: { ...inspection, photos: inspection.photos.map(({ href: _href, ...photo }) => photo) }, raster })
  }
  await page.getByLabel("Reference template", { exact: true }).selectOption("inova"); await idle()
  const assignment = page.getByLabel("Mockup for card-application", { exact: true })
  const choices = await assignment.locator("option").evaluateAll(options => options.map(option => option.value))
  check("Every imported PSD scene is selectable for an application panel", stored.every(scene => choices.includes(scene.id)))
  const byRatio = scenes.flatMap(item => item.faces.map(face => ({ item, face, ratio: face.width / face.height }))).sort((left, right) => left.ratio - right.ratio)
  const otherAssignment = page.locator('.identity-reference-control select[aria-label^="Mockup for "]:not([aria-label="Mockup for card-application"])').first()
  const previousAssignment = await otherAssignment.inputValue()
  for (const { item, face } of [byRatio[0], byRatio.at(-1)]) {
    await assignment.selectOption(item.id); await idle()
    await otherAssignment.selectOption(item.id); await idle()
    const assigned = await page.locator('.identity-reference-control select[aria-label^="Mockup for "]').evaluateAll(items => items.map(item => item.value))
    check("Repeated use of " + item.title + " shares one editable scene tab", assigned.filter(id => id === item.id).length >= 2 && await faceEditor().getByRole("group", { name: "Reference mockup scenes", exact: true }).getByRole("button").count() === new Set(assigned).size)
    for (const width of [1440, 390]) await verifyPrintEditor(item, face, width)
  }
  await page.setViewportSize({ width: 1440, height: 1080 })
  await otherAssignment.selectOption(previousAssignment); await idle()
  const chosenScene = stored.find(scene => scene.category === "other") || stored.at(-1)
  await assignment.selectOption(chosenScene.id); await idle()
  const photoLayer = await main().locator(".identity-canvas > img").evaluate(image => {
    const document = new DOMParser().parseFromString(decodeURIComponent(image.src.split(",")[1]), "image/svg+xml")
    return document.querySelector('[data-reference-slot="card-application"] [data-reference-mockup]')?.closest("[data-identity-element]")?.getAttribute("data-identity-element")
  })
  check("The card photograph is an addressable board layer", Boolean(photoLayer))
  const layer = main().getByLabel("Canvas element", { exact: true }), framing = main().getByLabel("Photo framing", { exact: true })
  await layer.selectOption(photoLayer)
  const filledSvg = await currentSvg(), filledRecipe = await recipe()
  check("Existing photographic boards default to Fill frame", await framing.inputValue() === "fill")
  await framing.selectOption("fit"); await idle()
  const fittedSvg = await currentSvg(), fittedRecipe = await recipe()
  const fittedDifference = await rasterDifference(filledSvg, fittedSvg)
  check("Fitting the selected picture changes its crop and retains the original PNG", fittedDifference.differentPixels > 20 && fittedSvg.replace('preserveAspectRatio="xMidYMid meet"', 'preserveAspectRatio="xMidYMid slice"') === filledSvg)
  await page.getByRole("button", { name: "Undo brand edit", exact: true }).click(); await idle()
  check("One undo restores the full original cropping recipe", await currentSvg() === filledSvg && isDeepStrictEqual(await recipe(), filledRecipe))
  await page.getByRole("button", { name: "Redo brand edit", exact: true }).click(); await idle()
  check("One redo restores the fitted photograph", await currentSvg() === fittedSvg && isDeepStrictEqual(await recipe(), fittedRecipe))
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 980 }); await idle()
    await layer.selectOption(photoLayer)
    const frameBox = await framing.boundingBox()
    check(`Photo framing fits ${width}px and retains the selection`, await framing.inputValue() === "fit" && frameBox && frameBox.width >= 110 && frameBox.x >= 0 && frameBox.x + frameBox.width <= width)
    const file = path.join(out, `photo-framing-${width}.png`)
    await main().locator(".identity-canvas-properties").screenshot({ path: file }); screenshots.push(file)
  }
  check("An arbitrary imported scene replaces the selected reference photo panel", (await recipe()).mockupAssignments?.["card-application"] === chosenScene.id && (await inspectSvg(await currentSvg())).photos.some(photo => photo.id === chosenScene.id))
  await faceEditor().getByRole("group", { name: "Reference mockup scenes", exact: true }).getByRole("button", { name: chosenScene.title, exact: true }).first().click(); await idle()
  const beforeSvg = await currentSvg(), face = faceCanvas(), faceId = await face.locator(".identity-canvas").getAttribute("data-canvas-id")
  const textId = await face.getByLabel("Canvas element", { exact: true }).locator("option").evaluateAll(options => options.find(option => option.value.startsWith("text-"))?.value)
  check("The imported INOVA print surface exposes live editable text", Boolean(textId && faceId))
  await face.getByLabel("Canvas element", { exact: true }).selectOption(textId)
  await face.getByRole("button", { name: "Edit selected text", exact: true }).click()
  await face.getByLabel("Edit canvas text", { exact: true }).fill("NORTHSTAR EDIT 40")
  await face.getByRole("button", { name: "Apply text", exact: true }).click(); await idle()
  await face.getByLabel("Element color", { exact: true }).fill("#aa3300"); await idle()
  const afterSvg = await currentSvg(), afterRecipe = await recipe(), editedFaceSvg = await svgOf(face)
  const difference = await rasterDifference(beforeSvg, afterSvg)
  check("Editing the imported face changes actual photographic board pixels", difference.differentPixels > 20 && afterSvg !== beforeSvg && afterRecipe.canvasEdits?.[faceId]?.[textId]?.text === "NORTHSTAR EDIT 40" && afterRecipe.canvasEdits?.[faceId]?.[textId]?.fill?.toLowerCase() === "#aa3300")
  const surfaceFile = await download("Export surface SVG", "inova-edited-surface.svg")
  const editedText = await page.evaluate(({ source, id }) => { const document = new DOMParser().parseFromString(source, "image/svg+xml"), node = [...document.querySelectorAll("[data-identity-element]")].find(node => node.getAttribute("data-identity-element") === id); return node ? [...node.querySelectorAll("text tspan")].map(span => span.textContent).join(" ") || node.textContent : "" }, { source: editedFaceSvg, id: textId })
  check("Actual surface SVG download retains editable text and its exact selected-face bytes", await readFile(surfaceFile, "utf8") === editedFaceSvg && editedText.trim() === "NORTHSTAR EDIT 40" && editedFaceSvg.toLowerCase().includes("#aa3300") && (await inspectSvg(editedFaceSvg)).liveText > 0)
  const editedPng = await download("Page PNG", "inova-edited-board.png"), parity = await rasterDifference(`data:image/png;base64,${(await readFile(editedPng)).toString("base64")}`, afterSvg)
  check("Actual edited page PNG contains the current photograph with face edits", parity.differentPixels <= 108 && parity.maxChannelDelta <= 2)
  const kitFile = await download("Export editable kit", "inova-edited-kit.zip"), kitBytes = new Uint8Array(await readFile(kitFile)), kitFiles = unzipSync(kitBytes)
  const kitManifest = JSON.parse(strFromU8(kitFiles["manifest.json"])), reference = JSON.parse(strFromU8(kitFiles["reference-template.json"]))
  const limited = scenes.flatMap(scene => scene.faces.filter(face => scene.source.printAreas[face.id] === null))
  const printReview = JSON.parse(strFromU8(kitFiles["preflight.json"])).checks.find(check => check.id === "limited-print-area")
  check("The offline report identifies all three obstructed print faces and their editable layers", limited.length === 3 && printReview?.status === "warn" && printReview.targets.length === limited.length && limited.every(face => printReview.targets.some(target => target.canvasId === face.canvasId && face.elements.some(element => element.id === target.elementId))) && strFromU8(kitFiles["preflight.html"]).includes("Limited print space"))
  const board = kitManifest.scenes.find(scene => scene.id === reference.canvasId)
  check("The archived photograph and saved recipe both preserve the chosen framing", board?.elements.find(element => element.id === photoLayer)?.photoFit === "fit" && afterRecipe.canvasEdits?.[reference.canvasId]?.[photoLayer]?.photoFit === "fit")
  check("Actual kit exports the photographed reference board as a closed PNG with matching metadata", reference.artwork.endsWith(".png") && reference.artwork === `scenes/${board?.filename}` && Boolean(kitFiles[reference.artwork]) && !kitFiles[reference.artwork.replace(/\.png$/, ".svg")])
  const boardParity = await rasterDifference(`data:image/png;base64,${Buffer.from(kitFiles[reference.artwork]).toString("base64")}`, afterSvg)
  check("The flattened board inside the actual kit contains the exact edited photo composition", boardParity.differentPixels <= 108 && boardParity.maxChannelDelta <= 2)
  const selectedFaceId = scenes.find(scene => scene.id === chosenScene.id)?.faces.find(face => face.canvasId === faceId)?.id
  check("Actual kit preserves the independently editable selected-face SVG and exact saved recipe", Boolean(selectedFaceId) && strFromU8(kitFiles[`mockups/artwork/${chosenScene.id}-${selectedFaceId}.svg`] || new Uint8Array()) === editedFaceSvg && isDeepStrictEqual(JSON.parse(strFromU8(kitFiles["recipe.json"])), afterRecipe))
  const plateHashes = new Set(packManifest.scenes.map(scene => scene.plate.sha256))
  check("Actual kit excludes source PSDs, ZIPs, reusable plates, masks and photographic board SVGs", Object.entries(kitFiles).every(([file, bytes]) => !/\.(?:psd|psb|zip)$/i.test(file) && !/(?:^|\/)(?:plates?|masks?)\//i.test(file) && !plateHashes.has(sha(bytes)) && (!file.endsWith(".svg") || !/\bdata-reference-mockup="/.test(strFromU8(bytes)))))
  check("Every kit scene filename points to its actual exported file", kitManifest.scenes.every(scene => Boolean(kitFiles[`scenes/${scene.filename}`])))
  const guidelineReferences = await page.evaluate(source => [...new DOMParser().parseFromString(source, "text/html").querySelectorAll("[src],[href]")].flatMap(node => [node.getAttribute("src"), node.getAttribute("href")]).filter(value => value && !/^(?:#|[a-z][a-z0-9+.-]*:)/i.test(value)), strFromU8(kitFiles["guidelines.html"]))
  check("Every guideline image or relative link points to an actual exported file", guidelineReferences.every(file => Boolean(kitFiles[file])))
  kitEvidence = { file: kitFile, sha256: sha(kitBytes), files: Object.keys(kitFiles), reference, board, boardParity, guidelineReferences }
  await screenshot("inova-editor-desktop")
  recipeBeforeReload = await readDraft()
  await page.reload({ waitUntil: "commit", timeout: 60000 }); await waitForFixture("reload"); await studio()
  const recovered = await page.evaluate(async () => (await import("/src/lib/brand-mockup-scene-library.ts")).listLocalMockupScenes())
  check("Reload preserves all imported scene descriptors and exact edited photographic board", isDeepStrictEqual(recovered, stored) && isDeepStrictEqual(await readDraft(), recipeBeforeReload) && await currentSvg() === afterSvg)
  const gallery = page.getByRole("region", { name: "Supplied premium mockup applications", exact: true })
  const sceneList = gallery.getByRole("group", { name: "Supplied photographic scenes", exact: true })
  const search = gallery.getByRole("searchbox", { name: "Find a scene", exact: true })
  const galleryEditor = gallery.getByRole("region", { name: "Edit mockup surface", exact: true })
  const many = stored.reduce((largest, item) => item.faces.length > largest.faces.length ? item : largest, stored[0])
  const galleryIdle = async () => { await page.waitForFunction(() => { const gallery = document.querySelector(".identity-photographic-gallery"), image = gallery?.querySelector(".identity-photographic-frame > img"); return gallery?.getAttribute("aria-busy") === "false" && image?.complete && image.naturalWidth > 0 }) }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 980 }); await galleryIdle()
    const total = await sceneList.getByRole("button").count()
    check("All imported and bundled scenes remain reachable at " + width, total === stored.length + 2)
    const initial = await galleryEditor.locator(".identity-canvas").getAttribute("data-canvas-id")
    await search.fill("  zzz-no-scene-found  ")
    check("Empty scene search preserves the current artwork at " + width, await sceneList.getByRole("button").count() === 1 && await galleryEditor.locator(".identity-canvas").getAttribute("data-canvas-id") === initial)
    await sceneList.getByRole("button", { name: "Clear search", exact: true }).press("Enter")
    check("Clear search restores the full scene list at " + width, await search.inputValue() === "" && await sceneList.getByRole("button").count() === total)
    await search.fill(many.title.toUpperCase())
    await sceneList.getByRole("button").filter({ has: page.locator("strong", { hasText: many.title }) }).first().press("Enter"); await galleryIdle()
    check("Case-insensitive scene search selects the intended photograph at " + width, await galleryEditor.locator(".identity-canvas").getAttribute("data-canvas-id") === scenes.find(item => item.id === many.id).faces[0].canvasId)
    const surfaces = galleryEditor.getByRole("combobox", { name: "Mockup surfaces", exact: true })
    const options = await surfaces.locator("option").allTextContents()
    check("Repeated surface names have unique numbered options at " + width, options.length === many.faces.length && new Set(options).size === options.length && options.every((label, index) => label.startsWith((index + 1) + ". ")))
    await surfaces.selectOption(many.faces.at(-1).id)
    const mapped = scenes.find(item => item.id === many.id).faces.at(-1)
    check("Last surface opens its independent canvas at " + width, await galleryEditor.locator(".identity-canvas").getAttribute("data-canvas-id") === mapped.canvasId)
    const outline = galleryEditor.getByRole("button", { name: "Surface outline", exact: true })
    if (await outline.getAttribute("aria-pressed") !== "true") await outline.click()
    const geometry = await gallery.locator(".identity-photographic-frame").evaluate(frame => {
      const image = frame.querySelector("img").getBoundingClientRect(), guide = frame.querySelector("svg"), polygon = guide.querySelector("polygon"), matrix = guide.getScreenCTM(), point = guide.createSVGPoint()
      const expected = polygon.points.getItem(0); point.x = expected.x; point.y = expected.y; const actual = point.matrixTransform(matrix)
      const view = guide.viewBox.baseVal
      return { dx: Math.abs(actual.x - (image.x + expected.x / view.width * image.width)), dy: Math.abs(actual.y - (image.y + expected.y / view.height * image.height)), points: polygon.points.length }
    })
    check("The selected surface guide aligns with the photograph at " + width, geometry.dx < 1 && geometry.dy < 1 && geometry.points === (mapped.mesh ? 64 : 4))
    await gallery.screenshot({ path: path.join(out, "scene-picker-" + width + ".png") })
    if (width === 1440) {
      const exported = await download("Export scene PNG", "scene-with-guide.png")
      check("PNG export excludes the visible surface guide", (await readFile(exported)).equals(await readFile(scenes.find(item => item.id === many.id).file)))
      const svgFile = await download("Export selected SVG", "selected-surface.svg")
      check("Selected SVG export matches the selected face without a guide", await readFile(svgFile, "utf8") === await svgOf(galleryEditor.locator(".identity-canvas-editor")))
      const text = mapped.elements.find(element => element.kind === "text")
      await galleryEditor.getByLabel("Canvas element", { exact: true }).selectOption(text.id)
      await galleryEditor.getByRole("button", { name: "Edit selected text", exact: true }).click()
      await galleryEditor.getByRole("textbox", { name: "Edit canvas text", exact: true }).fill("Pending surface draft")
      check("Surface selection is disabled during inline copy editing", await surfaces.isDisabled())
      await search.fill(""); await sceneList.getByRole("button").first().click()
      check("Scene browsing keeps unfinished inline copy and focus", await galleryEditor.getByRole("textbox", { name: "Edit canvas text", exact: true }).inputValue() === "Pending surface draft" && await galleryEditor.getByRole("textbox", { name: "Edit canvas text", exact: true }).evaluate(node => node === document.activeElement))
      await galleryEditor.getByRole("button", { name: "Cancel text", exact: true }).click()
    }
    await outline.click(); await search.fill("")
    const scroll = await sceneList.evaluate(node => ({ height: node.clientHeight, full: node.scrollHeight }))
    check("Scene browsing stays bounded at " + width, scroll.full > scroll.height && scroll.height <= (width === 390 ? 256 : 496))
    await sceneList.getByRole("button").last().press("Space"); await galleryIdle()
    check("Keyboard reaches the last scene at " + width, await sceneList.getByRole("button").last().getAttribute("aria-pressed") === "true")
    check("Scene and surface navigation leave the saved recipe untouched at " + width, isDeepStrictEqual(await readDraft(), recipeBeforeReload))
  }
  for (const width of [1536, 390]) {
    await page.setViewportSize({ width, height: 1080 }); await idle()
    const geometry = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, controls: [...document.querySelectorAll('.identity-reference-control select, [aria-label="Import mapped PSD scenes"], .identity-face-editor button')].filter(node => node.getClientRects().length).map(node => { const box = node.getBoundingClientRect(); return { left: box.left, right: box.right, width: box.width } }) }))
    check(`Imported mockup controls fit ${width}px viewport`, geometry.scrollWidth <= width + 1 && geometry.controls.every(control => control.left >= -1 && control.right <= width + 1 && control.width > 0))
    await screenshot(`inova-editor-${width}`)
  }
  const review = page.locator(".identity-preflight")
  if (!await review.evaluate(element => element.open)) await review.locator(":scope > summary").click()
  const warnings = review.locator('[data-check="limited-print-area"] .identity-review-targets li')
  check("The live review identifies each obstructed face", await warnings.count() === limited.length)
  for (const [index, target] of printReview.targets.entries()) {
    await search.fill("zzz-no-scene-found")
    const row = warnings.nth(index)
    await row.scrollIntoViewIfNeeded()
    if (!index) await screenshot("limited-print-390")
    const button = row.getByRole("button", { name: "Show element", exact: true })
    await button.click(); await idle()
    const editor = page.getByRole("region", { name: "Edit mockup surface", exact: true })
    await editor.locator(".identity-canvas").and(page.locator('[data-canvas-id="' + target.canvasId + '"]')).waitFor()
    check("Limited print space opens the selected layer without changing the recipe for " + target.canvasId, await editor.getByLabel("Canvas element", { exact: true }).inputValue() === target.elementId && isDeepStrictEqual(await readDraft(), recipeBeforeReload))
    check("Warning navigation restores a filtered-out scene for " + target.canvasId, await search.inputValue() === "" && await sceneList.locator('[aria-pressed="true"]').count() === 1)
  }
  uiEvidence = { chosenScene: chosenScene.id, faceId, textId, difference, surfaceFile, editedPng, parity, recipe: afterRecipe }
  check("Every readable supplied PSD completed an actual browser render", scenes.length === expectedPsdCount)
  check("All twelve supplied reference boards completed actual PNG export", boards.length === 12)
  check("No browser page exceptions", errors.length === 0)
  check("No external browser requests", externalRequests.length === 0)
  check("No failed browser requests", failedRequests.length === 0)
  inputsAfter = await hashInputs()
  check("Verified module, fixture, pack and inventory inputs did not drift", isDeepStrictEqual(inputsBefore, inputsAfter))
} catch (error) {
  failure = error.stack || String(error)
  const file = path.join(out, "failure.png")
  await page.screenshot({ path: file, timeout: 10000 }).then(() => screenshots.push(file), () => {})
}
finally {
  await writeFile(path.join(out, "fixture-bootstrap-timings.json"), JSON.stringify({ bootstrapTimings, slowestRequests: [...requestTimings].sort((a, b) => b.milliseconds - a.milliseconds).slice(0, 30) }, null, 2))
  const escape = value => String(value).replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]))
  const link = file => path.relative(out, file).split(path.sep).map(encodeURIComponent).join("/")
  const gallery = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FRIDAY supplied PSD scene verification</title><style>body{margin:0;padding:32px;background:#171a20;color:#eef0f5;font:15px/1.5 system-ui,sans-serif}main{max-width:1600px;margin:auto}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:24px}article{padding:16px;background:#252b34;border:1px solid #424b57;border-radius:16px;min-width:0}img{width:100%;height:300px;object-fit:contain;background:#101318}h2{font-size:17px}p{max-width:90ch}small{display:block;overflow-wrap:anywhere}a{color:#c5d9f7}</style><main><h1>Every supplied PSD, rendered in FRIDAY</h1><p>${failure ? "Verification incomplete; read report.json." : "Browser verification passed."} ${scenes.length}/${expectedPsdCount} readable local scenes rendered; ${boards.length}/12 reference boards exported. Actual PNGs and separate editable surface SVGs are linked below. The gallery documents rendering and editing; mapping accuracy, original design removal, surface texture and physical print quality require visual review.</p><h2>Supplied scenes</h2><section>${scenes.map(scene => `<article><a href="${link(scene.file)}"><img loading="lazy" src="${link(scene.file)}" alt="${escape(scene.title)} rendered with Northstar artwork"></a><h2>${escape(scene.title)}</h2><small>${escape(scene.source.sourceArchive)} / ${escape(scene.source.sourcePsd)}</small><p>${scene.faces.map(face => `<a href="${link(face.file)}">${escape(face.id)} SVG</a>`).join(" · ")}</p></article>`).join("")}</section><h2>Editable reference boards</h2><section>${boards.map(board => `<article><a href="${link(board.file)}"><img loading="lazy" src="${link(board.file)}" alt="${escape(board.title)}"></a><h2>${escape(board.title)}</h2><a href="${link(board.svg)}">Board SVG</a></article>`).join("")}</section></main></html>`
  await writeFile(path.join(out, "index.html"), gallery)
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", checks: checks.length, names: checks, expectedPsdCount, invalidSourceArchives, sourceArchiveCompleteness: { total: inventory.length, unreadable: invalidSourceArchives.length, allArchivesUsable: invalidSourceArchives.length === 0 }, packPath, packSha256: sha(packBytes), inventoryPath, sourceArchiveHashes: archiveHashes, footprint, servedSources, scenes, boards, screenshots, downloads, uiEvidence, kitEvidence, inputsBefore, inputsAfter, errors, externalRequests, failedRequests, consoleMessages, failure, limits: ["Native storage and clipboard remain mocked by the isolated rollout fixture; local photographic scene storage uses real browser IndexedDB.", "Source PSDs, source plates and licenses remain local. This gate does not authorize redistribution.", "The supplied awning archive is invalid and has no readable PSD entry; its failure is recorded separately and is not certified usable.", "Successful render/edit/export does not certify every PSD surface mapping, retained texture, old artwork removal, visual quality, physical print production or Windows release readiness.", "All supplied source PSDs are matched by original archive and entry name; archive SHA-256 is independently checked. Embedded PSD hashes come from the preparation manifest."] }, null, 2))
  await browser.close()
}
if (failure) { console.error(failure); process.exitCode = 1 }
else console.log(`Passed ${checks.length} supplied PSD browser checks; ${scenes.length} scene renders and ${boards.length} board exports.`)
