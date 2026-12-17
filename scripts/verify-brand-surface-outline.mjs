import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import path from "node:path"

const modules = process.argv[2] || "C:/Users/anesx/node_modules"
const require = createRequire(path.resolve(modules, "surface-outline-verifier-loader.js"))
const { chromium } = require("playwright")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1486"
const out = path.resolve(process.argv[5] || "scratch/brand-surface-outline")
assert.ok(process.argv[6], "Pass the original prepared scene-pack ZIP as the sixth argument.")
const packPath = path.resolve(process.argv[6])
const hash = bytes => createHash("sha256").update(bytes).digest("hex")
const sourceFiles = ["src/components/project/BrandIdentityMockups.tsx", "src/components/project/BrandIdentityGenerator.tsx", "src/styles/brand-identity-generator.css", "src/lib/brand-identity-kit.ts", "src/lib/brand-mockup-perspective.ts", "tests/fixtures/brand-client-rollout.tsx", "scripts/verify-brand-surface-outline.mjs", packPath]
const hashInputs = async () => Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file, hash(await readFile(file))])))
const inputsBefore = await hashInputs()
await mkdir(out, { recursive: true })
const checks = [], errors = [], externalRequests = [], observations = [], screenshots = [], downloads = []
const check = (name, value) => { assert.ok(value, name); checks.push(name) }
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1440, height: 980 }, acceptDownloads: true })
context.on("request", request => { if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== origin) externalRequests.push(request.url()) })
const page = await context.newPage()
page.setDefaultTimeout(120000)
page.on("pageerror", error => errors.push(error.message))
const gallery = page.getByRole("region", { name: "Supplied premium mockup applications", exact: true })
const sceneList = gallery.getByRole("group", { name: "Supplied photographic scenes", exact: true })
const editor = gallery.getByRole("region", { name: "Edit mockup surface", exact: true })
const search = gallery.getByRole("searchbox", { name: "Find a scene", exact: true })
const idle = () => page.waitForFunction(() => { const node = document.querySelector(".identity-photographic-gallery"), image = node?.querySelector(".identity-photographic-frame > img"); return node?.getAttribute("aria-busy") === "false" && image?.complete && image.naturalWidth > 0 })
const recipe = () => page.evaluate(() => JSON.parse(localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`))?.draft.identityRecipe)
const screenshot = async name => { const file = path.join(out, name + ".png"); await gallery.screenshot({ path: file }); screenshots.push(file) }
let failure, inputsAfter
try {
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html?binaryAssets=1", { waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await page.getByLabel("Brand / business name", { exact: true }).fill("Northstar Studio")
  await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  await page.locator(".brand-studio-rail").getByRole("button", { name: "Identity", exact: true }).click()
  await page.locator(".identity-generator[aria-busy=false]").waitFor()
  await page.getByLabel("Identity name", { exact: true }).fill("Northstar Studio")
  await page.getByLabel("Brand line", { exact: true }).fill("Clear ideas. Lasting identity.")
  await page.getByLabel("Import mapped PSD scenes", { exact: true }).setInputFiles(packPath)
  await page.getByText("40 mapped scenes. Prepared scene packs keep the original photography and print mappings on this device.", { exact: true }).waitFor()
  await idle()
  const stored = await page.evaluate(async () => (await import("/src/lib/brand-mockup-scene-library.ts")).listLocalMockupScenes())
  const source = stored.find(scene => scene.faces.length === 1 && scene.faces[0].mesh?.interpolation === "bezier")
  check("A real supplied scene exposes a cubic envelope", Boolean(source))
  const surface = source.faces[0], before = await recipe()
  const midpoint = indices => [0, 1].map(axis => indices.reduce((sum, index, position) => sum + surface.mesh.points[index][axis] * [.125, .375, .375, .125][position], 0))
  const midpoints = [[0, 1, 2, 3], [3, 7, 11, 15], [15, 14, 13, 12], [12, 8, 4, 0]].map(midpoint)
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 980 })
    await search.fill(source.title)
    await sceneList.getByRole("button").filter({ has: page.locator("strong", { hasText: source.title }) }).first().press("Enter")
    await idle()
    const toggle = editor.getByRole("button", { name: "Surface outline", exact: true })
    if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.press("Space")
    const geometry = await gallery.locator(".identity-photographic-frame").evaluate(frame => {
      const image = frame.querySelector("img").getBoundingClientRect(), guide = frame.querySelector("svg"), polygon = guide.querySelector("polygon"), matrix = guide.getScreenCTM(), view = guide.viewBox.baseVal
      const points = Array.from(polygon.points, item => [item.x, item.y])
      const errors = points.map(([horizontal, vertical]) => { const point = guide.createSVGPoint(); point.x = horizontal; point.y = vertical; const actual = point.matrixTransform(matrix); return Math.max(Math.abs(actual.x - (image.x + horizontal / view.width * image.width)), Math.abs(actual.y - (image.y + vertical / view.height * image.height))) })
      return { points, pointsAttribute: polygon.getAttribute("points"), maximumAlignmentError: Math.max(...errors), pointerEvents: getComputedStyle(guide).pointerEvents, overflow: document.documentElement.scrollWidth - innerWidth }
    })
    observations.push({ width, scene: source.id, surface: surface.id, geometry })
    check("Curved guide has 64 finite boundary points at " + width, geometry.points.length === 64 && geometry.points.every(point => point.every(Number.isFinite)))
    check("Guide follows independent cubic edge midpoints at " + width, midpoints.every((point, edge) => point.every((value, axis) => Math.abs(geometry.points[edge * 16 + 8][axis] - value) <= .006)))
    check("Every guide point aligns with the photograph at " + width, geometry.maximumAlignmentError < 1 && geometry.pointerEvents === "none" && geometry.overflow <= 1)
    await screenshot("curved-guide-" + width)
    if (width === 1440) {
      const pending = page.waitForEvent("download")
      await gallery.getByRole("button", { name: "Export scene PNG", exact: true }).click()
      const download = await pending, file = path.join(out, "curved-scene-export.png")
      await download.saveAs(file); downloads.push(file)
      const expected = await page.evaluate(async ({ id, recipe }) => {
        const library = await import("/src/lib/brand-mockup-scene-library.ts"), engine = await import("/src/lib/brand-identity-kit.ts")
        const saved = await library.readLocalMockupScene(id, new AbortController().signal, true)
        const kit = engine.buildIdentityKit(recipe, undefined, [], undefined, undefined, {}, [saved.scene])
        const item = kit.mockups.find(mockup => mockup.localSceneId === id)
        const blob = await engine.renderIdentityMockupPng(item, new AbortController().signal)
        return Array.from(new Uint8Array(await blob.arrayBuffer()))
      }, { id: source.id, recipe: before })
      check("Actual curved-scene PNG excludes the visible guide byte for byte", (await readFile(file)).equals(Buffer.from(expected)))
    }
    await search.fill("No matching photographic scene")
    await screenshot("empty-search-" + width)
    check("Empty search keeps the curved photograph open at " + width, await sceneList.getByRole("button", { name: "Clear search", exact: true }).isVisible() && await gallery.locator(".identity-surface-outline polygon").first().getAttribute("points") === geometry.pointsAttribute)
    await sceneList.getByRole("button", { name: "Clear search", exact: true }).press("Enter")
    check("Clear search restores all imported and bundled scenes at " + width, await sceneList.getByRole("button").count() === stored.length + 2)
    await screenshot("full-list-" + width)
    await toggle.press("Space")
    check("Keyboard hides the preview guide at " + width, await gallery.locator(".identity-surface-outline").count() === 0)
    assert.deepEqual(await recipe(), before, "Outline and search must leave the recipe unchanged.")
    checks.push("Outline and search preserve the saved recipe at " + width)
  }
  await page.evaluate(() => {
    const original = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = function () {
      HTMLImageElement.prototype.decode = original
      return Promise.reject(new Error("Surface outline verifier decode failure"))
    }
  })
  await search.fill("Illuminated signboard")
  await sceneList.getByRole("button").first().click()
  await gallery.getByRole("alert").filter({ hasText: "Surface outline verifier decode failure" }).waitFor()
  check("A render failure settles gallery busy state", await gallery.getAttribute("aria-busy") === "false")
  check("A failed photograph cannot be exported", await gallery.getByRole("button", { name: "Export scene PNG", exact: true }).isDisabled())
  await screenshot("render-failure-390")
  await search.fill(source.title)
  await sceneList.getByRole("button").filter({ has: page.locator("strong", { hasText: source.title }) }).first().click()
  await idle()
  check("Selecting another scene recovers from a render failure", await gallery.getByRole("alert").count() === 0 && await gallery.getByRole("button", { name: "Export scene PNG", exact: true }).isEnabled())
  assert.deepEqual(await recipe(), before, "Render failure and recovery must preserve the recipe.")
  checks.push("Render failure and recovery preserve the saved recipe")
  check("No browser page exceptions", errors.length === 0)
  check("No external browser requests", externalRequests.length === 0)
  inputsAfter = await hashInputs()
  assert.deepEqual(inputsAfter, inputsBefore, "Verified source files and private pack must stay unchanged.")
  checks.push("Source and original private pack hashes remain unchanged")
} catch (error) {
  failure = error.stack || String(error)
  await page.screenshot({ path: path.join(out, "failure.png"), fullPage: true }).catch(() => {})
} finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", checks: checks.length, names: checks, observations, screenshots, downloads, errors, externalRequests, inputsBefore, inputsAfter, failure, limits: ["Browser fixture mocks native IPC; Windows runtime and hardware are not certified.", "The guide describes the mapped surface envelope. It does not describe occlusion, alpha masks, print safety margins or destination legibility."] }, null, 2))
  await browser.close()
}
if (failure) { console.error(failure); process.exitCode = 1 }
else console.log(`Passed ${checks.length} curved surface browser checks; ${screenshots.length} screenshots; ${downloads.length} actual download.`)
