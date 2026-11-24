import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"

const require = createRequire(path.resolve(process.argv[2] || "C:/Users/anesx/node_modules", "email-verifier-loader.js"))
const { chromium } = require("playwright")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1475"
const out = path.resolve(process.argv[5] || "scratch/email-composition-2026-11-13/rendered")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath })
const page = await browser.newPage({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true, reducedMotion: "reduce" })
page.setDefaultTimeout(20000)
const checks = [], errors = [], screenshots = [], downloads = [], remoteRequests = [], layoutEvidence = [], motionEvidence = []
page.on("pageerror", error => errors.push(error.message))
page.on("request", request => { if (/^https?:/.test(request.url()) && !["127.0.0.1", "localhost"].includes(new URL(request.url()).hostname)) remoteRequests.push(request.url()) })
const check = (name, condition) => { assert.ok(condition, name); checks.push(name) }
const region = () => page.getByRole("region", { name: "Project email composer", exact: true })
const field = name => region().getByLabel(name, { exact: true })
const click = name => region().getByRole("button", { name, exact: true }).click()
const notice = text => region().getByRole("status").filter({ hasText: text }).waitFor()
const shot = async name => { const target = path.join(out, `${name}.png`); await page.screenshot({ path: target, fullPage: true }); screenshots.push(target) }
const download = async (label, button = "Download email file") => {
  const pending = page.waitForEvent("download"); await click(button)
  const result = await pending, target = path.join(out, label); await result.saveAs(target); downloads.push(target)
  return { text: await readFile(target, "utf8"), filename: result.suggestedFilename() }
}
const newDraft = async () => { await click("New email"); if (await page.getByRole("dialog").count()) await page.getByRole("button", { name: "Discard and continue", exact: true }).click() }
const decode = text => { const [headers, body] = text.split("\r\n\r\n"); return { headers, subject: [...headers.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map(match => Buffer.from(match[1], "base64").toString("utf8")).join(""), body: Buffer.from(body.replace(/\s/g, ""), "base64").toString("utf8") } }
const inspectBento = async label => {
  const evidence = await region().evaluate(element => {
    const rect = selector => {
      const target = element.querySelector(selector)
      if (!target) return null
      const { x, y, width, height, right, bottom } = target.getBoundingClientRect()
      return { x, y, width, height, right, bottom }
    }
    const controls = [...element.querySelectorAll("button,input,textarea")].filter(target => target.getClientRects().length && getComputedStyle(target).visibility !== "hidden").map(target => {
      const box = target.getBoundingClientRect()
      return { name: target.getAttribute("aria-label") || target.labels?.[0]?.textContent?.trim() || target.textContent?.trim(), width: box.width, height: box.height, left: box.left, right: box.right }
    })
    const grid = element.querySelector(".email-bento-grid")
    return {
      viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth,
      gridDisplay: grid ? getComputedStyle(grid).display : null,
      columns: grid ? getComputedStyle(grid).gridTemplateColumns : null,
      cards: [".email-envelope-card", ".email-message-card", ".email-insight-card", ".email-output-card"].map(selector => ({ selector, count: element.querySelectorAll(selector).length, rect: rect(selector) })),
      envelope: rect(".email-envelope-card"), message: rect(".email-message-card"), textarea: rect(".email-body-field textarea"), controls,
      undersized: controls.filter(control => control.width < 39.5 || control.height < 39.5),
      overflow: controls.filter(control => control.left < -.5 || control.right > innerWidth + .5),
    }
  })
  layoutEvidence.push({ label, ...evidence })
  return evidence
}
const readiness = () => region().locator(".email-readiness-segment").evaluateAll(elements => elements.map(element => element.dataset.complete))
const captureRemountMotion = async mode => {
  await page.emulateMedia({ reducedMotion: mode })
  const evidence = await page.evaluate(async () => {
    const seen = new Map()
    const start = performance.now()
    window.emailFixture.remount()
    while (performance.now() - start < 520) {
      await new Promise(resolve => requestAnimationFrame(resolve))
      const root = document.querySelector(".email-composer")
      for (const animation of root?.getAnimations({ subtree: true }) ?? []) {
        if (seen.has(animation)) continue
        const effect = animation.effect, timing = effect?.getTiming()
        seen.set(animation, { duration: timing?.duration, delay: timing?.delay, iterations: timing?.iterations, easing: timing?.easing, frames: effect?.getKeyframes() })
      }
    }
    return { observed: [...seen.values()], runningAfter: document.querySelector(".email-composer")?.getAnimations({ subtree: true }).filter(animation => animation.playState === "running" || animation.pending).length ?? 0 }
  })
  motionEvidence.push({ mode, ...evidence })
  return evidence
}
try {
  await page.goto(`${origin}/tests/fixtures/email-composer.html`, { waitUntil: "domcontentloaded", timeout: 90000 })
  await region().waitFor()
  check("starts without fake contacts, account or sent messages", await field("From").inputValue() === "" && await field("To").inputValue() === "" && await page.evaluate(() => window.emailFixture.items.length === 0))
  const desktopBento = await inspectBento("empty-light-desktop")
  check("desktop bento separates envelope message checks and actions with a larger editing canvas", desktopBento.gridDisplay === "grid" && desktopBento.columns.split(" ").length > 1 && desktopBento.cards.every(card => card.count === 1 && card.rect.width > 0) && desktopBento.message.width * desktopBento.message.height > desktopBento.envelope.width * desktopBento.envelope.height * 1.5 && desktopBento.textarea.height >= 320)
  check("desktop draft controls all have at least 40px usable targets", desktopBento.undersized.length === 0 && desktopBento.overflow.length === 0)
  const emptyReadiness = await readiness()
  check("empty draft checks show four incomplete requirements", emptyReadiness.length === 4 && emptyReadiness.every(value => value === "false"))
  await shot("email-light-desktop-empty")
  const normalMotion = await captureRemountMotion("no-preference")
  const allowedFrameKeys = new Set(["offset", "computedOffset", "easing", "composite", "opacity", "transform"])
  check("bento entrance uses observed finite 120–220ms transform and opacity motion", normalMotion.observed.length > 0 && normalMotion.observed.every(animation => animation.iterations === 1 && animation.duration >= 120 && animation.duration <= 220 && animation.delay === 0 && animation.frames.every(frame => Object.keys(frame).every(key => allowedFrameKeys.has(key)))))
  check("bento motion uses the approved easing curve", normalMotion.observed.every(animation => [animation.easing, ...animation.frames.map(frame => frame.easing)].some(easing => easing?.replace(/\s/g, "") === "cubic-bezier(0.22,1,0.36,1)")))
  check("bento motion settles without an idle loop", normalMotion.runningAfter === 0)
  const normalMeterTransitions = await region().locator(".email-readiness-fill").evaluateAll(elements => elements.map(element => { const style = getComputedStyle(element); return { property: style.transitionProperty, duration: style.transitionDuration, easing: style.transitionTimingFunction } }))
  motionEvidence.push({ mode: "no-preference", meterTransitions: normalMeterTransitions })
  check("essentials feedback only transitions transform and opacity within the latency budget", normalMeterTransitions.length === 4 && normalMeterTransitions.every(transition => transition.property.split(",").every(property => ["transform", "opacity"].includes(property.trim())) && transition.duration.split(",").every(duration => parseFloat(duration) >= .12 && parseFloat(duration) <= .22) && transition.easing.replace(/\s/g, "").split(/,(?=cubic-bezier)/).every(easing => easing === "cubic-bezier(0.22,1,0.36,1)")))
  const reducedMotion = await captureRemountMotion("reduce")
  check("system reduced motion removes noninstant bento animation", reducedMotion.runningAfter === 0 && reducedMotion.observed.every(animation => animation.duration === 0))
  const reducedMeterTransitions = await region().locator(".email-readiness-fill").evaluateAll(elements => elements.map(element => { const style = getComputedStyle(element); return { property: style.transitionProperty, duration: style.transitionDuration } }))
  motionEvidence.push({ mode: "reduce", meterTransitions: reducedMeterTransitions })
  check("system reduced motion collapses essentials feedback to instant opacity-only changes", reducedMeterTransitions.length === 4 && reducedMeterTransitions.every(transition => ["none", "opacity"].includes(transition.property) && transition.duration.split(",").every(value => parseFloat(value) <= .00001)))
  const subject = "Proposition · مقترح · café 😀", body = "Bonjour,\n\nمرحبا · <script>alert('literal')</script> & https://client.example\nBcc: literal body text."
  await field("From").fill("sender@example.com")
  check("live essentials update independently as sender is supplied", JSON.stringify(await readiness()) === JSON.stringify(["true", "false", "false", "false"]))
  await field("Cc").fill("reviewer@example.com")
  check("recipient essential includes supplied Cc without implying delivery", JSON.stringify(await readiness()) === JSON.stringify(["true", "true", "false", "false"]) && await page.evaluate(() => window.emailFixture.items.length === 0))
  await field("To").fill("owner@example.com, second@example.com"); await field("Bcc").fill("private@example.com"); await field("Subject").fill(subject); await field("Message").fill(body)
  check("live draft checks reflect all four supplied requirements", (await readiness()).every(value => value === "true"))
  await field("Message").focus()
  await field("Message").evaluate(element => { element.dataset.verifierNode = "message-field"; element.setSelectionRange(element.value.length, element.value.length) })
  await field("Message").press("ArrowLeft")
  const caret = await field("Message").evaluate(element => element.selectionStart)
  await field("Subject").fill(`${subject}x`); await field("Subject").fill(subject)
  check("editing other fields preserves the message node and selection", await field("Message").evaluate((element, expected) => element.dataset.verifierNode === "message-field" && element.selectionStart === expected, caret))
  check("edits create exact owned recovery before saving", await page.evaluate(() => JSON.parse(window.emailFixture.recoveries[0]).draft.body) === body)
  const exported = await download("email-fr-ar.eml"), message = decode(exported.text)
  check("actual UTF-8 MIME download preserves French Arabic subject and literal body", message.subject === subject && message.body === body.replace(/\n/g, "\r\n") && exported.filename.endsWith(".eml"))
  check("local draft export carries exact sender and all supplied recipients", message.headers.includes("From: sender@example.com") && message.headers.includes("Cc: reviewer@example.com") && message.headers.includes("Bcc: private@example.com"))
  check("file export does not save or change the draft", await page.evaluate(() => window.emailFixture.items.length === 0 && JSON.parse(window.emailFixture.recoveries[0]).draft.body) === body)
  await click("Copy draft"); await notice("copied as plain text")
  check("copy uses exact editable text and private draft Bcc", await page.evaluate(() => window.emailFixture.copied.includes("Bcc: private@example.com") && window.emailFixture.copied.endsWith(document.querySelector("textarea").value)))
  await click("Refine with FRIDAY"); await notice("prepared for review")
  check("refinement stages a quoted project-owned draft without sending or replacing its body", await page.evaluate(() => window.emailFixture.requests.length === 1 && window.emailFixture.requests[0].projectId === window.emailFixture.firstId && window.emailFixture.requests[0].sourceIds.length === 0 && window.emailFixture.requests[0].request.includes("Do not send") && document.querySelector("textarea").value.includes("<script>")))
  await click("Save draft"); await notice("saved on this device")
  check("save records owned draft and clears only its matching recovery", await page.evaluate(() => window.emailFixture.items.length === 1 && window.emailFixture.items[0].projectId === window.emailFixture.firstId && window.emailFixture.recoveries[0] === null))
  await shot("email-light-desktop"); await page.getByRole("button", { name: "Fixture theme", exact: true }).click(); await shot("email-dark-desktop")
  const darkDesktop = await inspectBento("saved-dark-desktop")
  check("dark desktop retains readable canvas and usable grouped actions", darkDesktop.textarea.height >= 320 && darkDesktop.undersized.length === 0 && darkDesktop.overflow.length === 0)
  await page.evaluate(() => window.emailFixture.decorateSaved()); await page.getByRole("button", { name: "Fixture remount", exact: true }).click(); await region().waitFor()
  await region().getByRole("button", { name: new RegExp(subject.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).click()
  await field("Message").fill("Edited with existing metadata"); await click("Save draft"); await notice("saved on this device")
  check("editing preserves saved origin and priority metadata", await page.evaluate(() => window.emailFixture.items[0].priority === "high" && window.emailFixture.items[0].origin.messageId === "original-message"))
  await field("Message").fill("My unsaved changed body"); await page.evaluate(() => window.emailFixture.changeSaved())
  check("stale saved record disables replacement without deleting unsaved text", await region().getByRole("button", { name: "Save draft", exact: true }).isDisabled() && await field("Message").inputValue() === "My unsaved changed body")
  await click("Save as new email"); await notice("saved on this device")
  check("save-as-new preserves both newer saved body and current unsaved body", await page.evaluate(() => window.emailFixture.items.length === 2 && window.emailFixture.items.some(item => JSON.parse(item.description).body === "Newer saved body") && window.emailFixture.items.some(item => JSON.parse(item.description).body === "My unsaved changed body")))
  await newDraft(); await field("Subject").fill("Failure retained"); await field("Message").fill("My exact failed save text"); await page.evaluate(() => window.emailFixture.failWrites(true)); await click("Save draft")
  await region().getByRole("alert").filter({ hasText: "Fixture storage failure" }).waitFor()
  check("failed save retains text and recovery without publishing a phantom record", await field("Message").inputValue() === "My exact failed save text" && await page.evaluate(() => window.emailFixture.items.length === 2 && JSON.parse(window.emailFixture.recoveries[0]).draft.body === "My exact failed save text"))
  await page.evaluate(() => window.emailFixture.failWrites(false)); await click("Save draft"); await notice("saved on this device")
  await page.evaluate(() => window.emailFixture.failClipboard(true)); await click("Copy draft"); await region().getByRole("alert").filter({ hasText: "clipboard failure" }).waitFor()
  check("clipboard failure keeps saved and editable text intact", await field("Message").inputValue() === "My exact failed save text")
  await page.evaluate(() => window.emailFixture.failClipboard(false))
  await newDraft(); await field("Subject").fill("Incomplete email"); await field("Message").fill("Incomplete but durable العربية")
  await click("Download email file"); await region().getByRole("alert").filter({ hasText: "sender email address" }).waitFor()
  check("incomplete export fails clearly while leaving draft and recovery intact", await field("Message").inputValue() === "Incomplete but durable العربية" && await page.evaluate(() => JSON.parse(window.emailFixture.recoveries[0]).draft.body.includes("العربية")))
  await page.getByRole("button", { name: "Fixture remount", exact: true }).click(); await region().waitFor()
  check("remount restores exact unfinished draft fields", await field("Subject").inputValue() === "Incomplete email" && await field("Message").inputValue() === "Incomplete but durable العربية")
  await page.setViewportSize({ width: 390, height: 844 })
  const bounds = await page.evaluate(() => ({ viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth, editor: document.querySelector(".email-editor").getBoundingClientRect().right }))
  check("390px email pane keeps fields and export actions reachable without horizontal overflow", bounds.scrollWidth <= bounds.viewport + 1 && bounds.editor <= bounds.viewport + 1 && await region().getByRole("button", { name: "Download email file", exact: true }).isVisible())
  await shot("email-dark-narrow-arabic"); await page.getByRole("button", { name: "Fixture theme", exact: true }).click(); await shot("email-light-narrow-arabic")
  await page.setViewportSize({ width: 415, height: 896 })
  for (const theme of ["light", "dark"]) {
    if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) await page.getByRole("button", { name: "Fixture theme", exact: true }).click()
    const narrowBento = await inspectBento(`incomplete-${theme}-415px`)
    check(`415px ${theme} bento stacks every useful card without horizontal overflow`, narrowBento.scrollWidth <= narrowBento.viewport + 1 && narrowBento.cards.every(card => card.count === 1 && card.rect.width > 0 && card.rect.right <= narrowBento.viewport + 1) && narrowBento.overflow.length === 0)
    check(`415px ${theme} controls retain at least 40px usable targets`, narrowBento.undersized.length === 0)
    await shot(`email-${theme}-415px-arabic`)
  }
  await page.evaluate(() => window.emailFixture.corruptRecovery()); await page.getByRole("button", { name: "Fixture remount", exact: true }).click(); await region().waitFor()
  check("corrupt recovery is preserved and blocks overwriting fields", await field("Message").isDisabled() && await page.evaluate(() => window.emailFixture.recoveries[0] === "{invalid recovery"))
  const recovered = await download("email-corrupt-recovery.json", "Export recovery")
  check("recovery export downloads original corrupt bytes", recovered.text === "{invalid recovery")
  await click("Discard recovery"); await page.getByRole("button", { name: "Discard and continue", exact: true }).click()
  check("explicit recovery discard reopens a blank editable composer", !await field("Message").isDisabled() && await field("Message").inputValue() === "")
  await page.setViewportSize({ width: 1440, height: 1040 }); await field("Subject").fill("Held original project"); await field("Message").fill("Save stays in original project")
  await page.evaluate(() => window.emailFixture.holdQueue()); await click("Save draft")
  check("pending save shows actual working state and prevents concurrent edits", await region().getAttribute("aria-busy") === "true" && await region().locator('.email-draft-state[data-working="true"]').innerText() === "Working" && await field("Message").isDisabled() && await region().getByRole("button", { name: "Save draft", exact: true }).isDisabled())
  await page.getByRole("button", { name: "Fixture switch project", exact: true }).click()
  await field("Message").waitFor(); check("project switch shows its own fresh composer while save waits", await field("Message").inputValue() === "")
  await page.evaluate(() => window.emailFixture.releaseQueue())
  await page.waitForFunction(() => window.emailFixture.items.some(item => item.title === "Held original project"))
  check("delayed save stays with originating project and leaks no notice into the new editor", await page.evaluate(() => window.emailFixture.items.find(item => item.title === "Held original project").projectId === window.emailFixture.firstId && window.emailFixture.recoveries[0] === null) && await region().getByRole("status").count() === 0 && await field("Message").inputValue() === "")
  await field("Message").fill("Current second-project text"); await page.evaluate(() => window.emailFixture.replaceRecovery()); await field("Message").fill("Keep current inline edits")
  check("newer recovery cannot be overwritten by a stale editor", await page.evaluate(() => JSON.parse(window.emailFixture.recoveries[1]).draft.body === "Retained from other editor") && await field("Message").inputValue() === "Keep current inline edits")
  await click("Open latest recovery"); await page.getByRole("button", { name: "Discard and continue", exact: true }).click()
  check("explicit recovery reopen restores newer bytes without deleting them", await field("Message").inputValue() === "Retained from other editor" && await page.evaluate(() => JSON.parse(window.emailFixture.recoveries[1]).draft.subject === "Newer editor recovery"))
  await page.getByRole("button", { name: "Fixture switch project", exact: true }).click(); await region().waitFor()
  await field("Subject").fill("Dialog retained draft"); await field("Message").fill("Keep while choosing a saved email")
  await region().getByRole("button", { name: /^Failure retained/ }).click(); await page.getByRole("dialog").waitFor()
  await page.evaluate(() => window.emailFixture.changeNamed("Failure retained", "Latest saved body while dialog is open"))
  await page.getByRole("button", { name: "Discard and continue", exact: true }).click()
  check("confirming open rereads latest exact saved email after dialog-time edits", await field("Message").inputValue() === "Latest saved body while dialog is open")
  await field("Message").fill("Do not drop current text when the target disappears")
  const recoveryBeforeDelete = await page.evaluate(() => window.emailFixture.recoveries[0])
  await region().getByRole("button", { name: /^Changed elsewhere/ }).click(); await page.getByRole("dialog").waitFor()
  await page.evaluate(() => window.emailFixture.deleteNamed("Changed elsewhere"))
  await page.getByRole("button", { name: "Discard and continue", exact: true }).click()
  check("deleted dialog target preserves current text and exact recovery", await field("Message").inputValue() === "Do not drop current text when the target disappears" && await page.evaluate(() => window.emailFixture.recoveries[0]) === recoveryBeforeDelete)
  check("missing dialog target closes preview and exposes a retained-draft error", await page.getByRole("dialog").count() === 0 && await region().getByRole("alert").filter({ hasText: "no longer available" }).count() === 1)
  const routeRecovery = await page.evaluate(() => window.emailFixture.recoveries[0])
  await page.evaluate(() => window.emailFixture.navigateEmail("Held original project")); await page.getByRole("dialog").waitFor()
  check("mounting an exact saved-note route offers review while retaining a different unfinished email", await page.evaluate(() => document.querySelector(".email-body-field textarea").value) === "Do not drop current text when the target disappears" && await page.evaluate(() => window.emailFixture.recoveries[0]) === routeRecovery)
  await page.getByRole("button", { name: "Keep editing", exact: true }).click()
  check("declining routed draft replacement keeps original recovery", await field("Message").inputValue() === "Do not drop current text when the target disappears" && await page.evaluate(() => window.emailFixture.recoveries[0]) === routeRecovery)
  await page.evaluate(() => window.emailFixture.navigateEmail("Held original project")); await page.getByRole("dialog").waitFor()
  await page.getByRole("button", { name: "Discard and continue", exact: true }).click()
  check("confirming routed draft opens exact requested item without modifying saved emails", await field("Message").inputValue() === "Save stays in original project" && await page.evaluate(() => window.emailFixture.recoveries[0] === null))
  await field("Message").fill("Recovery for the exact routed email")
  await page.getByRole("button", { name: "Fixture remount", exact: true }).click(); await region().waitFor()
  check("routing to the same recovered email restores its edits without a discard prompt", await page.getByRole("dialog").count() === 0 && await field("Message").inputValue() === "Recovery for the exact routed email")
  check("composer performs no remote requests or runtime exceptions", errors.length === 0 && remoteRequests.length === 0)
  await writeFile(path.join(out, "report.json"), JSON.stringify({ checks, count: checks.length, errors, remoteRequests, screenshots, downloads, layoutEvidence, motionEvidence, limits: "Browser persistence and native protocol unit checks; installed Windows save/download/account behavior not exercised." }, null, 2))
  console.log(JSON.stringify({ passed: checks.length, errors, remoteRequests, report: path.join(out, "report.json") }))
} catch (failure) {
  await shot("email-failure")
  await writeFile(path.join(out, "failure.json"), JSON.stringify({ checks, errors, remoteRequests, failure: String(failure), screenshots, downloads, layoutEvidence, motionEvidence }, null, 2))
  throw failure
} finally { await browser.close() }
