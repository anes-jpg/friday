import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const [moduleRoot, executablePath, originValue, outputPath, scenarioList] = process.argv.slice(2)
if (!moduleRoot || !executablePath || !originValue || !outputPath) throw new Error("Usage: node scripts/verify-chat-visual.mjs <playwright-node_modules> <chromium-exe> <owned-loopback-origin> <output-directory> [scenario-id,...]")
const origin = new URL(originValue)
if (origin.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(origin.hostname) || origin.pathname !== "/" || origin.search || origin.hash || origin.username || origin.password) throw new Error("Use an exact owned loopback HTTP origin")
const { chromium } = createRequire(path.resolve(moduleRoot, "fixture-loader.cjs"))("playwright")
const output = path.resolve(outputPath)
await mkdir(output, { recursive: true })

const checks = [], findings = [], geometry = [], motion = [], errors = [], consoleErrors = [], externalRequests = [], downloads = [], dialogs = []
const check = (label, value, details) => {
  checks.push({ label, passed: Boolean(value), ...(details === undefined ? {} : { details }) })
  console.log(`${value ? "PASS" : "FAIL"} ${label}`)
}
const scenarios = [
  { id: "chat-desktop-dark", surface: "chat", theme: "dark", width: 1536, height: 864 },
  { id: "chat-wide-dark", surface: "chat", theme: "dark", width: 1920, height: 1080 },
  { id: "chat-narrow-dark", surface: "chat", theme: "dark", width: 390, height: 844 },
  { id: "chat-dock-light", surface: "chat", theme: "light", width: 620, height: 864, pane: "dock" },
  { id: "chat-wide-dock-light", surface: "chat", theme: "light", width: 1536, height: 864, pane: "dock" },
  { id: "harness-desktop-dark", surface: "harness", theme: "dark", width: 1536, height: 864 },
  { id: "harness-narrow-dark", surface: "harness", theme: "dark", width: 390, height: 844 },
  { id: "harness-dock-light", surface: "harness", theme: "light", width: 620, height: 864, pane: "dock" },
  { id: "chat-reduced-motion", surface: "chat", theme: "dark", width: 1536, height: 864, reduced: true },
  { id: "chat-steps-desktop-dark", surface: "chat", theme: "dark", width: 1536, height: 864, mode: "steps", focused: true },
  { id: "chat-steps-dock-light", surface: "chat", theme: "light", width: 1536, height: 864, pane: "dock", mode: "steps", focused: true },
  { id: "chat-steps-reduced-motion", surface: "chat", theme: "dark", width: 1536, height: 864, reduced: true, mode: "steps", focused: true },
]
const requested = scenarioList ? new Set(scenarioList.split(",").filter(Boolean)) : null
if (requested && [...requested].some(id => !scenarios.some(scenario => scenario.id === id))) throw new Error("The requested visual scenario is not defined")
// Focused additions are opt-in, so the original nine-scenario acceptance stays intact.
const selectedScenarios = requested ? scenarios.filter(scenario => requested.has(scenario.id)) : scenarios.filter(scenario => !scenario.focused)
if (!selectedScenarios.length) throw new Error("At least one visual scenario is required")
let browser, context, page

async function start(scenario) {
  if (context) await context.close()
  context = await browser.newContext({ viewport: { width: scenario.width, height: scenario.height }, reducedMotion: scenario.reduced ? "reduce" : "no-preference", acceptDownloads: false })
  await context.route("**/*", async route => {
    const request = new URL(route.request().url())
    if (["http:", "https:"].includes(request.protocol) && request.origin !== origin.origin) {
      externalRequests.push({ scenario: scenario.id, url: request.href }); await route.abort("blockedbyclient")
    } else await route.continue()
  })
  page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on("pageerror", error => errors.push({ scenario: scenario.id, message: error.message }))
  page.on("console", message => { if (message.type() === "error") consoleErrors.push({ scenario: scenario.id, message: message.text() }) })
  page.on("download", download => { downloads.push({ scenario: scenario.id, filename: download.suggestedFilename() }); void download.cancel() })
  page.on("dialog", dialog => { dialogs.push({ scenario: scenario.id, message: dialog.message() }); void dialog.dismiss() })
  const params = new URLSearchParams({ surface: scenario.surface, theme: scenario.theme, ...(scenario.pane ? { pane: scenario.pane } : {}), ...(scenario.mode ? { mode: scenario.mode } : {}) })
  await page.goto(`${origin.origin}/tests/fixtures/chat-visual.html?${params}`, { waitUntil: "domcontentloaded", timeout: 120000 })
  await page.waitForFunction(() => window.chatVisualFixture?.snapshot().ready)
  await page.locator(scenario.mode === "steps" ? "#message-visual-step-assistant" : scenario.surface === "chat" ? "#message-visual-rich-reply" : ".dsh-transcript-message").first().waitFor({ state: "attached" })
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) })
}

async function capture(id, suffix) { await page.screenshot({ path: path.join(output, `${id}-${suffix}.png`) }) }

async function measure(scenario, stage) {
  const result = await page.evaluate(surface => {
    const frame = document.querySelector(".chat-visual-frame")
    const rect = node => { if (!node) return null; const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height, clientWidth: node.clientWidth, scrollWidth: node.scrollWidth, clientHeight: node.clientHeight, scrollHeight: node.scrollHeight } }
    const frameRect = frame.getBoundingClientRect()
    const actions = [...document.querySelectorAll(".work-answer-actions")].map(node => {
      const buttons = [...node.querySelectorAll("button")]
      return { ...rect(node), buttons: buttons.map(button => ({ label: button.getAttribute("aria-label") || button.textContent.trim(), ...rect(button) })), rows: new Set(buttons.map(button => Math.round(button.getBoundingClientRect().top))).size }
    })
    const overflow = [...document.querySelectorAll(surface === "chat" ? ".talk-column *" : ".dsh-workspace *")].filter(node => {
      if (!(node instanceof HTMLElement) || !node.getClientRects().length) return false
      if (["none", "contents"].includes(getComputedStyle(node).display)) return false
      const r = node.getBoundingClientRect()
      if (r.width < 1 || r.height < 1 || r.bottom < frameRect.top || r.top > frameRect.bottom) return false
      if (node.closest("pre") || node.closest(".composer-aura")) return false
      // The real Markdown table intentionally retains horizontal scrolling.
      // Its offscreen cells are reachable through its own bounded scroller.
      const table = node.closest("table")
      if (table && table.parentElement && ["auto", "scroll"].includes(getComputedStyle(table.parentElement).overflowX) && table.parentElement.scrollWidth > table.parentElement.clientWidth) return false
      return r.left < frameRect.left - 2 || r.right > frameRect.right + 2
    }).slice(0, 25).map(node => ({ tag: node.tagName, className: String(node.className), text: node.textContent.trim().slice(0, 90), ...rect(node) }))
    const blocks = [...document.querySelectorAll("pre,table,.assistant-entry .font-mono.overflow-x-auto:has(>code)")].map(node => ({ tag: node.tagName, overflowX: getComputedStyle(node).overflowX, whiteSpace: getComputedStyle(node).whiteSpace, ...rect(node) }))
    const composer = document.querySelector(surface === "chat" ? ".talk-composer" : ".dsh-prompt-form")
    const composerControls = composer ? [...composer.querySelectorAll("textarea,button,fieldset,footer,.talk-composer-footer,.composer-caption")].filter(node => node.getBoundingClientRect().width > 2).map(node => ({ label: node.getAttribute("aria-label") || node.tagName, ...rect(node) })) : []
    const toolbar = document.querySelector(".talk-toolbar")
    const toolbarControls = toolbar ? [...toolbar.querySelectorAll("button,input,select")].filter(node => node.getClientRects().length && node.getBoundingClientRect().width > 2).map(node => ({ label: node.getAttribute("aria-label") || node.tagName, ...rect(node) })) : []
    return { viewport: { width: innerWidth, height: innerHeight, pageWidth: document.documentElement.scrollWidth }, frame: rect(frame), content: rect(document.querySelector(".chat-visual-content")), composer: rect(composer), composerControls, textarea: rect(document.querySelector(surface === "chat" ? 'textarea[aria-label="Message FRIDAY"]' : "#dsh-prompt")), toolbar: rect(toolbar), toolbarControls, messages: document.querySelectorAll(surface === "chat" ? "article[id^=message-]" : ".dsh-transcript-message").length, cards: document.querySelectorAll(".chat-artifact-card").length, actions, overflow, blocks }
  }, scenario.surface)
  geometry.push({ scenario: scenario.id, stage, ...result })
  check(`${scenario.id}/${stage}: document fits horizontally`, result.viewport.pageWidth <= result.viewport.width + 1, result.viewport)
  if (scenario.pane === "dock") check(`${scenario.id}/${stage}: frame is the real 288px dock width`, Math.abs(result.frame.width - 288) <= 1, result.frame)
  // Approved aura/pseudo-element insets add10px to form.scrollWidth. Check the
  // form's real bounds and reachable controls instead of decorative overflow.
  if (result.composer) check(`${scenario.id}/${stage}: composer and its controls stay inside the pane`, result.composer.left >= result.frame.left - 1 && result.composer.right <= result.frame.right + 1 && result.composerControls.every(control => control.left >= result.composer.left - 1 && control.right <= result.composer.right + 1), { composer: result.composer, controls: result.composerControls })
  if (result.toolbar) check(`${scenario.id}/${stage}: toolbar keeps every control within its pane`, result.toolbar.scrollWidth <= result.toolbar.clientWidth + 1 && result.toolbarControls.every(control => control.left >= result.frame.left - 1 && control.right <= result.frame.right + 1), { toolbar: result.toolbar, controls: result.toolbarControls })
  if (result.overflow.length) findings.push({ scenario: scenario.id, stage, kind: "visible-horizontal-overflow", elements: result.overflow })
  return result
}

async function animationSnapshot(scenario, state) {
  const animations = await page.evaluate(() => document.getAnimations().filter(animation => animation.playState === "running").map(animation => {
    const effect = animation.effect, timing = effect?.getTiming(), target = effect?.target
    return { name: animation.animationName || animation.constructor.name, target: target instanceof Element ? `${target.tagName.toLowerCase()}.${String(target.className).replace(/\s+/g, ".")}` : null, iterations: timing?.iterations === Infinity ? "infinite" : timing?.iterations, duration: timing?.duration, properties: effect && "getKeyframes" in effect ? [...new Set(effect.getKeyframes().flatMap(frame => Object.keys(frame).filter(key => !["offset", "computedOffset", "easing", "composite"].includes(key))))] : [] }
  }))
  motion.push({ scenario: scenario.id, state, animations })
  return animations
}

async function chat(scenario) {
  const textarea = page.getByRole("textbox", { name: "Message FRIDAY", exact: true })
  const rich = page.locator("#message-visual-rich-reply")
  check(`${scenario.id}: actual ChatTab mounts four saved messages and two artifacts`, await page.locator("article[id^=message-]").count() === 4 && await page.locator(".chat-artifact-card").count() === 2)
  check(`${scenario.id}: real Markdown renders code and a three-row table`, await rich.locator(".font-mono.overflow-x-auto > code").count() >= 1 && await rich.locator("table tbody tr").count() === 3)
  const codeScroll = await rich.locator(".font-mono.overflow-x-auto:has(>code)").first().evaluate(node => {
    const original = node.scrollLeft, overflowX = getComputedStyle(node).overflowX
    node.scrollLeft = node.scrollWidth
    const reached = node.scrollLeft
    node.scrollLeft = original
    return { width: node.clientWidth, scrollWidth: node.scrollWidth, overflowX, reached }
  })
  check(`${scenario.id}: long code stays readable through its own horizontal scrolling`, codeScroll.scrollWidth <= codeScroll.width + 1 || (["auto", "scroll"].includes(codeScroll.overflowX) && codeScroll.reached > 0), codeScroll)
  const tableScroll = await rich.locator("table").evaluate(table => {
    const node = table.parentElement, original = node.scrollLeft
    node.scrollLeft = node.scrollWidth
    const reached = node.scrollLeft
    node.scrollLeft = original
    return { width: node.clientWidth, scrollWidth: node.scrollWidth, overflowX: getComputedStyle(node).overflowX, reached }
  })
  check(`${scenario.id}: table columns remain reachable in their own bounded scroller`, tableScroll.scrollWidth <= tableScroll.width + 1 || (["auto", "scroll"].includes(tableScroll.overflowX) && tableScroll.reached > 0), tableScroll)
  const longText = await page.evaluate(async () => {
    const frame = document.querySelector(".chat-visual-frame").getBoundingClientRect()
    const nodes = [document.querySelector("#message-visual-user-one .user-entry"), document.querySelector("#message-visual-rich-reply .assistant-entry > div.flex.items-start > div.flex-1")]
    if (nodes.some(node => !node)) return { targetsFound: false, results: [] }
    const originals = nodes.map(node => node.textContent)
    try {
      nodes.forEach(node => { node.textContent = "UnbrokenLaunchReference".repeat(32) })
      await new Promise(resolve => requestAnimationFrame(resolve))
      return { targetsFound: true, results: nodes.map((node, index) => { const rect = node.getBoundingClientRect(), styles = getComputedStyle(node); return { channel: index === 0 ? "user-plain-text" : "assistant-spoken-text", width: node.clientWidth, scrollWidth: node.scrollWidth, left: rect.left, right: rect.right, frameLeft: frame.left, frameRight: frame.right, overflowWrap: styles.overflowWrap, wordBreak: styles.wordBreak } }) }
    } finally { nodes.forEach((node, index) => { node.textContent = originals[index] }) }
  })
  geometry.push({ scenario: scenario.id, stage: "temporary-long-plain-text", ...longText })
  check(`${scenario.id}: unbroken user and spoken text wrap inside the real pane`, longText.targetsFound && longText.results.every(result => result.scrollWidth <= result.width + 1 && result.left >= result.frameLeft - 1 && result.right <= result.frameRight + 1), longText)
  await page.locator(".chat-visual-caption").click()
  await page.waitForTimeout(260)
  const idleAnimations = await animationSnapshot(scenario, "idle-unfocused")
  check(`${scenario.id}: idle has no continuous animation`, !idleAnimations.some(animation => animation.iterations === "infinite"), idleAnimations)
  await page.locator(".talk-scroll").evaluate(node => { node.scrollTop = 0; node.dispatchEvent(new Event("scroll")) })
  await measure(scenario, "rich-reply")
  await capture(scenario.id, "rich-reply")

  const save = rich.getByRole("button", { name: "Save answer", exact: true })
  await save.focus(); await save.press("Enter")
  const menu = page.getByRole("menu")
  await menu.waitFor()
  check(`${scenario.id}: keyboard Save menu retains all three choices`, await menu.getByRole("menuitem").count() === 3 && (await menu.textContent()).includes("Save as note") && (await menu.textContent()).includes("Create task") && (await menu.textContent()).includes("Remember preference"))
  await menu.press("Escape"); await menu.waitFor({ state: "hidden" })
  check(`${scenario.id}: Save menu returns keyboard focus to its opener`, await save.evaluate(node => document.activeElement === node))
  for (const dismissal of ["Escape", "Cancel"]) {
    await save.press("Enter"); await menu.waitFor()
    const note = menu.getByRole("menuitem", { name: "Save as note", exact: true })
    await note.focus(); await note.press("Enter")
    const review = page.getByRole("dialog", { name: "Save answer as note", exact: true })
    await review.waitFor()
    const reviewBounds = await review.evaluate(node => { const rect = node.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: innerWidth, height: innerHeight, clientWidth: node.clientWidth, scrollWidth: node.scrollWidth } })
    geometry.push({ scenario: scenario.id, stage: `note-review-${dismissal.toLowerCase()}`, ...reviewBounds })
    check(`${scenario.id}: ${dismissal} note review fits the viewport`, reviewBounds.left >= -1 && reviewBounds.top >= -1 && reviewBounds.right <= reviewBounds.width + 1 && reviewBounds.bottom <= reviewBounds.height + 1 && reviewBounds.scrollWidth <= reviewBounds.clientWidth + 1, reviewBounds)
    check(`${scenario.id}: note review opens from the keyboard without saving`, await review.getByRole("textbox", { name: "Content", exact: true }).inputValue() !== "")
    if (dismissal === "Escape") await capture(scenario.id, "note-review")
    if (dismissal === "Escape") await review.press("Escape")
    else await review.getByRole("button", { name: "Cancel", exact: true }).click()
    await review.waitFor({ state: "hidden" })
    check(`${scenario.id}: ${dismissal} returns note review focus to Save answer`, await save.evaluate(node => document.activeElement === node))
  }
  const row = await rich.locator(".work-answer-actions").evaluate(node => { const buttons = [...node.querySelectorAll("button")]; return { count: buttons.length, tops: buttons.map(button => Math.round(button.getBoundingClientRect().top)), text: node.textContent.trim(), width: node.clientWidth, scrollWidth: node.scrollWidth } })
  check(`${scenario.id}: reply controls form one compact row`, new Set(row.tops).size === 1 && row.scrollWidth <= row.width + 1 && row.count === 4, row)

  await textarea.fill("Draft kept locally."); await textarea.press("End"); await textarea.press("Shift+Enter")
  check(`${scenario.id}: Shift+Enter adds a line without sending`, await textarea.inputValue() === "Draft kept locally.\n" && (await page.evaluate(() => window.chatVisualFixture.snapshot())).messageCount === 4)
  await textarea.fill("/")
  const picker = page.getByRole("listbox", { name: "Slash commands", exact: true })
  await picker.waitFor()
  const activeBefore = await textarea.getAttribute("aria-activedescendant")
  await textarea.press("ArrowDown")
  check(`${scenario.id}: slash commands respond to keyboard selection`, await picker.getByRole("option").count() > 5 && await textarea.getAttribute("aria-activedescendant") !== activeBefore)
  const pickerBounds = await page.locator(".slash-picker").evaluate(node => {
    const rect = node.getBoundingClientRect(), frame = document.querySelector(".chat-visual-frame").getBoundingClientRect()
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: node.clientWidth, scrollWidth: node.scrollWidth, frameLeft: frame.left, frameRight: frame.right, frameTop: frame.top, frameBottom: frame.bottom }
  })
  geometry.push({ scenario: scenario.id, stage: "slash-picker", ...pickerBounds })
  check(`${scenario.id}: slash picker stays visible within the actual pane`, pickerBounds.left >= pickerBounds.frameLeft - 1 && pickerBounds.right <= pickerBounds.frameRight + 1 && pickerBounds.top >= pickerBounds.frameTop - 1 && pickerBounds.bottom <= pickerBounds.frameBottom + 1 && pickerBounds.scrollWidth <= pickerBounds.width + 1, pickerBounds)
  await capture(scenario.id, "commands")
  await textarea.press("Escape"); await picker.waitFor({ state: "hidden" })
  check(`${scenario.id}: Escape dismisses commands and retains the draft focus`, await textarea.inputValue() === "/" && await textarea.evaluate(node => document.activeElement === node))
  await textarea.fill("A local draft. Do not send.")
  await page.waitForTimeout(260)
  const focusedAnimations = await animationSnapshot(scenario, "focused-draft")
  const aura = await page.locator(".assistant-composer").getAttribute("data-aura-motion")
  check(`${scenario.id}: focus respects the motion preference`, scenario.reduced ? aura === "off" && !focusedAnimations.some(animation => animation.iterations === "infinite") : aura === "on", { aura, focusedAnimations })
  await measure(scenario, "composer-focus")
  await capture(scenario.id, "composer-focus")
  await page.locator(".chat-visual-caption").click()
  await page.locator(".talk-scroll").evaluate(node => { node.scrollTop = 0; node.dispatchEvent(new Event("scroll")) })
  const before = await page.locator(".talk-scroll").evaluate(node => ({ top: node.scrollTop, height: node.clientHeight, total: node.scrollHeight }))
  await page.evaluate(() => window.chatVisualFixture.append())
  await page.locator("#message-visual-latest-reply").waitFor({ state: "attached" })
  await page.waitForTimeout(260)
  const after = await page.locator(".talk-scroll").evaluate(node => node.scrollTop)
  if (before.total - before.height > 80) check(`${scenario.id}: a new reply preserves the earlier reading position`, Math.abs(after - before.top) <= 2, { before, after })
  else findings.push({ scenario: scenario.id, kind: "reading-retention-not-exercised", before })
  await page.evaluate(() => window.chatVisualFixture.working(true))
  await page.getByRole("button", { name: "Stop response", exact: true }).waitFor()
  await capture(scenario.id, "working")
  await page.evaluate(() => window.chatVisualFixture.working(false))
}

async function harness(scenario) {
  const transcript = page.locator(".dsh-transcript")
  check(`${scenario.id}: complete real HarnessPanel mounts its offline saved transcript`, await page.locator('[data-testid="dsh-harness-panel"]').count() === 1 && await page.locator(".dsh-transcript-message").count() === 4 && (await page.locator(".dsh-notice").first().textContent()).includes("read-only"))
  check(`${scenario.id}: Harness retains actual Markdown and two conversation artifacts`, await transcript.locator("pre code").count() >= 1 && await transcript.locator("table tbody tr").count() === 3 && await transcript.locator(".chat-artifact-card").count() === 2)
  check(`${scenario.id}: offline native send stays disabled`, await page.getByRole("button", { name: "Send prompt", exact: true }).isDisabled())
  await measure(scenario, "whole-panel-top")
  await capture(scenario.id, "whole-panel-top")
  await transcript.scrollIntoViewIfNeeded()
  await page.locator(".dsh-transcript-messages").evaluate(node => { node.scrollTop = 0; node.dispatchEvent(new Event("scroll")) })
  const rows = await transcript.locator(".work-answer-actions").evaluateAll(nodes => nodes.map(node => { const buttons = [...node.querySelectorAll("button")]; return { count: buttons.length, rows: new Set(buttons.map(button => Math.round(button.getBoundingClientRect().top))).size, width: node.clientWidth, scrollWidth: node.scrollWidth } }))
  check(`${scenario.id}: Harness reply actions share the existing toolbar`, rows.length === 2 && rows.every(row => row.count === 3 && row.scrollWidth <= row.width + 1), rows)
  if (rows.some(row => row.rows > 1)) findings.push({ scenario: scenario.id, kind: "harness-actions-wrap", rows })
  await measure(scenario, "transcript")
  await capture(scenario.id, "transcript")
  const prompt = page.locator("#dsh-prompt")
  await prompt.fill("Review this saved outline. Keep the offline draft.")
  await prompt.scrollIntoViewIfNeeded()
  check(`${scenario.id}: offline Harness accepts an unsent local draft`, await prompt.inputValue() === "Review this saved outline. Keep the offline draft." && await page.getByRole("button", { name: "Send prompt", exact: true }).isDisabled())
  await measure(scenario, "prompt")
  await capture(scenario.id, "prompt")
  await page.locator(".chat-visual-caption").click()
  await page.waitForTimeout(260)
  const idleAnimations = await animationSnapshot(scenario, "offline-idle")
  check(`${scenario.id}: offline idle has no continuous animation`, !idleAnimations.some(animation => animation.iterations === "infinite"), idleAnimations)
}

async function workSteps(scenario) {
  const message = page.locator("#message-visual-step-assistant")
  const panel = message.locator(".chat-work-steps").first()
  const toggle = panel.locator(".chat-work-steps-toggle")
  const rows = panel.locator(".chat-work-step")
  const statuses = () => rows.evaluateAll(nodes => nodes.map(node => node.getAttribute("data-status")))
  const expanded = async () => { if (await toggle.getAttribute("aria-expanded") !== "true") { await toggle.focus(); await toggle.press("Enter") } }
  const geometryForSteps = async stage => {
    await toggle.scrollIntoViewIfNeeded()
    const bounds = await panel.evaluate(node => {
      const frame = document.querySelector(".chat-visual-frame").getBoundingClientRect(), panel = node.getBoundingClientRect()
      return { frameLeft:frame.left, frameRight:frame.right, left:panel.left, right:panel.right, width:node.clientWidth, scrollWidth:node.scrollWidth, labels:[...node.querySelectorAll(".chat-work-step-label")].map(label => { const rect = label.getBoundingClientRect(); return { text:label.textContent, left:rect.left, right:rect.right, width:label.clientWidth, scrollWidth:label.scrollWidth, overflowWrap:getComputedStyle(label).overflowWrap } }) }
    })
    geometry.push({ scenario:scenario.id, stage:`steps-${stage}`, ...bounds })
    check(`${scenario.id}/${stage}: all step labels wrap inside the actual pane`, bounds.left >= bounds.frameLeft - 1 && bounds.right <= bounds.frameRight + 1 && bounds.scrollWidth <= bounds.width + 1 && bounds.labels.every(label => label.left >= bounds.left - 1 && label.right <= bounds.right + 1 && label.scrollWidth <= label.width + 1), bounds)
    const measured = await measure(scenario, `steps-${stage}`)
    check(`${scenario.id}/${stage}: recorded work introduces no visible horizontal overflow`, measured.overflow.length === 0, measured.overflow)
    await capture(scenario.id, stage)
  }
  const noLoop = async state => {
    await page.locator(".chat-visual-caption").click()
    await page.waitForTimeout(260)
    const animations = await animationSnapshot(scenario, `steps-${state}`)
    check(`${scenario.id}/${state}: recorded work has no continuous animation`, !animations.some(animation => animation.iterations === "infinite"), animations)
  }

  await panel.waitFor()
  await expanded()
  check(`${scenario.id}: focused inputs render through the real ChatTab`, await page.locator("article[id^=message-]").count() === 2 && (await page.evaluate(() => window.chatVisualFixture.snapshot())).workStepState === "review" && await message.locator(".chat-work-steps").count() === 1)
  check(`${scenario.id}: pending review is distinct from execution and completion`, await panel.getAttribute("data-state") === "review" && JSON.stringify(await statuses()) === JSON.stringify(["waiting", "waiting", "review", "waiting"]) && (await panel.locator(".chat-work-steps-summary").textContent()).includes("0 of 4 complete") && await panel.locator('.chat-work-step[aria-current="step"]').count() === 0, await statuses())
  check(`${scenario.id}: the Red review still requires explicit confirmation`, await message.getByRole("textbox", { name:"Type confirm to authorize", exact:true }).isVisible() && await message.getByRole("button", { name:"Confirm action", exact:true }).isDisabled())
  await toggle.focus(); await toggle.press("Enter")
  check(`${scenario.id}: keyboard collapse hides the sequence and retains focus`, await toggle.getAttribute("aria-expanded") === "false" && !await panel.locator(".chat-work-steps-list").isVisible() && await toggle.evaluate(node => document.activeElement === node))
  await toggle.press(" ")
  check(`${scenario.id}: keyboard expansion restores the same ordered steps`, await toggle.getAttribute("aria-expanded") === "true" && await panel.locator(".chat-work-steps-list").isVisible() && await rows.count() === 4 && await toggle.evaluate(node => document.activeElement === node))
  const disclosure = await toggle.evaluate(node => ({ controls:node.getAttribute("aria-controls"), matches:Boolean(node.getAttribute("aria-controls") && document.getElementById(node.getAttribute("aria-controls"))) }))
  check(`${scenario.id}: work disclosure points to its real sequence container`, disclosure.matches, disclosure)
  await geometryForSteps("review")
  const technicalSummary = message.locator("summary").filter({ hasText:"Technical action details" })
  await technicalSummary.focus(); await technicalSummary.press("Enter")
  check(`${scenario.id}: technical action details remain keyboard reachable`, await technicalSummary.evaluate(node => node.parentElement.open) && await technicalSummary.evaluate(node => document.activeElement === node) && (await message.locator("details[open] pre").textContent()).includes("workspace.save_note"))
  await technicalSummary.press(" ")
  check(`${scenario.id}: technical review can close without approving the action`, !await technicalSummary.evaluate(node => node.parentElement.open) && (await page.evaluate(() => window.chatVisualFixture.snapshot())).workStepState === "review")
  await noLoop("awaiting-review")

  await page.evaluate(() => window.chatVisualFixture.steps("executing"))
  await page.waitForFunction(() => document.querySelector("#message-visual-step-assistant .chat-work-steps")?.getAttribute("data-state") === "active")
  await expanded()
  check(`${scenario.id}: advancing the current index never completes an unfinished earlier row`, JSON.stringify(await statuses()) === JSON.stringify(["done", "waiting", "active", "waiting"]) && (await rows.nth(1).locator(".chat-work-step-status").textContent()) === "Waiting", await statuses())
  check(`${scenario.id}: execution counts only explicit completion and identifies the active step`, (await panel.locator(".chat-work-steps-summary").textContent()).includes("1 of 4 complete") && await panel.locator('.chat-work-step[aria-current="step"]').count() === 1 && await rows.nth(2).getAttribute("aria-current") === "step")
  await geometryForSteps("executing")
  await noLoop("recorded-execution")

  await page.evaluate(() => window.chatVisualFixture.steps("tools"))
  await page.waitForFunction(() => document.querySelectorAll("#message-visual-step-assistant .chat-work-step").length === 7)
  await expanded()
  check(`${scenario.id}: all recorded tool outcomes keep distinct truthful states`, JSON.stringify(await statuses()) === JSON.stringify(["waiting", "active", "done", "failed", "refused", "cancelled", "interrupted"]), await statuses())
  const toolSummary = await panel.locator(".chat-work-steps-summary").textContent()
  check(`${scenario.id}: failed and stopped work is never counted as complete`, toolSummary.includes("1 of 7 complete") && toolSummary.includes("3 need attention") && await panel.locator('.chat-work-step[data-status="done"]').count() === 1, toolSummary)
  await geometryForSteps("tools")

  const history = message.locator(".chat-tool-timeline")
  const historyToggle = history.locator(".chat-tools-toggle")
  await historyToggle.focus(); await historyToggle.press("Enter")
  const all = history.getByRole("button", { name:"All 7", exact:true })
  const attention = history.getByRole("button", { name:"Needs attention 3", exact:true })
  const search = history.getByRole("searchbox", { name:"Search recorded tools", exact:true })
  await all.waitFor()
  await page.keyboard.press("Tab")
  check(`${scenario.id}: technical All filter is in the keyboard order`, await all.evaluate(node => document.activeElement === node))
  await page.keyboard.press("Tab")
  check(`${scenario.id}: technical attention filter is in the keyboard order`, await attention.evaluate(node => document.activeElement === node))
  await attention.press("Enter")
  check(`${scenario.id}: keyboard filtering retains failed refused and interrupted records`, await attention.getAttribute("aria-pressed") === "true" && JSON.stringify(await history.locator(".chat-tool-card").evaluateAll(nodes => nodes.map(node => node.getAttribute("data-tool-status")))) === JSON.stringify(["failed", "refused", "interrupted"]))
  await page.keyboard.press("Tab")
  check(`${scenario.id}: recorded-result search is keyboard reachable`, await search.evaluate(node => document.activeElement === node))
  await search.fill("destination")
  check(`${scenario.id}: recorded-result search finds the actual failure text`, await history.locator(".chat-tool-card").count() === 1 && await history.locator('.chat-tool-card[data-tool-status="failed"]').count() === 1)
  await page.keyboard.press("Tab")
  const failedToggle = history.locator('.chat-tool-card[data-tool-status="failed"] .chat-tool-toggle')
  check(`${scenario.id}: the filtered technical record is reachable by Tab`, await failedToggle.evaluate(node => document.activeElement === node))
  await failedToggle.press("Enter")
  check(`${scenario.id}: keyboard detail disclosure exposes recorded arguments and result`, await failedToggle.getAttribute("aria-expanded") === "true" && (await history.locator(".chat-tool-payload").textContent()).includes("No file was written."))
  await page.keyboard.press("Tab")
  const clear = history.getByRole("button", { name:"Show all tools", exact:true })
  check(`${scenario.id}: clearing technical filters is keyboard reachable`, await clear.evaluate(node => document.activeElement === node))
  await clear.press("Enter")
  check(`${scenario.id}: clearing restores all seven recorded tools`, await history.locator(".chat-tool-card").count() === 7 && await search.inputValue() === "" && await all.getAttribute("aria-pressed") === "true")
  check(`${scenario.id}: clearing technical filters returns focus to the exact search input`, await search.evaluate(node => document.activeElement === node))
  const technicalBounds = await measure(scenario, "steps-technical-expanded")
  check(`${scenario.id}: technical filters and records stay inside the pane`, technicalBounds.overflow.length === 0, technicalBounds.overflow)
  await capture(scenario.id, "technical-expanded")
  await historyToggle.focus(); await historyToggle.press(" ")
  check(`${scenario.id}: technical history closes without losing its keyboard opener`, await historyToggle.getAttribute("aria-expanded") === "false" && await historyToggle.evaluate(node => document.activeElement === node))
  await noLoop("recorded-tools")
}

try {
  browser = await chromium.launch({ executablePath, headless: true })
  for (const scenario of selectedScenarios) {
    try {
      await start(scenario)
      const initial = await page.evaluate(() => window.chatVisualFixture.snapshot())
      check(`${scenario.id}: native bridge stays unavailable`, initial.nativeUnavailable, initial)
      await (scenario.mode === "steps" ? workSteps(scenario) : scenario.surface === "chat" ? chat(scenario) : harness(scenario))
      check(`${scenario.id}: no native bridge was installed during interaction`, (await page.evaluate(() => window.chatVisualFixture.snapshot())).nativeUnavailable)
    } catch (error) {
      checks.push({ label: `${scenario.id}: scenario completed`, passed: false, details: error.stack || String(error) })
      console.log(`FAIL ${scenario.id}: ${error.message}`)
      if (page && !page.isClosed()) await capture(scenario.id, "failure").catch(() => {})
    }
  }
  check("No browser exceptions", errors.length === 0, errors)
  check("No browser console errors", consoleErrors.length === 0, consoleErrors)
  check("No off-origin requests", externalRequests.length === 0, externalRequests)
  check("No downloads or confirmation dialogs", downloads.length === 0 && dialogs.length === 0, { downloads, dialogs })
} finally {
  if (context) await context.close()
  if (browser) await browser.close()
  await writeFile(path.join(output, "report.json"), JSON.stringify({ scope: "Synthetic saved inputs rendering actual production ChatTab and complete offline HarnessPanel. No AI/native/runtime/service acceptance. Animation observations do not certify native 60fps.", scenarios: selectedScenarios.map(scenario => scenario.id), checks, findings, geometry, motion, errors, consoleErrors, externalRequests, downloads, dialogs }, null, 2))
}
const failed = checks.filter(check => !check.passed)
console.log(JSON.stringify({ checks: checks.length, passed: checks.length - failed.length, failed: failed.length, findings: findings.length, errors, consoleErrors, externalRequests, output }))
if (failed.length) process.exitCode = 1
