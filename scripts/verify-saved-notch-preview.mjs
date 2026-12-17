import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve, join } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { fixtureOrigin, installSavedPreviewGuard } from "./lib/saved-notch-preview-guard.mjs"

if (!process.argv[2] || !process.argv[3] || !process.argv[4]) throw new Error("Usage: node scripts/verify-saved-notch-preview.mjs <playwright-package-base> <browser-executable> <test-origin> [output-parent]")
const origin = fixtureOrigin(process.argv[4])
const outputParent = process.argv[5] ? resolve(process.argv[5]) : resolve("scratch")
await mkdir(outputParent, { recursive: true })
const output = join(outputParent, "saved-notch-preview-" + new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8))
await mkdir(output)
console.log("Owned verifier output: " + output)
const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
let context, guard, page
try {
  context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce", serviceWorkers: "block", acceptDownloads: false })
  // Current Chromium requires this for the owned Vite loopback HMR connection.
  // The fresh context's origin guard still rejects every unlisted request/socket.
  await context.grantPermissions(["local-network-access"], { origin })
  guard = await installSavedPreviewGuard(context, origin)
  page = await context.newPage()
} catch (error) {
  const setupReport = { completed: false, phase: "guard-setup", error: String(error), guard: guard?.snapshot() || null }
  console.log(JSON.stringify({ completed: false, output, phase: setupReport.phase, forbiddenAttemptCount: setupReport.guard?.forbiddenAttemptCount ?? null, forbiddenCounters: setupReport.guard?.forbiddenCounters ?? null }))
  try { await writeFile(join(output, "report.json"), JSON.stringify(setupReport, null, 2)) }
  finally { await browser.close() }
  throw error
}
const visualChecks = []
let completed = false, runError = null, resetCount = 0
page.setDefaultTimeout(15_000)
const preview = () => page.getByRole("button", { name: "Preview saved command island", exact: true })
const cancel = () => page.getByRole("button", { name: "Cancel preview", exact: true })
async function reset(query = "") {
  await guard.assertClean(page, "before reset " + resetCount)
  guard.setPhase("fixture-" + (++resetCount) + query)
  await page.goto(origin + "/tests/fixtures/saved-notch-preview.html" + query, { waitUntil: "domcontentloaded", timeout: 90_000 })
  await page.getByRole("heading", { name: "Providers", exact: true }).waitFor({ timeout: 90_000 })
  await page.getByRole("button", { name: "Appearance", exact: true }).click()
  await preview().waitFor()
  await page.waitForFunction(() => window.savedNotchPreview?.fixtureVersion === "saved-notch-preview-v2")
  assert.deepEqual(await page.evaluate(() => window.savedNotchPreview.bootstrapReceipts),
    new URLSearchParams(query).get("desktop") === "0" ? [] : ["get_active_thread"], "Only the audited module-startup read is mocked before mount")
  await page.evaluate(() => document.fonts.ready)
  await guard.assertClean(page, "fixture ready")
}
async function arm() {
  await preview().click()
  await cancel().waitFor()
  await page.getByText("Preview starts in 3 seconds. Switch to another app.", { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.savedNotchPreview.pendingCount), 1)
}
async function advance(ms) { await page.evaluate(ms => window.savedNotchPreview.advance(ms), ms) }
async function assertQuiet() {
  await guard.assertClean(page, "no request expected")
  assert.equal(await page.evaluate(() => window.savedNotchPreview.reveals.length), 0)
  assert.equal(await page.evaluate(() => window.savedNotchPreview.pendingCount), 0)
  assert.deepEqual(await page.evaluate(() => window.savedNotchPreview.receipts), [])
}
async function assertRequested() {
  await guard.assertClean(page, "request feedback")
  await page.getByText("Preview requested. It only appears over other apps and expires automatically.", { exact: true }).waitFor()
  await preview().waitFor()
  await page.waitForFunction(() => window.savedNotchPreview.receipts.filter(receipt => receipt.command === "plugin:event|emit").length === 1)
  assert.deepEqual(await page.evaluate(() => window.savedNotchPreview.reveals), [{ durationMs: 4_000 }])
  assert.deepEqual(await page.evaluate(() => window.savedNotchPreview.receipts), [{ command: "plugin:event|emit", args: { event: "friday:reveal-notch", payload: { durationMs: 4_000 } } }])
  assert.equal(await page.evaluate(() => window.savedNotchPreview.pendingCount), 0)
  await guard.assertClean(page, "request complete")
}
const action = () => page.getByRole("button", { name: /^(Preview saved command island|Cancel preview)$/ })
async function focused(locator, label) {
  assert.equal(await locator.evaluate(element => element === document.activeElement), true, label)
}
async function captureAppearance(name, state) {
  await action().scrollIntoViewIfNeeded()
  const geometry = await action().evaluate(button => {
    const rect = element => { const value = element.getBoundingClientRect(); return { x: value.x, y: value.y, width: value.width, height: value.height, right: value.right, bottom: value.bottom } }
    const box = rect(button), row = button.closest(".settings-row"), section = row?.parentElement
    const style = getComputedStyle(button), ancestors = []
    let clipped = box.x < -1 || box.y < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1
    for (let parent = button.parentElement; parent; parent = parent.parentElement) {
      const rules = getComputedStyle(parent), bounds = rect(parent)
      const clipsX = /hidden|clip|auto|scroll/.test(rules.overflowX), clipsY = /hidden|clip|auto|scroll/.test(rules.overflowY)
      if (clipsX || clipsY) ancestors.push({ className: parent.className, bounds, overflowX: rules.overflowX, overflowY: rules.overflowY })
      if (clipsX && (box.x < bounds.x - 1 || box.right > bounds.right + 1) || clipsY && (box.y < bounds.y - 1 || box.bottom > bounds.bottom + 1)) clipped = true
    }
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    const help = row?.nextElementSibling, status = section?.querySelector(".settings-notice[role=status]")
    return { viewport: { width: innerWidth, height: innerHeight }, action: box, row: row ? rect(row) : null,
      help: help ? { text: help.textContent, bounds: rect(help) } : null, status: status ? { text: status.textContent, bounds: rect(status) } : null,
      disabled: button.disabled, clipped, covered: !hit || !(button === hit || button.contains(hit)), textOverflow: button.scrollWidth > button.clientWidth + 1 || button.scrollHeight > button.clientHeight + 1,
      settingsHorizontalOverflow: Boolean(section && section.scrollWidth > section.clientWidth + 1), ancestors,
      focus: { active: button === document.activeElement, visible: button.matches(":focus-visible"), outline: style.outline, boxShadow: style.boxShadow },
      style: { fontFamily: style.fontFamily, fontSize: style.fontSize, borderRadius: style.borderRadius, backgroundColor: style.backgroundColor },
    }
  })
  const screenshot = join(output, "appearance-preview-" + name + "-" + state + ".png")
  await page.screenshot({ path: screenshot, fullPage: false })
  visualChecks.push({ name, state, screenshot, geometry })
  assert.equal(geometry.clipped, false, name + " " + state + ": preview action is reachable without clipping")
  if (!geometry.disabled) assert.equal(geometry.covered, false, name + " " + state + ": enabled preview action is not covered")
  assert.equal(geometry.textOverflow, false, name + " " + state + ": preview label fits its actual control")
  assert.equal(geometry.settingsHorizontalOverflow, false, name + " " + state + ": Appearance section does not overflow horizontally")
  await guard.assertClean(page, name + " " + state + " visual")
}
async function visualAndKeyboardChecks() {
  // The latter cases use the current native workspace minimum width or height.
  for (const viewport of [{ name: "desktop", width: 1440, height: 900 }, { name: "narrow", width: 960, height: 820 }, { name: "short-height", width: 1280, height: 640 }]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    await reset()
    await page.evaluate(() => window.savedNotchPreview.dirtyProviderOnly())
    const delay = page.getByLabel("Command island auto-hide delay", { exact: true })
    const discard = page.getByRole("button", { name: "Discard", exact: true }), save = page.getByRole("button", { name: "Save changes", exact: true })
    await delay.focus(); await page.keyboard.press("Tab")
    await focused(preview(), viewport.name + ": Auto-hide delay tabs forward to preview")
    assert.equal(await preview().evaluate(button => button.matches(":focus-visible")), true, "Keyboard focus is visibly eligible")
    await page.keyboard.press("Shift+Tab"); await focused(delay, "Reverse order returns to Auto-hide delay")
    await page.keyboard.press("Tab")
    await captureAppearance(viewport.name, "idle-focus")
    await page.keyboard.press("Space")
    await cancel().waitFor(); await focused(cancel(), "Space arms preview and preserves focus on Cancel")
    assert.equal(await page.evaluate(() => window.savedNotchPreview.pendingCount), 1)
    await captureAppearance(viewport.name, "pending")
    await page.keyboard.press("Tab"); await focused(discard, "Cancel tabs forward to Discard")
    await page.keyboard.press("Tab"); await focused(save, "Discard tabs forward to Save")
    await page.keyboard.press("Shift+Tab"); await focused(discard, "Save reverses to Discard")
    await page.keyboard.press("Shift+Tab"); await focused(cancel(), "Discard reverses to Cancel")
    await page.keyboard.press("Enter")
    await preview().waitFor(); await focused(preview(), "Enter cancels and preserves action focus")
    await page.evaluate(() => { window.savedNotchPreview.advance(3_000); window.savedNotchPreview.replayStale() })
    await assertQuiet()
    await page.keyboard.press("Space"); await cancel().waitFor(); await advance(3_000); await assertRequested()
    await captureAppearance(viewport.name, "requested")
    await reset()
    await page.evaluate(() => { window.savedNotchPreview.dirtyProviderOnly(); window.savedNotchPreview.savedNotch({ revealOnCustomEvent: false }) })
    await page.waitForFunction(() => Array.from(document.querySelectorAll("button")).find(button => button.textContent === "Preview saved command island")?.disabled)
    await delay.focus(); await page.keyboard.press("Tab")
    await focused(discard, "Disabled preview is skipped in keyboard order")
    await captureAppearance(viewport.name, "saved-disabled")
    await assertQuiet()
    console.log("PASS: " + viewport.name + " real styles, visual bounds and keyboard order/Space/Enter/cancel/disabled access")
  }
  await page.setViewportSize({ width: 1280, height: 800 })
}
try {
  await visualAndKeyboardChecks()
  await reset()
  await arm()
  await advance(2_999)
  assert.equal(await page.evaluate(() => window.savedNotchPreview.reveals.length), 0)
  await advance(1)
  await assertRequested()
  await page.evaluate(() => window.savedNotchPreview.replayStale())
  assert.equal(await page.evaluate(() => window.savedNotchPreview.reveals.length), 1)
  const dispatchedReceipts = await page.evaluate(() => window.savedNotchPreview.receipts)
  await page.evaluate(() => { window.savedNotchPreview.owner("home"); window.savedNotchPreview.unmount(); window.savedNotchPreview.replayStale() })
  assert.deepEqual(await page.evaluate(() => window.savedNotchPreview.receipts), dispatchedReceipts)
  console.log("PASS: one request at 3,000 ms; stale replay cannot duplicate it; post-dispatch cleanup emits no hide")

  await reset(); await arm(); await cancel().click(); await arm()
  await page.evaluate(() => window.savedNotchPreview.replayStale())
  assert.equal(await page.evaluate(() => window.savedNotchPreview.pendingCount), 1)
  await advance(2_999)
  assert.equal(await page.evaluate(() => window.savedNotchPreview.reveals.length), 0)
  await advance(1)
  await assertRequested()
  console.log("PASS: an old canceled callback cannot cancel or dispatch a newer pending preview")

  await reset()
  await page.evaluate(() => window.savedNotchPreview.editDraft())
  const snapshot = await page.evaluate(() => window.savedNotchPreview.snapshot())
  await arm()
  await advance(3_000)
  await assertRequested()
  assert.equal(await page.evaluate(() => window.savedNotchPreview.snapshot()), snapshot)
  assert.deepEqual(await page.evaluate(() => [window.savedNotchPreview.saveAttempts, window.savedNotchPreview.discardAttempts]), [0, 0])
  await page.getByText("Uses saved position, spacing, appearance and auto-hide delay. Save changes to preview your draft.", { exact: true }).waitFor()
  console.log("PASS: differing drafts and keys survive; only saved duration is requested; no save/discard/provider/speech/hide IPC")

  for (const query of ["", "?strict=1"]) {
    await reset(query); await arm(); await advance(2_999)
    await cancel().click()
    await page.evaluate(() => { window.savedNotchPreview.advance(1); window.savedNotchPreview.replayStale() })
    await assertQuiet()
    for (let cycle = 0; cycle < 3; cycle++) { await arm(); await cancel().click() }
    await page.evaluate(() => { window.savedNotchPreview.advance(10_000); window.savedNotchPreview.replayStale() })
    await assertQuiet()
    await arm()
    await page.evaluate(() => { window.savedNotchPreview.unmount(); window.savedNotchPreview.advance(3_000); window.savedNotchPreview.replayStale() })
    await assertQuiet()
  }
  console.log("PASS: cancel at 2,999 ms, rapid re-arm/cancel and actual unmount reject stale callbacks, including Strict Mode")

  for (const owner of ["home", "models"]) {
    await reset(); await arm()
    await page.evaluate(owner => { window.savedNotchPreview.owner(owner); window.savedNotchPreview.owner("settings"); window.savedNotchPreview.advance(3_000); window.savedNotchPreview.replayStale() }, owner)
    await assertQuiet()
  }
  await reset()
  await page.evaluate(() => window.savedNotchPreview.owner("models"))
  await arm()
  await page.evaluate(() => { window.savedNotchPreview.owner("settings"); window.savedNotchPreview.advance(3_000); window.savedNotchPreview.replayStale() })
  await assertQuiet()
  await reset(); await arm()
  await page.getByRole("button", { name: "Privacy & spend", exact: true }).click()
  await page.evaluate(() => { window.savedNotchPreview.advance(3_000); window.savedNotchPreview.replayStale() })
  await assertQuiet()
  await reset(); await arm()
  await page.evaluate(() => { window.savedNotchPreview.daily(); window.savedNotchPreview.advance(3_000); window.savedNotchPreview.replayStale() })
  await assertQuiet()
  console.log("PASS: authoritative tabs, away/back transitions, category departure and queued Daily navigation cancel before dispatch")

  for (const flag of ["loaded", "loading", "saving"]) {
    await reset(); await arm()
    await page.evaluate(flag => { window.savedNotchPreview.pulse(flag); window.savedNotchPreview.advance(3_000); window.savedNotchPreview.replayStale() }, flag)
    await assertQuiet()
  }
  await reset()
  await page.evaluate(() => window.savedNotchPreview.invalidDraft())
  await arm()
  await page.getByRole("button", { name: "Save changes", exact: true }).click()
  assert.equal(await page.evaluate(() => window.savedNotchPreview.saveAttempts), 1)
  await page.evaluate(() => { window.savedNotchPreview.advance(3_000); window.savedNotchPreview.replayStale() })
  await assertQuiet()
  await reset()
  await page.evaluate(() => window.savedNotchPreview.editDraft())
  await arm()
  await page.getByRole("button", { name: "Discard", exact: true }).click()
  await page.evaluate(() => { window.savedNotchPreview.advance(3_000); window.savedNotchPreview.replayStale() })
  await assertQuiet()
  console.log("PASS: transient loaded/loading/saving changes, validation-failed Save and explicit Discard cancel pending work")

  for (const change of ["replace", "revision", "enabled", "events"]) {
    await reset(); await arm()
    await page.evaluate(change => {
      if (change === "replace") window.savedNotchPreview.replaceSaved()
      else if (change === "revision") window.savedNotchPreview.savedRevision()
      else window.savedNotchPreview.savedNotch(change === "enabled" ? { enabled: false } : { revealOnCustomEvent: false })
      window.savedNotchPreview.advance(3_000); window.savedNotchPreview.replayStale()
    }, change)
    await assertQuiet()
  }
  for (const field of ["revision", "position", "appearance", "enabled", "events"]) {
    await reset(); await arm()
    await page.evaluate(field => { window.savedNotchPreview.driftWithoutNotification(field); window.savedNotchPreview.advance(3_000); window.savedNotchPreview.replayStale() }, field)
    await assertQuiet()
  }
  console.log("PASS: committed replacements and saved preference/revision drift cancel; deadline independently rechecks saved state")

  for (const state of ["browser", "loaded", "loading", "saving", "enabled", "events"]) {
    await reset(state === "browser" ? "?desktop=0" : "")
    await page.evaluate(state => {
      const button = Array.from(document.querySelectorAll("button")).find(button => button.textContent === "Preview saved command island")
      if (state === "loaded") window.savedNotchPreview.setFlags({ loaded: false })
      else if (state === "loading") window.savedNotchPreview.setFlags({ loading: true })
      else if (state === "saving") window.savedNotchPreview.setFlags({ saving: true })
      else if (state === "enabled") window.savedNotchPreview.savedNotch({ enabled: false })
      else if (state === "events") window.savedNotchPreview.savedNotch({ revealOnCustomEvent: false })
      button?.click()
      window.savedNotchPreview.advance(3_000); window.savedNotchPreview.replayStale()
    }, state)
    await page.waitForFunction(() => Array.from(document.querySelectorAll("button")).find(button => button.textContent === "Preview saved command island")?.disabled)
    assert.equal(await preview().isDisabled(), true)
    await assertQuiet()
    assert.equal(await page.evaluate(() => window.savedNotchPreview.scheduledCount), 0)
  }
  console.log("PASS: browser/loading/saving/unloaded and saved-disabled/event-off states cannot schedule, including pre-render eligibility changes")

  await reset(); await arm()
  await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"))
    Object.defineProperty(document, "hidden", { configurable: true, value: true })
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" })
    document.dispatchEvent(new Event("visibilitychange"))
    window.savedNotchPreview.advance(3_000)
  })
  await assertRequested()
  console.log("PASS: simulated blur/hidden conditions preserve pending work; real Windows minimize/foreground acceptance remains separate")
  await guard.assertClean(page, "all scenarios complete")
  completed = true
} catch (error) {
  runError = String(error?.stack || error)
  await page.screenshot({ path: join(output, "failure.png"), fullPage: false }).catch(() => {})
  throw error
} finally {
  let finalGuardError = null
  await guard.flush(page).catch(error => { finalGuardError = error; runError = (runError || "") + " Guard drain failed: " + String(error); completed = false })
  const guardReport = guard.snapshot()
  if (guardReport.forbiddenAttemptCount > 0) {
    if (!runError) finalGuardError = new Error("Forbidden attempts were retained at final drain: " + guardReport.forbiddenAttemptCount)
    runError = runError || String(finalGuardError)
    completed = false
  }
  const report = { completed, error: runError, output, visualChecks, guard: guardReport,
    evidenceLimits: "Synthetic browser fixture only. Captures require human review; this does not establish Windows visibility, real minimize or native acceptance." }
  // Print before file I/O so blocked-attempt counters remain visible even if report persistence fails.
  console.log(JSON.stringify({ completed, output, forbiddenAttemptCount: report.guard.forbiddenAttemptCount, forbiddenCounters: report.guard.forbiddenCounters,
    visualCaptureCount: visualChecks.length, report: join(output, "report.json") }))
  try { await writeFile(join(output, "report.json"), JSON.stringify(report, null, 2)) }
  finally { await browser.close() }
  if (finalGuardError) throw finalGuardError
}
