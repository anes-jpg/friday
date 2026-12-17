import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"

const { chromium } = createRequire(path.resolve(process.argv[2] || "C:/Users/anesx/node_modules", "typography-loader.js"))("playwright")
const { unzipSync, strFromU8 } = createRequire(path.resolve("package.json"))("fflate")
const origin = process.argv[4] || "http://127.0.0.1:1472", out = path.resolve(process.argv[5] || "scratch/brand-typography-2026-12-09/browser-v1")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe" })
const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true })
const page = await context.newPage(), checks = [], errors = [], externalRequests = [], screenshots = [], downloads = []
page.setDefaultTimeout(30000)
page.on("pageerror", error => errors.push(error.message))
page.on("request", request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(origin)) externalRequests.push(request.url()) })
const check = (name, value) => { assert.ok(value, name); checks.push(name); console.log(name) }
const section = name => page.locator(".brand-studio-rail").getByRole("button", { name, exact: true })
const board = async () => {
  await section("Board").click()
  await page.locator(".brand-studio[aria-busy=false][data-preview-state=ready]").waitFor()
}
const ready = async () => {
  await page.locator(".brand-studio[aria-busy=false][data-preview-state=idle]").waitFor()
  await page.locator(".identity-generator[aria-busy=false]").waitFor()
  await page.waitForFunction(() => {
    const image = document.querySelector(".identity-generator-artwork .identity-canvas > img")
    return image?.complete && image.naturalWidth > 0
  })
}
const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`)).draft)
const download = async (label, filename) => {
  const pending = page.waitForEvent("download"); await page.getByRole("button", { name: label, exact: true }).click()
  const result = await pending, file = path.join(out, filename); await result.saveAs(file); downloads.push(file); await ready(); return file
}
const capture = async name => { const file = path.join(out, name + ".png"); await page.locator(".identity-generator").screenshot({ path: file }); screenshots.push(file) }
let failure
try {
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html?binaryAssets=1", { waitUntil: "commit" })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await page.getByLabel("Brand / business name", { exact: true }).fill("Élan Atelier")
  await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  await board()
  await page.getByLabel("Import primary font file", { exact: true }).setInputFiles(path.resolve("src/assets/fonts/ArchivoBlack-Regular.ttf"))
  await page.getByRole("status").filter({ hasText: "ArchivoBlack-Regular.ttf imported and checked" }).waitFor()
  await section("Identity").click()
  await page.getByRole("combobox", { name: /^Typography/ }).selectOption("board")
  await page.getByRole("alert").filter({ hasText: "no recorded redistribution license" }).first().waitFor()
  check("Unlicensed local import cannot enter the portable identity", await page.getByRole("button", { name: "Export editable kit", exact: true }).isDisabled())
  await page.getByRole("combobox", { name: /^Typography/ }).selectOption("sans"); await ready()
  check("System fallback remains reachable after a font error", await page.getByRole("button", { name: "Export editable kit", exact: true }).isEnabled())
  await board()
  await page.getByText("Browse installed font collection", { exact: true }).click()
  await page.getByLabel("Search fonts", { exact: true }).fill("Amiri")
  await page.getByLabel("Font family", { exact: true }).selectOption("amiri")
  await page.getByRole("button", { name: "Use as primary", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Amiri-Regular.ttf imported and checked" }).waitFor()
  await page.getByRole("button", { name: "Use as supporting", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Amiri-Regular.ttf imported and checked" }).waitFor()
  await page.waitForFunction(() => {
    const key = `friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`
    return JSON.parse(localStorage.getItem(key))?.draft.board.supportingFont?.name === "Amiri-Regular.ttf"
  })
  await section("Identity").click()
  await page.getByRole("combobox", { name: /^Typography/ }).selectOption("board"); await ready()
  check("Both identity roles are loaded independently of portrait board layout", await page.evaluate(() => ["primary", "supporting"].every(role => [...document.fonts].some(font => font.family.startsWith(`FridayIdentity_${role}_`) && font.status === "loaded"))))
  check("French text can export with the verified face", await page.getByRole("button", { name: "Export editable kit", exact: true }).isEnabled())
  const before = (await draft()).board
  await page.getByRole("button", { name: "Apply to brand draft", exact: true }).click(); await ready()
  const after = (await draft()).board
  check("Apply preserves both selected original font identities and licenses", after.font === "custom" && after.customFont.id === before.customFont.id && after.supportingFont.id === before.supportingFont.id && after.customFont.license.sha256 === before.customFont.license.sha256)
  await capture("licensed-desktop")
  const svgFile = await download("Page SVG", "identity.svg"), pngFile = await download("Page PNG", "identity.png")
  const zipFile = await download("Export editable kit", "identity.zip"), files = unzipSync(new Uint8Array(await readFile(zipFile)))
  const catalog = JSON.parse(await readFile("scratch/font-library-2026-11-25/catalog.json", "utf8")), amiri = catalog.families.find(family => family.id === "amiri"), original = amiri.fonts.find(font => font.file.endsWith("Amiri-Regular.ttf"))
  const expected = await readFile(path.resolve("scratch/font-library-2026-11-25", original.file)), license = await readFile(path.resolve("scratch/font-library-2026-11-25", amiri.license))
  check("Identity archive includes both exact original TTFs and full OFL documents", ["primary", "supporting"].every(role => Buffer.from(files[`fonts/${role}.ttf`]).equals(expected) && Buffer.from(files[`licenses/${role}-OFL.txt`]).equals(license)))
  const manifest = JSON.parse(strFromU8(files["font-manifest.json"]))
  check("Typography manifest has verified source hashes and actual static weights", manifest.fonts.length === 2 && manifest.fonts.every(font => font.sha256 === original.sha256 && font.weightRange[0] === 400 && font.weightRange[1] === 400 && font.license.sha256 === amiri.licenseSha256))
  const fresh = await browser.newPage()
  try {
    const svg = await readFile(svgFile, "utf8"), png = await readFile(pngFile)
    const parity = await fresh.evaluate(async ({ svg, png }) => {
      const decode = async blob => { const image = new Image(), url = URL.createObjectURL(blob); try { image.src = url; await image.decode(); return image } finally { URL.revokeObjectURL(url) } }
      const image = await decode(new Blob([svg], { type: "image/svg+xml" })), exported = await decode(new Blob([new Uint8Array(png)], { type: "image/png" }))
      const canvas = document.createElement("canvas"); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight
      const ctx = canvas.getContext("2d"); ctx.drawImage(image, 0, 0); const first = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(exported, 0, 0); const second = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      let differences = 0; for (let i = 0; i < first.length; i++) if (first[i] !== second[i]) differences++
      const fallbackSvg = svg.replace(/<style>[\s\S]*?<\/style>/g, "").replace(/FridayIdentity_(?:primary|supporting)_[a-f0-9]+/g, "Arial")
      const fallback = await decode(new Blob([fallbackSvg], { type: "image/svg+xml" })); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(fallback, 0, 0)
      const third = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      let fallbackDifference = 0; for (let i = 0; i < first.length; i++) if (first[i] !== third[i]) fallbackDifference++
      return { differences, fallbackDifference, registeredFaces: document.fonts.size, width: canvas.width, height: canvas.height }
    }, { svg, png: [...png] })
    check("Fresh-browser SVG-as-image matches the actual exported PNG exactly", parity.differences === 0 && parity.registeredFaces === 0)
    check("Embedded typography visibly differs from a system fallback control", parity.fallbackDifference > 1000)
    await writeFile(path.join(out, "pixel-parity.json"), JSON.stringify(parity, null, 2))
  } finally { await fresh.close() }
  await page.getByLabel("Identity name", { exact: true }).fill("أطلس للمستقبل"); await ready()
  check("Arabic name with the actual Amiri font remains exportable", await page.getByRole("button", { name: "Export editable kit", exact: true }).isEnabled())
  await capture("arabic-desktop")
  await download("Page PNG", "arabic.png")
  await page.getByLabel("Identity name", { exact: true }).fill("Missing 🪐"); await ready()
  await page.getByRole("alert").filter({ hasText: "selected font is missing" }).waitFor()
  check("Missing glyphs block export and Apply while keeping copy editable", await page.getByRole("button", { name: "Export editable kit", exact: true }).isDisabled() && await page.getByRole("button", { name: "Apply to brand draft", exact: true }).isDisabled() && await page.getByLabel("Identity name", { exact: true }).isEnabled())
  await page.getByLabel("Identity name", { exact: true }).fill("Élan Atelier"); await ready()
  await page.setViewportSize({ width: 415, height: 900 }); await capture("licensed-narrow")
  check("Typography controls remain inside the narrow pane", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await page.getByRole("combobox", { name: /^Typography/ }).selectOption("sans"); await ready()
  await page.evaluate(() => window.rolloutFixture.holdAssetRead(true))
  await page.getByRole("combobox", { name: /^Typography/ }).selectOption("board")
  await page.waitForFunction(() => window.rolloutFixture.readPending)
  check("Pending font reads disable exports", await page.getByRole("button", { name: "Export editable kit", exact: true }).isDisabled())
  await page.getByRole("combobox", { name: /^Typography/ }).selectOption("sans")
  await page.evaluate(() => window.rolloutFixture.releaseAssetRead()); await ready()
  check("Changing typeface aborts stale reads without leaving owned identity faces", await page.evaluate(() => [...document.fonts].every(font => !font.family.startsWith("FridayIdentity_"))))
  check("No page errors", errors.length === 0); check("No external network requests", externalRequests.length === 0)
} catch (error) { failure = error; console.error(error); await writeFile(path.join(out, "failure.html"), await page.content()).catch(() => {}); await page.screenshot({ path: path.join(out, "failure.png"), fullPage: true }).catch(() => {}) }
finally { await writeFile(path.join(out, "report.json"), JSON.stringify({ checks, errors, externalRequests, screenshots, downloads, failure: failure?.stack }, null, 2)); await browser.close() }
if (failure) throw failure
