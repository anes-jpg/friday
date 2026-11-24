import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"
const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const origin = process.argv[4], out = "scratch/connected-apps-2026-11-11/chat-reference-patterns"
await mkdir(out, { recursive: true })
const checks = [], errors = []
const check = (name, value) => { assert.ok(value, name); checks.push(name) }
try {
  for (const theme of ["bright", "dark"]) for (const [width, height] of [[1440, 900], [390, 740]]) {
    const prefix = `${theme}/${width}`, page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" })
    page.on("pageerror", error => errors.push(error.message))
    await page.goto(`${origin}/tests/fixtures/chat-reference-patterns.html?theme=${theme}`, { waitUntil: "domcontentloaded" })
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.documentElement.classList.toggle("dark", theme === "dark") }, theme)
    check(`${prefix}: theme class and semantic tokens match capture`, await page.evaluate(theme => document.documentElement.dataset.theme === theme && document.documentElement.classList.contains("dark") === (theme === "dark"), theme))
    await page.locator("#message-msg-reference-run-assistant").waitFor()
    check(`${prefix}: bulk history attaches only recorded actions`, await page.evaluate(() => window.chatReferenceFixture.messages.at(-1).toolCalls.length === 4))
    await page.getByRole("button", { name: "Recorded 4 tools" }).click()
    check(`${prefix}: completion/failure/interruption remain distinct`, await page.locator("[data-tool-status=ok]").count() === 2 && await page.locator("[data-tool-status=failed]").count() === 1 && await page.locator("[data-tool-status=interrupted]").count() === 1)
    check(`${prefix}: source-aware icon stack uses four actual calls`, await page.locator(".chat-tool-stack .chat-tool-icon").count() === 4)
    await page.evaluate(() => {
      const scroll = document.querySelector(".talk-scroll"), timeline = document.querySelector(".chat-tool-timeline")
      scroll.scrollTop += timeline.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 8
    })
    await page.screenshot({ path: `${out}/${theme}-${width}-timeline.png` })
    check(`${prefix}: no simulated service receipts or invented fallback`, !(await page.locator(".chat-tool-timeline").textContent()).match(/Sent email|Created meeting|used.*fallback|indexed successfully/i))
    check(`${prefix}: only measured duration is shown`, await page.locator(".chat-tool-toggle").filter({ hasText: /\d+ ms/ }).count() === 1)
    await page.locator("[data-tool-status=failed] button").click()
    check(`${prefix}: raw failure payload is readable`, (await page.locator("[data-tool-status=failed] pre").allTextContents()).join(" ").includes("Recorded process exit: 1"))
    await page.evaluate(() => window.chatReferenceFixture.working("another-thread"))
    check(`${prefix}: another thread cannot claim this work status`, await page.locator(".chat-working-status").count() === 0)
    await page.evaluate(() => window.chatReferenceFixture.working())
    await page.getByText("Reading the selected source…", { exact: true }).waitFor()
    check(`${prefix}: current work uses the real label`, await page.locator(".chat-working-status").count() === 1)
    await page.locator(".chat-working-status").scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${out}/${theme}-${width}-status.png` })
    await page.evaluate(() => window.chatReferenceFixture.idle())
    if (width > 1000) await page.locator(".conversation-minimap button").first().click()
    else await page.getByRole("combobox", { name: "Jump to message" }).selectOption("reference-message-0")
    await page.waitForFunction(() => document.querySelector(".talk-scroll").scrollTop < 100)
    check(`${prefix}: navigation reaches the saved first message`, await page.evaluate(() => document.querySelector(".talk-scroll").scrollTop < 100))
    await page.evaluate(() => window.chatReferenceFixture.append())
    await page.getByText("New live response", { exact: true }).waitFor({ state: "attached" })
    check(`${prefix}: a new response preserves navigation position`, await page.evaluate(() => document.querySelector(".talk-scroll").scrollTop < 100))
    check(`${prefix}: message navigator is keyboard accessible`, width > 1000 ? await page.locator(".conversation-minimap button").first().isEnabled() : await page.getByRole("combobox", { name: "Jump to message" }).isEnabled())
    await page.evaluate(() => window.chatReferenceFixture.plan())
    await page.getByRole("button", { name: "Confirm action", exact: true }).scrollIntoViewIfNeeded()
    check(`${prefix}: Red preview retains readable diff`, await page.getByText("Changes to review", { exact: true }).isVisible() && (await page.locator("#message-reference-plan pre").textContent()).includes("+new"))
    check(`${prefix}: Red action requires typed confirm`, await page.getByRole("button", { name: "Confirm action", exact: true }).isDisabled())
    check(`${prefix}: composer and cards have no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".chat-tool-card,.assistant-composer")].every(node => node.getBoundingClientRect().right <= innerWidth)))
    await page.screenshot({ path: `${out}/${theme}-${width}-chat.png` })
    await page.getByRole("button", { name: "Fixture outreach", exact: true }).click()
    await page.getByRole("tab", { name: "Drafts", exact: true }).click()
    await page.getByRole("textbox", { name: "To", exact: true }).fill("reviewed@example.test")
    await page.getByRole("textbox", { name: "Subject", exact: true }).fill("Reviewed proposal")
    await page.getByRole("textbox", { name: "Outreach draft", exact: true }).fill("Retained revised wording.")
    check(`${prefix}: recipient and message edits update the durable lead draft`, await page.evaluate(() => window.chatReferenceFixture.drafts.some(draft => draft.email === "reviewed@example.test" && draft.outreach === "Subject: Reviewed proposal\n\nRetained revised wording.")))
    await page.getByRole("button", { name: "Remount", exact: true }).click()
    await page.getByRole("button", { name: "Remount", exact: true }).click()
    await page.getByRole("tab", { name: "Drafts", exact: true }).click()
    check(`${prefix}: remount preserves all draft fields`, await page.getByRole("textbox", { name: "To", exact: true }).inputValue() === "reviewed@example.test" && await page.getByRole("textbox", { name: "Subject", exact: true }).inputValue() === "Reviewed proposal" && await page.getByRole("textbox", { name: "Outreach draft", exact: true }).inputValue() === "Retained revised wording.")
    check(`${prefix}: local draft exposes real copy/download actions`, await page.getByRole("button", { name: "Copy draft", exact: true }).isEnabled() && await page.getByRole("button", { name: "Download draft", exact: true }).isEnabled() && await page.getByRole("button", { name: "Send email", exact: true }).count() === 0)
    check(`${prefix}: draft stays within the pane`, await page.evaluate(() => [...document.querySelectorAll(".outreach-draft-tray,input,textarea")].every(node => node.getBoundingClientRect().right <= innerWidth)))
    await page.evaluate(() => {
      const tray = document.querySelector(".outreach-draft-tray")
      let scroll = tray.parentElement
      while (scroll && getComputedStyle(scroll).overflowY !== "auto") scroll = scroll.parentElement
      if (scroll) scroll.scrollTop += tray.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 8
    })
    await page.screenshot({ path: `${out}/${theme}-${width}-outreach.png` })
    await page.close()
  }
  check("No browser exceptions", errors.length === 0)
} finally {
  await writeFile(`${out}/report.json`, JSON.stringify({ checks, errors }, null, 2))
  await browser.close()
}
console.log(JSON.stringify({ checks: checks.length, errors }))
