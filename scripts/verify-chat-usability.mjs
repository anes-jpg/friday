import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const origin = process.argv[4], out = process.argv[5] || "scratch/chat-usability-2026-11-12"
await mkdir(out, { recursive: true })
const checks = [], errors = []
const check = (name, value) => { assert.ok(value, name); checks.push(name) }

try {
  for (const theme of ["bright", "dark"]) for (const [width, height] of [[1440, 900], [390, 740]]) {
    const prefix = `${theme}/${width}`
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" })
    page.on("pageerror", error => errors.push(error.message))
    await page.goto(`${origin}/tests/fixtures/chat-reference-patterns.html?theme=${theme}`, { waitUntil: "domcontentloaded" })
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.documentElement.classList.toggle("dark", theme === "dark") }, theme)
    await page.locator("#message-msg-reference-run-assistant").waitFor()
    await page.evaluate(() => window.chatReferenceFixture.searchCases())
    await page.getByRole("button", { name: "Find in conversation", exact: true }).click()
    const finder = page.getByRole("dialog", { name: "Find in conversation", exact: true })
    const search = finder.getByRole("combobox", { name: "Search messages", exact: true })
    await search.waitFor()
    check(`${prefix}: finder opens on its search field`, await search.evaluate(node => document.activeElement === node))
    await search.fill("diagnostic needle")
    await finder.getByRole("status").filter({ hasText: "1 matching message" }).waitFor()
    check(`${prefix}: long shown content is searchable beyond the spoken excerpt`, (await finder.locator("[cmdk-item]").textContent()).includes("Original diagnostic needle"))
    await search.press("Enter")
    await finder.waitFor({ state: "hidden" })
    check(`${prefix}: keyboard selection reaches the exact original message`, await page.evaluate(() => {
      const scroll = document.querySelector(".talk-scroll"), target = document.getElementById("message-reference-message-5")
      return Math.abs(target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 16) < 3
    }))
    check(`${prefix}: finder restores focus to its opener`, await page.getByRole("button", { name: "Find in conversation", exact: true }).evaluate(node => document.activeElement === node))
    const beforeAppend = await page.locator(".talk-scroll").evaluate(node => node.scrollTop)
    await page.evaluate(() => window.chatReferenceFixture.append())
    await page.locator("#message-new-live-message").waitFor({ state: "attached" })
    check(`${prefix}: append preserves a deliberate search jump`, await page.locator(".talk-scroll").evaluate(node => node.scrollTop) === beforeAppend)

    await page.getByRole("button", { name: "Recorded 4 tools", exact: true }).click()
    check(`${prefix}: collapsed summary distinguishes interrupted work`, (await page.locator(".chat-tool-status-summary").textContent()) === "2 complete · 1 failed · 1 interrupted")
    await page.getByRole("button", { name: "Needs attention 2", exact: true }).click()
    check(`${prefix}: attention view retains failed and uncertain actions`, await page.locator("[data-tool-status=failed]").count() === 1 && await page.locator("[data-tool-status=interrupted]").count() === 1 && await page.locator("[data-tool-status=ok]").count() === 0)
    await page.getByRole("button", { name: "All 4", exact: true }).click()
    await page.getByRole("searchbox", { name: "Search recorded tools", exact: true }).fill("payload needle")
    check(`${prefix}: full recorded result remains discoverable beyond its summary`, await page.locator(".chat-tool-rows>li").count() === 1 && await page.locator(".chat-tool-rows [data-tool-status=ok]").count() === 1)
    await page.locator(".chat-tool-rows .chat-tool-toggle").click()
    check(`${prefix}: filtered tool exposes its unchanged original result`, (await page.locator(".chat-tool-payload pre").allTextContents()).join(" ").includes("Original payload needle"))
    await page.getByRole("searchbox", { name: "Search recorded tools", exact: true }).fill("not-present")
    check(`${prefix}: empty result stays explicit`, await page.getByText("No recorded tools match this search.", { exact: true }).isVisible())
    await page.getByRole("button", { name: "Show all tools", exact: true }).click()
    check(`${prefix}: reset restores every recorded action`, await page.locator(".chat-tool-rows>li").count() === 4)
    await page.locator(".chat-tool-timeline").scrollIntoViewIfNeeded()
    check(`${prefix}: expanded filters and rows stay within the pane`, await page.evaluate(() => {
      const right = document.querySelector(".talk-column").getBoundingClientRect().right
      return [...document.querySelectorAll(".chat-tool-filters,.chat-tool-card")].every(node => node.getBoundingClientRect().right <= right + 1) && document.documentElement.scrollWidth <= innerWidth
    }))
    await page.screenshot({ path: `${out}/${theme}-${width}-tools.png` })

    await page.getByRole("button", { name: "Find in conversation", exact: true }).click()
    await search.fill("absent finder phrase")
    await finder.getByText("No messages match. Try a different word.", { exact: true }).waitFor()
    check(`${prefix}: unmatched message search has a recovery state`, await finder.getByRole("status").textContent() === "0 matching messages")
    await search.press("Escape")
    await finder.waitFor({ state: "hidden" })

    await page.evaluate(() => window.chatReferenceFixture.longHistory())
    await page.locator("#message-long-message-350").waitFor({ state: "attached" })
    await page.getByRole("button", { name: "Find in conversation", exact: true }).click()
    check(`${prefix}: initial long-history results are bounded`, await finder.locator("[cmdk-item]").count() === 80 && (await finder.textContent()).includes("400 saved messages"))
    await search.fill("Later conversation needle")
    check(`${prefix}: later turns are searchable beyond the initial list`, await finder.locator("[cmdk-item]").count() === 1)
    check(`${prefix}: search dialog fits the narrow screen`, await finder.evaluate(node => { const rect = node.getBoundingClientRect(); return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight && node.scrollWidth <= node.clientWidth }))
    await page.screenshot({ path: `${out}/${theme}-${width}-finder.png` })
    await search.press("Enter")
    await finder.waitFor({ state: "hidden" })
    check(`${prefix}: long-history jump retains exact message identity`, await page.evaluate(() => {
      const scroll = document.querySelector(".talk-scroll"), target = document.getElementById("message-long-message-350")
      return Math.abs(target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 16) < 3
    }))
    if (width > 1000) {
      await page.locator(".talk-scroll").evaluate(node => {
        node.scrollTop = 0
        node.dispatchEvent(new Event("scroll"))
      })
      await page.waitForFunction(() => document.querySelector(".conversation-minimap [aria-current]")?.getAttribute("aria-label")?.startsWith("Message 1,"))
      check(`${prefix}: long-history current marker follows scrolling`, true)
    }
    await page.getByRole("button", { name: "Find in conversation", exact: true }).click()
    await search.fill("Later conversation needle")
    await page.evaluate(() => window.chatReferenceFixture.otherThread())
    await finder.waitFor({ state: "hidden" })
    await page.getByRole("button", { name: "Find in conversation", exact: true }).click()
    check(`${prefix}: thread change clears the finder and its old results`, await search.inputValue() === "" && await finder.locator("[cmdk-item]").count() === 4 && !(await finder.textContent()).includes("Later conversation needle"))
    await page.close()
  }
  check("No browser exceptions", errors.length === 0)
} finally {
  await writeFile(`${out}/report.json`, JSON.stringify({ checks, errors }, null, 2))
  await browser.close()
}
console.log(JSON.stringify({ checks: checks.length, errors }))
