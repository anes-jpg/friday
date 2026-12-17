import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import assert from "node:assert/strict"

const modules = process.argv[2] || "C:/Users/anesx/node_modules"
const require = createRequire(path.resolve(modules, "rollout-verifier-loader.js"))
const { chromium } = require("playwright")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1466"
const out = path.resolve(process.argv[5] || "scratch/brand-client-rollout-2026-11-13/rendered")
await mkdir(out, { recursive: true })
const checks = [], errors = [], screenshots = [], downloads = [], layouts = [], focus = [], imageProbes = []
const check = (name, value) => { assert.ok(value, name); checks.push(name) }
const logo = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60"><path fill="#ff7043" d="M5 50 L35 5 L65 50 Z"/><circle fill="#ffffff" cx="75" cy="30" r="18"/></svg>'
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true })
const page = await context.newPage()
const downloadEvents = []
page.on("download", download => downloadEvents.push(download.suggestedFilename()))
page.on("pageerror", error => errors.push(error.message))
page.setDefaultTimeout(20000)
const screenshot = async name => { const file = path.join(out, name + ".png"); await page.screenshot({ path: file, fullPage: true }); screenshots.push(file) }
const settleLayout = async () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
const clientLayout = async (language, phase) => page.evaluate(({ language, phase }) => {
  const rect = selector => document.querySelector(selector).getBoundingClientRect()
  const panel = rect(".client-follow-up-panel"), main = rect(".project-main"), content = rect(".client-follow-up-content"), table = rect(".client-follow-up-table")
  return { language, phase, width: innerWidth, height: innerHeight, documentHeight: document.documentElement.scrollHeight, panelHeight: panel.height, panelWidth: panel.width, mainHeight: main.height, mainWidth: main.width, contentWidth: content.width, tableWidth: table.width, maxRowHeight: Math.max(...Array.from(document.querySelectorAll(".client-follow-up-row"), row => row.getBoundingClientRect().height)), minCellWidth: Math.min(...Array.from(document.querySelectorAll(".client-follow-up-row > div"), cell => cell.getBoundingClientRect().width)) }
}, { language, phase })
const checkClientLayout = async (language, phase) => {
  const layout = await clientLayout(language, phase); layouts.push(layout)
  check(`${language} client ${layout.width}px ${phase} pane keeps readable width and height`, layout.mainWidth >= layout.width - 33 && layout.panelWidth >= layout.mainWidth - 65 && Math.abs(layout.contentWidth - (layout.panelWidth - 2)) <= 1 && layout.tableWidth >= 200 && layout.minCellWidth >= 100 && layout.maxRowHeight <= 320 && layout.panelHeight <= 1800 && layout.documentHeight <= 2100)
}
const idle = async () => { await page.locator(".brand-studio[aria-busy=false][data-preview-state=ready]").waitFor(); await page.waitForFunction(() => { const canvas = document.querySelector(".brand-board-figure canvas"); return canvas && canvas.getContext("2d").getImageData(0, 0, 1, 1).data[3] === 255 }); }
const studio = async () => {
  if (!await page.locator(".brand-studio").count()) {
    const tab = page.getByRole("tab", { name: "Studio", exact: true })
    if (await tab.count()) await tab.click()
    else await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  }
  await idle()
}
const saveDownload = async (button, filename) => { const pending = page.waitForEvent("download"); await button.click(); const download = await pending; const file = path.join(out, filename || download.suggestedFilename()); await download.saveAs(file); downloads.push(file); return file }
const pngProbe = async file => {
  const bytes = await readFile(file)
  const probe = await page.evaluate(async bytes => {
    const blob = new Blob([new Uint8Array(bytes)], { type: "image/png" }), bitmap = await createImageBitmap(blob)
    const canvas = document.createElement("canvas"); canvas.width = bitmap.width; canvas.height = bitmap.height; const context = canvas.getContext("2d"); context.drawImage(bitmap, 0, 0)
    const ratio = canvas.width / 1200, sample = (x, y) => Array.from(context.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data)
    const portrait = bitmap.height / bitmap.width === 1.25
    const probe = { width: canvas.width, height: canvas.height, background: sample(5, 5), logo: portrait ? sample(754, 330) : sample(620, 197), texture: portrait ? sample(600, 1250) : sample(600, 710), mobile: portrait ? sample(250, 336) : sample(230, 300), swatch: portrait ? sample(411, 870) : sample(1004, 440) }
    bitmap.close(); canvas.width = 0; canvas.height = 0; return probe
  }, Array.from(bytes))
  imageProbes.push({ file: path.basename(file), ...probe })
  return probe
}
let failure
try {
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html", { waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  const oldName = page.getByLabel("Brand / business name", { exact: true })
  if (await oldName.isVisible()) await oldName.fill("Atelier Atlas · أطلس")
  await page.getByRole("button", { name: "Confirm facts & save", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Brand facts reviewed and saved" }).waitFor()
  await page.getByLabel("Approver", { exact: true }).fill("Samira · Café El Bahdja")
  await page.getByLabel("Approval evidence or reference", { exact: true }).fill("Client reply email, reference CLIENT-42")
  check("Approval capture is enabled for a reviewed brand after required evidence is entered", await page.getByRole("button", { name: "Record received client approval", exact: true }).isEnabled())
  await page.getByRole("button", { name: "Record received client approval", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Client approval reference recorded" }).waitFor()
  check("The UI records the approver and evidence reference against the reviewed revision", await page.evaluate(() => { const brand = window.rolloutFixture.readBrand(), latest = brand?.clientApprovalHistory?.at(-1); return Boolean(brand && latest && latest.brandRevision === brand.revision && latest.approvedBy === "Samira · Café El Bahdja" && latest.evidence === "Client reply email, reference CLIENT-42") }))
  check("The editor labels the approval as current for the saved revision", await page.getByText("Approval recorded for the current saved revision (1).", { exact: true }).isVisible())
  await screenshot("client-approval-current")
  await page.getByLabel("Facts and claims the owner has confirmed", { exact: true }).fill("Updated service facts awaiting client review.")
  await page.getByRole("button", { name: "Save draft", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Brand draft saved" }).waitFor()
  check("The editor marks prior client approval stale after a brand revision", await page.getByText("Approval is recorded for an earlier brand revision (1); the current revision needs new client approval.", { exact: true }).isVisible())
  await screenshot("client-approval-stale")
  await page.locator(".service-inline select").selectOption({ label: "Brand · Approval source" })
  await page.getByRole("button", { name: "Copy facts as draft", exact: true }).click()
  check("Copying another project's brand facts clears source approval and review metadata", await page.evaluate(() => { const projectId = window.rolloutFixture.projectIds.project, recovery = JSON.parse(localStorage.getItem(`friday-brand-recovery-v1:${projectId}`) || "null"), draft = recovery?.draft; return draft?.name === "Approval source" && draft.facts === "Owner-confirmed source facts" && !draft.clientApprovalHistory && draft.reviewedRevision === undefined && draft.reviewedAt === undefined && draft.designProfile === undefined && draft.board === undefined }))
  await studio()
  check("New brand boards start with the portrait reference composition", await page.getByLabel("Board composition", { exact: true }).inputValue() === "portrait")
  await page.getByLabel("Board composition", { exact: true }).selectOption("landscape"); await idle()
  await page.getByLabel("Board wordmark", { exact: true }).fill("Atelier Atlas · أطلس")
  await page.getByLabel("Industry", { exact: true }).fill("Identité & création · الجزائر")
  await page.getByLabel("Base color · 500", { exact: true }).fill("#247e91")
  await idle()
  check("All six board tile actions are present", await page.locator(".brand-board-hit").count() === 6)
  await page.getByRole("button", { name: "Palette", exact: true }).click()
  const beforeColor = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--color-acid").trim())
  const colors = await page.locator(".brand-studio-ramp").textContent()
  check("Exact chosen base color is shown in the board ramp", colors.includes("#247e91"))
  await page.getByRole("button", { name: "Show all 11 colors", exact: true }).click()
  check("Disclosure shows every generated stop", await page.locator(".brand-studio-ramp code").count() === 11)
  check("Customer palette leaves activity token unchanged", beforeColor === await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--color-acid").trim()))
  await page.getByRole("button", { name: "Board", exact: true }).click()
  await page.getByRole("button", { name: "Edit board wordmark", exact: true }).click()
  check("Wordmark tile opens its contextual editor", await page.getByRole("dialog", { name: "Edit board wordmark", exact: true }).isVisible() && await page.getByLabel("Wordmark text", { exact: true }).evaluate(element => element === document.activeElement))
  await page.keyboard.press("Escape")
  await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "atlas-original.svg", mimeType: "image/svg+xml", buffer: Buffer.from(logo) })
  await page.getByRole("status").filter({ hasText: "atlas-original.svg imported and checked" }).waitFor(); await idle()
  const originalFile = await saveDownload(page.getByRole("button", { name: "Download original logo", exact: true }), "original-logo.svg")
  check("Original SVG download retains the exact uploaded bytes", await readFile(originalFile, "utf8") === logo)
  const screenshotBytes = await page.evaluate(async () => { const canvas = document.createElement("canvas"); canvas.width = 360; canvas.height = 640; const context = canvas.getContext("2d"); context.fillStyle = "#127bda"; context.fillRect(0, 0, 360, 640); context.fillStyle = "#ffffff"; context.fillRect(40, 60, 280, 120); const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png")); return Array.from(new Uint8Array(await blob.arrayBuffer())) })
  await page.getByLabel("Import mobile screenshot", { exact: true }).setInputFiles({ name: "mobile-blue.png", mimeType: "image/png", buffer: Buffer.from(screenshotBytes) })
  await page.getByRole("status").filter({ hasText: "mobile-blue.png imported and checked" }).waitFor(); await idle()
  const textureBytes = await page.evaluate(async () => { const canvas = document.createElement("canvas"); canvas.width = 400; canvas.height = 200; const context = canvas.getContext("2d"); context.fillStyle = "#e5a83d"; context.fillRect(0, 0, 400, 200); const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png")); return Array.from(new Uint8Array(await blob.arrayBuffer())) })
  await page.getByLabel("Import material image", { exact: true }).setInputFiles({ name: "amber-texture.png", mimeType: "image/png", buffer: Buffer.from(textureBytes) })
  await page.getByRole("status").filter({ hasText: "amber-texture.png imported and checked" }).waitFor(); await idle()
  const fontPath = path.resolve("src/assets/fonts/Manrope-Variable.ttf")
  await page.getByLabel("Import primary font file", { exact: true }).setInputFiles(fontPath)
  await page.getByRole("status").filter({ hasText: "Manrope-Variable.ttf imported and checked" }).waitFor(); await idle()
  check("Imported custom font is selected and decoded", await page.getByRole("combobox", { name: /^Typeface/ }).inputValue() === "custom" && await page.evaluate(() => Array.from(document.fonts).some(font => font.family.startsWith("BrandCustom_") && font.status === "loaded")))
  await screenshot("brand-dark-desktop")
  const two = await saveDownload(page.getByRole("button", { name: "Export PNG", exact: true }), "board-2x.png"); await idle()
  const twoProbe = await pngProbe(two)
  check("PNG 2x has actual 2400 by 1800 pixels", twoProbe.width === 2400 && twoProbe.height === 1800)
  check("PNG contains imported mobile screenshot pixels", twoProbe.mobile[2] > 180 && twoProbe.mobile[0] < 60)
  check("PNG preserves the original logo colors", twoProbe.logo[0] === 255 && twoProbe.logo[1] === 112 && twoProbe.logo[2] === 67)
  check("PNG contains imported texture pixels", twoProbe.texture[0] === 229 && twoProbe.texture[1] === 168 && twoProbe.texture[2] === 61)
  await page.getByLabel("PNG export size", { exact: true }).selectOption("3")
  const three = await saveDownload(page.getByRole("button", { name: "Export PNG", exact: true }), "board-3x.png"); await idle()
  const threeProbe = await pngProbe(three)
  check("PNG 3x has actual 3600 by 2700 pixels", threeProbe.width === 3600 && threeProbe.height === 2700)
  check("Both resolutions use the same imported content", JSON.stringify(twoProbe.texture) === JSON.stringify(threeProbe.texture) && JSON.stringify(twoProbe.mobile) === JSON.stringify(threeProbe.mobile))
  await page.getByLabel("Board composition", { exact: true }).selectOption("portrait"); await idle()
  await screenshot("brand-portrait-with-imports")
  for (const scale of [2, 3]) {
    await page.getByLabel("PNG export size", { exact: true }).selectOption(String(scale))
    const file = await saveDownload(page.getByRole("button", { name: "Export PNG", exact: true }), `portrait-${scale}x.png`); await idle()
    const probe = await pngProbe(file)
    check(`Portrait ${scale}x has real ${1200 * scale} by ${1500 * scale} pixels`, probe.width === 1200 * scale && probe.height === 1500 * scale)
    check(`Portrait ${scale}x retains actual screenshot pixels`, probe.mobile[2] > 180 && probe.mobile[0] < 60)
    check(`Portrait ${scale}x retains original logo colors`, probe.logo[0] === 255 && probe.logo[1] === 112 && probe.logo[2] === 67)
    check(`Portrait ${scale}x retains actual material pixels`, probe.texture[0] === 229 && probe.texture[1] === 168 && probe.texture[2] === 61)
  }
  await page.getByRole("button", { name: "Copy CSS tokens", exact: true }).click(); await page.getByRole("status").filter({ hasText: "CSS design tokens copied" }).waitFor()
  check("Copied CSS tokens contain exact 500 and scoped font", await page.evaluate(() => window.rolloutFixture.copiedText.includes("--color-brand-500: #247e91;") && window.rolloutFixture.copiedText.includes("--font-brand:") && !window.rolloutFixture.copiedText.includes("--color-acid")))
  await page.getByRole("button", { name: "More", exact: true }).click(); await page.getByRole("button", { name: "Copy JSON tokens", exact: true }).click(); await page.getByRole("status").filter({ hasText: "JSON design tokens copied" }).waitFor()
  check("Copied JSON tokens contain all stops and original font metadata", await page.evaluate(() => { const tokens = JSON.parse(window.rolloutFixture.copiedText); return tokens.base === "#247e91" && Object.keys(tokens.colors).length === 11 && tokens.colors[500] === "#247e91" && tokens.font.asset.name === "Manrope-Variable.ttf" }))
  await page.keyboard.press("Escape")
  const dangerous = await page.evaluate(() => [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><script>alert(1)</script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><use href="https://example.com/remote.svg#mark"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill="url(https://example.com/color)" d="M0 0H100V100Z"/></svg>',
    '<!DOCTYPE svg [<!ENTITY example SYSTEM "file:///private">]><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">&example;</svg>',
  ].map(svg => { try { window.rolloutFixture.sanitizeSvg(svg); return false } catch { return true } }))
  check("SVG scripts, external use, external paints and entities are rejected", dangerous.every(Boolean))
  await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "unsafe.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><script>throw 1</script></svg>') })
  await page.getByRole("alert").filter({ hasText: "script is not supported" }).waitFor()
  check("Rejected SVG retains the last valid logo", await page.locator(".brand-studio-asset").filter({ hasText: "atlas-original.svg" }).count() === 1)
  const review = page.getByRole("button", { name: "Confirm facts & save", exact: true })
  if (!await review.isVisible()) { const facts = page.getByRole("tab", { name: "Facts", exact: true }); if (await facts.count()) await facts.click(); else await page.getByRole("button", { name: "Facts & contacts", exact: true }).click() }
  await review.click(); await page.getByRole("status").filter({ hasText: "Brand facts reviewed and saved" }).waitFor()
  check("Brand board is saved in the canonical version1 brand record", await page.evaluate(() => { const brand = window.rolloutFixture.readBrand(); return brand.version === 1 && brand.board.projectId === window.rolloutFixture.projectIds.project && brand.board.logo.name === "atlas-original.svg" && brand.reviewedRevision === brand.revision && brand.board.assetNamespace !== "brand-" + brand.board.projectId }))
  await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForFunction(() => Boolean(window.rolloutFixture)); await studio()
  check("Saved brand and imported asset metadata survive reload", await page.getByLabel("Board wordmark", { exact: true }).inputValue() === "Atelier Atlas · أطلس" && await page.locator(".brand-studio-asset").filter({ hasText: "atlas-original.svg" }).count() === 1)
  await page.getByLabel("Mobile concept tagline", { exact: true }).fill("A retained local draft")
  await idle()
  const beforeGeneration = await page.evaluate(() => ({ saved: JSON.stringify(window.rolloutFixture.records), calls: window.rolloutFixture.calls.length, recovery: localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`) }))
  await page.getByRole("button", { name: "Create brand deliverables", exact: true }).click()
  check("Brand generation captures the originating draft and exact saved source for review", await page.evaluate(() => { const request = window.rolloutFixture.generationRequests.at(-1); const brand = window.rolloutFixture.readBrand(); return request.projectId === window.rolloutFixture.projectIds.project && request.sourceIds.length === 1 && request.text.includes("A retained local draft") && request.text.includes(brand.board.logo.sha256) && request.text.includes("brand-board.html") && request.text.includes("mockup-mobile.html") }))
  const afterGeneration = await page.evaluate(() => ({ saved: JSON.stringify(window.rolloutFixture.records), calls: window.rolloutFixture.calls.length, recovery: localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`) }))
  check("Preparing brand generation preserves saved records and draft without executing IPC", JSON.stringify(beforeGeneration) === JSON.stringify(afterGeneration) && await page.getByLabel("Mobile concept tagline", { exact: true }).inputValue() === "A retained local draft")
  await page.evaluate(() => window.rolloutFixture.holdAssetWrite())
  await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "held-replacement.svg", mimeType: "image/svg+xml", buffer: Buffer.from(logo) })
  await page.waitForFunction(() => window.rolloutFixture.writePending)
  check("Reopen is disabled during a held native asset import", await page.getByRole("button", { name: "Reopen saved brand", exact: true }).isDisabled())
  await page.getByRole("button", { name: "Cancel", exact: true }).click()
  check("Cancelled import retains ownership while the native write is pending cleanup", await page.locator(".brand-studio").getAttribute("aria-busy") === "true")
  await page.evaluate(() => window.rolloutFixture.releaseAssetWrite()); await page.waitForFunction(() => !window.rolloutFixture.writePending); await idle()
  check("Cancelled delayed import does not replace the existing logo", await page.locator(".brand-studio-asset").filter({ hasText: "atlas-original.svg" }).count() === 1 && await page.locator(".brand-studio-asset").filter({ hasText: "held-replacement.svg" }).count() === 0)
  check("Cancelled import preserves other unfinished board changes", await page.getByLabel("Mobile concept tagline", { exact: true }).inputValue() === "A retained local draft")
  const previousDownloads = downloadEvents.length
  await page.evaluate(() => window.rolloutFixture.holdAssetRead())
  await page.getByRole("button", { name: "Download original logo", exact: true }).click()
  await page.waitForFunction(() => window.rolloutFixture.readPending)
  await page.getByRole("button", { name: "Cancel", exact: true }).click(); await idle()
  await page.evaluate(() => window.rolloutFixture.releaseAssetRead()); await page.waitForFunction(() => !window.rolloutFixture.readPending)
  await page.waitForTimeout(300)
  check("Cancelled held original-asset read creates no download", downloadEvents.length === previousDownloads)
  for (const theme of ["dark", "light"]) {
    await page.evaluate(theme => document.documentElement.classList.toggle("light", theme === "light"), theme)
    for (const width of [1440, 800, 390]) {
      await page.setViewportSize({ width, height: 900 }); await idle()
      check(`${theme} brand ${width}px has no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      check(`${theme} brand ${width}px inspector inputs remain at least36px`, await page.locator(".brand-studio-inspector input:not([type=file]), .brand-studio-inspector select").evaluateAll(inputs => inputs.every(input => input.getBoundingClientRect().height >= 35.5)))
      await screenshot(`brand-${theme}-${width}`)
    }
  }
  await page.evaluate(() => document.documentElement.classList.add("reduce-motion")); await page.getByRole("button", { name: "Client queue fixture", exact: true }).click()
  await page.locator(".client-follow-up-row").first().waitFor()
  await page.getByRole("alert").filter({ hasText: "list is partial" }).waitFor()
  check("Partial project failure stays visible", await page.getByRole("alert").filter({ hasText: "list is partial" }).count() === 1)
  check("Only two actually due clients appear by default", await page.locator(".client-follow-up-row").count() === 2)
  check("Completed follow-up is absent from due filter", !await page.locator(".client-follow-up-row").filter({ hasText: "Maison Tlemcen" }).count())
  check("Saved date action is authoritative while draft is labelled", (await page.locator(".client-follow-up-row").filter({ hasText: "Café El Bahdja" }).textContent()).includes("Draft edits") && !(await page.locator(".client-follow-up-row").filter({ hasText: "Café El Bahdja" }).textContent()).includes("Draft action is retained"))
  await page.locator(".client-follow-up-quotes summary").click()
  check("Saved DZD quotation uses exact integer-centime total", (await page.locator(".client-follow-up-quotes").textContent()).replace(/[\s\u00a0\u202f]/g, "").includes("2400,80"))
  check("Malformed quotation remains recoverable", (await page.locator(".client-follow-up-quotes").textContent()).includes("Unreadable engagement"))
  await page.evaluate(() => window.rolloutFixture.unavailable(false)); await page.getByRole("button", { name: "Retry unavailable projects", exact: true }).click()
  await page.waitForFunction(() => window.rolloutFixture.clients.errors["550e8400-e29b-41d4-a716-446655440003"] === "")
  check("Retry clears actual project failure after load", await page.getByRole("alert").filter({ hasText: "list is partial" }).count() === 0)
  await page.getByRole("button", { name: "All clients", exact: true }).click()
  check("All clients includes the completed schedule", (await page.locator(".client-follow-up-row").filter({ hasText: "Maison Tlemcen" }).textContent()).includes("Completed"))
  await page.getByLabel("Find a client or next action", { exact: true }).fill("النور")
  check("Arabic client search narrows actual records", await page.locator(".client-follow-up-row").count() === 1)
  await page.getByLabel("Find a client or next action", { exact: true }).fill("")
  check("Calendar helper uses saved timezone at day boundaries", await page.evaluate(() => window.rolloutFixture.calendarAt("Africa/Algiers", "2026-11-12T23:30:00Z") === "2026-11-13" && window.rolloutFixture.calendarAt("UTC", "2026-11-12T23:30:00Z") === "2026-11-12"))
  for (const theme of ["dark", "light"]) {
    await page.evaluate(theme => document.documentElement.classList.toggle("light", theme === "light"), theme)
    for (const [kind, control] of [["Input", page.getByLabel("Find a client or next action", { exact: true })], ["Button", page.getByRole("button", { name: "Due now", exact: true })]]) {
      await page.keyboard.press("Tab"); await control.focus()
      const result = await control.evaluate(element => {
        const style = getComputedStyle(element), root = getComputedStyle(document.documentElement)
        return { focusVisible: element === document.activeElement && element.matches(":focus-visible"), ring: style.getPropertyValue("--tw-ring-color").trim(), expected: root.getPropertyValue("--color-acid").trim(), outline: style.outlineColor, shadow: style.boxShadow, acid: root.getPropertyValue("--color-acid").trim() }
      })
      focus.push({ theme, kind, ...result })
      check(`${theme} shared ${kind} keyboard focus uses the approved violet interaction token`, result.focusVisible && result.ring.replace(/\s+/g, "") === result.expected.replace(/\s+/g, "") && result.shadow.includes(result.outline))
      check(`${theme} shared ${kind} focus preserves violet activity token`, result.acid === beforeColor)
    }
  }
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
  for (const language of ["fr", "ar"]) {
    await page.evaluate(language => window.rolloutFixture.language(language), language)
    for (const width of [1440, 800, 390]) {
      await page.setViewportSize({ width, height: 900 }); await checkClientLayout(language, "after resize"); await settleLayout()
      check(`${language} client ${width}px has no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      await checkClientLayout(language, "before screenshot"); await screenshot(`clients-${language}-${width}`); await checkClientLayout(language, "after screenshot")
    }
  }
  await page.evaluate(() => window.rolloutFixture.language("en")); await page.getByRole("button", { name: "Café El Bahdja", exact: true }).click()
  await page.getByLabel("Business name", { exact: true }).waitFor()
  check("Client row opens exact originating project and lead", await page.evaluate(() => { const opened = JSON.parse(sessionStorage.getItem("friday-open-work-record")); return opened.projectId === window.rolloutFixture.projectIds.project && opened.clientId === window.rolloutFixture.projectIds.cafe && opened.view === "clients" }) && await page.getByLabel("Business name", { exact: true }).inputValue() === "Café El Bahdja")
  check("No browser runtime exceptions", errors.length === 0)
} catch (error) { failure = error.stack || String(error); await screenshot("failure").catch(() => {}) }
finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", passed: !failure, checks: checks.length, names: checks, errors, imageProbes, screenshots: screenshots.map(file => path.relative(process.cwd(), file).replaceAll("\\", "/")), downloads: downloads.map(file => path.relative(process.cwd(), file).replaceAll("\\", "/")), layouts, focus, failure, limits: ["Isolated browser fixture mocks native storage and clipboard; installed Windows behavior is verified separately.", "Fixture matches Console/ProjectWorkspace containment and spans the omitted sidebar for isolated work-pane captures.", "Fixture client-detail route receives the real helper event; root ProjectWorkspace integration is covered by its own tests."] }, null, 2))
  await browser.close()
}
if (failure) { console.error(failure); process.exitCode = 1 } else console.log(`Passed ${checks.length} brand/client browser checks; ${screenshots.length} screenshots; ${downloads.length} real exports; zero runtime exceptions.`)
