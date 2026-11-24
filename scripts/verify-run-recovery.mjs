import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const require = createRequire(path.resolve(process.argv[2] || "C:/Users/anesx/node_modules", "recovery-loader.js"))
const { chromium } = require("playwright")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1477"
const out = path.resolve(process.argv[5] || "scratch/command-center-2026-11-16/recovery-browser")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath })
const checks = [], errors = [], external = [], captures = []
const check = (name, passed) => { checks.push({ name, passed: Boolean(passed) }) }
async function fixture(width = 1280, theme = "dark") {
  const context = await browser.newContext({ viewport: { width, height: 960 } })
  const page = await context.newPage()
  page.on("pageerror", error => errors.push(error.message))
  page.on("request", request => { if (!request.url().startsWith(origin) && !request.url().startsWith("data:") && !request.url().startsWith("blob:")) external.push(request.url()) })
  await page.goto(`${origin}/tests/fixtures/run-recovery.html`, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => Boolean(window.runRecoveryFixture))
  await page.evaluate(theme => document.documentElement.setAttribute("data-theme", theme), theme)
  await page.getByRole("button", { name: "Check current file", exact: true }).waitFor()
  return { context, page }
}
async function capture(page, name) { const file = path.join(out, `${name}.png`); await page.screenshot({ path: file, fullPage: true }); captures.push(file) }
try {
  {
    const { context, page } = await fixture()
    check("Unreconciled work cannot continue", await page.getByRole("button", { name: "Continue with a fresh plan", exact: true }).isDisabled())
    await capture(page, "recorded-progress-dark")
    await page.evaluate(() => window.runRecoveryFixture.stale())
    await page.getByRole("button", { name: "Check current file", exact: true }).click()
    await page.getByRole("alert").waitFor()
    check("Changed progress asks for a fresh inspection", (await page.getByRole("alert").innerText()).includes("changed"))
    check("A stale check retains the continuation block", await page.getByRole("button", { name: "Continue with a fresh plan", exact: true }).isDisabled())
    await page.getByRole("button", { name: "Refresh", exact: true }).click()
    await page.waitForFunction(() => document.querySelector('[data-recovery-run] button') && !document.querySelector('[data-recovery-run] [role="alert"]'))
    await page.getByRole("button", { name: "Check current file", exact: true }).click()
    await page.waitForFunction(() => Array.from(document.querySelectorAll("button")).some(button => button.textContent.includes("Continue with a fresh plan") && !button.disabled))
    check("Only verified progress unlocks a fresh plan", await page.getByRole("button", { name: "Continue with a fresh plan", exact: true }).isEnabled())
    await page.getByRole("button", { name: "Continue with a fresh plan", exact: true }).click()
    await page.waitForFunction(() => window.runRecoveryFixture.calls.some(call => call.command === "continue_recovered_run"))
    const calls = await page.evaluate(() => window.runRecoveryFixture.calls)
    const continued = calls.find(call => call.command === "continue_recovered_run")
    check("Fresh request carries only original journal identity and displayed fingerprint", continued.args.runId === "original-run" && continued.args.expectedFingerprint === "b".repeat(64) && typeof continued.args.requestId === "string" && !Object.hasOwn(continued.args, "projectId"))
    await page.evaluate(() => { window.runRecoveryFixture.changeThread(); window.runRecoveryFixture.finish() })
    await page.waitForFunction(() => window.runRecoveryFixture.state().owner?.runId === "fresh-run")
    const state = await page.evaluate(() => window.runRecoveryFixture.state())
    check("Result retains original conversation and project", state.owner.threadId === "original-thread" && state.owner.projectId === "original-project")
    check("Changing conversations cannot redirect the answer", state.activeThreadId === "other-thread" && state.threads.find(thread => thread.id === "other-thread").messages.length === 0)
    check("Off-thread completion settles the visible contract", state.utterance.doing === null && state.utterance.result.show.includes("original client"))
    check("The original answer is saved in the original thread", state.threads.find(thread => thread.id === "original-thread").messages.at(-1).show.includes("original client"))
    check("Previously continued work cannot launch twice", await page.getByRole("button", { name: "Continue with a fresh plan", exact: true }).isDisabled())
    check("Continued work has a direct opening action", await page.getByRole("button", { name: "Open continued work", exact: true }).isVisible())
    check("Recovery never re-submits the old request or writes a file from the UI", !calls.some(call => ["submit_utterance", "fs.write", "shell.run", "piper_speak"].includes(call.command)))
    await capture(page, "continued-progress-dark")
    await context.close()
  }
  {
    const { context, page } = await fixture(360, "light")
    await page.evaluate(() => window.runRecoveryFixture.unsupported())
    await page.getByText("This external action has no supported independent outcome verifier.", { exact: false }).waitFor()
    check("Unsupported external outcomes remain unresolved", await page.getByRole("button", { name: "Continue with a fresh plan", exact: true }).isDisabled())
    check("UI cannot assert an unsupported action succeeded", await page.getByRole("button", { name: "Check current file", exact: true }).count() === 0)
    check("Recovery fits a narrow pane", await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
    await capture(page, "unsupported-narrow-light")
    await context.close()
  }
  {
    const { context, page } = await fixture()
    await page.getByRole("button", { name: "Check current file", exact: true }).click()
    await page.getByRole("button", { name: "Continue with a fresh plan", exact: true }).click()
    await page.waitForFunction(() => window.runRecoveryFixture.calls.some(call => call.command === "continue_recovered_run"))
    await page.evaluate(() => window.runRecoveryFixture.cancel())
    check("Stop targets the announced fresh run", await page.evaluate(() => window.runRecoveryFixture.calls.some(call => call.command === "cancel_run" && call.args.runId === "fresh-run")))
    await page.evaluate(() => window.runRecoveryFixture.finish())
    await page.waitForFunction(() => !Array.from(document.querySelectorAll("button")).some(button => button.textContent.includes("Preparing a fresh plan")))
    const state = await page.evaluate(() => window.runRecoveryFixture.state())
    check("A delayed result cannot revive cancelled work", !state.threads.find(thread => thread.id === "original-thread").messages.some(message => message.role === "assistant") && state.utterance.result === null)
    await capture(page, "cancelled-continuation")
    await context.close()
  }
  check("No browser exceptions", errors.length === 0)
  check("No external requests", external.length === 0)
  const report = { checks, errors, external, captures, boundary: "Native IPC is mocked. Actual restart, journal verification, no-replay and approval behavior require supported native tests." }
  await writeFile(path.join(out, "report.json"), JSON.stringify(report, null, 2))
  if (checks.some(check => !check.passed)) throw new Error(`Failed recovery checks: ${checks.filter(check => !check.passed).map(check => check.name).join(", ")}`)
  console.log(JSON.stringify({ passed: checks.length, errors: errors.length, captures: captures.length, report: path.join(out, "report.json") }))
} finally { await browser.close() }
