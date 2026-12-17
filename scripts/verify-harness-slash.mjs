import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const [moduleRoot, executablePath, originValue, outputPath] = process.argv.slice(2)
if (!moduleRoot || !executablePath || !originValue || !outputPath) throw new Error("Usage: node scripts/verify-harness-slash.mjs <playwright-node_modules> <chromium-exe> <owned-loopback-origin> <output-directory>")
const origin = new URL(originValue)
if (origin.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(origin.hostname) || origin.pathname !== "/" || origin.search || origin.hash || origin.username || origin.password) throw new Error("Use an exact owned loopback HTTP origin")
const { chromium } = createRequire(path.resolve(moduleRoot, "fixture-loader.cjs"))("playwright")
const output = path.resolve(outputPath)
await mkdir(output, { recursive: true })
const checks = [], errors = [], consoleErrors = [], externalRequests = []
const check = (label, value, details) => {
  checks.push({ label, passed: Boolean(value), ...(details === undefined ? {} : { details }) })
  console.log(`${value ? "PASS" : "FAIL"} ${label}`)
}
let browser, context, page, finalSnapshot
try {
  browser = await chromium.launch({ executablePath, headless: true })
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" })
  await context.route("**/*", async route => {
    const target = new URL(route.request().url())
    if (["http:", "https:"].includes(target.protocol) && target.origin !== origin.origin) {
      externalRequests.push(target.href); await route.abort("blockedbyclient")
    } else await route.continue()
  })
  page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on("pageerror", error => errors.push(error.message))
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()) })
  await page.goto(`${origin.origin}/tests/fixtures/harness-slash.html`, { waitUntil: "domcontentloaded", timeout: 120000 })
  await page.waitForFunction(() => window.harnessSlashFixture?.snapshot().ready && document.querySelector("#dsh-prompt"))
  const prompt = page.locator("#dsh-prompt"), send = page.getByRole("button", { name: "Send prompt", exact: true })
  const snapshot = () => page.evaluate(() => window.harnessSlashFixture.snapshot())
  const submits = state => state.calls.filter(call => call.command === "submit_utterance" || call.command === "dsh_session_prompt" || /_submit$/.test(call.command))
  for (const [command, view] of [["/folders", "directory"], ["/ToDaY", "today"]]) {
    await prompt.fill(command)
    await send.click()
    await page.waitForFunction(expected => window.harnessSlashFixture.snapshot().navigations.at(-1)?.view === expected && document.querySelector("#dsh-prompt").value === "", view)
    const state = await snapshot(), navigation = state.navigations.at(-1)
    check(`${command} opens the exact global route`, navigation?.projectId === "" && navigation?.view === view && JSON.parse(state.savedNavigation).view === view, navigation)
    check(`${command} consumes only its submitted command draft`, await prompt.inputValue() === "")
    check(`${command} never queues work or creates a temporary project card`, submits(state).length === 0 && state.artifacts.length === 0, submits(state))
  }
  await prompt.fill("/tasks First line\nSecond line stays with this folder.")
  await send.click()
  await page.waitForFunction(() => window.harnessSlashFixture.snapshot().artifacts.length === 1 && document.querySelector("#dsh-prompt").value === "")
  const staged = await snapshot(), card = staged.artifacts[0]
  check("Existing project command stages its exact brief and captured destination", card.payload.kind === "tool" && card.payload.commandId === "tasks" && card.payload.brief === "First line\nSecond line stays with this folder." && card.projectId === "slash-folder" && card.expectedProjectRoot === "C:/Fixture/Slash" && card.conversation.kind === "harness" && card.conversation.id === "slash-session", card)
  check("Staging still leaves global navigation and native execution unchanged", staged.navigations.length === 2 && submits(staged).length === 0)
  await prompt.fill("/code const release = 'review first'")
  await send.click()
  await page.waitForFunction(() => window.harnessSlashFixture.snapshot().artifacts.length === 2)
  const code = (await snapshot()).artifacts[1]
  check("Existing code command still creates a code draft", code.payload.kind === "file" && code.payload.format === "code" && code.payload.content === "const release = 'review first'")
  const ordinaryDraft = "Please keep this ordinary request.\nThe second line is still editable."
  await prompt.fill(ordinaryDraft)
  check("Ordinary typing keeps its complete draft before submission", await prompt.inputValue() === ordinaryDraft && (await snapshot()).navigations.length === 2)
  await send.click()
  await page.getByRole("alert").filter({ hasText: "Synthetic prompt boundary reached" }).waitFor()
  const ordinary = await snapshot(), ordinaryCalls = submits(ordinary)
  check("Ordinary prompts retain the exact existing dispatch path", ordinaryCalls.length === 1 && ordinaryCalls[0].command === "dsh_session_prompt" && ordinaryCalls[0].args.text === ordinaryDraft && ordinaryCalls[0].args.sessionId === "slash-session" && ordinaryCalls[0].args.expectedRuntimeId === "slash-runtime", ordinaryCalls)
  check("A refused ordinary send keeps every typed character", await prompt.inputValue() === ordinaryDraft && ordinary.navigations.length === 2)
  const notExact = "/today Keep this text as an instruction, not navigation."
  await prompt.fill(notExact)
  await send.click()
  await page.waitForFunction(() => window.harnessSlashFixture.snapshot().calls.filter(call => call.command === "dsh_session_prompt").length === 2)
  await send.waitFor({ state: "visible" })
  finalSnapshot = await snapshot()
  check("A global command with trailing prose is never silently consumed", await prompt.inputValue() === notExact && finalSnapshot.navigations.length === 2 && submits(finalSnapshot).at(-1)?.args.text === notExact)
  check("No unexpected native IPC was allowed", finalSnapshot.unexpected.length === 0, finalSnapshot.unexpected)
  check("No browser exceptions or console errors", errors.length === 0 && consoleErrors.length === 0, { errors, consoleErrors })
  check("No external request left the owned loopback origin", externalRequests.length === 0, externalRequests)
  await page.screenshot({ path: path.join(output, "harness-slash-final.png"), fullPage: true })
} catch (failure) {
  check("Harness slash acceptance completed", false, failure.stack || String(failure))
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, "harness-slash-failure.png"), fullPage: true }).catch(() => {})
} finally {
  if (context) await context.close()
  if (browser) await browser.close()
  await writeFile(path.join(output, "report.json"), JSON.stringify({ scope: "Actual HarnessPanel sendPrompt and destination checks with synthetic native reads and rejecting model boundary. No provider, process or Windows runtime acceptance.", checks, errors, consoleErrors, externalRequests, finalSnapshot }, null, 2))
}
const failed = checks.filter(value => !value.passed)
console.log(JSON.stringify({ checks: checks.length, passed: checks.length - failed.length, failed: failed.length, output }))
if (failed.length) process.exitCode = 1
