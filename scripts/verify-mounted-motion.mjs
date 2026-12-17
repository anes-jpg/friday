import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const origin = process.argv[4] || "http://127.0.0.1:1420"
const output = "scratch/workbench-qa/mounted-motion"
const wizardOnly = process.argv.includes("--wizard-only")
const servicesOnly = process.argv.includes("--services-only")
const workspaceFlowsOnly = process.argv.includes("--workspace-flows-only")
const harnessOnly = process.argv.includes("--harness-only")
await mkdir(output, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" })
page.setDefaultTimeout(20000)
const errors = [], checks = [], wizardSamples = [], serviceSamples = []
page.on("pageerror", error => errors.push(error.message))
const setAppMotion = async preference => {
  const rail = page.getByRole("navigation", { name: "FRIDAY navigation" })
  if (!await page.locator(".settings-workspace").count()) await rail.getByRole("button", { name: "Settings", exact: true }).click()
  await page.getByRole("button", { name: "Appearance", exact: true }).click()
  const motionPreference = page.getByLabel("Motion preference", { exact: true })
  if (await motionPreference.inputValue() !== preference) {
    await motionPreference.selectOption(preference)
    await page.getByRole("button", { name: "Save changes", exact: true }).click()
    await page.getByText("Changes saved", { exact: true }).waitFor()
  }
  if (!await page.locator('.workspace-content[data-workspace-tab="chat"]').count()) {
    await rail.getByRole("button", { name: "Talk", exact: true }).click()
    await page.locator('.workspace-content[data-workspace-tab="chat"]').waitFor()
  }
  const className = preference === "reduced" ? "reduce-motion" : preference === "full" ? "full-motion" : null
  if (className) await page.waitForFunction(name => document.documentElement.classList.contains(name), className)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}
// Arm on the actual control before clicking. Sampling after visibility can miss a 120ms cue.
const motionOnAction = (selector, button) => button.evaluate((control, targetSelector) => new Promise((resolve, reject) => {
  const samples = []
  const timeout = setTimeout(() => { control.removeEventListener("click", onClick, true); reject(new Error(`Motion action did not run: ${targetSelector}`)) }, 1500)
  const onClick = () => {
    clearTimeout(timeout)
    const started = performance.now()
    const capture = () => {
      const target = document.querySelector(targetSelector)
      if (target instanceof HTMLElement) {
        const style = getComputedStyle(target)
        samples.push({ at: performance.now() - started, opacity: Number(style.opacity), transform: style.transform, translate: style.translate,
          animationName: style.animationName, motion: target.getAttribute("data-friday-motion"),
          animations: target.getAnimations().map(animation => ({ duration: animation.effect?.getTiming().duration, iterations: animation.effect?.getTiming().iterations, state: animation.playState, frames: animation.effect?.getKeyframes() || [] })) })
      }
      if (performance.now() - started >= 300) return resolve(samples)
      requestAnimationFrame(capture)
    }
    requestAnimationFrame(capture)
  }
  control.addEventListener("click", onClick, { capture: true, once: true })
}), selector)
const assertFiniteMotion = (label, samples) => {
  const running = samples.flatMap(sample => sample.animations).filter(animation => animation.state === "running" && Number(animation.duration) > 1)
  assert(running.length > 0, `${label}: expected captured motion after the action: ${JSON.stringify(samples.slice(0, 6))}`)
  assert(running.every(animation => animation.iterations === 1 && animation.duration >= 120 && animation.duration <= 220), `${label}: every animation must be finite and last 120–220ms: ${JSON.stringify(running)}`)
  const keys = running.flatMap(animation => animation.frames.flatMap(frame => Object.keys(frame)))
  const metadata = new Set(["offset", "computedOffset", "easing", "composite"])
  const unsupported = [...new Set(keys.filter(key => !metadata.has(key) && !["opacity", "transform", "translate", "scale", "rotate"].includes(key)))]
  assert.deepEqual(unsupported, [], `${label}: only transform and opacity properties may animate`)
  const transformChanges = new Set(samples.map(sample => sample.transform)).size > 1 || new Set(samples.map(sample => sample.translate)).size > 1
  assert(keys.includes("opacity") && (keys.some(key => ["transform", "translate", "scale", "rotate"].includes(key)) || transformChanges), `${label}: expected opacity and transform motion: ${JSON.stringify({ running, samples: samples.slice(0, 6) })}`)
  checks.push(`${label}: captured finite transform/opacity motion before the click`)
}
const assertNoMotion = (label, samples) => {
  assert(samples.length > 0, `${label}: the destination must mount after the action`)
  const running = samples.flatMap(sample => sample.animations).filter(animation => animation.state === "running" && Number(animation.duration) > 1)
  assert.deepEqual(running, [], `${label}: reduced motion must not run a full-duration animation`)
  checks.push(`${label}: content changes immediately without movement`)
}
const openAppViaPalette = async (label, route) => {
  await page.locator(".workspace-header").getByRole("button", { name: "Open command palette", exact: true }).click()
  const palette = page.getByRole("dialog", { name: "FRIDAY command palette", exact: true })
  await palette.getByPlaceholder("Search files, projects, and commands…", { exact: true }).fill(label)
  await palette.getByRole("option").filter({ hasText: label }).first().click()
  await palette.waitFor({ state: "detached" })
  await page.locator(`.workspace-content[data-workspace-tab="${route}"]`).waitFor()
}
const verifyProjectWizardStep = async ({ preference, systemReduced = false, expectedAnimated }) => {
  await page.emulateMedia({ reducedMotion: systemReduced ? "reduce" : "no-preference" })
  await setAppMotion(preference)
  await openAppViaPalette("Go to Projects", "projects")
  // Projects can open its folder directory or the empty first-workspace view.
  await page.locator(".project-workspace").getByRole("button", { name: /^(?:New folder|Create your first workspace)$/ }).click()
  await page.locator(".project-setup-dialog").waitFor({ state: "visible" })
  await page.getByRole("textbox", { name: "Workspace name" }).fill("Motion verification workspace")
  const next = page.getByRole("button", { name: "Continue", exact: true })
  const motionPromise = motionOnAction('.multi-step-wizard-main[data-friday-motion="wizard-step"]', next)
  await next.click()
  const motion = await motionPromise
  const label = `Project Setup ${preference}${systemReduced ? " with OS reduced motion" : ""}`
  if (expectedAnimated) {
    assert(motion.some(sample => sample.animationName === "friday-wizard-step-in"), `${label} should expose the shared wizard cue: ${JSON.stringify(motion.slice(0, 6))}`)
    assertFiniteMotion(label, motion)
  } else {
    assert(motion.every(sample => sample.animationName === "none"), `${label} must suppress the wizard cue: ${JSON.stringify(motion.slice(0, 6))}`)
    assertNoMotion(label, motion)
  }
  wizardSamples.push({ flow: "Project Setup", preference, systemReduced, expectedAnimated, samples: motion })
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Discard draft", exact: true }).waitFor()
  await page.getByRole("button", { name: "Discard draft", exact: true }).click()
  await page.locator(".project-setup-dialog").waitFor({ state: "detached" })
}
const verifyWebsiteWizardStep = async ({ preference, systemReduced = false, expectedAnimated }) => {
  await page.emulateMedia({ reducedMotion: systemReduced ? "reduce" : "no-preference" })
  await page.goto(`${origin}/tests/fixtures/website-builder.html`, { waitUntil: "domcontentloaded", timeout: 90000 })
  const wizard = page.locator(".website-setup-wizard")
  await wizard.waitFor({ state: "visible" })
  await page.evaluate(value => window.websiteBuilderFixture.mode(value), preference)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const next = wizard.getByRole("button", { name: "Continue", exact: true })
  const samplesPromise = motionOnAction(".website-setup-wizard .multi-step-wizard-main", next)
  await next.click()
  await wizard.getByRole("heading", { name: "Make it yours.", exact: true }).waitFor()
  const samples = await samplesPromise
  const label = `Website Builder ${preference}${systemReduced ? " with OS reduced motion" : ""}`
  if (expectedAnimated) assertFiniteMotion(label, samples)
  else assertNoMotion(label, samples)
  wizardSamples.push({ flow: "Website Builder", preference, systemReduced, expectedAnimated, samples })
  const direction = wizard.getByRole("textbox", { name: "Design direction", exact: true })
  const retained = `Retain this ${preference} website direction through step changes.`
  await direction.fill(retained)
  await wizard.getByRole("button", { name: "Back", exact: true }).click()
  await wizard.getByRole("heading", { name: "What are you making?", exact: true }).waitFor()
  await next.click()
  assert.equal(await direction.inputValue(), retained, `${label}: changing steps must retain the draft`)
  assert.equal(await page.evaluate(() => window.websiteBuilderFixture.calls.length), 0, "Motion-only wizard navigation must not invoke native generation or file actions")
  checks.push(`${label}: actual guided website steps retain the draft without native actions`)
}
const verifyServiceSections = async () => {
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await page.goto(`${origin}/tests/fixtures/services.html`, { waitUntil: "domcontentloaded", timeout: 90000 })
  const workspace = page.getByRole("region", { name: "Client services", exact: true })
  await workspace.waitFor()
  if (await workspace.getAttribute("data-editing") !== "true") {
    await workspace.getByRole("button", { name: /^Local business website/ }).click()
  }
  const brief = workspace.getByRole("textbox", { name: "Agreed brief", exact: true })
  const retained = "Keep this agreed scope while changing service sections and motion preferences."
  await brief.fill(retained)
  const sections = workspace.getByRole("navigation", { name: "Engagement sections", exact: true })
  const scenarios = [
    { preference: "system", systemReduced: false, expectedAnimated: true },
    { preference: "full", systemReduced: true, expectedAnimated: true },
    { preference: "reduced", systemReduced: false, expectedAnimated: false },
    { preference: "system", systemReduced: true, expectedAnimated: false },
  ]
  for (const scenario of scenarios) {
    await page.emulateMedia({ reducedMotion: scenario.systemReduced ? "reduce" : "no-preference" })
    await page.evaluate(value => window.servicesFixture.mode(value), scenario.preference)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    for (const section of ["Deliverables", "Feedback", "Delivery", "Brief"]) {
      const button = sections.getByRole("button", { name: section, exact: true })
      const samplesPromise = motionOnAction(".service-editor > div", button)
      await button.click()
      const samples = await samplesPromise
      const label = `Client services ${section} in ${scenario.preference}${scenario.systemReduced ? " with OS reduced motion" : ""}`
      if (scenario.expectedAnimated) assertFiniteMotion(label, samples)
      else assertNoMotion(label, samples)
      assert.equal(await button.getAttribute("aria-current"), "page", `${label}: the selected section must remain explicit`)
      serviceSamples.push({ section, ...scenario, samples })
    }
    assert.equal(await brief.inputValue(), retained, "Service section changes must preserve the agreed brief")
  }
  await page.waitForTimeout(240)
  const running = await workspace.evaluate(element => element.getAnimations({ subtree: true }).filter(animation => animation.playState === "running").length)
  assert.equal(running, 0, "Client services must settle without idle animations")
  assert.deepEqual(await page.evaluate(() => window.servicesFixture.counts()), { writes: 0, assetReads: 0 }, "Section navigation must not save engagements or read native assets")
  checks.push("Client services: all four sections retain the draft and explicit selection across four motion modes without native writes or idle animations")
}
const motionSamples = async (selector, buttonSelector) => page.evaluate(({ selector: targetSelector, buttonSelector: actionSelector }) => new Promise(resolve => {
  const button = document.querySelector(actionSelector)
  if (!(button instanceof HTMLElement)) throw new Error(`Missing motion exit action: ${actionSelector}`)
  let target = null, start = 0
  const samples = []
  const capture = () => {
    if (!start) { requestAnimationFrame(capture); return }
    const current = target || document.querySelector(targetSelector)
    if (current instanceof HTMLElement) {
      const style = getComputedStyle(current)
      samples.push({ at: performance.now() - start, opacity: Number(style.opacity), transform: style.transform, translate: style.translate, connected: current.isConnected,
        animations: current.getAnimations().map(animation => ({ duration: animation.effect?.getTiming().duration, iterations: animation.effect?.getTiming().iterations, state: animation.playState, frames: animation.effect?.getKeyframes() })) })
    }
    if (performance.now() - start >= 230) resolve(samples)
    else requestAnimationFrame(capture)
  }
  button.addEventListener("click", event => {
    const origin = event.target
    target = origin instanceof Element ? origin.closest(targetSelector) : null
    start = performance.now()
    requestAnimationFrame(capture)
  }, { capture: true, once: true })
}), { selector, buttonSelector })
const assertAnimatedExit = (label, samples) => {
  const animation = samples.flatMap(sample => sample.animations).find(value => value.state === "running")
  assert(samples.some(sample => sample.connected), `${label}: exit node must remain mounted during its transition`)
  assert(animation && animation.iterations === 1 && animation.duration >= 120 && animation.duration <= 220, `${label}: expected one finite 120–220ms motion, got ${JSON.stringify(samples.slice(0, 4))}`)
  const keys = animation.frames.flatMap(frame => Object.keys(frame))
  const transformFrames = samples.map(sample => sample.transform).filter(value => value !== "none")
  const translateFrames = samples.map(sample => sample.translate).filter(value => value && value !== "none")
  const hasTransform = keys.some(key => ["transform", "translate", "x", "y", "scale"].includes(key)) || new Set(transformFrames).size > 1 || new Set(translateFrames).size > 1
  assert(keys.includes("opacity") && hasTransform, `${label}: animate opacity with compositor transform only: ${JSON.stringify({ keys, transformFrames, translateFrames, samples: samples.slice(0, 6) })}`)
  checks.push(`${label}: exit remains mounted and animates for ${animation.duration}ms`)
}
const motionSamplesByAction = (selector, actionLabel) => page.evaluate(({ selector: targetSelector, actionLabel: label }) => new Promise(resolve => {
  const onClick = event => {
    const button = event.target instanceof Element ? event.target.closest("button") : null
    if (!(button instanceof HTMLButtonElement)) return
    if (button.getAttribute("aria-label") !== label && button.textContent?.trim() !== label) return
    document.removeEventListener("click", onClick, true)
    const target = document.querySelector(targetSelector)
    if (!(target instanceof HTMLElement)) throw new Error(`Missing motion exit target: ${targetSelector}`)
    const start = performance.now(), samples = []
    const capture = () => {
      if (target.isConnected) {
        const style = getComputedStyle(target)
        samples.push({ at: performance.now() - start, opacity: Number(style.opacity), transform: style.transform, translate: style.translate, connected: true,
          animations: target.getAnimations().map(animation => ({ duration: animation.effect?.getTiming().duration, iterations: animation.effect?.getTiming().iterations, state: animation.playState, frames: animation.effect?.getKeyframes() })) })
      }
      if (performance.now() - start >= 420) return resolve(samples)
      requestAnimationFrame(capture)
    }
    requestAnimationFrame(capture)
  }
  document.addEventListener("click", onClick, true)
}), { selector, actionLabel })
const motionAtNextMount = selector => page.evaluate(targetSelector => new Promise((resolve, reject) => {
  const started = performance.now()
  const capture = () => {
    const target = document.querySelector(targetSelector)
    if (target instanceof HTMLElement) {
      const style = getComputedStyle(target)
      return resolve({ opacity: Number(style.opacity), transform: style.transform, animations: target.getAnimations().map(animation => ({ duration: animation.effect?.getTiming().duration, state: animation.playState, frames: animation.effect?.getKeyframes() })) })
    }
    if (performance.now() - started > 500) return reject(new Error(`Timed out waiting for motion entry: ${targetSelector}`))
    requestAnimationFrame(capture)
  }
  capture()
}), selector)
const motionSamplesOnSurfaceClick = selector => page.evaluate(targetSelector => new Promise(resolve => {
  const target = document.querySelector(targetSelector)
  if (!(target instanceof HTMLElement)) throw new Error(`Missing motion exit target: ${targetSelector}`)
  let start = 0
  const samples = []
  const capture = () => {
    if (!start) { requestAnimationFrame(capture); return }
    if (target.isConnected) {
      const style = getComputedStyle(target)
      samples.push({ at: performance.now() - start, opacity: Number(style.opacity), transform: style.transform, translate: style.translate, connected: true,
        animations: target.getAnimations().map(animation => ({ duration: animation.effect?.getTiming().duration, iterations: animation.effect?.getTiming().iterations, state: animation.playState, frames: animation.effect?.getKeyframes() })) })
    }
    if (performance.now() - start >= 230) return resolve(samples)
    requestAnimationFrame(capture)
  }
  target.addEventListener("click", () => { start = performance.now(); requestAnimationFrame(capture) }, { capture: true, once: true })
}), selector)
const dismissalTimeByAction = (selector, actionLabel) => page.evaluate(({ selector: targetSelector, actionLabel: label }) => new Promise((resolve, reject) => {
  const target = document.querySelector(targetSelector)
  if (!(target instanceof HTMLElement)) return reject(new Error(`Missing dismissal target: ${targetSelector}`))
  let start = 0
  const observer = new MutationObserver(() => {
    if (!target.isConnected) { observer.disconnect(); resolve(performance.now() - start) }
  })
  const onClick = event => {
    const button = event.target instanceof Element ? event.target.closest("button") : null
    if (!(button instanceof HTMLButtonElement)) return
    if (label && button.getAttribute("aria-label") !== label && button.textContent?.trim() !== label) return
    document.removeEventListener("click", onClick, true)
    start = performance.now()
    observer.observe(document.body, { childList: true, subtree: true })
  }
  document.addEventListener("click", onClick, true)
  setTimeout(() => { observer.disconnect(); reject(new Error(`Dismissal target stayed mounted: ${targetSelector}`)) }, 1000)
}), { selector, actionLabel })
const exposedHistoryBackdropPoint = async () => {
  const point = await page.evaluate(() => {
    const backdrop = document.querySelector(".chat-history-backdrop"), history = document.querySelector(".chat-history")
    if (!(backdrop instanceof HTMLElement) || !(history instanceof HTMLElement)) return null
    const b = backdrop.getBoundingClientRect(), h = history.getBoundingClientRect()
    const x = (Math.min(innerWidth, b.right) + Math.max(b.left, h.right)) / 2
    const y = Math.max(b.top, 0) + (Math.min(innerHeight, b.bottom) - Math.max(b.top, 0)) / 2
    return { x: x - b.left, y: y - b.top, hit: document.elementFromPoint(x, y) === backdrop, exposed: Math.min(innerWidth, b.right) - Math.max(b.left, h.right) }
  })
  assert(point?.hit && point.exposed > 0, `Mobile history must leave a reachable backdrop: ${JSON.stringify(point)}`)
  return { x: point.x, y: point.y }
}
const dismissalTimeOnSurfaceClick = selector => page.locator(selector).evaluate(target => new Promise((resolve, reject) => {
  let started = 0
  const observer = new MutationObserver(() => {
    if (!target.isConnected) { clearTimeout(timeout); observer.disconnect(); resolve(performance.now() - started) }
  })
  const timeout = setTimeout(() => { observer.disconnect(); reject(new Error("Clicked surface stayed mounted")) }, 1500)
  target.addEventListener("click", () => { started = performance.now(); observer.observe(document.body, { childList: true, subtree: true }) }, { capture: true, once: true })
}))
const verifyHarnessFeedback = async () => {
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await page.goto(`${origin}/?surface=console`, { waitUntil: "domcontentloaded", timeout: 90000 })
  await page.getByRole("navigation", { name: "FRIDAY navigation" }).waitFor()

  await setAppMotion("full")
  await page.emulateMedia({ reducedMotion: "reduce" })
  // Isolate the Harness styling contract; this does not exercise a provider or native session.
  const fullHarnessUnderSystemReduced = await page.evaluate(() => {
    const row = document.createElement("button")
    row.className = "dsh-session-row"
    row.dataset.motionQa = "harness-row"
    row.dataset.status = "running"
    row.textContent = "Synthetic running session"
    const icon = document.createElement("span")
    icon.className = "dsh-session-row-icon"
    icon.innerHTML = "<svg aria-hidden=\"true\"></svg>"
    row.append(icon)
    const busy = document.createElement("p")
    busy.className = "dsh-busy"
    busy.dataset.motionQa = "harness-busy"
    busy.innerHTML = "<svg aria-hidden=\"true\"></svg><span>Harness operation is pending</span>"
    document.body.append(row, busy)
    const feedback = busy.querySelector("svg"), sessionFeedback = icon.querySelector("svg")
    const describe = element => ({ animationName: getComputedStyle(element).animationName, duration: getComputedStyle(element).animationDuration,
      iterations: getComputedStyle(element).animationIterationCount, animations: element.getAnimations().map(animation => ({ state: animation.playState, duration: animation.effect?.getTiming().duration, iterations: animation.effect?.getTiming().iterations, frames: animation.effect?.getKeyframes() || [] })) })
    return { transitionDuration: getComputedStyle(row).transitionDuration, feedback: describe(feedback), sessionFeedback: describe(sessionFeedback) }
  })
  assert(fullHarnessUnderSystemReduced.transitionDuration.split(",").some(duration => Number.parseFloat(duration) >= 0.12), `Explicit Full must preserve Harness row motion under an OS reduced-motion request: ${JSON.stringify(fullHarnessUnderSystemReduced)}`)
  for (const [kind, feedback] of Object.entries({ pending: fullHarnessUnderSystemReduced.feedback, session: fullHarnessUnderSystemReduced.sessionFeedback })) {
    assert.equal(feedback.animationName, "dsh-feedback", `Explicit Full must retain finite ${kind} Harness feedback`)
    assert.equal(feedback.iterations, "1", `${kind} Harness feedback must never loop while work is pending`)
    assert.equal(feedback.duration, "0.18s", `${kind} Harness feedback must settle in exactly 180ms`)
    assert(feedback.animations.some(animation => animation.duration === 180 && animation.iterations === 1), `${kind} Harness feedback must have a finite 180ms effect`)
    const keys = [...new Set(feedback.animations.flatMap(animation => animation.frames.flatMap(frame => Object.keys(frame))).filter(key => !["offset", "computedOffset", "easing", "composite"].includes(key)))]
    assert(keys.length > 0 && keys.every(key => ["transform", "opacity", "translate", "scale", "rotate"].includes(key)), `${kind} Harness feedback must animate compositor-safe properties only: ${JSON.stringify(keys)}`)
  }
  await page.waitForTimeout(240)
  const settledHarness = await page.evaluate(() => ({
    running: [...document.querySelectorAll('[data-motion-qa="harness-busy"] svg,[data-motion-qa="harness-row"] svg')].flatMap(element => element.getAnimations()).filter(animation => animation.playState === "running").length,
    pendingLabel: document.querySelector('[data-motion-qa="harness-busy"]')?.textContent,
  }))
  assert.equal(settledHarness.running, 0, "Harness feedback must settle while the pending-work label remains visible")
  assert.equal(settledHarness.pendingLabel, "Harness operation is pending", "Settling the cue must preserve the operation's pending status")
  await setAppMotion("system")
  const systemHarnessUnderSystemReduced = await page.evaluate(() => ({ transitionDuration: getComputedStyle(document.querySelector('[data-motion-qa="harness-row"]')).transitionDuration, animationName: getComputedStyle(document.querySelector('[data-motion-qa="harness-busy"] svg')).animationName, sessionAnimationName: getComputedStyle(document.querySelector('[data-motion-qa="harness-row"] svg')).animationName }))
  assert(systemHarnessUnderSystemReduced.transitionDuration.split(",").every(duration => Number.parseFloat(duration) <= 0.0001), `System should respect the OS reduced-motion request for Harness rows: ${JSON.stringify(systemHarnessUnderSystemReduced)}`)
  assert.equal(systemHarnessUnderSystemReduced.animationName, "none", `System should stop Harness progress animation when the OS requests reduced motion: ${JSON.stringify(systemHarnessUnderSystemReduced)}`)
  assert.equal(systemHarnessUnderSystemReduced.sessionAnimationName, "none", "System should also suppress running-session feedback under OS reduction")
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await page.evaluate(() => { document.querySelector('[data-motion-qa="harness-row"]')?.remove(); document.querySelector('[data-motion-qa="harness-busy"]')?.remove() })
  await setAppMotion("full")
  checks.push("Synthetic Harness CSS contract: pending and session cues settle at 180ms with their status retained; System suppresses both under OS reduction")
  return { fullHarnessUnderSystemReduced, settledHarness, systemHarnessUnderSystemReduced }
}
const verifyWorkspaceFlows = async () => {
  await setAppMotion("full")
  await openAppViaPalette("Go to Code Review & Diffs", "review")
  await page.locator(".review-code-tabs").waitFor()
  await page.waitForTimeout(200)
  const bundlesButton = page.getByRole("button", { name: /^Smart Bundles/ })
  const reviewMotionPromise = motionOnAction(".review-motion-region", bundlesButton)
  await bundlesButton.click()
  const reviewMotion = await reviewMotionPromise
  assertFiniteMotion("Review subtab content in Full", reviewMotion)
  await setAppMotion("reduced")
  await openAppViaPalette("Go to Code Review & Diffs", "review")
  await page.locator(".review-code-tabs").waitFor()
  await page.waitForTimeout(200)
  const auditsButton = page.getByRole("button", { name: /^Constitutional Audits/ })
  const reducedReviewMotionPromise = motionOnAction(".review-motion-region", auditsButton)
  await auditsButton.click()
  const reducedReviewMotion = await reducedReviewMotionPromise
  assertNoMotion("Review subtab content in Reduced", reducedReviewMotion)

  await setAppMotion("full")
  await openAppViaPalette("Go to Studio", "studio")
  await page.locator(".creative-workspace").waitFor()
  if (await page.getByRole("button", { name: "Create a project", exact: true }).count()) {
    await page.getByRole("button", { name: "Create a project", exact: true }).click()
  }
  await page.locator(".studio-document-bar").waitFor()
  const creativeProjectName = await page.getByRole("textbox", { name: "Creative project name", exact: true }).inputValue()
  // Warm the lazy editor once; measure a real editor switch rather than module-download time.
  await page.getByRole("button", { name: "Web Studio", exact: true }).click()
  await page.getByRole("textbox", { name: "Site title", exact: true }).fill("Retained mounted motion website")
  await page.getByRole("button", { name: "Nodes", exact: true }).click()
  await page.getByRole("combobox", { name: "New step type", exact: true }).waitFor()
  await page.waitForTimeout(220)
  const webEditorButton = page.getByRole("button", { name: "Web Studio", exact: true })
  const fullCreativeEditorPromise = motionOnAction(".studio-editor-host", webEditorButton)
  await webEditorButton.click()
  const fullCreativeEditorMotion = await fullCreativeEditorPromise
  assertFiniteMotion("Creative editor content in Full", fullCreativeEditorMotion)
  assert.equal(await page.getByRole("textbox", { name: "Site title", exact: true }).inputValue(), "Retained mounted motion website", "Creative editor changes should retain the edited website")
  assert.equal(await page.getByRole("textbox", { name: "Creative project name", exact: true }).inputValue(), creativeProjectName, "Creative editor changes should retain project identity")
  const creativeMoreButton = page.getByRole("button", { name: "More", exact: true })
  const fullCreativeToolsPromise = motionOnAction(".studio-tools-popover", creativeMoreButton)
  await creativeMoreButton.click()
  const creativeTools = page.locator(".studio-tools-popover")
  await creativeTools.waitFor({ state: "visible" })
  const fullCreativeToolsMotion = await fullCreativeToolsPromise
  assert(fullCreativeToolsMotion.every(sample => sample.motion === "overlay"), "Creative tools should use the shared overlay motion contract")
  assertFiniteMotion("Creative tools popover in Full", fullCreativeToolsMotion)
  await page.keyboard.press("Escape")
  await creativeTools.waitFor({ state: "detached" })
  await setAppMotion("reduced")
  await openAppViaPalette("Go to Studio", "studio")
  await page.locator(".creative-workspace").waitFor()
  await page.getByRole("button", { name: "Nodes", exact: true }).click()
  await page.getByRole("combobox", { name: "New step type", exact: true }).waitFor()
  const reducedCreativeEditorPromise = motionOnAction(".studio-editor-host", webEditorButton)
  await webEditorButton.click()
  const reducedCreativeEditorMotion = await reducedCreativeEditorPromise
  assertNoMotion("Creative editor content in Reduced", reducedCreativeEditorMotion)
  assert.equal(await page.getByRole("textbox", { name: "Site title", exact: true }).inputValue(), "Retained mounted motion website", "Reduced Creative editor changes should retain the website draft")
  const reducedCreativeToolsPromise = motionOnAction(".studio-tools-popover", creativeMoreButton)
  await creativeMoreButton.click()
  const reducedCreativeTools = page.locator(".studio-tools-popover")
  await reducedCreativeTools.waitFor({ state: "visible" })
  const reducedCreativeToolsMotion = await reducedCreativeToolsPromise
  assertNoMotion("Creative tools popover in Reduced", reducedCreativeToolsMotion)
  await page.keyboard.press("Escape")
  await reducedCreativeTools.waitFor({ state: "detached" })
  checks.push("Creative Studio tools popover uses finite overlay motion in Full and dismisses without motion in Reduced")

  await setAppMotion("full")
  await openAppViaPalette("Go to Installed Skills", "skills")
  await page.locator(".marketplace-workspace").waitFor()
  await page.locator(".market-package-card").first().waitFor()
  const queryMotionPromise = page.evaluate(() => new Promise(resolve => {
    const input = document.querySelector('input[aria-label="Search library"]')
    if (!(input instanceof HTMLInputElement)) throw new Error("Library search is missing")
    const frames = []
    let start = 0
    const capture = () => {
      if (!start) { requestAnimationFrame(capture); return }
      for (const item of document.querySelectorAll(".market-package-card")) {
        const style = getComputedStyle(item)
        for (const animation of item.getAnimations()) {
          if (animation.playState === "running") frames.push({ duration: animation.effect?.getTiming().duration, iterations: animation.effect?.getTiming().iterations, keys: animation.effect?.getKeyframes().flatMap(frame => Object.keys(frame)) || [], transform: style.transform, translate: style.translate })
        }
      }
      if (performance.now() - start >= 230) return resolve(frames)
      requestAnimationFrame(capture)
    }
    input.addEventListener("input", () => { start = performance.now(); requestAnimationFrame(capture) }, { once: true })
  }))
  await page.getByLabel("Search library", { exact: true }).fill("Browser Research")
  const packageFilterMotions = await queryMotionPromise
  const packageFilterMotion = packageFilterMotions.filter(animation => animation.iterations === 1 && animation.duration >= 120 && animation.duration <= 220)
  assert(packageFilterMotion.some(animation => animation.keys.includes("opacity")) && (packageFilterMotion.some(animation => animation.keys.some(key => ["transform", "translate", "x", "y"].includes(key))) || new Set(packageFilterMotion.map(animation => animation.transform)).size > 1 || new Set(packageFilterMotion.map(animation => animation.translate)).size > 1), `Library search should animate removed package cards with opacity and transform in Full mode: ${JSON.stringify(packageFilterMotions.slice(0, 5))}`)
  await page.getByLabel("Search library", { exact: true }).fill("")
  await page.locator(".market-package-card").first().waitFor()
  checks.push("Extension library search animates package membership changes in Full mode")
  await page.getByRole("navigation", { name: "Filter library", exact: true }).getByRole("button", { name: /^MCPs(?:,|$)/ }).click()
  const connectorCategories = page.locator('.mcp-category-filter[aria-label="Connector categories"]')
  await connectorCategories.waitFor()
  const mcpMotionPromise = page.evaluate(() => new Promise(resolve => {
    const container = document.querySelector('.mcp-category-filter[aria-label="Connector categories"]')
    const button = [...(container?.querySelectorAll("button") || [])].find(item => item.textContent?.trim() === "Development")
    if (!(button instanceof HTMLButtonElement)) throw new Error("Development connector category is missing")
    const frames = []
    let start = 0
    const capture = () => {
      if (!start) { requestAnimationFrame(capture); return }
      for (const item of document.querySelectorAll(".mcp-vendor-card")) {
        const style = getComputedStyle(item)
        for (const animation of item.getAnimations()) {
          if (animation.playState === "running") frames.push({ duration: animation.effect?.getTiming().duration, iterations: animation.effect?.getTiming().iterations, keys: animation.effect?.getKeyframes().flatMap(frame => Object.keys(frame)) || [], transform: style.transform, translate: style.translate })
        }
      }
      if (performance.now() - start >= 230) return resolve(frames)
      requestAnimationFrame(capture)
    }
    button.addEventListener("click", () => { start = performance.now(); requestAnimationFrame(capture) }, { once: true })
  }))
  await connectorCategories.getByRole("button", { name: "Development", exact: true }).click()
  const connectorFilterMotions = await mcpMotionPromise
  const connectorFilterMotion = connectorFilterMotions.filter(animation => animation.iterations === 1 && animation.duration >= 120 && animation.duration <= 220)
  assert(connectorFilterMotion.some(animation => animation.keys.includes("opacity")) && (connectorFilterMotion.some(animation => animation.keys.some(key => ["transform", "translate", "x", "y"].includes(key))) || new Set(connectorFilterMotion.map(animation => animation.transform)).size > 1 || new Set(connectorFilterMotion.map(animation => animation.translate)).size > 1), `MCP category filter should animate removed vendor cards with opacity and transform in Full mode: ${JSON.stringify(connectorFilterMotions.slice(0, 5))}`)
  checks.push("MCP category filters animate connector membership changes in Full mode")

  await setAppMotion("reduced")
  await openAppViaPalette("Go to Installed Skills", "skills")
  await page.locator(".marketplace-workspace").waitFor()
  await page.getByRole("navigation", { name: "Filter library", exact: true }).getByRole("button", { name: /^MCPs(?:,|$)/ }).click()
  const reducedConnectorCategories = page.locator('.mcp-category-filter[aria-label="Connector categories"]')
  await reducedConnectorCategories.waitFor()
  await reducedConnectorCategories.getByRole("button", { name: "Development", exact: true }).click()
  await page.waitForTimeout(24)
  const reducedConnectorMotions = await page.locator(".mcp-vendor-card").evaluateAll(elements => elements.flatMap(element => element.getAnimations().map(animation => ({ duration: animation.effect?.getTiming().duration, state: animation.playState }))))
  assert(reducedConnectorMotions.every(animation => animation.state !== "running" || animation.duration === 0), `Reduced MCP filtering should suppress full-duration card movement: ${JSON.stringify(reducedConnectorMotions.slice(0, 5))}`)
  checks.push("MCP category membership changes skip movement in Reduced mode")

  await verifyProjectWizardStep({ preference: "system", expectedAnimated: true })
  await verifyProjectWizardStep({ preference: "full", systemReduced: true, expectedAnimated: true })
  await verifyProjectWizardStep({ preference: "reduced", expectedAnimated: false })
  await verifyProjectWizardStep({ preference: "system", systemReduced: true, expectedAnimated: false })
  await verifyWebsiteWizardStep({ preference: "system", expectedAnimated: true })
  await verifyWebsiteWizardStep({ preference: "full", systemReduced: true, expectedAnimated: true })
  await verifyWebsiteWizardStep({ preference: "reduced", expectedAnimated: false })
  await verifyWebsiteWizardStep({ preference: "system", systemReduced: true, expectedAnimated: false })
  await verifyServiceSections()
  const { fullHarnessUnderSystemReduced, settledHarness, systemHarnessUnderSystemReduced } = await verifyHarnessFeedback()
  return { reviewMotion, reducedReviewMotion, fullCreativeEditorMotion, reducedCreativeEditorMotion, fullCreativeToolsMotion, reducedCreativeToolsMotion, packageFilterMotions, connectorFilterMotions, reducedConnectorMotions, fullHarnessUnderSystemReduced, settledHarness, systemHarnessUnderSystemReduced }
}
if (harnessOnly) {
  try {
    await page.addInitScript(() => { if (window === window.top) localStorage.setItem("friday_onboarded_v1_0", "true") })
    const feedback = await verifyHarnessFeedback()
    assert.deepEqual(errors, [])
    await writeFile(`${output}/harness-feedback-report.json`, JSON.stringify({ checks, errors, ...feedback, limitation: "This is the isolated Harness CSS contract; provider and native Harness execution are verified separately." }, null, 2))
    console.log(JSON.stringify({ checks, errors }))
  } catch (error) {
    await page.screenshot({ path: `${output}/harness-feedback-failure.png` })
    await writeFile(`${output}/harness-feedback-failure.json`, JSON.stringify({ error: String(error), errors, checks }, null, 2))
    throw error
  } finally { await browser.close() }
} else if (workspaceFlowsOnly) {
  try {
    await page.addInitScript(() => { if (window === window.top) localStorage.setItem("friday_onboarded_v1_0", "true") })
    await page.goto(`${origin}/?surface=console`, { waitUntil: "domcontentloaded", timeout: 90000 })
    await page.getByRole("navigation", { name: "FRIDAY navigation" }).waitFor()
    const workspaceFlows = await verifyWorkspaceFlows()
    assert.deepEqual(errors, [])
    await writeFile(`${output}/workspace-flows-report.json`, JSON.stringify({ checks, errors, wizardSamples, serviceSamples, ...workspaceFlows, limitations: ["Website Builder and ServiceWorkspace mount actual components with mocked native IPC; no generation or native file action runs.", "Harness feedback is an isolated CSS contract, not a provider or native Harness session test."] }, null, 2))
    console.log(JSON.stringify({ checks, errors }))
  } catch (error) {
    await page.screenshot({ path: `${output}/workspace-flows-failure.png` })
    await writeFile(`${output}/workspace-flows-failure.json`, JSON.stringify({ error: String(error), errors, checks, wizardSamples, serviceSamples }, null, 2))
    throw error
  } finally { await browser.close() }
} else if (servicesOnly) {
  try {
    await verifyServiceSections()
    assert.deepEqual(errors, [])
    await page.screenshot({ path: `${output}/service-sections.png` })
    await writeFile(`${output}/services-motion-report.json`, JSON.stringify({ checks, errors, serviceSamples, limitation: "The actual ServiceWorkspace is mounted with mocked native IPC; these checks do not exercise delivery, generation or native file writes." }, null, 2))
    console.log(JSON.stringify({ checks, errors }))
  } catch (error) {
    await page.screenshot({ path: `${output}/services-motion-failure.png` })
    await writeFile(`${output}/services-motion-failure.json`, JSON.stringify({ error: String(error), errors }, null, 2))
    throw error
  } finally { await browser.close() }
} else if (wizardOnly) {
  try {
    await page.addInitScript(() => { if (window === window.top) localStorage.setItem("friday_onboarded_v1_0", "true") })
    await page.goto(`${origin}/?surface=console`, { waitUntil: "domcontentloaded", timeout: 90000 })
    await page.getByRole("navigation", { name: "FRIDAY navigation" }).waitFor()
    await verifyProjectWizardStep({ preference: "system", expectedAnimated: true })
    await verifyProjectWizardStep({ preference: "full", systemReduced: true, expectedAnimated: true })
    await verifyProjectWizardStep({ preference: "reduced", expectedAnimated: false })
    await verifyProjectWizardStep({ preference: "system", systemReduced: true, expectedAnimated: false })
    await verifyWebsiteWizardStep({ preference: "system", expectedAnimated: true })
    await verifyWebsiteWizardStep({ preference: "full", systemReduced: true, expectedAnimated: true })
    await verifyWebsiteWizardStep({ preference: "reduced", expectedAnimated: false })
    await verifyWebsiteWizardStep({ preference: "system", systemReduced: true, expectedAnimated: false })
    assert.deepEqual(errors, [])
    await writeFile(`${output}/project-wizard-report.json`, JSON.stringify({ checks, errors, wizardSamples, limitation: "Project Setup uses the browser app. Website Builder mounts the actual shared guided flow with mocked native IPC; no generator or native file action runs." }, null, 2))
    console.log(JSON.stringify({ checks, errors }))
  } catch (error) {
    await page.screenshot({ path: `${output}/project-wizard-failure.png` })
    await writeFile(`${output}/project-wizard-failure.json`, JSON.stringify({ error: String(error), errors, checks, wizardSamples }, null, 2))
    throw error
  } finally { await browser.close() }
} else {
try {
  await page.goto(`${origin}/tests/fixtures/motion-ai.html`, { waitUntil: "domcontentloaded", timeout: 90000 })
  await page.getByRole("heading", { name: "FRIDAY Motion verification" }).waitFor()
  await page.evaluate(() => window.motionQa.mode("full"))
  await page.waitForTimeout(250)
  await page.getByRole("button", { name: "Show notification" }).click()
  const toast = page.locator(".pointer-events-auto").filter({ hasText: "Local notification" })
  await toast.waitFor({ state: "visible" })
  const toastPromise = motionSamples(".pointer-events-auto.w-full", 'button[aria-label="Dismiss notification"]')
  await page.getByRole("button", { name: "Dismiss notification" }).click()
  const toastSamples = await toastPromise
  await toast.waitFor({ state: "detached" })
  assertAnimatedExit("Overwatch toast dismissal", toastSamples)

  await page.getByRole("button", { name: "Show telemetry dossier" }).click()
  const dossier = page.locator("aside").filter({ hasText: "Synthetic telemetry target" })
  await dossier.waitFor({ state: "visible" })
  const dossierPromise = motionSamples("aside", ".friday-workspace aside button")
  await dossier.locator("button").first().click()
  const dossierSamples = await dossierPromise
  await dossier.waitFor({ state: "detached" })
  assertAnimatedExit("Telemetry dossier dismissal", dossierSamples)
  await page.evaluate(() => window.motionQa.mode("reduced"))
  await page.waitForFunction(() => document.documentElement.classList.contains("reduce-motion"))
  await page.getByRole("button", { name: "Show notification" }).click()
  const reducedToast = page.locator(".pointer-events-auto").filter({ hasText: "Local notification" })
  await reducedToast.waitFor()
  const reducedToastDismissalPromise = dismissalTimeByAction(".pointer-events-auto.w-full", "Dismiss notification")
  await reducedToast.getByRole("button", { name: "Dismiss notification" }).click()
  await reducedToast.waitFor({ state: "detached" })
  assert(await reducedToastDismissalPromise < 160, "Reduced mode must skip full toast exit duration")
  await page.getByRole("button", { name: "Show telemetry dossier" }).click()
  const reducedDossier = page.locator("aside").filter({ hasText: "Synthetic telemetry target" })
  await reducedDossier.waitFor({ state: "visible" })
  const reducedDossierDismissalPromise = dismissalTimeByAction("aside", "")
  await reducedDossier.locator("button").first().click()
  await reducedDossier.waitFor({ state: "detached" })
  assert(await reducedDossierDismissalPromise < 160, "Reduced mode must skip full dossier exit duration")
  checks.push("Reduced toast and dossier dismiss without full-duration motion")

  await page.addInitScript(() => { if (window === window.top) localStorage.setItem("friday_onboarded_v1_0", "true") })
  await page.goto(`${origin}/?surface=console`, { waitUntil: "domcontentloaded", timeout: 90000 })
  await page.getByRole("navigation", { name: "FRIDAY navigation" }).getByRole("button", { name: "Talk", exact: true }).click()
  await page.getByRole("heading", { name: "Ready when you are.", exact: true }).waitFor()
  await setAppMotion("full")
  await page.getByRole("button", { name: "Music", exact: true }).click()
  const musicPanel = page.getByRole("region", { name: "Music player", exact: true })
  await musicPanel.waitFor({ state: "visible" })
  const musicExitPromise = motionSamplesByAction(".music-inline", "Close music")
  await musicPanel.getByRole("button", { name: "Close music", exact: true }).click()
  const musicSamples = await musicExitPromise
  await musicPanel.waitFor({ state: "detached" })
  assertAnimatedExit("Music panel dismissal", musicSamples)
  await setAppMotion("reduced")
  await page.getByRole("button", { name: "Music", exact: true }).click()
  const reducedMusicPanel = page.getByRole("region", { name: "Music player", exact: true })
  await reducedMusicPanel.waitFor({ state: "visible" })
  const reducedMusicBeforeClose = await reducedMusicPanel.evaluate(element => ({ reduced: element.getAttribute("data-reduced"), animations: element.getAnimations().map(animation => ({ duration: animation.effect?.getTiming().duration, state: animation.playState })) }))
  assert.equal(reducedMusicBeforeClose.reduced, "true", `Music panel must receive the Reduced preference: ${JSON.stringify(reducedMusicBeforeClose)}`)
  const reducedMusicExitSamplesPromise = motionSamplesByAction(".music-inline", "Close music")
  const musicDismissalPromise = dismissalTimeByAction(".music-inline", "Close music")
  await reducedMusicPanel.getByRole("button", { name: "Close music", exact: true }).click()
  await reducedMusicPanel.waitFor({ state: "detached" })
  const reducedMusicDismissal = await musicDismissalPromise
  const reducedMusicExitSamples = await reducedMusicExitSamplesPromise
  assert(reducedMusicDismissal < 160, `Reduced mode must skip full Music panel exit duration (${reducedMusicDismissal.toFixed(1)}ms)`) 
  checks.push("Music panel exits in Full and dismisses immediately in Reduced mode")
  await setAppMotion("full")
  const timerEntryPromise = page.evaluate(() => new Promise(resolve => {
    const button = [...document.querySelectorAll("button")].find(item => item.getAttribute("aria-label") === "Timers" || item.textContent?.trim() === "Timers")
    if (!(button instanceof HTMLButtonElement)) throw new Error("Timers activity button is missing")
    const samples = []
    let startedAt = 0
    const capture = () => {
      if (!startedAt) { requestAnimationFrame(capture); return }
      const popover = document.querySelector('.activity-popover[aria-label="Timers"]')
      if (popover) {
        for (const animation of popover.getAnimations()) {
          if (animation.playState === "running") samples.push({ duration: animation.effect?.getTiming().duration, state: animation.playState, frames: animation.effect?.getKeyframes() })
        }
      }
      if (performance.now() - startedAt >= 230) return resolve(samples)
      requestAnimationFrame(capture)
    }
    button.addEventListener("click", () => { startedAt = performance.now(); requestAnimationFrame(capture) }, { once: true })
  }))
  await page.getByRole("button", { name: "Timers", exact: true }).click()
  const timerPopover = page.locator('.activity-popover[aria-label="Timers"]')
  await timerPopover.waitFor({ state: "visible" })
  const timerEntry = await timerEntryPromise
  assert(timerEntry.some(animation => animation.state === "running" && animation.duration >= 120 && animation.duration <= 220 && animation.frames.some(frame => Object.hasOwn(frame, "opacity")) && animation.frames.some(frame => Object.hasOwn(frame, "transform"))), `Full motion should animate the timer popover with opacity and transform: ${JSON.stringify(timerEntry)}`)
  const timerExitPromise = motionSamplesByAction(".activity-popover", "Close timers")
  await timerPopover.getByRole("button", { name: "Close timers", exact: true }).click()
  const timerSamples = await timerExitPromise
  await timerPopover.waitFor({ state: "detached" })
  assertAnimatedExit("Timer popover dismissal", timerSamples)
  await setAppMotion("reduced")
  await page.getByRole("button", { name: "Timers", exact: true }).click()
  const reducedTimerPopover = page.locator('.activity-popover[aria-label="Timers"]')
  await reducedTimerPopover.waitFor({ state: "visible" })
  const reducedTimerMotion = await reducedTimerPopover.evaluate(element => element.getAnimations().filter(animation => animation.playState === "running"))
  assert.equal(reducedTimerMotion.length, 0, "Reduced mode must suppress timer popover entrance motion")
  const timerDismissalPromise = dismissalTimeByAction(".activity-popover", "Close timers")
  await reducedTimerPopover.getByRole("button", { name: "Close timers", exact: true }).click()
  await reducedTimerPopover.waitFor({ state: "detached" })
  assert(await timerDismissalPromise < 160, "Reduced mode must skip full timer popover exit duration")
  checks.push("Timer popover enters and exits in Full; Reduced mode dismisses it immediately")
  await setAppMotion("full")
  await page.keyboard.press("Control+p")
  await page.getByRole("dialog").getByRole("button", { name: "Show project explorer", exact: true }).click()
  const explorer = page.getByRole("complementary", { name: "Project explorer", exact: true })
  await explorer.waitFor({ state: "visible" })
  await page.keyboard.press("Control+p")
  await page.getByRole("dialog").getByRole("button", { name: "Show AI work", exact: true }).click()
  const dock = page.getByRole("complementary", { name: "AI work panel", exact: true })
  await dock.waitFor({ state: "visible" })
  await setAppMotion("full")
  await page.getByRole("tab", { name: "Context", exact: true }).click()
  await page.waitForTimeout(24)
  const fullContextMotion = await page.locator(".assistant-panel[data-state=active]").evaluate(panel => ({
    animationName: getComputedStyle(panel).animationName,
    animations: panel.getAnimations().map(animation => ({ duration: animation.effect?.getTiming().duration, state: animation.playState })),
  }))
  assert(fullContextMotion.animationName.includes("assistant-panel-enter"), `Full motion should preserve the workbench panel cue: ${JSON.stringify(fullContextMotion)}`)
  await setAppMotion("reduced")
  await page.getByRole("tab", { name: "Activity", exact: true }).click()
  await page.waitForTimeout(24)
  const reducedActivityMotion = await page.locator(".assistant-panel[data-state=active]").evaluate(panel => ({
    animationName: getComputedStyle(panel).animationName,
    animations: panel.getAnimations().map(animation => ({ duration: animation.effect?.getTiming().duration, state: animation.playState })),
  }))
  assert(reducedActivityMotion.animationName === "none" && reducedActivityMotion.animations.length === 0, `Reduced motion should suppress workbench panel movement: ${JSON.stringify(reducedActivityMotion)}`)
  await setAppMotion("full")
  await page.getByRole("tab", { name: "Context", exact: true }).click()
  await page.waitForTimeout(220)
  checks.push("Workbench tab transitions run in Full and stop in Reduced mode")
  const dockExitPromise = motionSamplesByAction(".wb-dock", "Close AI work panel")
  await page.getByRole("button", { name: "Close AI work panel" }).click()
  const dockSamples = await dockExitPromise
  await dock.waitFor({ state: "detached" })
  assertAnimatedExit("AI work panel dismissal", dockSamples)
  await page.keyboard.press("Control+p")
  await page.getByRole("dialog").getByRole("button", { name: "Hide project explorer", exact: true }).waitFor({ state: "visible" })
  const explorerExitPromise = motionSamplesByAction(".wb-explorer", "Hide project explorer")
  await page.getByRole("dialog").getByRole("button", { name: "Hide project explorer", exact: true }).click()
  const explorerSamples = await explorerExitPromise
  await explorer.waitFor({ state: "detached" })
  assertAnimatedExit("Project explorer dismissal", explorerSamples)
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Workbench exit leaves a bounded viewport")
  checks.push("Explorer and dock exit without viewport overflow")

  await page.route("https://**/*", route => route.abort())
  await page.goto(`${origin}/tests/fixtures/ui-consistency.html?theme=dark&motion=full`, { waitUntil: "domcontentloaded", timeout: 90000 })
  await page.getByRole("navigation", { name: "Control room views" }).getByRole("button", { name: "Map", exact: true }).waitFor()
  const nav = page.getByRole("navigation", { name: "Control room views" })
  const talkButton = nav.getByRole("button", { name: "Talk", exact: true })
  const mapButton = nav.getByRole("button", { name: "Map", exact: true })
  await talkButton.click()
  await page.waitForFunction(() => !document.querySelector(".gods-eye-surface") && document.querySelectorAll(".control-room-view").length === 1)
  await mapButton.click()
  await page.waitForFunction(() => document.querySelector(".gods-eye-surface") && document.querySelectorAll(".control-room-view").length === 1)
  await page.waitForTimeout(220)
  const crossfade = await page.evaluate(async () => {
    const nav = [...document.querySelectorAll(".control-room-header nav button")].find(button => button.textContent?.trim() === "Talk")
    if (!(nav instanceof HTMLButtonElement)) throw new Error("The Talk mode navigation is missing")
    const samples = []
    const start = performance.now()
    const capture = () => {
      const views = [...document.querySelectorAll(".control-room-view")]
      for (const view of views) { const style = getComputedStyle(view); samples.push({ mode: view.querySelector(".gods-eye-surface") ? "map" : "console", opacity: Number(style.opacity), transform: style.transform, animations: view.getAnimations().map(animation => ({ duration: animation.effect?.getTiming().duration, iterations: animation.effect?.getTiming().iterations, state: animation.playState, frames: animation.effect?.getKeyframes() })) }) }
      if (performance.now() - start >= 230) return samples
      return new Promise(resolve => requestAnimationFrame(() => resolve(capture())))
    }
    const done = capture()
    nav.click()
    return await done
  })
  assert(crossfade.some(sample => sample.mode === "console") && crossfade.some(sample => sample.mode === "map"), `Map/console crossfade should retain both views during handoff: ${JSON.stringify(crossfade.slice(0, 6))}`)
  const finite = crossfade.flatMap(sample => sample.animations).find(animation => animation.state === "running")
  assert(finite && finite.duration >= 120 && finite.duration <= 220 && finite.iterations === 1, `Map/console handoff uses a finite motion cue: ${JSON.stringify(crossfade.slice(0, 6))}`)
  const handoffKeys = finite.frames.flatMap(frame => Object.keys(frame))
  const mapTransforms = crossfade.filter(sample => sample.mode === "map").map(sample => sample.transform)
  assert(handoffKeys.includes("opacity") && new Set(mapTransforms).size > 1, `Map/console handoff changes opacity and computed transform: ${JSON.stringify(crossfade.slice(0, 6))}`)
  await page.waitForFunction(() => !document.querySelector(".gods-eye-surface"))
  assert.equal(await page.locator(".control-room-view").count(), 1)
  await page.screenshot({ path: `${output}/map-console-full.png` })
  checks.push(`Map/console crossfade keeps both keyed surfaces and visibly changes computed transform during ${finite.duration}ms motion`)
  await page.goto(`${origin}/tests/fixtures/ui-consistency.html?theme=dark&motion=reduced`, { waitUntil: "domcontentloaded", timeout: 90000 })
  await page.getByRole("navigation", { name: "Control room views" }).waitFor()
  await mapButton.click()
  await page.waitForFunction(() => document.querySelector(".gods-eye-surface") && document.querySelectorAll(".control-room-view").length === 1)
  const reducedEntry = await page.evaluate(() => [...document.querySelectorAll(".control-room-view")].flatMap(view => view.getAnimations().map(animation => ({ state: animation.playState, duration: animation.effect?.getTiming().duration }))))
  assert(reducedEntry.every(animation => animation.duration === 0 || animation.state !== "running"), `Reduced map entry should skip full-duration movement: ${JSON.stringify(reducedEntry)}`)
  await talkButton.click()
  const reducedCrossfade = await page.evaluate(() => ({ views: document.querySelectorAll(".control-room-view").length, animations: [...document.querySelectorAll(".control-room-view")].flatMap(view => view.getAnimations().map(animation => ({ state: animation.playState, duration: animation.effect?.getTiming().duration, frames: animation.effect?.getKeyframes() }))) }))
  const reducedFades = reducedCrossfade.animations.filter(animation => animation.state === "running")
  assert(reducedFades.every(animation => {
    const animated = new Set(animation.frames.flatMap(frame => Object.keys(frame)).filter(key => ["opacity", "transform", "x", "y", "scale", "rotate"].includes(key)))
    return animation.duration >= 120 && animation.duration <= 220 && [...animated].every(property => property === "opacity")
  }), `Reduced map/console handoff may use only a short opacity fade: ${JSON.stringify(reducedCrossfade)}`)
  await page.waitForFunction(() => !document.querySelector(".gods-eye-surface"))
  checks.push("Reduced map/console handoff removes the departing map without a full-duration transform")

  await page.goto(`${origin}/?surface=console`, { waitUntil: "domcontentloaded", timeout: 90000 })
  const rail = page.getByRole("navigation", { name: "FRIDAY navigation" })
  await rail.getByRole("button", { name: "Talk", exact: true }).click()
  await setAppMotion("full")
  // App.tsx renders this fallback only for the browser label. Native FRIDAY
  // hosts the outside-app companion in its own window; this is DOM QA only.
  const notch = page.getByRole("complementary", { name: "FRIDAY command island", exact: true })
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("friday:reveal-notch", { detail: { durationMs: 30000 } })))
  await notch.waitFor({ state: "visible" })
  const notchDetailsToggle = notch.getByRole("button", { name: "Show voice and task status", exact: true })
  await notchDetailsToggle.click()
  const notchDetails = page.locator("#friday-notch-details")
  await notchDetails.waitFor({ state: "visible" })
  await page.keyboard.press("Escape")
  await notchDetails.waitFor({ state: "detached" })
  assert.equal(await notch.getByRole("button", { name: "Show voice and task status", exact: true }).getAttribute("aria-expanded"), "false")
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Show voice and task status", "Escape should return focus to the status toggle")
  checks.push("Browser-fallback Notch details close on Escape and restore keyboard focus")
  await notch.getByRole("button", { name: "Show voice and task status", exact: true }).click()
  await notchDetails.waitFor({ state: "visible" })
  await rail.getByRole("button", { name: "Settings", exact: true }).click()
  await notchDetails.waitFor({ state: "detached" })
  checks.push("Browser-fallback Notch details close on in-app navigation")
  await rail.getByRole("button", { name: "Talk", exact: true }).click()
  const historyToggle = page.getByRole("button", { name: "Toggle history panel" })
  const existingHistoryPanel = page.locator(".chat-history")
  if (await existingHistoryPanel.count()) {
    await existingHistoryPanel.getByRole("button", { name: "Close sidebar", exact: true }).click()
    await existingHistoryPanel.waitFor({ state: "detached" })
  }
  const historyEntryPromise = page.evaluate(() => new Promise(resolve => {
    const samples = []
    let start = 0
    const capture = () => {
      if (start) {
        const element = document.querySelector(".chat-history")
        if (element instanceof HTMLElement) {
          const style = getComputedStyle(element)
          samples.push({ opacity: Number(style.opacity), transform: style.transform, translate: style.translate, animations: element.getAnimations().map(animation => ({ duration: animation.effect?.getTiming().duration, state: animation.playState, frames: animation.effect?.getKeyframes() })) })
        }
        if (performance.now() - start >= 220) return resolve(samples)
      }
      requestAnimationFrame(capture)
    }
    document.addEventListener("click", event => {
      const button = event.target instanceof Element ? event.target.closest("button") : null
      if (button?.getAttribute("aria-label") !== "Toggle history panel") return
      start = performance.now()
      requestAnimationFrame(capture)
    }, { capture: true, once: true })
  }))
  await historyToggle.click()
  const history = page.getByRole("complementary", { name: "Conversation history" })
  await history.waitFor({ state: "visible" })
  const fullHistoryEntry = await historyEntryPromise
  const historyEntryAnimation = fullHistoryEntry.flatMap(sample => sample.animations).find(animation => animation.state === "running")
  const historyEntryTransform = fullHistoryEntry.map(sample => sample.transform).filter(value => value !== "none")
  assert(historyEntryAnimation && historyEntryAnimation.duration >= 120 && historyEntryAnimation.duration <= 220 && historyEntryAnimation.frames.some(frame => Object.hasOwn(frame, "opacity")) && new Set(historyEntryTransform).size > 1, `Full conversation-history entry should use finite opacity/transform motion: ${JSON.stringify(fullHistoryEntry.slice(0, 6))}`)
  const historyExitPromise = motionSamplesByAction(".chat-history", "Close sidebar")
  await history.getByRole("button", { name: "Close sidebar", exact: true }).click()
  const historyExitSamples = await historyExitPromise
  await history.waitFor({ state: "detached" })
  assertAnimatedExit("Conversation history dismissal", historyExitSamples)
  await setAppMotion("reduced")
  await historyToggle.click()
  await history.waitFor({ state: "visible" })
  const reducedHistoryEntry = await history.evaluate(element => element.getAnimations().map(animation => ({ duration: animation.effect?.getTiming().duration, state: animation.playState })))
  assert(reducedHistoryEntry.every(animation => animation.state !== "running" || animation.duration === 0), `Reduced conversation-history entry should not run full-duration motion: ${JSON.stringify(reducedHistoryEntry)}`)
  const reducedHistoryMotion = await history.evaluate(element => element.getAnimations().map(animation => ({ duration: animation.effect?.getTiming().duration, state: animation.playState })))
  assert(reducedHistoryMotion.every(animation => animation.state !== "running" || animation.duration === 0), `Reduced conversation history should not be animating when opened: ${JSON.stringify(reducedHistoryMotion)}`)
  const reducedHistoryDismissalPromise = dismissalTimeByAction(".chat-history", "Close sidebar")
  await history.getByRole("button", { name: "Close sidebar", exact: true }).click()
  await history.waitFor({ state: "detached" })
  const reducedHistoryDismissal = await reducedHistoryDismissalPromise
  assert(reducedHistoryDismissal < 160, `Reduced conversation history should dismiss immediately (${reducedHistoryDismissal.toFixed(1)}ms)`)
  assert(await page.locator(".chat-history").count() === 0, "Reduced conversation history should unmount after dismissal")
  checks.push("Conversation History enters and exits in Full; Reduced mode dismisses it immediately")

  await setAppMotion("full")
  await page.setViewportSize({ width: 390, height: 844 })
  const backdropEntryPromise = motionAtNextMount(".chat-history-backdrop")
  await historyToggle.click()
  await history.waitFor({ state: "visible" })
  const mobileHistoryLayout = await page.evaluate(() => {
    const history = document.querySelector(".chat-history")
    const close = history?.querySelector('button[aria-label="Close sidebar"]')
    const backdrop = document.querySelector(".chat-history-backdrop")
    const route = history?.closest(".workspace-route")
    if (!(history instanceof HTMLElement) || !(close instanceof HTMLElement) || !(backdrop instanceof HTMLElement) || !(route instanceof HTMLElement)) return null
    const historyBounds = history.getBoundingClientRect()
    const routeBounds = route.getBoundingClientRect()
    const closeBounds = close.getBoundingClientRect()
    const backdropBounds = backdrop.getBoundingClientRect()
    const closeTarget = document.elementFromPoint(closeBounds.left + closeBounds.width / 2, closeBounds.top + closeBounds.height / 2)?.closest("button")?.getAttribute("aria-label")
    return { historyTop: historyBounds.top, historyBottom: historyBounds.bottom, routeTop: routeBounds.top, routeBottom: routeBounds.bottom, closeTop: closeBounds.top, closeBottom: closeBounds.bottom, backdropTop: backdropBounds.top, backdropBottom: backdropBounds.bottom, viewportHeight: innerHeight, closeTarget }
  })
  assert(mobileHistoryLayout && Math.abs(mobileHistoryLayout.historyTop - mobileHistoryLayout.routeTop) <= 2 && Math.abs(mobileHistoryLayout.historyBottom - mobileHistoryLayout.routeBottom) <= 2 && Math.abs(mobileHistoryLayout.backdropTop - mobileHistoryLayout.routeTop) <= 2 && Math.abs(mobileHistoryLayout.backdropBottom - mobileHistoryLayout.routeBottom) <= 2 && mobileHistoryLayout.closeTop >= mobileHistoryLayout.routeTop && mobileHistoryLayout.closeBottom <= mobileHistoryLayout.viewportHeight && mobileHistoryLayout.closeTarget === "Close sidebar", `Mobile history drawer must fit its workspace route and keep its close control reachable: ${JSON.stringify(mobileHistoryLayout)}`)
  checks.push("Mobile conversation history and scrim fit the workspace route; close control remains reachable")
  const backdropEntry = await backdropEntryPromise
  const backdropEntryAnimation = backdropEntry.animations.find(animation => animation.state === "running")
  const backdropEntryKeys = backdropEntryAnimation?.frames.flatMap(frame => Object.keys(frame)) || []
  assert(backdropEntryAnimation && backdropEntryAnimation.duration >= 120 && backdropEntryAnimation.duration <= 220 && backdropEntryKeys.includes("opacity") && !backdropEntryKeys.some(key => ["transform", "translate", "x", "y", "scale"].includes(key)), `Full mobile history backdrop should use opacity-only motion: ${JSON.stringify(backdropEntry)}`)
  const backdropExitPromise = motionSamplesOnSurfaceClick(".chat-history-backdrop")
  await page.locator(".chat-history-backdrop").click({ position: await exposedHistoryBackdropPoint() })
  const backdropExitSamples = await backdropExitPromise
  await history.waitFor({ state: "detached" })
  const backdropExit = backdropExitSamples.flatMap(sample => sample.animations).find(animation => animation.state === "running")
  const backdropExitKeys = backdropExit?.frames.flatMap(frame => Object.keys(frame)) || []
  assert(backdropExitSamples.some(sample => sample.connected) && backdropExit && backdropExit.duration >= 120 && backdropExit.duration <= 220 && backdropExitKeys.includes("opacity") && !backdropExitKeys.some(key => ["transform", "translate", "x", "y", "scale"].includes(key)), `Full mobile history backdrop should fade out with opacity only: ${JSON.stringify(backdropExitSamples.slice(0, 6))}`)

  await setAppMotion("reduced")
  await historyToggle.click()
  await history.waitFor({ state: "visible" })
  const reducedBackdropMotion = await page.locator(".chat-history-backdrop").evaluate(element => element.getAnimations().map(animation => ({ duration: animation.effect?.getTiming().duration, state: animation.playState })))
  assert(reducedBackdropMotion.every(animation => animation.state !== "running" || animation.duration === 0), `Reduced mobile history backdrop should not run full-duration motion: ${JSON.stringify(reducedBackdropMotion)}`)
  const reducedBackdropDismissalPromise = dismissalTimeOnSurfaceClick(".chat-history-backdrop")
  await page.locator(".chat-history-backdrop").click({ position: await exposedHistoryBackdropPoint() })
  await history.waitFor({ state: "detached" })
  await page.locator(".chat-history-backdrop").waitFor({ state: "detached" })
  const reducedBackdropDismissal = await reducedBackdropDismissalPromise
  assert(reducedBackdropDismissal < 160, `Reduced mobile history backdrop should dismiss immediately (${reducedBackdropDismissal.toFixed(1)}ms)`)
  await page.setViewportSize({ width: 1440, height: 900 })
  checks.push("Mobile conversation-history scrim fades in/out in Full and skips motion in Reduced")

  const workspaceFlows = await verifyWorkspaceFlows()

  assert.deepEqual(errors, [])
  await writeFile(`${output}/report.json`, JSON.stringify({ checks, errors, wizardSamples, serviceSamples, toastSamples, dossierSamples, timerSamples, reducedMusicBeforeClose, reducedMusicDismissal, reducedMusicExitSamples, dockSamples, explorerSamples, crossfade, reducedCrossfade, historyExitSamples, reducedHistoryDismissal, fullHistoryEntry, backdropEntry, backdropExitSamples, reducedBackdropDismissal, ...workspaceFlows, limitations: ["Website Builder and ServiceWorkspace use actual components with mocked native IPC; no generator or native file action runs.", "Harness feedback is an isolated CSS contract, not a provider or native Harness session test.", "Notch assertions cover browser-fallback DOM rendering only. Native outside-app hover, click-through, foreground suppression, fullscreen, positioning and monitor behavior require a separate native verifier."] }, null, 2))
  console.log(JSON.stringify({ checks, errors }))
} catch (error) {
  await page.screenshot({ path: `${output}/failure.png` })
  await writeFile(`${output}/failure.json`, JSON.stringify({ error: String(error), errors, checks }, null, 2))
  throw error
} finally { await browser.close() }
}
