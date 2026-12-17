import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import assert from "node:assert/strict"

const modules = process.argv[2] || "C:/Users/anesx/node_modules"
const require = createRequire(path.resolve(modules, "brand-studio-verifier-loader.js"))
const { chromium } = require("playwright")
const { unzipSync, strFromU8 } = createRequire(path.resolve("package.json"))("fflate")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1472"
const out = path.resolve(process.argv[5] || "scratch/brand-studio-modes-2026-12-09/rendered-v1")
await mkdir(out, { recursive: true })
const checks = [], errors = [], externalRequests = [], screenshots = [], downloads = [], observations = []
const check = (name, value) => { assert.ok(value, name); checks.push(name) }
const browser = await chromium.launch({ headless: true, executablePath })
const contexts = []
let currentPage, failure
const draft = page => page.evaluate(() => {
  const raw = localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`)
  return raw ? JSON.parse(raw).draft : null
})
const nativeState = page => page.evaluate(() => ({ count: window.rolloutFixture.assetCount(), calls: window.rolloutFixture.calls.length, records: JSON.stringify(window.rolloutFixture.records), requests: window.rolloutFixture.generationRequests.length, recovery: localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`) }))
const idle = async page => {
  await page.waitForFunction(() => {
    const studio = document.querySelector(".brand-studio")
    return studio?.getAttribute("aria-busy") === "false" && ["ready", "idle"].includes(studio.getAttribute("data-preview-state") || "")
  })
  await page.waitForFunction(() => {
    const generator = document.querySelector(".identity-generator,.bakery-kit-generator")
    const image = document.querySelector(".identity-preview-stage img,.bakery-kit-feature img")
    return (!generator || generator.getAttribute("aria-busy") === "false") && (!image || (image.complete && image.naturalWidth > 0))
  })
}
const studio = async page => {
  if (!await page.locator(".brand-studio").count()) await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  await idle(page)
}
const screenshot = async (page, name, selector) => {
  const file = path.join(out, name + ".png")
  if (selector) await page.locator(selector).screenshot({ path: file })
  else await page.screenshot({ path: file, fullPage: true })
  screenshots.push(file)
}
const open = async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true })
  contexts.push(context)
  const page = await context.newPage()
  currentPage = page
  page.setDefaultTimeout(30000)
  page.on("pageerror", error => errors.push(error.message))
  page.on("request", request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(origin)) externalRequests.push(request.url()) })
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html?binaryAssets=1", { waitUntil: "commit", timeout: 60000 })
  // Vite's first transform is allowed to settle before assessing component behavior.
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await studio(page)
  return page
}
const choose = async (page, mode) => {
  await page.getByRole("button", { name: "Identity", exact: true }).click()
  await page.getByRole("button", { name: mode === "bakery" ? "Bakery identity" : "Brand identity", exact: true }).click()
  await idle(page)
}
const travel = async (page, direction) => {
  await page.getByRole("button", { name: direction === "undo" ? "Undo brand edit" : "Redo brand edit", exact: true }).click()
  await idle(page)
}
const generate = async (page, buttonName, mode, recipe) => {
  const before = await nativeState(page)
  await page.getByRole("button", { name: buttonName, exact: true }).click()
  const request = await page.evaluate(() => window.rolloutFixture.generationRequests.at(-1))
  const after = await nativeState(page)
  check(`${buttonName} captures one originating-project request`, after.requests === before.requests + 1 && request?.projectId === "550e8400-e29b-41d4-a716-446655440001")
  const captured = JSON.parse(request.text.split("\n\n").at(-1))
  check(`${buttonName} captures the active ${mode} recipe`, captured.draft.brandStudioMode === mode && JSON.stringify(captured.draft[mode === "bakery" ? "bakeryRecipe" : "identityRecipe"]) === JSON.stringify(recipe))
  check(`${buttonName} changes no stored draft, assets or records`, before.recovery === after.recovery && before.records === after.records && before.count === after.count && before.calls === after.calls)
  observations.push({ action: buttonName, captured })
  return captured
}
const identityVisible = async page => ({
  name: await page.getByLabel("Identity name", { exact: true }).inputValue(),
  headline: await page.getByLabel("Campaign headline", { exact: true }).inputValue(),
  ink: await page.getByLabel("Ink identity color", { exact: true }).inputValue(),
  paper: await page.getByLabel("Paper identity color", { exact: true }).inputValue(),
  accent: await page.getByLabel("Accent identity color", { exact: true }).inputValue(),
})
const bakeryVisible = page => page.locator(".bakery-kit-generator").evaluate(generator => {
  const inputs = generator.querySelectorAll(".bakery-kit-controls > label input")
  return { name: inputs[0].value, tagline: inputs[1].value, featuredBread: inputs[2].value, direction: generator.querySelector(".bakery-kit-directions button[aria-pressed=true]").dataset.directionOption }
})
const probeOriginal = (page, svg) => page.evaluate(async source => {
  const url = URL.createObjectURL(new Blob([source], { type: "image/svg+xml" }))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement("canvas")
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext("2d")
    if (!context) throw new Error("Could not inspect original-logo artwork.")
    context.drawImage(image, 0, 0)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    const bounds = color => {
      let left = canvas.width, top = canvas.height, right = -1, bottom = -1, count = 0
      for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
        const offset = (y * canvas.width + x) * 4
        if (color.every((value, channel) => pixels[offset + channel] === value) && pixels[offset + 3] === 255) {
          count++; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
        }
      }
      return { pixels: count, left, right, top, bottom, width: Math.max(0, right - left + 1), height: Math.max(0, bottom - top + 1) }
    }
    return { width: canvas.width, height: canvas.height, pink: bounds([241, 54, 117]), yellow: bounds([247, 201, 75]), png: canvas.toDataURL("image/png") }
  } finally { URL.revokeObjectURL(url) }
}, svg)

try {
  const page = await open()
  const rail = page.locator(".brand-studio-rail")
  check("Brand Studio exposes a focused section rail", await rail.getByRole("button").count() === 4)
  check("Board opens as the primary editable work surface", await rail.getByRole("button", { name: "Board", exact: true }).getAttribute("aria-current") === "page" && await page.locator(".brand-board-stage").count() === 1 && await page.locator(".brand-studio-active-section").count() === 0)
  check("BrandKit keeps its full work field pure black beneath the frosted panels", await page.evaluate(() => getComputedStyle(document.body).backgroundColor === "rgb(0, 0, 0)" && getComputedStyle(document.querySelector(".brand-workspace[data-brand-view=studio]")).backgroundColor === "rgb(0, 0, 0)"))
  check("Board composition and export actions are available only while editing the board", await page.getByLabel("Board composition").count() === 1 && await page.getByRole("button", { name: "Export PNG", exact: true }).isVisible() && await page.getByRole("group", { name: "Identity workflow" }).count() === 0)
  await rail.getByRole("button", { name: "Palette", exact: true }).click(); await idle(page)
  check("Palette keeps token copy available and hides board export controls", await page.getByRole("button", { name: "Copy CSS tokens", exact: true }).isVisible() && await page.getByLabel("Board composition").count() === 0 && await page.getByRole("button", { name: "Export PNG", exact: true }).count() === 0)
  await rail.getByRole("button", { name: "Applications", exact: true }).click(); await idle(page)
  check("Applications keeps the inspector contextual without board export controls", await page.getByLabel("Board composition").count() === 0 && await page.getByRole("button", { name: "Export PNG", exact: true }).count() === 0 && await page.getByRole("group", { name: "Identity workflow" }).count() === 0)
  await rail.getByRole("button", { name: "Identity", exact: true }).click(); await idle(page)
  check("Identity workflow choices appear beside identity work and stay out of the global rail", await page.getByRole("group", { name: "Identity workflow" }).isVisible() && await page.getByRole("button", { name: "Bakery identity", exact: true }).isVisible() && await page.getByLabel("Board composition").count() === 0)
  await rail.getByRole("button", { name: "Board", exact: true }).click(); await idle(page)
  const splitter = page.getByRole("separator", { name: "Resize properties panel" })
  const initialWidth = Number(await splitter.getAttribute("aria-valuenow"))
  await splitter.focus()
  await splitter.press("ArrowLeft")
  const keyboardWidth = Number(await splitter.getAttribute("aria-valuenow"))
  check("ArrowLeft moves the divider left and expands the properties panel", keyboardWidth === Math.min(Number(await splitter.getAttribute("aria-valuemax")), initialWidth + 24))
  await splitter.press("ArrowRight")
  check("ArrowRight moves the divider right and restores the properties panel width", Number(await splitter.getAttribute("aria-valuenow")) === initialWidth)
  const splitterBounds = await splitter.boundingBox()
  assert.ok(splitterBounds, "The properties panel divider is visible at desktop width")
  await page.mouse.move(splitterBounds.x + splitterBounds.width / 2, splitterBounds.y + 24)
  await page.mouse.down()
  await page.mouse.move(splitterBounds.x + splitterBounds.width / 2 - 24, splitterBounds.y + 24)
  await page.mouse.up()
  const pointerWidth = Number(await splitter.getAttribute("aria-valuenow"))
  check("Dragging the divider left expands the properties panel and remembers its width", pointerWidth === Math.min(Number(await splitter.getAttribute("aria-valuemax")), initialWidth + 24))
  await rail.getByRole("button", { name: "Applications", exact: true }).click()
  check("Applications owns the center surface without leaving the board mounted", await rail.getByRole("button", { name: "Applications", exact: true }).getAttribute("aria-current") === "page" && await page.locator(".brand-studio-section").count() === 1 && await page.locator(".brand-studio-section").getByRole("heading", { name: "Applications & mockups" }).count() === 1 && await page.locator(".brand-board-stage").count() === 0)
  await rail.getByRole("button", { name: "Palette", exact: true }).click()
  check("Palette owns the center surface and presents a matching inspector", await rail.getByRole("button", { name: "Palette", exact: true }).getAttribute("aria-current") === "page" && await page.getByRole("heading", { name: "Palette & token ramp" }).count() === 1 && await page.locator(".brand-studio-inspector legend").textContent() === "Palette context")
  await rail.getByRole("button", { name: "Identity", exact: true }).click()
  check("Identity owns the workspace with one contextual inspector", await rail.getByRole("button", { name: "Identity", exact: true }).getAttribute("aria-current") === "page" && await page.locator(".identity-generator").count() === 1 && await page.locator(".brand-board-stage").count() === 0 && await page.locator(".brand-studio-inspector").count() === 0 && await page.locator(".identity-inspector").count() === 1 && await page.locator(".identity-generator-workspace .brand-studio-resizer").count() === 1)
  const identityResizer = page.getByRole("separator", { name: "Resize identity controls" })
  check("The identity divider can be dragged along the inspector", await identityResizer.evaluate(element => element.clientHeight >= element.parentElement.querySelector(".identity-inspector").clientHeight))
  const identityWidth = Number(await identityResizer.getAttribute("aria-valuenow"))
  await identityResizer.focus()
  await identityResizer.press("ArrowLeft")
  check("ArrowLeft moves the identity divider left and expands its inspector", Number(await identityResizer.getAttribute("aria-valuenow")) === Math.min(Number(await identityResizer.getAttribute("aria-valuemax")), identityWidth + 24))
  await identityResizer.press("ArrowRight")
  check("ArrowRight restores the identity inspector width", Number(await identityResizer.getAttribute("aria-valuenow")) === identityWidth)
  await rail.getByRole("button", { name: "Board", exact: true }).focus()
  await rail.getByRole("button", { name: "Board", exact: true }).press("Enter")
  check("The section rail switches from the keyboard", await rail.getByRole("button", { name: "Board", exact: true }).getAttribute("aria-current") === "page" && await page.locator(".brand-board-stage").count() === 1)
  await rail.getByRole("button", { name: "Identity", exact: true }).click()
  await page.reload({ waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await studio(page)
  check("The selected section survives reload", await page.locator(".brand-studio-rail button[aria-current=page]").textContent() === "Identity" && await page.locator(".identity-generator").count() === 1 && await page.locator(".brand-board-stage").count() === 0)
  check("Reloading a focused section finishes its preview state and restores identity inspector width", await page.locator(".brand-studio").getAttribute("aria-busy") === "false" && await page.locator(".brand-studio").getAttribute("data-preview-state") === "idle" && Number(await page.getByRole("separator", { name: "Resize identity controls" }).getAttribute("aria-valuenow")) === identityWidth)
  check("A fresh Brand Studio selects the general identity maker", await page.locator(".identity-generator").count() === 1 && await page.locator(".bakery-kit-generator").count() === 0 && await page.getByRole("button", { name: "Brand identity", exact: true }).getAttribute("aria-pressed") === "true")
  const pristine = await nativeState(page)
  check("Opening the pristine identity maker writes no recovery, records or assets", pristine.recovery === null && pristine.records === "[]" && pristine.count === 0)
  const visibleIdentity = await identityVisible(page)
  await page.getByRole("button", { name: "Create original deliverables", exact: true }).click()
  const defaultIdentity = await page.evaluate(() => JSON.parse(window.rolloutFixture.generationRequests.at(-1).text.split("\n\n").at(-1)))
  check("Untouched identity generation includes its displayed default name and colors", defaultIdentity.draft.brandStudioMode === "identity" && defaultIdentity.draft.identityRecipe.name === visibleIdentity.name && defaultIdentity.draft.identityRecipe.accent.toLowerCase() === visibleIdentity.accent && defaultIdentity.draft.identityRecipe.headline === visibleIdentity.headline)
  check("Untouched identity generation leaves recovery and canonical records unchanged", (await nativeState(page)).recovery === pristine.recovery && (await nativeState(page)).records === pristine.records)
  await screenshot(page, "identity-default-1440", ".identity-generator")

  await page.getByLabel("Identity name", { exact: true }).fill("MÉTIER & ورشة")
  await page.getByLabel("Campaign headline", { exact: true }).fill("Identity across every touchpoint.")
  await page.locator(".identity-direction-list button").nth(1).click()
  await idle(page)
  const identityBeforeApply = await draft(page)
  await generate(page, "Create original deliverables", "identity", identityBeforeApply.identityRecipe)
  await page.getByRole("button", { name: "Apply to brand draft", exact: true }).click()
  await idle(page)
  const identityApplied = await draft(page)
  check("Apply identity updates the board, name and palette from the edited recipe", identityApplied.name === identityApplied.identityRecipe.name && identityApplied.board.specimen === identityApplied.identityRecipe.headline && identityApplied.palette.includes(identityApplied.identityRecipe.accent))
  await travel(page, "undo")
  check("One undo restores the complete pre-Apply identity draft", JSON.stringify(await draft(page)) === JSON.stringify(identityBeforeApply))
  await travel(page, "redo")
  check("One redo restores the complete applied identity draft", JSON.stringify(await draft(page)) === JSON.stringify(identityApplied))

  await choose(page, "bakery")
  const beforeBakeryDefault = await draft(page), defaultBakery = await bakeryVisible(page)
  check("Bakery selection retains the existing general identity recipe", JSON.stringify(beforeBakeryDefault.identityRecipe) === JSON.stringify(identityApplied.identityRecipe) && !beforeBakeryDefault.bakeryRecipe)
  check("Bakery mode uses one dedicated resizable inspector without the outer identity inspector", await page.locator(".brand-studio-inspector, .identity-inspector").count() === 0 && await page.locator(".bakery-kit-controls").count() === 1 && await page.locator(".bakery-kit-resizer").count() === 1)
  check("Bakery work area removes the redundant outer frame and keeps its workflow switch in the inspector", await page.locator(".brand-studio-identity-workspace[data-mode=bakery]").evaluate(section => getComputedStyle(section).backgroundColor === "rgba(0, 0, 0, 0)" && getComputedStyle(section).borderTopWidth === "0px" && !section.querySelector(".brand-studio-identity-heading") && section.querySelector(".bakery-kit-controls .brand-studio-mode-tabs--inspector") !== null) && await page.getByRole("button", { name: "Bakery identity", exact: true }).isVisible())
  await generate(page, "Create bakery deliverables", "bakery", defaultBakery)
  const palette = await page.locator(".bakery-kit-palette > div > span").evaluateAll(swatches => swatches.map(swatch => ({ label: swatch.getAttribute("aria-label"), fill: swatch.querySelector("rect").getAttribute("fill"), opacity: swatch.querySelector("rect").getAttribute("fill-opacity") })))
  check("All bakery palette chips carry their displayed actual colors", palette.length === 5 && palette.every(swatch => swatch.label.toLowerCase().includes(swatch.fill.toLowerCase()) && Number(swatch.opacity) === 1))
  check("Art-direction palette options render fifteen colored chips", await page.locator(".bakery-kit-swatches rect[fill]").count() === 15)

  await page.getByLabel("Bakery name", { exact: true }).fill("Four & فرن")
  await page.getByLabel("Brand line", { exact: true }).fill('Slow bread <daily> & "care"')
  await page.getByLabel("Featured bread", { exact: true }).fill("Country sourdough · خبز")
  await page.locator('[data-direction-option="market-garden"]').click()
  await idle(page)
  const review = page.locator(".bakery-kit-controls .identity-preflight")
  check("Bakery offers a live quality review before export", await review.locator(":scope > summary").isVisible())
  await review.locator(":scope > summary").press("Enter")
  const mismatch = review.locator('[data-check="profile-export-reconciliation"]')
  check("An unapplied bakery name surfaces the actual profile conflict", await mismatch.getAttribute("data-status") === "warn" && (await mismatch.innerText()).includes("Four & فرن"))
  const fields = review.locator('[data-check="client-design-profile"] details')
  check("Missing profile fields stay folded until requested", await fields.count() === 1 && !await fields.evaluate(element => element.open))
  await fields.locator("summary").press("Space")
  check("Keyboard disclosure exposes the missing profile decisions", (await fields.innerText()).includes("Website · structure: not recorded."))
  await fields.locator("summary").press("Space")
  await screenshot(page, "bakery-review-expanded", ".bakery-kit-controls")
  const bakeryBeforeApply = await draft(page)
  await generate(page, "Create bakery deliverables", "bakery", bakeryBeforeApply.bakeryRecipe)
  await generate(page, "Create brand deliverables", "bakery", bakeryBeforeApply.bakeryRecipe)
  await page.getByRole("button", { name: "Apply direction", exact: true }).click()
  await idle(page)
  const bakeryApplied = await draft(page)
  check("Applying the direction clears the brand-name conflict", await mismatch.getAttribute("data-status") === "pass" && !(await mismatch.innerText()).includes("differs from exported brand name"))
  await review.locator(":scope > summary").press("Enter")
  check("Bakery Apply carries editable copy, palette and type to the board without losing identity", bakeryApplied.name === "Four & فرن" && bakeryApplied.board.tagline === bakeryApplied.bakeryRecipe.tagline && bakeryApplied.board.specimen === bakeryApplied.bakeryRecipe.featuredBread && bakeryApplied.board.font === "Georgia" && JSON.stringify(bakeryApplied.identityRecipe) === JSON.stringify(identityApplied.identityRecipe))
  await travel(page, "undo")
  check("One undo restores the complete pre-Apply bakery draft", JSON.stringify(await draft(page)) === JSON.stringify(bakeryBeforeApply))
  await travel(page, "redo")
  check("One redo restores the complete applied bakery draft", JSON.stringify(await draft(page)) === JSON.stringify(bakeryApplied))
  await choose(page, "identity")
  check("Switching to identity restores its retained recipe", await page.getByLabel("Identity name", { exact: true }).inputValue() === identityApplied.identityRecipe.name)
  await generate(page, "Create original deliverables", "identity", identityApplied.identityRecipe)
  await choose(page, "bakery")
  check("Switching back restores every bakery field", JSON.stringify(await bakeryVisible(page)) === JSON.stringify(bakeryApplied.bakeryRecipe))

  await page.getByLabel("Bakery name", { exact: true }).fill("")
  await idle(page)
  const blankName = (await draft(page)).bakeryRecipe.name
  const blankGuards = await Promise.all(["Create bakery deliverables", "Apply direction", "Add preview images to board", "Export complete kit", "Create brand deliverables"].map(async name => ({ name, disabled: await page.getByRole("button", { name, exact: true }).isDisabled() })))
  observations.push({ blankName, blankGuards })
  check("Incomplete bakery copy never reports checks for a fallback name", (await review.locator(":scope > summary").innerText()).includes("Enter a bakery name") && !await review.locator(".identity-preflight-list").count())
  check("A blank bakery name remains recoverable", blankName === "")
  for (const guard of blankGuards) check(`A blank bakery name disables ${guard.name}`, guard.disabled)
  await page.getByLabel("Bakery name", { exact: true }).fill("Four & فرن")
  await idle(page)
  const recoveryBeforeReload = await draft(page)
  await page.reload({ waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await studio(page)
  check("Reload recovers selected bakery mode and both complete recipes", await page.locator(".bakery-kit-generator").count() === 1 && JSON.stringify(await draft(page)) === JSON.stringify(recoveryBeforeReload))

  const downloadReady = page.waitForEvent("download")
  await page.getByRole("button", { name: "Export complete kit", exact: true }).click()
  const download = await downloadReady, zipFile = path.join(out, "bakery-edited-kit.zip")
  await download.saveAs(zipFile); downloads.push(zipFile)
  const files = unzipSync(new Uint8Array(await readFile(zipFile)))
  const packedReview = JSON.parse(strFromU8(files["preflight.json"]))
  await review.locator(":scope > summary").click()
  const liveChecks = await review.locator(".identity-preflight-list > li").evaluateAll(rows => rows.map(row => ({ id: row.dataset.check, status: row.dataset.status, title: row.querySelector("strong").textContent, summary: row.querySelector("p").textContent, details: Array.from(row.querySelectorAll("ul > li"), detail => detail.textContent) })))
  check("All four live bakery checks match the actual archive, including every unresolved decision", liveChecks.length === 4 && JSON.stringify(liveChecks) === JSON.stringify(packedReview.checks.map(({ id, status, title, summary, details }) => ({ id, status, title, summary, details: details || [] }))))
  check("The live bakery counts match the exported preflight", (await review.locator(":scope > summary").innerText()).includes(`${packedReview.counts.pass} passed · ${packedReview.counts.warn} to review · ${packedReview.counts.fail} failed`))
  await review.locator(":scope > summary").click()
  const applicationFiles = Object.keys(files).filter(name => name.startsWith("applications/") && name.endsWith(".svg"))
  check("The actual bakery ZIP contains six editable vector applications", applicationFiles.length === 6 && applicationFiles.every(name => strFromU8(files[name]).includes("<svg") && strFromU8(files[name]).includes("<text")))
  check("The ZIP manifest retains the exact edited recipe and seven identity vectors", JSON.stringify(JSON.parse(strFromU8(files["brand-kit.json"])).brand) === JSON.stringify(recoveryBeforeReload.bakeryRecipe) && Object.keys(files).filter(name => name.startsWith("identity/") && name.endsWith(".svg")).length === 7)

  const beforeBrowse = await nativeState(page)
  const previous = page.getByRole("button", { name: "Previous bakery preview" })
  const next = page.getByRole("button", { name: "Next bakery preview" })
  const preview = page.locator(".bakery-kit-feature")
  const thumbnails = page.locator(".bakery-kit-applications button")
  const selectedPreview = async index => {
    await idle(page)
    const pressed = page.locator('.bakery-kit-applications button[aria-pressed="true"]')
    return await pressed.count() === 1 && await thumbnails.nth(index).getAttribute("aria-pressed") === "true"
      && await preview.locator("strong").innerText() === await pressed.locator("strong").innerText()
      && await preview.locator("img").getAttribute("src") === await pressed.locator("img").getAttribute("src")
      && (await preview.locator("figcaption").innerText()).includes(`${index + 1} of 6`)
  }
  check("A new bakery preview starts at the first of six pieces", await selectedPreview(0))
  await previous.press("Enter")
  check("Previous wraps to the storefront and keeps the keyboard on the button", await selectedPreview(5) && await previous.evaluate(button => button.matches(":focus")))
  await next.press("Space")
  check("Next wraps back to the bag and updates the caption, artwork and selection", await selectedPreview(0))
  await page.setViewportSize({ width: 390, height: 740 })
  await page.getByRole("button", { name: "Fixture theme" }).click()
  await thumbnails.last().press("Enter")
  check("A lower thumbnail reveals and focuses the chosen artwork in a narrow light window", await selectedPreview(5) && await preview.evaluate(figure => figure.matches(":focus") && figure.getBoundingClientRect().top >= 0 && figure.getBoundingClientRect().bottom <= innerHeight))
  await screenshot(page, "bakery-preview-light-390", ".bakery-kit-showcase")
  await next.click()
  await thumbnails.nth(2).click()
  check("Clicking a thumbnail previews the matching application", await selectedPreview(2))
  await previous.click()
  await previous.click()
  await page.getByRole("button", { name: "Fixture theme" }).click()
  check("Browsing the gallery preserves recovery, records, assets and generation requests", await selectedPreview(0) && JSON.stringify(await nativeState(page)) === JSON.stringify(beforeBrowse))

  for (const width of [1760, 1440, 1120, 1027, 1024, 1022, 900, 880, 700, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 1040 }); await idle(page)
    await page.evaluate(() => { window.scrollTo(0, 0); for (const selector of [".brand-studio-active-section", ".bakery-kit-generator", ".bakery-kit-showcase"]) { const element = document.querySelector(selector); if (element) element.scrollTop = 0 } })
    const layout = await page.evaluate(() => {
      const studio = document.querySelector(".brand-studio")
      const work = document.querySelector(".brand-studio-active-section")
      const inspector = document.querySelector(".brand-studio-inspector, .identity-inspector, .bakery-kit-controls")
      const rect = element => element ? { left: element.getBoundingClientRect().left, right: element.getBoundingClientRect().right, top: element.getBoundingClientRect().top, bottom: element.getBoundingClientRect().bottom, width: element.getBoundingClientRect().width } : null
      const splitter = document.querySelector(".brand-studio-resizer")
      const fieldWidths = Array.from(inspector.querySelectorAll(":scope > label :is(input:not([type=file]),textarea,select)"), field => field.getBoundingClientRect().width).filter(width => width > 0)
      const bakery = document.querySelector(".bakery-kit-generator")
      const applications = bakery?.querySelector(".bakery-kit-applications")
      const containerWidth = element => {
        if (!element) return 0
        const style = getComputedStyle(element), bounds = element.getBoundingClientRect()
        return bounds.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth)
      }
      return { width: innerWidth, scrollWidth: document.documentElement.scrollWidth, studio: rect(studio), studioContainerWidth: containerWidth(studio), work: rect(work), inspector: rect(inspector), inspectorFieldMinWidth: fieldWidths.length ? Math.min(...fieldWidths) : 0, resizerDisplay: getComputedStyle(splitter).display, inspectorMax: Number(splitter.getAttribute("aria-valuemax")), inspectorNow: Number(splitter.getAttribute("aria-valuenow")), bakery: rect(bakery), bakeryContainerWidth: containerWidth(bakery), bakeryShowcase: rect(bakery?.querySelector(".bakery-kit-showcase")), bakeryControls: rect(bakery?.querySelector(".bakery-kit-controls")), applicationColumns: applications ? getComputedStyle(applications).gridTemplateColumns.trim().split(/\s+/).length : 0 }
    })
    const toolBounds = await page.locator(".brand-studio-tools").evaluate(tools => Array.from(tools.children, item => {
      const bounds = item.getBoundingClientRect()
      return { top: bounds.top, bottom: bounds.bottom }
    }))
    if (layout.studioContainerWidth >= 600) check(width + "px keeps Identity tools on the same line as the section rail", toolBounds[1].top < toolBounds[0].bottom)
    if (width === 320) {
      await review.locator(":scope > summary").click()
      await fields.locator("summary").click()
      check("The expanded review fits the smallest inspector", await review.evaluate(element => element.scrollWidth <= element.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1))
      check("Narrow review statuses stay on one line", await review.locator(".identity-preflight-list > li > div > span").evaluateAll(labels => labels.length === 4 && labels.every(label => label.clientHeight <= Math.ceil(parseFloat(getComputedStyle(label).lineHeight)))))
      await screenshot(page, "bakery-review-narrow", ".identity-preflight")
      await fields.locator("summary").click()
      await review.locator(":scope > summary").click()
    }
    check("Bakery maker fits " + width + "px without horizontal document overflow", layout.scrollWidth <= width + 1)
    const geometry = await page.locator(".bakery-kit-generator").evaluate(generator => {
      const gallery = generator.querySelector(".bakery-kit-applications")
      const labels = generator.querySelectorAll(".bakery-kit-applications strong, .bakery-kit-directions small, .bakery-kit-actions button, .bakery-kit-preview-title, .brand-studio-mode-tabs button")
      const clipped = [...labels].filter(element => element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1).map(element => element.innerText)
      return { clipped, galleryWidth: gallery.clientWidth, showcaseWidth: gallery.parentElement.clientWidth, handleHeight: generator.querySelector(".bakery-kit-resizer").clientHeight }
    })
    observations.push({ width, geometry })
    check(width + "px keeps gallery, direction and action labels readable", !geometry.clipped.length && geometry.galleryWidth <= geometry.showcaseWidth + 1)
    check(width + "px balances all six previews for the available canvas", layout.applicationColumns === (geometry.showcaseWidth < 264 ? 1 : geometry.showcaseWidth < 676 ? 2 : 3))
    if (layout.resizerDisplay !== "none") check(width + "px supports dragging along the bakery controls", geometry.handleHeight >= layout.inspector.bottom - layout.inspector.top - 1)
    check("Focused work and inspector remain inside the Brand Studio at " + width + "px", Boolean(layout.studio && layout.work && layout.inspector && layout.work.left >= layout.studio.left && layout.work.right <= layout.studio.right + 1 && layout.inspector.left >= layout.studio.left && layout.inspector.right <= layout.studio.right + 1))
    check(width + "px layout selects the correct resize behavior", layout.studio ? (layout.studioContainerWidth <= 760 || (layout.bakery && layout.bakeryContainerWidth <= 720) ? layout.resizerDisplay === "none" : layout.resizerDisplay !== "none") : false)
    if (width === 1120 || width === 1024) {
      check(width + "px application gallery keeps its thumbnails to two readable columns", layout.applicationColumns === 2)
      check(width + "px compact inspector keeps its controls readable", Boolean(layout.inspector && layout.inspector.width <= 304 && layout.inspectorFieldMinWidth >= 200))
      check(width + "px bakery controls stay beside or below the canvas without overlap", Boolean(layout.bakery && layout.bakeryShowcase && layout.bakeryControls && (layout.bakery.width <= 720 ? layout.bakeryShowcase.bottom <= layout.bakeryControls.top + 1 : layout.bakeryShowcase.right <= layout.bakeryControls.left + 1)))
    }
    if (width === 1440) check("1440px application gallery presents the six editable mockups in three readable columns", layout.applicationColumns === 3)
    if (width === 320) check("The smallest gallery uses compact thumbnail rows to keep the editor within reach", await thumbnails.evaluateAll(items => items.length === 6 && items.every(item => item.clientHeight <= 88 && item.querySelector("img").getBoundingClientRect().right <= item.querySelector("span").getBoundingClientRect().left + 1)))
    if (width === 1024) {
      check("1024px layout gives the editable work surface room beside a responsive inspector", Boolean(layout.work && layout.inspector && layout.work.width >= 480 && layout.inspector.width <= 304 && layout.inspectorMax <= 304 && Math.abs(layout.inspector.width - layout.inspectorNow) < 1))
      const splitter = page.getByRole("separator", { name: "Resize bakery controls" })
      await splitter.focus(); await splitter.press("End")
      check("The bakery controls keyboard limit follows its visible responsive width", Number(await splitter.getAttribute("aria-valuenow")) === Number(await splitter.getAttribute("aria-valuemax")) && Number(await splitter.getAttribute("aria-valuemax")) <= 304)
      const bounds = await splitter.boundingBox()
      assert.ok(bounds, "The responsive bakery controls divider is visible at 1024px")
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 24); await page.mouse.down(); await page.mouse.move(bounds.x + bounds.width / 2 - 48, bounds.y + 24); await page.mouse.up()
      check("Dragging cannot expand the bakery controls past its responsive maximum", Number(await splitter.getAttribute("aria-valuenow")) <= Number(await splitter.getAttribute("aria-valuemax")))
      await splitter.evaluate(element => element.blur())
    }
    observations.push({ layout })
    if (width === 1440) {
      await page.setViewportSize({ width, height: 1800 }); await idle(page)
      await page.evaluate(() => { window.scrollTo(0, 0); for (const selector of [".brand-studio-active-section", ".bakery-kit-generator", ".bakery-kit-showcase"]) { const element = document.querySelector(selector); if (element) element.scrollTop = 0 } })
    }
    if (width === 1440 || width === 1120 || width === 1024) await screenshot(page, `brand-studio-workspace-${width}`, ".brand-studio")
    await screenshot(page, `bakery-edited-${width}`, ".bakery-kit-generator")
  }
  await page.setViewportSize({ width: 1440, height: 1040 })
  const beforeSix = await draft(page), beforeSixState = await nativeState(page)
  await page.getByRole("button", { name: "Add preview images to board", exact: true }).click()
  await page.locator(".bakery-kit-feedback").filter({ hasText: "Six bakery previews added as one board edit." }).waitFor()
  await idle(page)
  const six = await draft(page)
  check("Six PNG previews publish together with exactly six charged imports", six.board.applications.length === 6 && six.board.applications.every(asset => asset.mime === "image/png") && six.board.assetImports === beforeSix.board.assetImports + 6 && (await nativeState(page)).count === beforeSixState.count + 6)
  const storedPngs = await page.evaluate(async board => {
    const results = []
    for (const asset of board.applications) {
      const bytes = window.rolloutFixture.readAsset(board.assetNamespace, asset.id)
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/png" }))
      const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)))].map(value => value.toString(16).padStart(2, "0")).join("")
      results.push({ name: asset.name, width: bitmap.width, height: bitmap.height, digest, expected: asset.sha256, bytes })
      bitmap.close()
    }
    return results
  }, six.board)
  check("All six saved PNGs decode at 1200×900 and match their metadata hash", storedPngs.every(image => image.width === 1200 && image.height === 900 && image.digest === image.expected && image.bytes[0] === 137 && image.bytes[1] === 80))
  for (const image of storedPngs) { const file = path.join(out, image.name); await writeFile(file, new Uint8Array(image.bytes)); downloads.push(file) }
  observations.push({ pngs: storedPngs.map(({ bytes, ...metadata }) => metadata) })
  check("A populated board refuses a second complete preview set", await page.getByRole("button", { name: "Add preview images to board", exact: true }).isDisabled())
  const stablePuts = await page.evaluate(() => window.rolloutFixture.calls.filter(call => call.command === "creative_asset_put").length)
  await page.getByRole("button", { name: "Add preview images to board", exact: true }).evaluate(button => button.click())
  check("Refused duplicate preview saving preserves existing original identities and storage", JSON.stringify((await draft(page)).board.applications) === JSON.stringify(six.board.applications) && await page.evaluate(() => window.rolloutFixture.calls.filter(call => call.command === "creative_asset_put").length) === stablePuts)
  await travel(page, "undo")
  const undoneSix = await draft(page)
  check("One undo removes the entire six-preview publication while imports stay monotonic", !undoneSix.board.applications?.length && undoneSix.board.assetImports === six.board.assetImports && (await nativeState(page)).count === beforeSixState.count + 6)
  await travel(page, "redo")
  check("One redo restores all six exact previews without further imports", JSON.stringify(await draft(page)) === JSON.stringify(six) && await page.evaluate(() => window.rolloutFixture.calls.filter(call => call.command === "creative_asset_put").length) === stablePuts)
  const durablePage = await page.context().newPage()
  durablePage.on("pageerror", error => errors.push(error.message))
  await durablePage.goto(page.url(), { waitUntil: "commit", timeout: 60000 })
  await durablePage.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await studio(durablePage)
  const durableAssets = await durablePage.evaluate(async board => {
    const results = []
    for (const asset of board.applications) {
      const bytes = window.rolloutFixture.readAsset(board.assetNamespace, asset.id)
      const digest = bytes && [...new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)))].map(value => value.toString(16).padStart(2, "0")).join("")
      results.push({ id: asset.id, digest, expected: asset.sha256 })
    }
    return results
  }, six.board)
  check("A newly loaded page recovers all six committed binary previews with unchanged exact hashes", JSON.stringify(await draft(durablePage)) === JSON.stringify(six) && durableAssets.length === 6 && durableAssets.every(asset => asset.digest === asset.expected))
  await durablePage.close()
  await travel(page, "undo")

  const beforeCancel = await nativeState(page), cancelDraft = await draft(page)
  await page.evaluate(() => window.rolloutFixture.holdAssetRead())
  await page.getByRole("button", { name: "Add preview images to board", exact: true }).click()
  await page.waitForFunction(() => window.rolloutFixture.readPending)
  check("The cancellation probe pauses after one candidate is written and before publication", (await nativeState(page)).count === beforeCancel.count + 1)
  await page.evaluate(() => { window.rolloutFixture.holdAssetWrite(); window.rolloutFixture.releaseAssetRead() })
  await page.waitForFunction(() => window.rolloutFixture.writePending)
  await page.getByRole("button", { name: "Cancel", exact: true }).click()
  await page.evaluate(() => window.rolloutFixture.releaseAssetWrite())
  await idle(page)
  await page.waitForFunction(count => window.rolloutFixture.assetCount() === count && !window.rolloutFixture.writePending, beforeCancel.count)
  check("Cancel waits for a late write and rolls back every unpublished candidate", JSON.stringify(await draft(page)) === JSON.stringify(cancelDraft) && (await nativeState(page)).count === beforeCancel.count)
  check("Cancelled saving leaves the prior history redo usable", !await page.getByRole("button", { name: "Redo brand edit", exact: true }).isDisabled())

  const unmount = await open()
  await unmount.getByRole("button", { name: "Identity", exact: true }).click()
  await idle(unmount)
  await choose(unmount, "bakery")
  const beforeUnmount = await nativeState(unmount)
  await unmount.evaluate(() => window.rolloutFixture.holdAssetWrite())
  await unmount.getByRole("button", { name: "Add preview images to board", exact: true }).click()
  await unmount.waitForFunction(() => window.rolloutFixture.writePending)
  await unmount.getByRole("button", { name: "Client queue fixture", exact: true }).click()
  await unmount.locator(".brand-studio").waitFor({ state: "detached" })
  await unmount.evaluate(() => window.rolloutFixture.releaseAssetWrite())
  await unmount.waitForFunction(() => !window.rolloutFixture.writePending && window.rolloutFixture.calls.some(call => call.command === "creative_asset_remove"))
  const afterUnmount = await nativeState(unmount)
  check("Unmounted saving cleans its late candidate and preserves recovery and records", afterUnmount.count === beforeUnmount.count && afterUnmount.recovery === beforeUnmount.recovery && afterUnmount.records === beforeUnmount.records)
  await unmount.getByRole("button", { name: "Brand kit fixture", exact: true }).click()
  await studio(unmount)
  check("The remounted maker keeps bakery selection with no half-published previews", await unmount.locator(".bakery-kit-generator").count() === 1 && !(await draft(unmount)).board.applications?.length)

  const originalPage = await open()
  await originalPage.getByRole("button", { name: "Identity", exact: true }).click()
  await idle(originalPage)
  await choose(originalPage, "bakery")
  await originalPage.getByLabel("Bakery name", { exact: true }).fill("Field & Flour")
  await originalPage.getByLabel("Brand line", { exact: true }).fill("")
  await originalPage.getByLabel("Featured bread", { exact: true }).fill("")
  await idle(originalPage)
  check("Explicitly cleared bakery copy stays empty in its editable recipe", (await draft(originalPage)).bakeryRecipe.tagline === "" && (await draft(originalPage)).bakeryRecipe.featuredBread === "")
  const wideLogo = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><path fill="#f13675" d="M0 0H200V100H0Z"/><path fill="#f7c94b" d="M200 0H400V100H200Z"/></svg>'
  await originalPage.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "wide-original.svg", mimeType: "image/svg+xml", buffer: Buffer.from(wideLogo) })
  await originalPage.getByRole("status").filter({ hasText: "wide-original.svg imported and checked" }).waitFor()
  await idle(originalPage)
  check("Bakery applications identify the unchanged supplied-logo treatment", await originalPage.getByText("Your supplied logo keeps its original colors and proportions across all six applications.", { exact: false }).isVisible())
  await originalPage.getByRole("button", { name: "Apply direction", exact: true }).click()
  await idle(originalPage)
  const originalDraft = await draft(originalPage)
  check("Applying a supplied-logo direction preserves its logo identity and intentionally blank board copy", originalDraft.board.logo.name === "wide-original.svg" && originalDraft.board.tagline === "" && originalDraft.board.specimen === "")
  const originalDownloadReady = originalPage.waitForEvent("download")
  await originalPage.getByRole("button", { name: "Export complete kit", exact: true }).click()
  const originalDownload = await originalDownloadReady, originalZip = path.join(out, "bakery-with-original-logo.zip")
  await originalDownload.saveAs(originalZip); downloads.push(originalZip)
  const originalFiles = unzipSync(new Uint8Array(await readFile(originalZip)))
  const originalManifest = JSON.parse(strFromU8(originalFiles["brand-kit.json"]))
  const originalApplications = Object.keys(originalFiles).filter(name => name.startsWith("applications/") && name.endsWith(".svg"))
  check("The bakery archive preserves the supplied SVG source byte for byte", Buffer.from(originalFiles["originals/original-logo.svg"]).equals(Buffer.from(wideLogo)) && originalManifest.originalLogo.originalName === "wide-original.svg")
  check("The supplied-logo archive labels complete-logo placements without claiming extracted or recolored symbols", ["identity/logo-primary.svg", "identity/logo-compact.svg", "identity/logo-dark-background.svg", "identity/logo-neutral-background.svg"].every(name => originalFiles[name]) && !originalFiles["identity/logo-symbol.svg"] && !originalFiles["identity/logo-monochrome.svg"])
  check("All six editable bakery applications embed the supplied logo with contain placement", originalApplications.length === 6 && originalApplications.every(name => { const svg = strFromU8(originalFiles[name]); return svg.includes('data-identity-asset="original"') && svg.includes('preserveAspectRatio="xMidYMid meet"') }))
  check("The bakery archive keeps intentionally blank copy without restoring default phrases", originalManifest.brand.tagline === "" && originalManifest.brand.featuredBread === "" && originalApplications.every(name => !strFromU8(originalFiles[name]).includes("A slower kind of morning") && !strFromU8(originalFiles[name]).includes("Country sourdough")))
  const originalProbes = []
  for (const name of originalApplications) {
    const probe = await probeOriginal(originalPage, strFromU8(originalFiles[name]))
    const { png, ...metadata } = probe
    originalProbes.push({ name, ...metadata })
    const renderedFile = path.join(out, `original-${path.basename(name, ".svg")}.png`)
    await writeFile(renderedFile, Buffer.from(png.split(",")[1], "base64")); downloads.push(renderedFile)
    if (name === originalApplications[0]) {
      const file = path.join(out, "bakery-with-original-logo.png")
      await writeFile(file, Buffer.from(png.split(",")[1], "base64")); downloads.push(file)
      check("The actual paper-bag artwork preserves the original four-to-one logo proportions", Math.abs((probe.yellow.right - probe.pink.left + 1) / Math.max(probe.pink.height, probe.yellow.height) - 4) < .15 && Math.abs(probe.pink.width - probe.yellow.width) <= 2)
    }
  }
  observations.push({ originalProbes })
  await screenshot(originalPage, "bakery-original-logo-1440", ".bakery-kit-generator")
  check("All six rendered bakery compositions retain both exact supplied-logo colors", originalProbes.every(probe => probe.pink.pixels > 100 && probe.yellow.pixels > 100))
  await originalPage.reload({ waitUntil: "commit", timeout: 60000 })
  await originalPage.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await studio(originalPage)
  check("Reload restores the exact bakery recipe, blank copy and supplied-logo metadata", JSON.stringify(await draft(originalPage)) === JSON.stringify(originalDraft) && (await bakeryVisible(originalPage)).tagline === "" && (await bakeryVisible(originalPage)).featuredBread === "")
  await originalPage.evaluate(board => window.rolloutFixture.removeAsset(board.assetNamespace, board.logo.id), originalDraft.board)
  await originalPage.reload({ waitUntil: "commit", timeout: 60000 })
  await originalPage.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  if (!await originalPage.locator(".brand-studio").count()) await originalPage.getByRole("button", { name: "Brand Studio", exact: true }).click()
  await originalPage.locator(".bakery-kit-generator .project-error").filter({ hasText: "Reimport the original logo" }).waitFor()
  check("A missing supplied original hides all bakery artwork instead of substituting a generated mark", await originalPage.locator(".bakery-kit-feature > img,.bakery-kit-applications img").count() === 0)
  const unavailableReview = originalPage.locator(".bakery-kit-controls .identity-preflight")
  check("A missing logo keeps the review incomplete", (await unavailableReview.locator(":scope > summary").innerText()).includes("Restore the original logo") && !await unavailableReview.locator(".identity-preflight-list").count())
  check("A missing original disables browsing unavailable previews", await originalPage.locator(".bakery-kit-preview-nav button:disabled,.bakery-kit-applications button:disabled").count() === 8)
  for (const name of ["Create bakery deliverables", "Apply direction", "Add preview images to board", "Export complete kit"]) check(`A missing original blocks ${name}`, await originalPage.getByRole("button", { name, exact: true }).isDisabled())
  await screenshot(originalPage, "bakery-missing-original-1440", ".bakery-kit-generator")

  check("No browser page exceptions occurred", errors.length === 0)
  check("No external network requests occurred", externalRequests.length === 0)
} catch (error) {
  failure = error.stack || String(error)
  if (currentPage) await screenshot(currentPage, "failure").catch(() => {})
} finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", checks: checks.length, names: checks, errors, externalRequests, observations, screenshots: screenshots.map(file => path.relative(process.cwd(), file).replaceAll("\\", "/")), downloads: downloads.map(file => path.relative(process.cwd(), file).replaceAll("\\", "/")), failure, limits: ["Isolated Chromium fixture uses mocked native storage and a captured generation callback; no provider request, installed Windows application or Android behavior is certified."] }, null, 2))
  await Promise.allSettled(contexts.map(context => context.close()))
  await browser.close()
}
if (failure) { console.error(failure); process.exitCode = 1 }
else console.log(`Passed ${checks.length} Brand Studio browser checks; ${screenshots.length} screenshots; ${downloads.length} actual artifacts.`)
