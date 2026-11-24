import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const runtime = createRequire(resolve(process.argv[2], "../package.json"))
const { chromium } = runtime("playwright")
const { PNG } = runtime("pngjs")
const origin = process.argv[4] || "http://127.0.0.1:1469"
const out = process.argv[5] || "scratch/frosted-shell-release-2026-11-12/rendered"
await mkdir(out, { recursive: true })
const checks = [], errors = [], contrast = [], screenshots = [], observations = []
const check = (name, passed) => { assert.ok(passed, name); checks.push(name) }
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
let page

const luminance = channels => channels.map(value => { const channel = value / 255; return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4 }).reduce((total, value, index) => total + value * [.2126, .7152, .0722][index], 0)
const rgba = value => {
  if (value.startsWith("color(srgb")) { const parts = value.match(/[\d.]+/g).map(Number); return [parts[0] * 255, parts[1] * 255, parts[2] * 255, parts[3] ?? 1] }
  const parts = value.match(/[\d.]+/g)?.map(Number)
  assert(parts && parts.length >= 3, `Expected an RGB foreground: ${value}`)
  return [...parts.slice(0, 3), parts[3] ?? 1]
}
async function capture(name) {
  const path = `${out}/${name}.png`
  await page.screenshot({ path })
  screenshots.push(path)
}
async function compositedContrast(locator, label, minimum = 4.5, foregroundProperty = "color") {
  const target = locator.first()
  await target.scrollIntoViewIfNeeded()
  const sampled = await target.evaluate((element, foregroundProperty) => {
    const style = getComputedStyle(element), rect = element.getBoundingClientRect()
    // Tailwind alpha utilities can compute to OKLab. Let the same browser that
    // renders the screenshot convert the actual CSS color to sRGB.
    const colorCanvas = document.createElement("canvas")
    colorCanvas.width = colorCanvas.height = 1
    const colorContext = colorCanvas.getContext("2d")
    if (!colorContext) throw new Error("Contrast probe needs a 2D color context")
    colorContext.fillStyle = style[foregroundProperty]
    colorContext.fillRect(0, 0, 1, 1)
    const color = [...colorContext.getImageData(0, 0, 1, 1).data]
    let opacity = 1, ancestor = element
    while (ancestor) { opacity *= Number(getComputedStyle(ancestor).opacity); ancestor = ancestor.parentElement }
    // ProseMirror reconciles attributes on editable nodes. Build a precise
    // selector instead of changing its DOM merely to measure contrast.
    const path = []
    let node = element
    while (node) {
      if (node.id === "root") { path.unshift("#root"); break }
      const index = node.parentElement ? [...node.parentElement.children].indexOf(node) + 1 : 1
      path.unshift(`${node.tagName.toLowerCase()}:nth-child(${index})`)
      node = node.parentElement
    }
    return { selector: path.join(" > "), foreground: style[foregroundProperty], foregroundRgba: [...color.slice(0, 3), color[3] / 255], opacity, borderStyle: style.borderTopStyle, borderWidth: parseFloat(style.borderTopWidth), x: Math.max(0, Math.min(innerWidth - 1, Math.floor(rect.left + rect.width / 2))), y: Math.max(0, Math.min(innerHeight - 1, Math.floor(rect.top + rect.height / 2))) }
  }, foregroundProperty)
  if (foregroundProperty === "borderTopColor") check(`${label}: input has a visible border`, sampled.borderWidth > 0 && !["none", "hidden"].includes(sampled.borderStyle))
  const mask = await page.addStyleTag({ content: `${sampled.selector}, ${sampled.selector} * { color: transparent !important; text-shadow: none !important; caret-color: transparent !important; }` })
  try {
    const screenshot = await page.screenshot()
    const image = PNG.sync.read(screenshot)
    const offset = (sampled.y * image.width + sampled.x) * 4
    const background = [...image.data.subarray(offset, offset + 3)]
    const foreground = sampled.foregroundRgba, alpha = foreground[3] * sampled.opacity
    const composed = foreground.slice(0, 3).map((value, index) => value * alpha + background[index] * (1 - alpha))
    const first = luminance(composed), second = luminance(background)
    const ratio = (Math.max(first, second) + .05) / (Math.min(first, second) + .05)
    contrast.push({ label, ratio, minimum, foregroundProperty, foreground: sampled.foreground, foregroundRgba: sampled.foregroundRgba, background, point: [sampled.x, sampled.y], ...(foregroundProperty === "borderTopColor" ? { borderStyle: sampled.borderStyle, borderWidth: sampled.borderWidth } : {}) })
    if (ratio < minimum) await writeFile(`${out}/contrast-failure-mask.png`, screenshot)
    check(`${label}: composite contrast ${ratio.toFixed(2)}:1 ≥ ${minimum}:1`, ratio >= minimum)
  } finally {
    await mask.evaluate(element => element.remove())
  }
}
async function settle() { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(260) }
async function assertShellFits(label) {
  check(`${label}: shell fits the viewport`, await page.locator(".friday-workspace").evaluate(element => { const rect = element.getBoundingClientRect(); return rect.left >= -1 && rect.top >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1 }))
  check(`${label}: no page-wide horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  check(`${label}: native controls retain 36px targets outside the action shelf`, await page.locator(".window-actions button").evaluateAll(elements => elements.length >= 5 && elements.every(element => { const rect = element.getBoundingClientRect(); return rect.width >= 36 && rect.height >= 36 && rect.left >= 0 && rect.right <= innerWidth + 1 && rect.top >= 0 && rect.bottom <= innerHeight + 1 && !element.closest(".action-shelf") })))
}
async function assertMusic(label) {
  const trigger = page.getByRole("button", { name: "Music", exact: true })
  await trigger.click()
  const player = page.getByRole("region", { name: "Music player", exact: true })
  await player.waitFor(); await settle()
  check(`${label}: inline Music remains at most 264×64px`, await player.evaluate(element => { const rect = element.getBoundingClientRect(); return rect.width <= 264.5 && rect.height <= 64.5 }))
  check(`${label}: every transport retains a 24px target`, await player.locator("button").evaluateAll(elements => elements.every(element => { const rect = element.getBoundingClientRect(); return rect.width >= 24 && rect.height >= 24 })))
  check(`${label}: Music is inside the shelf with no popup`, await player.evaluate(element => Boolean(element.closest(".action-shelf-track"))))
  await player.getByRole("button", { name: "Pause music" }).focus()
  check(`${label}: focused Music transport is revealed`, await player.getByRole("button", { name: "Pause music" }).evaluate(element => { const shelf = element.closest(".action-shelf-viewport").getBoundingClientRect(), rect = element.getBoundingClientRect(); return rect.left >= shelf.left - 1 && rect.right <= shelf.right + 1 }))
  await player.getByRole("button", { name: "Pause music" }).click()
  await player.getByRole("button", { name: "Resume music" }).waitFor()
  check(`${label}: playback controls keep the captured session`, await page.evaluate(() => window.frostedShellFixture.controls.at(-1)?.id === "frosted-fixture-player" && window.frostedShellFixture.controls.at(-1)?.action === "pause"))
  await player.getByRole("button", { name: "Resume music" }).click()
  await player.getByRole("button", { name: "Pause music" }).waitFor()
  await capture(`music-${label.replaceAll("/", "-")}`)
  if (label.endsWith("/1440")) {
    const artwork = await player.locator(".music-artwork img").getAttribute("src")
    for (const cover of ["white", "black"]) {
      await page.evaluate(color => { const canvas = document.createElement("canvas"); canvas.width = canvas.height = 96; const context = canvas.getContext("2d"); context.fillStyle = color; context.fillRect(0, 0, 96, 96); window.frostedShellFixture.updateMedia({ artwork: canvas.toDataURL("image/png") }) }, cover)
      await settle()
      await compositedContrast(player.locator("h3"), `${label}/${cover}: Music title`)
      await compositedContrast(player.locator(".music-track-artist"), `${label}/${cover}: Music artist`)
      await compositedContrast(player.getByRole("button", { name: "Pause music" }).locator("svg").first(), `${label}/${cover}: transport icon`, 3)
      await capture(`music-contrast-${label.replaceAll("/", "-")}-${cover}`)
    }
    await page.evaluate(artwork => window.frostedShellFixture.updateMedia({ artwork }), artwork)
    await settle()
  }
  await page.keyboard.press("Escape")
  await player.waitFor({ state: "detached" })
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Music")
  check(`${label}: Escape returns focus to Music`, await player.count() === 0 && await trigger.evaluate(element => document.activeElement === element))
}

try {
  for (const theme of ["bright", "dark"]) {
    page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" })
    page.on("pageerror", error => errors.push(`${theme}: ${error.message}`))
    page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(90000)
    await page.goto(`${origin}/tests/fixtures/frosted-shell.html?theme=${theme}`, { waitUntil: "domcontentloaded" })
    await page.waitForFunction(() => Boolean(window.frostedShellFixture)); await page.locator(".talk-composer").waitFor(); await settle()
    const material = await page.locator(".workspace-header").evaluate(element => { const style = getComputedStyle(element); return { background: style.backgroundColor, blur: style.backdropFilter, radius: style.borderRadius, token: getComputedStyle(document.documentElement).getPropertyValue("--glass-fill"), atmosphere: getComputedStyle(document.querySelector(".workspace-atmosphere")).backgroundImage } })
    check(`${theme}: shared Frosted Shell tokens are applied`, Boolean(material.token.trim()))
    check(`${theme}: header has balanced frosted material`, material.blur.includes("blur") && rgba(material.background)[3] < 1 && material.radius === "24px")
    check(`${theme}: one static atmosphere spans the shell`, material.atmosphere.includes("gradient"))
    check(`${theme}: rail uses the 32px shell geometry`, await page.locator(".instrument-rail").evaluate(element => getComputedStyle(element).borderRadius === "32px"))
    await assertShellFits(`${theme}/1440`)
    await capture(`shell-${theme}-1440`)
    const composer = page.getByRole("textbox", { name: "Message FRIDAY", exact: true })
    await composer.fill("Keep the next step clear and the work close.")
    check(`${theme}: composer remains editable`, await composer.inputValue() === "Keep the next step clear and the work close.")
    check(`${theme}: reduced motion pauses the focused aura`, await page.locator(".talk-composer").getAttribute("data-aura-motion") === "off")
    check(`${theme}: foreground controls are unblurred`, await composer.evaluate(element => getComputedStyle(element).filter === "none"))
    await compositedContrast(composer, `${theme}: composer text`)
    await compositedContrast(page.locator(".workspace-command-trigger span"), `${theme}: command label`)
    await compositedContrast(page.locator(".workspace-name"), `${theme}: plain glass header text`)
    await compositedContrast(page.getByRole("button", { name: "Minimize", exact: true }).locator("svg"), `${theme}: native control icon`, 3)
    await composer.fill("")
    await assertMusic(`${theme}/1440`)

    await page.evaluate(() => window.frostedShellFixture.conversation())
    await page.locator("#message-frosted-answer [data-message-show] p").first().waitFor(); await settle()
    check(`${theme}: conversation retains faithful Markdown/code source text`, (await page.locator("#message-frosted-answer [data-message-show]").textContent()).includes("Heard  →  Plan  →  Doing  →  Result"))
    const codeDisplay = await page.locator("#message-frosted-answer [data-message-show] code").evaluate(element => ({ whiteSpace: getComputedStyle(element).whiteSpace, preservesSourceNewlines: element.textContent.includes("\n") }))
    check(`${theme}: block-code preserves readable line breaks and exact source newlines`, ["pre", "pre-wrap", "break-spaces"].includes(codeDisplay.whiteSpace) && codeDisplay.preservesSourceNewlines)
    if (!["pre", "pre-wrap", "break-spaces"].includes(codeDisplay.whiteSpace)) observations.push({ theme, kind: "inherited-block-code-whitespace", ...codeDisplay, detail: "Existing ChatTab div/code renderer displays block-code whitespace collapsed; source text remains intact. No production code or style changed by verification." })
    await compositedContrast(page.locator("#message-frosted-answer [data-message-show] p"), `${theme}: assistant reading text`)
    await compositedContrast(page.locator("#message-frosted-answer [data-message-show] code"), `${theme}: block-code reading text`)
    await compositedContrast(page.locator(".user-entry"), `${theme}: operator entry`)
    await capture(`conversation-${theme}`)
    for (const extreme of ["white", "black"]) {
      const field = await page.addStyleTag({ content: `.friday-workspace, .workspace-atmosphere { background: ${extreme} !important; background-image: none !important; } .workspace-atmosphere::before, .workspace-atmosphere::after { background: none !important; } .workspace-atmosphere img { visibility: hidden !important; }` })
      await compositedContrast(page.locator("#message-frosted-answer [data-message-show] p"), `${theme}/${extreme}: reading plate`)
      await compositedContrast(page.locator(".workspace-command-trigger span"), `${theme}/${extreme}: header text`)
      await compositedContrast(page.locator(".workspace-name"), `${theme}/${extreme}: plain glass header text`)
      await capture(`contrast-${theme}-${extreme}`)
      await field.evaluate(element => element.remove())
    }

    await page.evaluate(() => window.frostedShellFixture.openEditor())
    const rich = page.locator(".friday-document-content [contenteditable=true]")
    await rich.waitFor(); await settle()
    check(`${theme}: the actual EditorCN writing surface stays selectable`, await rich.getAttribute("contenteditable") === "true")
    await compositedContrast(rich.locator("p").first(), `${theme}: editor reading plate`)
    await rich.click(); await page.keyboard.press("Control+End"); await page.keyboard.press("Enter"); await page.keyboard.type("Verified editing.")
    await page.waitForFunction(() => window.frostedShellFixture.draft()?.includes("Verified editing."))
    check(`${theme}: real editing updates the owned draft`, await page.evaluate(() => window.frostedShellFixture.draft().includes("Verified editing.")))
    await capture(`editor-split-${theme}`)
    for (const [width, height] of [[800, 740], [390, 740]]) {
      await page.setViewportSize({ width, height }); await settle()
      await assertShellFits(`${theme}/editor-${width}`)
      await rich.scrollIntoViewIfNeeded()
      if (width === 800) {
        check(`${theme}/${width}: narrow editor is scrolled for the toolbar stacking check`, await page.locator(".friday-document-scroll").evaluate(element => element.scrollTop > 0))
        check(`${theme}/${width}: scrolled writing content does not intercept the toolbar control`, await page.getByRole("toolbar", { name: "Document formatting", exact: true }).getByRole("button", { name: "Undo", exact: true }).evaluate(element => {
          const rect = element.getBoundingClientRect()
          const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
          return Boolean(hit && element.contains(hit) && hit.closest(".friday-document-toolbar") === element.closest(".friday-document-toolbar"))
        }))
      }
      check(`${theme}/${width}: dense editor remains within its pane`, await rich.evaluate(element => { const rect = element.getBoundingClientRect(); return rect.width >= 180 && rect.left >= 0 && rect.right <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1 }))
      check(`${theme}/${width}: resizing keeps the edited draft exact`, await page.evaluate(() => window.frostedShellFixture.draft().includes("Verified editing.")))
      await capture(`editor-${theme}-${width}`)
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.evaluate(() => window.frostedShellFixture.closeEditor())

    await page.getByRole("navigation", { name: "FRIDAY workspaces" }).getByRole("button", { name: "Settings", exact: true }).click()
    await page.locator(".settings-workspace").waitFor(); await settle()
    const baseUrl = page.getByRole("textbox", { name: "Base URL", exact: true })
    await baseUrl.fill("http://127.0.0.1:8999/v1")
    check(`${theme}: provider edit remains a draft`, await page.evaluate(() => { const state = window.frostedShellFixture.settings(); return state.draft.profiles[0].baseUrl === "http://127.0.0.1:8999/v1" && state.saved.profiles[0].baseUrl !== state.draft.profiles[0].baseUrl }))
    await compositedContrast(baseUrl, `${theme}: provider input`)
    await compositedContrast(baseUrl, `${theme}: provider input boundary`, 3, "borderTopColor")
    await capture(`settings-${theme}`)
    for (const extreme of ["white", "black"]) {
      const field = await page.addStyleTag({ content: `.friday-workspace, .workspace-atmosphere { background: ${extreme} !important; background-image: none !important; } .workspace-atmosphere::before, .workspace-atmosphere::after { background: none !important; } .workspace-atmosphere img { visibility: hidden !important; }` })
      await compositedContrast(baseUrl, `${theme}/${extreme}: provider input boundary`, 3, "borderTopColor")
      await capture(`settings-boundary-${theme}-${extreme}`)
      await field.evaluate(element => element.remove())
    }
    for (const [width, height] of [[800, 740], [390, 740]]) {
      await page.setViewportSize({ width, height }); await settle()
      await assertShellFits(`${theme}/settings-${width}`)
      await baseUrl.scrollIntoViewIfNeeded()
      check(`${theme}/${width}: provider field remains readable and reachable`, await baseUrl.evaluate(element => { const rect = element.getBoundingClientRect(); return rect.width >= 160 && rect.left >= 0 && rect.right <= innerWidth + 1 && rect.top >= 0 && rect.bottom <= innerHeight + 1 }))
      await capture(`settings-${theme}-${width}`)
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByRole("navigation", { name: "Settings categories" }).getByRole("button", { name: "Appearance", exact: true }).click()
    check(`${theme}: theme and motion controls remain available`, await page.getByRole("combobox", { name: "Theme", exact: true }).isVisible() && await page.getByRole("combobox", { name: "Motion preference", exact: true }).isVisible())
    await page.getByRole("navigation", { name: "FRIDAY workspaces" }).getByRole("button", { name: "Work", exact: true }).click()
    await page.locator(".work-command-center").waitFor(); await settle()
    check(`${theme}: real task data and current state remain visible`, await page.getByRole("button", { name: "Review the Frosted Shell interface", exact: false }).count() > 0 && await page.locator('.work-task-queue li[data-state="in-progress"]').count() === 1)
    await compositedContrast(page.locator(".work-task-title strong").first(), `${theme}: task title`)
    await capture(`work-${theme}`)

    await page.evaluate(() => { window.frostedShellFixture.route("chat"); window.frostedShellFixture.conversation(false) })
    for (const [width, height] of [[1000, 800], [800, 740], [390, 740], [1280, 400]]) {
      await page.setViewportSize({ width, height }); await settle()
      await assertShellFits(`${theme}/${width}×${height}`)
      const composerBox = await page.locator(".talk-composer").boundingBox()
      check(`${theme}/${width}×${height}: composer remains reachable`, composerBox && composerBox.x >= 0 && composerBox.y >= 0 && composerBox.x + composerBox.width <= width + 1 && composerBox.y + composerBox.height <= height + 1)
      await capture(`compact-${theme}-${width}-${height}`)
      await assertMusic(`${theme}/${width}×${height}`)
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByRole("button", { name: "Widgets", exact: true }).click()
    const drawer = page.locator(".widget-drawer")
    await drawer.waitFor(); await settle()
    const drawerMusic = drawer.getByRole("article", { name: "Now playing", exact: true })
    check(`${theme}: drawer Music stays at most 296×64px`, await drawerMusic.evaluate(element => { const rect = element.getBoundingClientRect(); return rect.width <= 296.5 && rect.height <= 64.5 }))
    await capture(`widgets-${theme}`)
    await page.keyboard.press("Escape")
    await drawer.waitFor({ state: "detached" })
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Widgets")
    check(`${theme}: widget Escape returns focus`, await drawer.count() === 0 && await page.getByRole("button", { name: "Widgets", exact: true }).evaluate(element => document.activeElement === element))

    await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" }); await settle()
    check(`${theme}: forced-colors uses a solid unblurred header`, await page.locator(".workspace-header").evaluate(element => getComputedStyle(element).backdropFilter === "none"))
    check(`${theme}: forced-colors keeps controls reachable`, await page.getByRole("button", { name: "Minimize", exact: true }).isVisible() && await composer.isVisible())
    await capture(`forced-colors-${theme}`)
    await page.emulateMedia({ forcedColors: "none", reducedMotion: "reduce" }); await settle()
    check(`${theme}: idle and reduced motion have no perpetual animations`, await page.evaluate(() => document.getAnimations().every(animation => animation.effect?.getComputedTiming().iterations !== Infinity)))
    const unmodeledStatuses = await page.evaluate(() => [...new Set(window.frostedShellFixture.unexpected)])
    const knownReadOnlyStatuses = new Set(["get_active_thread", "get_speech_status", "get_piper_status", "get_kokoro_status"])
    if (unmodeledStatuses.length) observations.push({ theme, kind: "unmodeled-read-only-status-queries", commands: unmodeledStatuses, detail: "The compiled fixture does not mock these existing read-only startup/status APIs. Their errors are caught by existing UI controllers; no provider, microphone or user-file action occurs. Native status behavior is outside this visual fixture." })
    check(`${theme}: no unmodeled commands beyond the four known read-only status queries`, unmodeledStatuses.every(command => knownReadOnlyStatuses.has(command)))
    await page.close()
  }
  check("no browser exceptions", errors.length === 0)
  await writeFile(`${out}/report.json`, JSON.stringify({ result: "passed", themes: ["bright", "dark"], checks: checks.length, labels: checks, errors, contrast, screenshots, observations, scope: "Real Console/workspace/editor components with isolated native IPC, provider and media fixture data; known read-only startup/status queries are unmodeled and recorded. No native or hardware claim." }, null, 2))
  console.log(`Frosted Shell: ${checks.length} rendered checks, ${contrast.length} composite contrast probes, ${screenshots.length} screenshots, zero browser exceptions.`)
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: `${out}/failure.png` })
  await writeFile(`${out}/failure.json`, JSON.stringify({ error: error.message, checks, errors, contrast, observations }, null, 2))
  throw error
} finally { await browser.close() }
