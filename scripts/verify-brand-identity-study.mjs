import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import assert from "node:assert/strict"

const require = createRequire(path.resolve(process.argv[2] || "C:/Users/anesx/node_modules", "identity-study-verifier.js"))
const { chromium } = require("playwright")
const { unzipSync, strFromU8 } = createRequire(path.resolve("package.json"))("fflate")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1472"
const out = path.resolve(process.argv[5] || "scratch/brand-identity-masters-2026-12-10/rendered-v1")
await mkdir(out, { recursive: true })
const checks = [], errors = [], requests = [], screenshots = [], downloads = [], diagnostics = [], masterProbes = [], guidelineChecks = [], templateProbes = []
const check = (name, condition) => { assert.ok(condition, name); checks.push(name) }
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true })
const page = await context.newPage()
page.on("pageerror", failure => errors.push(failure.message))
page.on("request", request => { if (/^https?:/u.test(request.url()) && !request.url().startsWith(origin)) requests.push(new URL(request.url()).origin) })
page.on("websocket", socket => socket.on("framereceived", event => { const payload = String(event.payload); if (/full-reload|"type":"error"/u.test(payload)) diagnostics.push(payload) }))
page.setDefaultTimeout(20000)
// A controlled outlined test specimen, not a claim of brief-specific design quality.
const glyphs = '<path fill-rule="evenodd" d="M0 88 30 8h20l30 80H58l-6-18H28l-6 18zM34 52h12l-6-18zM100 8h38c23 0 36 12 36 31 0 13-7 23-18 28l24 21h-29l-30-29v29h-21zM121 26v18h16c10 0 15-3 15-9s-5-9-15-9zM270 24l-16 15c-7-8-14-12-24-12-15 0-25 9-25 21s10 21 25 21c10 0 17-4 24-12l16 15c-11 12-25 18-41 18-28 0-47-17-47-42s19-42 47-42c16 0 30 6 41 18z"/>'
const symbol = '<path d="M12 80V50a38 38 0 0 1 76-1H67a17 17 0 0 0-34 1v30z"/><path d="M46 55h42v21H46z"/>'
const specimen = (role, variant, color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${role === "symbol" ? "0 0 100 100" : role === "wordmark" ? "0 0 282 100" : "0 0 414 100"}" data-source="preserve this exact original"><title>ARC ${variant} ${role}</title><g fill="${color}">${role === "symbol" ? symbol : role === "wordmark" ? glyphs : `${symbol}<g transform="translate(132 0)">${glyphs}</g>`}</g></svg>`
const manifest = {
  format: "friday-identity-study", version: 1, name: "ARC", rationale: "An open arch and a shared counter connect the symbol with the outlined letterforms. Controlled verification specimen; visual approval remains separate.", provenance: { kind: "authored", source: "FRIDAY verification specimen, manually drawn vector paths" },
  variants: { primary: { background: "#ECEDE7", symbol: "symbol.svg", wordmark: "wordmark.svg", horizontalLockup: "horizontal-lockup.svg" }, reverse: { background: "#1D2321", symbol: "symbol-reverse.svg", wordmark: "wordmark-reverse.svg", horizontalLockup: "horizontal-lockup-reverse.svg" } },
}
const originals = [{ name: "identity-study.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(manifest, null, 2)) }]
for (const variant of ["primary", "reverse"]) for (const role of ["symbol", "wordmark", "horizontalLockup"]) originals.push({ name: manifest.variants[variant][role], mimeType: "image/svg+xml", buffer: Buffer.from(specimen(role, variant, variant === "primary" ? "#1D2321" : "#ECEDE7")) })
const idle = async () => {
  await page.locator(".brand-studio[aria-busy=false][data-preview-state=ready]").waitFor()
  await page.locator(".identity-generator[aria-busy=false]").waitFor()
  await page.waitForFunction(() => { const image = document.querySelector(".identity-generator-artwork .identity-canvas > img"); return image?.complete && image.naturalWidth > 0 })
}
const studio = async () => {
  if (!await page.locator(".brand-studio").count()) {
    const tab = page.getByRole("tab", { name: "Studio", exact: true })
    if (await tab.count()) await tab.click(); else await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  }
  await idle()
}
const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`)).draft)
const assets = () => page.evaluate(() => window.rolloutFixture.assetCount())
const currentSvg = () => page.locator(".identity-generator-artwork .identity-canvas > img").evaluate(image => decodeURIComponent(image.src.split(",")[1]))
const review = async () => {
  const pending = page.waitForEvent("filechooser")
  await page.getByRole("button", { name: /^(Review study files|Review replacement study)$/u }).click()
  const chooser = await pending
  await chooser.setFiles(originals)
  await page.getByRole("button", { name: "Adopt study for this draft", exact: true }).waitFor()
  await page.locator(".identity-study[aria-busy=false]").waitFor()
  await page.waitForFunction(() => Array.from(document.querySelectorAll(".identity-study-masters img")).every(image => image.complete && image.naturalWidth > 0))
}
const screenshot = async (name, locator = page.locator(".brand-studio")) => {
  const file = path.join(out, name + ".png"); await locator.screenshot({ path: file }); screenshots.push(file)
}
const download = async (name, filename) => {
  const pending = page.waitForEvent("download")
  await page.getByRole("button", { name, exact: true }).click()
  const result = await pending, file = path.join(out, filename || result.suggestedFilename())
  await result.saveAs(file); downloads.push(file); await idle(); return file
}
let failure
try {
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html", { waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 }); await studio()
  await page.getByLabel("Identity name", { exact: true }).fill("ARC")
  await page.getByLabel("Brand line", { exact: true }).fill("One open idea, carried through.")
  await page.getByLabel("Campaign headline", { exact: true }).fill("Space for clear ideas.")
  await page.locator('.identity-inspector').getByLabel('Industry', { exact: true }).fill('Design and brand strategy')
  await page.locator('.identity-inspector').getByLabel('Audience', { exact: true }).fill('Independent businesses seeking clear, considered identities.')
  await idle()
  const invalid = await page.evaluate(async inputs => {
    const { prepareIdentityStudyImport } = await import("/src/lib/brand-identity-study.ts")
    const cases = ['<text>ARC</text>', '<image href="data:image/png;base64,AAAA"/>', '<script>alert(1)</script>', '<use href="https://example.com/shape.svg#x"/>', '<path fill="url(https://example.com/p.svg#x)" d="M0 0h10v10z"/>', '<foreignObject/>', '<g display="none"><path d="M0 0h10v10z"/></g>', '<defs><clipPath clipPathUnits="objectBoundingBox" id="c"><path d="M0 0h1v1z"/></clipPath></defs><path clip-path="url(#c)" d="M0 0h10v10z"/>', '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 100 100"><path d="M0 0h100v100z"/></svg>', '<svg xmlns="http://www.w3.org/2000/svg" style="width:200px;height:100px" viewBox="0 0 100 100"><path d="M0 0h100v100z"/></svg>']
    const messages = []
    for (const content of cases) {
      const selected = inputs.map(input => new File([input.text], input.name, { type: input.type }))
      selected[1] = new File([content.startsWith('<svg ') ? content : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${content}</svg>`], "symbol.svg", { type: "image/svg+xml" })
      try { await prepareIdentityStudyImport(selected, "ARC"); messages.push(null) } catch (error) { messages.push(error.message) }
    }
    return messages
  }, originals.map(input => ({ name: input.name, type: input.mimeType, text: input.buffer.toString() })))
  check("Native Chromium rejects executable/remote content, live text/images and lossy hidden-guide/clip/viewport behavior", invalid.length === 10 && invalid.every(Boolean))
  const suppliedOriginal = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><path fill="#f13675" d="M0 0h200v100H0z"/><path fill="#f7c94b" d="M200 0h200v100H200z"/></svg>'
  await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "preserved-original.svg", mimeType: "image/svg+xml", buffer: Buffer.from(suppliedOriginal) })
  await page.getByRole("status").filter({ hasText: "preserved-original.svg imported and checked" }).waitFor(); await idle()
  const before = await draft(), initialAssets = await assets()
  await review()
  check("Review shows every separate role on its declared approved ground", await page.locator(".identity-study-masters figure").count() === 6 && await page.getByAltText("Primary symbol on approved #ECEDE7 ground", { exact: true }).count() === 1)
  check("Review publishes no assets or board changes", await assets() === initialAssets && JSON.stringify(await draft()) === JSON.stringify(before))
  await screenshot("review-primary-reverse", page.locator(".identity-study"))
  await page.getByRole("button", { name: "Keep current identity", exact: true }).click()
  check("Keeping the current identity clears review without asset writes", await page.locator(".identity-study-review").count() === 0 && await assets() === initialAssets)
  await review()
  await page.evaluate(() => window.rolloutFixture.holdAssetWrite())
  await page.getByRole("button", { name: "Adopt study for this draft", exact: true }).click()
  await page.waitForFunction(() => window.rolloutFixture.writePending)
  await page.getByRole("button", { name: "Cancel adoption", exact: true }).click()
  await page.evaluate(() => window.rolloutFixture.releaseAssetWrite())
  await page.locator(".brand-studio[aria-busy=false]").waitFor(); await idle()
  check("Cancelled adoption waits for and cleans its late native write", await assets() === initialAssets && !(await draft()).board.identityStudy)
  await review()
  await page.evaluate(() => window.rolloutFixture.corruptAssetReads(true))
  await page.getByRole("button", { name: "Adopt study for this draft", exact: true }).click()
  await page.locator(".identity-study .project-error").waitFor()
  await page.evaluate(() => window.rolloutFixture.corruptAssetReads(false))
  await page.locator(".brand-studio[aria-busy=false]").waitFor(); await idle()
  check("Failed read-back verification cleans the unpublished batch and keeps the old identity", await assets() === initialAssets && !(await draft()).board.identityStudy)
  await page.getByRole("button", { name: "Keep current identity", exact: true }).click()
  await review()
  await page.evaluate(() => window.rolloutFixture.holdAssetWrite())
  await page.getByRole("button", { name: "Adopt study for this draft", exact: true }).click()
  await page.waitForFunction(() => window.rolloutFixture.writePending)
  await page.evaluate(async () => { const { useProjects } = await import("/src/lib/projects.ts"); useProjects.setState({ activeId: window.rolloutFixture.projectIds.other }) })
  await page.evaluate(() => window.rolloutFixture.releaseAssetWrite())
  await page.locator(".identity-study .project-error").waitFor()
  await page.evaluate(async () => { const { useProjects } = await import("/src/lib/projects.ts"); useProjects.setState({ activeId: window.rolloutFixture.projectIds.project }) })
  await page.locator(".brand-studio[aria-busy=false]").waitFor(); await idle()
  check("Switching the active project during adoption rejects publication and cleans the batch", await assets() === initialAssets && !(await draft()).board.identityStudy)
  await page.getByRole("button", { name: "Keep current identity", exact: true }).click()
  await review()
  await page.getByRole("button", { name: "Adopt study for this draft", exact: true }).click(); await idle()
  const adopted = await draft()
  check("One adoption persists six independent master assets and retains the exact prior original", adopted.board.identityStudy.name === "ARC" && adopted.board.identityStudy.variants.reverse && adopted.board.logo.id === before.board.logo.id && await assets() === initialAssets + 6)
  await page.getByRole("button", { name: "Undo board edit", exact: true }).click(); await idle()
  check("Undo restores the previous identity without destroying redo originals", !(await draft()).board.identityStudy && await assets() === initialAssets + 6 && (await currentSvg()).includes('data-identity-asset="original"'))
  await page.getByRole("button", { name: "Redo board edit", exact: true }).click(); await idle()
  check("Redo restores the complete master study", JSON.stringify((await draft()).board.identityStudy) === JSON.stringify(adopted.board.identityStudy))
  await page.getByRole("button", { name: "Remove study from draft", exact: true }).click(); await idle()
  check("Removing a study returns to the preserved original", !(await draft()).board.identityStudy && (await currentSvg()).includes('data-identity-asset="original"'))
  await page.getByRole("button", { name: "Undo board edit", exact: true }).click(); await idle()
  await page.getByLabel("Identity name", { exact: true }).fill("Different name")
  await page.locator(".identity-preview-stage [role=alert]").waitFor()
  check("A mismatched authored name blocks export and leaves the name editable", await page.getByRole("button", { name: "Export editable kit", exact: true }).isDisabled() && await page.getByLabel("Identity name", { exact: true }).isEnabled())
  await page.getByLabel("Identity name", { exact: true }).fill("ARC"); await idle()
  await review()
  await page.getByLabel("Brand line", { exact: true }).fill("Draft changed after review."); await idle()
  check("An intervening draft edit invalidates a prepared review without writing assets", await page.locator(".identity-study-review").count() === 0 && await assets() === initialAssets + 6)
  await page.getByLabel('Brand line', { exact: true }).fill('One open idea, carried through.'); await idle()
  for (const direction of ["Signal", "Atelier", "Monument"]) {
    await page.locator(".identity-direction-list button").filter({ has: page.locator("strong", { hasText: direction }) }).click(); await idle()
    const svg = await currentSvg()
    check(`${direction} renders the adopted masters rather than preset geometry`, svg.includes('data-identity-study="') && !svg.includes('data-identity-mark="'))
    await writeFile(path.join(out, `${direction.toLowerCase()}-board.svg`), svg)
    const art = await context.newPage()
    try {
      await art.setContent(svg); await art.evaluate(() => document.fonts.ready)
      const probes = await art.evaluate(() => [...document.querySelectorAll('use[data-identity-study]')].map(use => {
        const role = use.getAttribute('data-identity-role'), variant = use.getAttribute('data-identity-variant')
        const image = document.querySelector(use.getAttribute('href'))?.querySelector('image')
        const source = image?.getAttribute('href')
        const parsed = source ? new DOMParser().parseFromString(decodeURIComponent(source.split(',')[1]), 'image/svg+xml') : null
        const bounds = parsed?.documentElement.getAttribute('viewBox')?.split(/[ ,]+/u).map(Number)
        return { role, variant, width: Number(use.getAttribute('width')), height: Number(use.getAttribute('height')), sourceRatio: bounds ? bounds[2] / bounds[3] : null, isolated: image?.getAttribute('preserveAspectRatio') === 'xMidYMid meet', label: parsed?.querySelector('title')?.textContent }
      }))
      masterProbes.push({ direction, probes })
      check(`${direction} links every placement to the correct isolated original proportions`, probes.length > 0 && probes.every(probe => probe.width > 0 && probe.height > 0 && probe.isolated && probe.sourceRatio === ({ symbol: 1, wordmark: 2.82, horizontalLockup: 4.14 })[probe.role] && probe.label === `ARC ${probe.variant} ${probe.role}`))
      check(`${direction} retains separate symbol and lettering roles`, ['symbol', 'wordmark'].every(role => probes.some(probe => probe.role === role)))
      const file = path.join(out, `${direction.toLowerCase()}-board.png`); await art.locator('svg').screenshot({ path: file }); screenshots.push(file)
    } finally { await art.close() }
  }
  await page.locator(".identity-direction-list button").filter({ has: page.locator("strong", { hasText: "Signal" }) }).click(); await idle()
  const templates = await page.evaluate(async () => (await import('/src/lib/brand-reference-templates.ts')).IDENTITY_REFERENCE_TEMPLATES)
  for (const template of templates) {
    await page.getByLabel('Reference template', { exact: true }).selectOption(template.id); await idle()
    const svg = await currentSvg()
    const art = await context.newPage()
    try {
      await art.setContent(svg); await art.evaluate(() => document.fonts.ready)
      const probes = await art.evaluate(slots => slots.filter(slot => slot.kind === 'application').map(slot => {
        const panel = document.querySelector(`[data-reference-slot="${slot.id}"]`)
        const roles = [...(panel?.querySelectorAll('use[data-identity-study]') || [])].map(use => {
          const image = document.querySelector(use.getAttribute('href'))?.querySelector('image')
          const source = image?.getAttribute('href')
          const parsed = source ? new DOMParser().parseFromString(decodeURIComponent(source.split(',')[1]), 'image/svg+xml') : null
          return { role: use.getAttribute('data-identity-role'), variant: use.getAttribute('data-identity-variant'), title: parsed?.querySelector('title')?.textContent, aspectRatio: image?.getAttribute('preserveAspectRatio') }
        })
        return { slot: slot.id, roles, substitutedName: [...(panel?.querySelectorAll('text') || [])].some(text => text.textContent?.trim() === 'ARC') }
      }), template.slots)
      templateProbes.push({ template: template.id, applications: probes })
      check(`${template.id} template keeps adopted masters active`, svg.includes('data-identity-study="') && !svg.includes('data-identity-mark="') && (!template.slots.some(slot => slot.kind === 'signature') || svg.includes('data-identity-role="horizontalLockup"')))
      if (template.slots.some(slot => slot.kind === 'application')) {
        check(`${template.id} applications retain authored symbol and wordmark roles`, probes.length === template.slots.filter(slot => slot.kind === 'application').length && probes.every(probe => ['symbol', 'wordmark'].every(role => probe.roles.some(master => master.role === role)) && !probe.substitutedName))
        check(`${template.id} application roles resolve to their isolated original master`, probes.every(probe => probe.roles.every(master => master.title === `ARC ${master.variant} ${master.role}` && master.aspectRatio === 'xMidYMid meet')))
      }
      await writeFile(path.join(out, `authored-template-${template.id}.svg`), svg)
      if (['serro', 'inova', 'narka'].includes(template.id)) {
        const file = path.join(out, `authored-template-${template.id}.png`); await art.locator('svg').screenshot({ path: file }); screenshots.push(file)
      }
    } finally { await art.close() }
    if (template.id === 'serro') {
      const svgFile = await download('Page SVG', 'authored-template-serro.svg')
      check('Selected template SVG download preserves the full authored scene', await readFile(svgFile, 'utf8') === svg)
      const pngFile = await download('Page PNG', 'authored-template-serro.png')
      check('Selected template PNG download has a PNG signature', (await readFile(pngFile)).subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
      const zipFile = await download('Export editable kit', 'authored-template-serro-kit.zip')
      const files = unzipSync(new Uint8Array(await readFile(zipFile)))
      check('Selected template ZIP preserves its scene, selection and every exact master', strFromU8(files['scenes/reference-serro.svg']) === svg && JSON.parse(strFromU8(files['recipe.json'])).referenceTemplateId === template.id && originals.filter(input => input.mimeType === 'image/svg+xml').every(original => Object.values(files).some(bytes => Buffer.from(bytes).equals(original.buffer))))
    }
  }
  await page.getByLabel('Reference template', { exact: true }).selectOption(''); await idle()
  const svgFile = await download("Page SVG", "adopted-page.svg")
  check("Page SVG includes protected master placements", (await readFile(svgFile, "utf8")).includes('data-identity-study="'))
  const pngFile = await download("Page PNG", "adopted-page.png")
  check("Actual PNG export has a PNG signature", (await readFile(pngFile)).subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
  const zipFile = await download("Export editable kit", "adopted-identity-kit.zip"), zipped = unzipSync(new Uint8Array(await readFile(zipFile)))
  const exportManifest = JSON.parse(strFromU8(zipped["manifest.json"]))
  check("The exact original board logo remains archived", Buffer.from(zipped["originals/original-logo.svg"]).equals(Buffer.from(suppliedOriginal)))
  for (const original of originals.filter(input => input.mimeType === "image/svg+xml")) check(`ZIP preserves exact ${original.name} original bytes`, Object.values(zipped).some(bytes => Buffer.from(bytes).equals(original.buffer)))
  const studyManifest = JSON.parse(strFromU8(zipped[exportManifest.identityStudy.filename]))
  check("The reusable study manifest records the exact authored source and rationale", studyManifest.rationale === manifest.rationale && JSON.stringify(studyManifest.provenance) === JSON.stringify(manifest.provenance))
  const roundtripFiles = Object.entries(zipped).filter(([name]) => name.startsWith('identity-study/')).map(([name, bytes]) => ({ name: path.basename(name), text: strFromU8(bytes) }))
  const roundtrip = await page.evaluate(async inputs => {
    const { prepareIdentityStudyImport } = await import('/src/lib/brand-identity-study.ts')
    const prepared = await prepareIdentityStudyImport(inputs.map(input => new File([input.text], input.name)), 'ARC')
    return { name: prepared.manifest.name, count: prepared.preview.length }
  }, roundtripFiles)
  check("Exported identity masters can be reviewed again as a complete standalone study", roundtrip.name === 'ARC' && roundtrip.count === 6)
  const preflight = JSON.parse(strFromU8(zipped["preflight.json"]))
  check("Preflight reports authored masters without claiming their internal contrast was measured", JSON.stringify(preflight).includes("master") && JSON.stringify(preflight).includes("unmeasured"))
  check('The complete verification brief has no deterministic preflight failures', preflight.counts.fail === 0)
  const demo = path.join(out, "demo")
  for (const [name, bytes] of Object.entries(zipped)) {
    const target = path.resolve(demo, name)
    if (!target.startsWith(demo + path.sep)) throw new Error("Archive path escapes demo directory")
    await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, bytes)
  }
  const guide = await context.newPage()
  guide.on('pageerror', error => errors.push(`Guidelines: ${error.message}`))
  guide.on('request', request => { if (/^https?:/u.test(request.url()) && !request.url().startsWith(origin)) requests.push(new URL(request.url()).origin) })
  try {
    await guide.setViewportSize({ width: 1440, height: 1100 })
    await guide.goto(origin + '/' + path.relative(process.cwd(), path.join(demo, 'guidelines.html')).replaceAll('\\', '/'), { waitUntil: 'domcontentloaded', timeout: 60000 })
    await guide.waitForFunction(() => Array.from(document.images).every(image => image.complete && image.naturalWidth > 0))
    const screen = await guide.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, chapters: document.querySelectorAll('.page').length, images: [...document.images].map(image => image.getAttribute('src')) }))
    guidelineChecks.push({ mode: 'desktop', ...screen })
    check('Exported authored guidelines load every scene and photographic application', screen.chapters === 4 + exportManifest.scenes.length + exportManifest.photographicApplications.length && screen.images.length === exportManifest.scenes.length + exportManifest.photographicApplications.length && screen.scrollWidth <= screen.width + 1)
    for (const [index, name] of [[2, 'type'], [3, 'graphics'], [screen.chapters - 1, 'photographic']]) {
      const file = path.join(out, `authored-guidelines-${name}.png`); await guide.locator('.page').nth(index).screenshot({ path: file }); screenshots.push(file)
    }
    await guide.setViewportSize({ width: 390, height: 1000 })
    const narrow = await guide.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }))
    guidelineChecks.push({ mode: 'narrow', ...narrow })
    check('Authored guidelines fit a 390px screen', narrow.scrollWidth <= narrow.width + 1)
    await guide.setViewportSize({ width: 703, height: 1032 }); await guide.emulateMedia({ media: 'print' })
    const printed = await guide.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, chapters: [...document.querySelectorAll('.page')].map(element => ({ height: element.getBoundingClientRect().height, breakAfter: getComputedStyle(element).breakAfter })), overflow: [...document.querySelectorAll('table,td,th,p,h1,h2,h3,img')].filter(element => { const box = element.getBoundingClientRect(); return box.left < -1 || box.right > innerWidth + 1 }).length }))
    guidelineChecks.push({ mode: 'print', ...printed })
    check('Authored guideline chapters fit A4 width and height', printed.scrollWidth <= printed.width + 1 && printed.overflow === 0 && printed.chapters.every(chapter => chapter.height <= (297 - 24) * 96 / 25.4 + 1) && printed.chapters.slice(0, -1).every(chapter => chapter.breakAfter === 'page'))
    const printFile = path.join(out, 'authored-guidelines-type-print.png'); await guide.locator('.page').nth(2).screenshot({ path: printFile }); screenshots.push(printFile)
    const pdfFile = path.join(out, 'authored-guidelines-print.pdf'); await guide.pdf({ path: pdfFile, preferCSSPageSize: true, printBackground: true, displayHeaderFooter: false })
    check('Authored guidelines produce an actual Chromium PDF', (await readFile(pdfFile)).subarray(0, 5).toString() === '%PDF-')
  } finally { await guide.close() }
  for (const width of [1440, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 1040 }); await idle()
    check(`Adopted study fits the ${width}px viewport`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    await screenshot(`adopted-workspace-${width}`, page.locator(".identity-generator"))
  }
  await page.setViewportSize({ width: 1440, height: 1040 }); await idle()
  await page.getByRole("button", { name: "Apply to brand draft", exact: true }).click(); await idle()
  await page.getByRole("button", { name: "Confirm facts & save", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Brand facts reviewed and saved" }).waitFor()
  check("Canonical save preserves the entire reviewed study", await page.evaluate(expected => JSON.stringify(window.rolloutFixture.readBrand().board.identityStudy) === JSON.stringify(expected), adopted.board.identityStudy))
  await page.reload({ waitUntil: "commit", timeout: 60000 }); await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 }); await studio()
  check("Reload reopens saved master roles and their source bytes", (await currentSvg()).includes('data-identity-study="') && await page.evaluate(() => window.rolloutFixture.readBrand().board.identityStudy.name === "ARC"))
  await page.evaluate(() => {
    const board = window.rolloutFixture.readBrand().board, asset = board.identityStudy.variants.primary.symbol
    const bytes = window.rolloutFixture.readAsset(board.assetNamespace, asset.id)
    bytes[0] ^= 1
    localStorage.setItem(`brand-client-rollout-fixture:asset:${board.assetNamespace}:${asset.id}`, JSON.stringify(bytes))
  })
  await page.reload({ waitUntil: "commit", timeout: 60000 }); await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  if (!await page.locator(".brand-studio").count()) { const tab = page.getByRole("tab", { name: "Studio", exact: true }); if (await tab.count()) await tab.click(); else await page.getByRole("button", { name: "Brand Studio", exact: true }).click() }
  await page.locator(".identity-preview-stage [role=alert]").waitFor()
  check("Corrupt saved originals cannot silently fall back or export", await page.getByRole("button", { name: "Export editable kit", exact: true }).isDisabled() && await page.locator(".identity-generator .identity-canvas > img").count() === 0)
  check("No page exceptions or external network requests", errors.length === 0 && requests.length === 0)
  check("No unexpected development reload/error messages", diagnostics.length === 0)
} catch (error) {
  failure = error.stack || String(error)
  try { await screenshot("failure", page.locator("body")) } catch {}
} finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ passed: !failure, checks, errors, externalRequestOrigins: requests, developmentMessages: diagnostics, screenshots, downloads, masterProbes, guidelineChecks, templateProbes, failure }, null, 2))
  await browser.close()
}
if (failure) throw new Error(failure)
console.log(JSON.stringify({ passed: true, checks: checks.length, screenshots: screenshots.length, downloads: downloads.length, report: path.join(out, "report.json") }, null, 2))
