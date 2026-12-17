import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { build, preview } from "vite"

const [moduleRoot, executablePath] = process.argv.slice(2)
if (!moduleRoot || !executablePath) throw new Error("Usage: node scripts/verify-harness-voice.mjs <existing-playwright-node_modules> <chromium-exe> [--reuse-compiled]")
const { chromium } = createRequire(resolve(moduleRoot, "harness-voice-loader.cjs"))("playwright")
const output = "scratch/harness-voice-2026-12-01"
const origin = "http://127.0.0.1:1461"
const url = `${origin}/tests/fixtures/harness-voice.html`
await mkdir(output, { recursive: true })
if (!process.argv.includes("--reuse-compiled")) await build({ build: { outDir: `${output}/compiled`, rollupOptions: { input: "tests/fixtures/harness-voice.html" } } })
const server = await preview({ build: { outDir: `${output}/compiled` }, preview: { host: "127.0.0.1", port: 1461, strictPort: true, open: false } })
const browser = await chromium.launch({ executablePath, headless: true })
const context = await browser.newContext({ reducedMotion: "no-preference" })
const page = await context.newPage()
const mirror = await context.newPage()
await page.setViewportSize({ width: 1440, height: 1100 })
await mirror.setViewportSize({ width: 184, height: 22 })
const checks = [], errors = [], externalRequests = []
const resumeResults = process.argv.includes("--resume-results")
if (resumeResults) {
  const earlier = JSON.parse(await readFile(`${output}/failure.json`, "utf8"))
  assert.equal(earlier.checks.length, 5, "Resume only the saved five completed review/navigation groups")
  assert.deepEqual(earlier.errors, [])
  assert.deepEqual(earlier.externalRequests, [])
  checks.push(...earlier.checks)
}
for (const [name, target] of [["main", page], ["notch", mirror]]) {
  target.setDefaultTimeout(15000)
  target.on("pageerror", error => errors.push({ surface: name, message: error.message }))
  target.on("request", request => {
    const address = new URL(request.url())
    if (["http:", "https:"].includes(address.protocol) && address.origin !== origin) externalRequests.push({ surface: name, url: request.url() })
  })
}
const snapshot = target => target.evaluate(() => window.harnessVoiceFixture.snapshot())
const contract = () => page.getByRole("region", { name: "Production Harness voice contract", exact: true })
const nativeContract = () => mirror.getByRole("region", { name: "Live instruction", exact: true })
const fresh = async () => {
  await page.goto(url, { waitUntil: "networkidle" })
  await page.waitForFunction(() => Boolean(window.harnessVoiceFixture))
  // Idle SpeechReadiness intentionally renders nothing until capture starts.
  await contract().waitFor({ state: "attached" })
}
const start = async text => {
  await page.getByRole("button", { name: "Start synthetic recording", exact: true }).click()
  await page.waitForFunction(() => window.harnessVoiceFixture.snapshot().recording?.phase === "ready")
  await page.getByRole("textbox", { name: "Synthetic final transcript", exact: true }).fill(text)
  await page.getByRole("button", { name: "Release synthetic recording", exact: true }).click()
  await page.getByRole("button", { name: "Deliver synthetic words", exact: true }).click()
}
const apiDispatch = text => page.evaluate(async text => {
  await window.harnessVoiceFixture.beginRecording()
  window.harnessVoiceFixture.partial(text)
  await window.harnessVoiceFixture.finishRecording()
  void window.harnessVoiceFixture.dispatch(text)
}, text)
const awaitRunning = sessionId => page.waitForFunction(sessionId => {
  const state = window.harnessVoiceFixture.snapshot()
  return state.voiceTurn?.destination.sessionId === sessionId && state.voiceTurn.turn?.status === "running" && state.utterance.doing !== null
}, sessionId)
const review = async () => {
  await page.getByRole("button", { name: "Publish synthetic Red review", exact: true }).click()
  await contract().getByRole("region", { name: "Review fs.write action", exact: true }).waitFor()
  await page.waitForFunction(() => window.harnessVoiceFixture.snapshot().utterance.awaiting?.voiceApprovalAvailable === true)
}
const callsFor = async (target, command) => (await snapshot(target)).calls.filter(call => call.command === command)
const clean = async target => assert.deepEqual((await snapshot(target)).unexpected, [], "All IPC must be explicit synthetic fixture receipts")
const mirrorState = async () => {
  const state = await page.evaluate(() => window.harnessVoiceFixture.notchSnapshot())
  await mirror.evaluate(state => window.harnessVoiceFixture.deliverNotch(state), state)
  return state
}
const geometry = async () => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await mirror.waitForTimeout(200)
    const configuration = (await snapshot(mirror)).configurations.at(-1)
    assert(configuration, "The production native Notch branch publishes measured geometry")
    const viewport = mirror.viewportSize()
    if (configuration.width !== viewport.width || configuration.height !== viewport.height) {
      await mirror.setViewportSize({ width: configuration.width, height: configuration.height })
      continue
    }
    assert(configuration.regions.every(region => region.x >= 0 && region.y >= 0 && region.width > 0 && region.height > 0 && region.x + region.width <= configuration.width + 1 && region.y + region.height <= configuration.height + 1), JSON.stringify(configuration))
    const bounds = await mirror.locator("#friday-notch-details").evaluateAll(elements => elements.map(element => {
      const rect = element.getBoundingClientRect()
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: innerWidth, height: innerHeight }
    }))
    assert(bounds.every(rect => rect.left >= 0 && rect.top >= 0 && rect.right <= rect.width && rect.bottom <= rect.height), JSON.stringify(bounds))
    return configuration
  }
  throw new Error("The native Notch fixture viewport did not converge with its production configuration")
}
const exactOwner = { sessionId: "voice-session-a", projectId: "voice-project-a" }
const exactRuntime = { ...exactOwner, runtimeId: "runtime-voice-session-a" }
const scriptText = "<script>window.harnessVoiceInjected=true</script>"
const reducedState = () => mirror.locator(".friday-notch, .friday-notch-panel").evaluateAll(elements => elements.map(element => ({
  duration: getComputedStyle(element).transitionDuration,
  opacity: getComputedStyle(element).opacity,
  animations: element.getAnimations({ subtree: true }).filter(animation => animation.playState === "running").length,
})))
const assertReduced = values => assert(values.length === 2 && values.every(value => value.duration.split(",").every(duration => parseFloat(duration) <= 0.02) && value.animations === 0 && value.opacity === "1"), JSON.stringify(values))
if (process.argv.includes("--reduced-motion-only")) {
  try {
    // Recreate the completed production turn solely as the focused CSS check's
    // prerequisite. Earlier ownership/review/race checks are not repeated.
    await fresh()
    await start("Save my reviewed outline")
    await awaitRunning("voice-session-a")
    await review()
    await apiDispatch("confirm")
    await page.waitForFunction(() => Boolean(window.harnessVoiceFixture.snapshot().utterance.result) && window.harnessVoiceFixture.snapshot().orb === "idle")
    await mirror.goto(`${url}?surface=notch`, { waitUntil: "networkidle" })
    await mirror.waitForFunction(() => window.harnessVoiceFixture?.snapshot().listeners.includes("friday:notch-state") && window.harnessVoiceFixture.snapshot().listeners.includes("friday:notch-pointer"))
    await mirrorState()
    await mirror.evaluate(() => window.harnessVoiceFixture.pointer(true))
    await geometry()
    await mirror.getByRole("button", { name: "Show voice and task status", exact: true }).click()
    await geometry()
    const result = nativeContract().getByRole("region", { name: "Harness result details", exact: true }).locator("pre")
    const expected = (await snapshot(page)).utterance.result.show
    assert.equal(await result.innerText(), expected)
    assert.equal(await mirror.locator(".friday-notch-panel").evaluate(element => getComputedStyle(element).opacity), "1")
    await mirror.emulateMedia({ reducedMotion: "reduce" })
    await mirror.waitForTimeout(250)
    const reduced = await reducedState()
    assertReduced(reduced)
    await geometry()
    assert.equal(await result.innerText(), expected)
    await mirror.screenshot({ path: `${output}/notch-result-reduced-motion.png`, fullPage: true })
    assert.deepEqual(errors, [])
    assert.deepEqual(externalRequests, [])
    await clean(page); await clean(mirror)
    const report = { checks: ["The actual native Notch completed result remains opaque, readable and in measured 480×560 bounds with no running animation under OS reduced motion"], reduced, errors, externalRequests, scope: "Focused compiled frontend nativeIsland Notch regression with synthetic IPC; no actual native window or speech execution" }
    await writeFile(`${output}/reduced-motion-verification.json`, JSON.stringify(report, null, 2))
    console.log(JSON.stringify(report, null, 2))
  } catch (error) {
    await mirror.screenshot({ path: `${output}/reduced-motion-failure.png`, fullPage: true }).catch(() => {})
    await writeFile(`${output}/reduced-motion-failure.json`, JSON.stringify({ failure: String(error), reduced: await reducedState().catch(() => null), errors, externalRequests }, null, 2))
    throw error
  } finally {
    await browser.close()
    await new Promise(resolveClose => server.httpServer.close(resolveClose))
  }
} else try {
  let state, configuration
  if (resumeResults) {
    // Recreate only the dependent live turn; keep already completed review and
    // navigation checks from their saved output instead of repeating them.
    await fresh()
    await start("Save my reviewed outline")
    await awaitRunning("voice-session-a")
    await review()
    await mirror.goto(`${url}?surface=notch`, { waitUntil: "networkidle" })
    await mirror.waitForFunction(() => window.harnessVoiceFixture?.snapshot().listeners.includes("friday:notch-state") && window.harnessVoiceFixture.snapshot().listeners.includes("friday:notch-pointer"))
    await mirrorState()
    await mirror.evaluate(() => window.harnessVoiceFixture.pointer(true))
    await geometry()
    await apiDispatch("confirm")
    await page.waitForFunction(() => Boolean(window.harnessVoiceFixture.snapshot().utterance.result) && window.harnessVoiceFixture.snapshot().orb === "idle")
    state = await snapshot(page)
  } else {
  await fresh()
  assert((await page.getByRole("note").innerText()).includes("Synthetic IPC only"))
  await start("Save my reviewed outline")
  await awaitRunning("voice-session-a")
  state = await snapshot(page)
  assert.equal(state.recording.destination.sessionId, "voice-session-a")
  assert.equal(state.owner.destination.runtimeId, "runtime-voice-session-a")
  assert.equal(state.utterance.heard, "Save my reviewed outline")
  assert.equal(await contract().getByRole("textbox", { name: "Edit heard instruction", exact: true }).inputValue(), "Save my reviewed outline")
  assert((await contract().innerText()).includes("Prepare the session response"))
  assert((await contract().innerText()).includes("Doing"))
  assert.equal((await callsFor(page, "dsh_session_prompt")).length, 1)
  checks.push("Production recording capture, partial/final ASR adapter, immutable destination, Harness dispatch and stores show the actual Heard/Plan/Doing contract")

  await review()
  const change = contract().getByLabel("Exact change preview", { exact: true })
  const args = contract().getByLabel("Exact action arguments", { exact: true })
  assert((await change.innerText()).includes(scriptText))
  assert((await args.innerText()).includes('"path": "C:/synthetic/original/outline.md"'))
  assert((await contract().innerText()).includes("Say confirm to approve this exact change"))
  assert.equal(await contract().locator("details").evaluate(element => element.open), true)
  assert.equal(await page.evaluate(() => window.harnessVoiceInjected), undefined)
  await contract().screenshot({ path: `${output}/main-review-desktop.png` })
  await page.setViewportSize({ width: 390, height: 844 })
  await contract().scrollIntoViewIfNeeded()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  const narrow = await contract().boundingBox()
  assert(narrow.x >= 0 && narrow.x + narrow.width <= 390, JSON.stringify(narrow))
  await contract().screenshot({ path: `${output}/main-review-narrow.png` })
  await page.setViewportSize({ width: 1440, height: 1100 })
  checks.push("Exact Red path, complete escaped diff and arguments stay expanded and fit both desktop and 390px layouts")

  await mirror.goto(`${url}?surface=notch`, { waitUntil: "networkidle" })
  await mirror.waitForFunction(() => window.harnessVoiceFixture?.snapshot().listeners.includes("friday:notch-state") && window.harnessVoiceFixture.snapshot().listeners.includes("friday:notch-pointer"))
  assert.equal((await snapshot(mirror)).voiceTurn, null)
  assert.equal((await snapshot(mirror)).selectedSessionId, null)
  await mirrorState()
  await mirror.evaluate(() => window.harnessVoiceFixture.pointer(true))
  await mirror.waitForFunction(() => document.querySelector(".friday-notch")?.dataset.expanded === "true")
  await geometry()
  await mirror.getByRole("button", { name: "Show voice and task status", exact: true }).click()
  configuration = await geometry()
  assert.equal(configuration.width, 480)
  assert.equal(configuration.height, 560)
  assert.equal(configuration.regions.length, 2)
  const nativePreview = nativeContract().getByLabel("Exact Harness action preview", { exact: true })
  assert.equal(await nativePreview.innerText(), (await snapshot(page)).utterance.awaiting.preview)
  assert((await nativePreview.innerText()).includes('"path": "C:/synthetic/original/outline.md"'))
  assert((await nativePreview.innerText()).includes(scriptText))
  assert.equal(await mirror.evaluate(() => window.harnessVoiceInjected), undefined)
  assert.equal(await nativeContract().getByRole("textbox").count(), 0)
  assert.equal(await nativeContract().getByRole("button", { name: /confirm|undo|send edited/i }).count(), 0)
  assert.equal((await snapshot(mirror)).voiceTurn, null)
  const previewBounds = await nativePreview.evaluate(element => ({ client: element.clientHeight, scroll: element.scrollHeight, overflow: getComputedStyle(element).overflowY }))
  assert(previewBounds.client <= 256 && previewBounds.overflow === "auto", JSON.stringify(previewBounds))
  await mirror.screenshot({ path: `${output}/notch-review.png`, fullPage: true })
  checks.push("A separate page mounts the actual nativeIsland NotchBar, receives only the production typed state snapshot, and shows the exact escaped review with no local Harness store or mutation controls inside measured 480×560 geometry")

  await mirror.getByRole("button", { name: "Review in conversation", exact: true }).click()
  await mirror.waitForFunction(() => window.harnessVoiceFixture.snapshot().calls.some(call => call.command === "plugin:event|emit_to" && call.args.event === "friday:notch-action"))
  const navigation = (await callsFor(mirror, "plugin:event|emit_to")).findLast(call => call.args.event === "friday:notch-action")
  assert.equal(navigation.args.target.label, "main")
  assert.equal(navigation.args.payload.type, "instruction")
  assert.deepEqual(navigation.args.payload.owner, (await snapshot(page)).owner)
  await page.evaluate(() => window.harnessVoiceFixture.selectTarget("b"))
  assert.equal(await page.evaluate(action => window.harnessVoiceFixture.applyNavigation(action), navigation.args.payload), true)
  assert.equal((await snapshot(page)).selectedSessionId, "voice-session-a")
  await page.evaluate(() => window.harnessVoiceFixture.selectTarget("a"))
  assert.equal(await page.evaluate(action => window.harnessVoiceFixture.applyNavigation({ ...action, owner: { ...action.owner, destination: { ...action.owner.destination, runtimeId: "wrong-runtime" } } }), navigation.args.payload), false)
  assert.equal((await callsFor(mirror, "dsh_host_action_confirm")).length, 0)
  checks.push("The native mirror emits typed original-owner navigation to main, main reopens the exact session, and a changed destination is refused; the mirror never executes approvals")

  await apiDispatch("go ahead")
  await page.waitForFunction(() => window.harnessVoiceFixture.snapshot().voiceErrors.some(message => message.includes("explicit confirm")))
  assert.equal((await callsFor(page, "dsh_host_action_confirm")).length, 0)
  assert.equal((await snapshot(page)).utterance.awaiting.tier, "red")
  await page.evaluate(() => window.harnessVoiceFixture.holdNext("confirm"))
  await apiDispatch("confirm")
  await page.waitForFunction(() => window.harnessVoiceFixture.snapshot().held === "confirm")
  const originalOwner = (await snapshot(page)).owner
  await apiDispatch("confirm")
  await page.waitForFunction(() => window.harnessVoiceFixture.snapshot().voiceErrors.some(message => message.includes("already being reviewed")))
  assert.equal((await callsFor(page, "dsh_host_action_confirm")).length, 1)
  assert.deepEqual((await snapshot(page)).owner, originalOwner)
  await page.evaluate(() => window.harnessVoiceFixture.release())
  await page.waitForFunction(() => Boolean(window.harnessVoiceFixture.snapshot().utterance.result) && window.harnessVoiceFixture.snapshot().orb === "idle")
  assert.deepEqual((await callsFor(page, "dsh_host_action_confirm"))[0].args, { ...exactRuntime, actionId: "action-voice-turn-1", planId: "plan-voice-turn-1", explicitRed: true })
  state = await snapshot(page)
  assert.equal(state.utterance.result.say, "Saved the reviewed outline. It is ready to inspect.")
  assert(state.utterance.result.show.includes(scriptText))
  assert.equal(await contract().getByRole("region", { name: "Harness result details", exact: true }).locator("pre").innerText(), state.utterance.result.show)
  assert.equal((await callsFor(page, "piper_speak")).at(-1).args.text, state.utterance.result.say)
  assert.equal(await page.evaluate(() => window.harnessVoiceInjected), undefined)
  await contract().screenshot({ path: `${output}/main-result.png` })
  checks.push("Red rejects go ahead; a new confirm recording preserves its original exact review, concurrent approval is refused synchronously, only one exact native approval is sent, and complete escaped results stay on screen while speech receives only two prose sentences")
  }

  await mirrorState()
  // Original-session navigation intentionally closes the previous detail view.
  const showDetails = mirror.getByRole("button", { name: "Show voice and task status", exact: true })
  if (await showDetails.count()) await showDetails.click()
  await geometry()
  const nativeResult = nativeContract().getByRole("region", { name: "Harness result details", exact: true }).locator("pre")
  assert.equal(await nativeResult.innerText(), state.utterance.result.show)
  assert.equal(await nativeContract().getByLabel("Exact Harness action preview", { exact: true }).count(), 0)
  assert.equal((await snapshot(mirror)).voiceTurn, null)
  assert.equal(await mirror.evaluate(() => window.harnessVoiceInjected), undefined)
  await geometry()
  await mirror.screenshot({ path: `${output}/notch-result.png`, fullPage: true })
  await mirror.emulateMedia({ reducedMotion: "reduce" })
  await mirror.waitForTimeout(250)
  const reduced = await reducedState()
  assertReduced(reduced)
  configuration = await geometry()
  assert.equal(configuration.height, 560)
  await mirror.screenshot({ path: `${output}/notch-result-reduced-motion.png`, fullPage: true })
  checks.push("The actual isolated native mirror replaces review with the full escaped result, preserves bounded geometry, and settles without running animations under OS reduced motion")

  await page.evaluate(() => window.harnessVoiceFixture.disconnect())
  await contract().getByRole("button", { name: "Undo fs.write action", exact: true }).click()
  await page.waitForFunction(() => window.harnessVoiceFixture.snapshot().actions[0]?.result?.undoable === false)
  assert.deepEqual((await callsFor(page, "dsh_host_action_undo"))[0].args, { ...exactOwner, actionId: "action-voice-turn-1", receiptId: "receipt-action-voice-turn-1" })
  assert.equal(await contract().getByRole("button", { name: "Undo fs.write action", exact: true }).count(), 0)
  await clean(page)
  await clean(mirror)
  checks.push("The production result keeps exact action-bound receipt undo available with its runtime offline and removes Undo after native confirmation")

  await fresh()
  await start("Save my reviewed outline")
  await awaitRunning("voice-session-a")
  await review()
  await page.evaluate(() => window.harnessVoiceFixture.holdNext("session"))
  await apiDispatch("confirm")
  await page.waitForFunction(() => window.harnessVoiceFixture.snapshot().held === "session")
  await page.evaluate(() => { window.harnessVoiceFixture.changePendingPreview(); window.harnessVoiceFixture.release() })
  await page.waitForFunction(() => window.harnessVoiceFixture.snapshot().voiceErrors.some(message => message.includes("preview changed")))
  assert.equal((await callsFor(page, "dsh_host_action_confirm")).length, 0)
  assert.equal((await snapshot(page)).dispatches.at(-1).status, "refused")
  await clean(page)
  checks.push("Changing exact native diff/arguments during asynchronous review validation rejects the stale approval before the native confirm command")

  await fresh()
  await page.evaluate(async () => { await window.harnessVoiceFixture.beginRecording(); window.harnessVoiceFixture.selectTarget("b"); await window.harnessVoiceFixture.finishRecording(); void window.harnessVoiceFixture.dispatch("Original recording destination stays captured") })
  await page.waitForFunction(() => window.harnessVoiceFixture.snapshot().dispatches[0]?.status === "refused")
  state = await snapshot(page)
  assert.equal(state.recording.destination.sessionId, "voice-session-a")
  assert.equal(state.selectedSessionId, "voice-session-b")
  assert.equal((await callsFor(page, "dsh_session_prompt")).length, 0)
  assert(state.utterance.result.show.includes("recorded Harness runtime changed"))
  await clean(page)
  checks.push("Switching the selected destination after microphone capture cannot retarget that recording; an unavailable original runtime is refused without a prompt to either session")

  await fresh()
  await page.evaluate(() => window.harnessVoiceFixture.holdNext("turn"))
  await start("Keep this original operation isolated")
  await page.waitForFunction(() => window.harnessVoiceFixture.snapshot().held === "turn")
  await page.evaluate(() => window.harnessVoiceFixture.selectTarget("b"))
  await apiDispatch("Prepare the other workspace")
  await awaitRunning("voice-session-b")
  await page.evaluate(() => window.harnessVoiceFixture.complete("b", "The other workspace is ready. Its answer belongs here."))
  await page.waitForFunction(() => window.harnessVoiceFixture.snapshot().utterance.result?.show === "The other workspace is ready. Its answer belongs here." && window.harnessVoiceFixture.snapshot().orb === "idle")
  const newer = await snapshot(page)
  const speechBefore = await callsFor(page, "piper_speak")
  await page.evaluate(() => { window.harnessVoiceFixture.complete("a", "This stale original answer must stay hidden."); window.harnessVoiceFixture.release() })
  await page.waitForFunction(() => window.harnessVoiceFixture.snapshot().dispatches.every(dispatch => dispatch.status !== "pending"))
  state = await snapshot(page)
  assert.deepEqual(state.owner, newer.owner)
  assert.deepEqual(state.utterance, newer.utterance)
  assert.equal(state.selectedSessionId, "voice-session-b")
  assert.deepEqual(await callsFor(page, "piper_speak"), speechBefore)
  assert((await contract().innerText()).includes("The other workspace is ready"))
  assert(!(await contract().innerText()).includes("stale original answer"))
  const prompts = await callsFor(page, "dsh_session_prompt")
  assert.deepEqual(prompts.map(call => ({ sessionId: call.args.sessionId, projectId: call.args.projectId, expectedRuntimeId: call.args.expectedRuntimeId })), [
    { ...exactOwner, expectedRuntimeId: exactRuntime.runtimeId },
    { sessionId: "voice-session-b", projectId: "voice-project-b", expectedRuntimeId: "runtime-voice-session-b" },
  ])
  await mirrorState()
  assert.equal(await nativeContract().getByRole("region", { name: "Harness result details", exact: true }).locator("pre").innerText(), newer.utterance.result.show)
  await clean(page)
  await clean(mirror)
  checks.push("A late original turn receipt after a different destination has completed cannot replace its owner, Heard/Plan/Doing/Result, selection, mirror snapshot or spoken response; each native prompt retains its captured runtime/project/session")

  assert.deepEqual(errors, [])
  assert.deepEqual(externalRequests, [])
  checks.push("All exercised production frontend paths produce zero page errors, external HTTP requests, injected scripts or unexpected IPC; no real microphone, provider, filesystem action or native window is claimed")
  const report = { checks, errors, externalRequests, resumedChecks: resumeResults ? 5 : 0, scope: "Compiled production frontend recording ownership, ASR adapters, Harness controller/stores/VoiceContract and actual nativeIsland NotchBar in a separate isolated page, using explicitly synthetic IPC and manual typed event transfer. Physical microphone, audible speech, provider transport, real file mutation, actual cross-webview transport and Windows window/hit testing remain outside this fixture.", baseline: "tests/fixtures/harness-voice.baseline.md" }
  await writeFile(`${output}/verification.json`, JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
} catch (error) {
  await page.screenshot({ path: `${output}/failure-main.png`, fullPage: true }).catch(() => {})
  await mirror.screenshot({ path: `${output}/failure-notch.png`, fullPage: true }).catch(() => {})
  await writeFile(`${output}/failure.json`, JSON.stringify({ checks, errors, externalRequests, failure: String(error), main: await snapshot(page).catch(() => null), notch: await snapshot(mirror).catch(() => null) }, null, 2))
  throw error
} finally {
  await browser.close()
  await new Promise(resolveClose => server.httpServer.close(resolveClose))
}
