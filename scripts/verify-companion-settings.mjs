import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const origin = process.argv[4] || "http://localhost:1420"
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" })
const errors = []
const pending = new Set()
page.on("request", request => pending.add(request.url()))
page.on("requestfinished", request => pending.delete(request.url()))
page.on("requestfailed", request => pending.delete(request.url()))
page.on("pageerror", error => { errors.push(error.message); console.error(error.message) })
page.setDefaultTimeout(15000)
async function assertReachable(locator) {
  await locator.scrollIntoViewIfNeeded()
  assert(await locator.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest("button, code, h3") === element
  }), `${await locator.textContent()} must be reachable, not covered by the save footer`)
}
try {
  await page.goto(`${origin}/tests/fixtures/settings.html`, { waitUntil: "commit" })
  await page.getByRole("button", { name: "Android companion", exact: true }).click({ timeout: 60000 })
  await page.getByRole("heading", { name: "Connect your phone" }).waitFor()
  assert.equal(await page.locator(".companion-settings code").first().textContent(), "https://desktop.tail-example.ts.net")
  for (const viewport of [{ width: 1280, height: 720 }, { width: 960, height: 640 }, { width: 800, height: 600 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport)
    const scroll = page.locator(".settings-scroll")
    const movement = await scroll.evaluate(element => {
      element.scrollTop = 0
      element.dispatchEvent(new Event("scroll"))
      return { overflow: getComputedStyle(element).overflowY, height: element.clientHeight, content: element.scrollHeight }
    })
    assert(["auto", "scroll"].includes(movement.overflow), `Settings must permit scrolling: ${JSON.stringify(movement)}`)
    await scroll.hover()
    await page.mouse.wheel(0, 2000)
    await page.waitForFunction(() => document.querySelector(".settings-scroll").scrollTop > 0)
    await assertReachable(page.getByRole("button", { name: "Copy MagicDNS HTTPS address", exact: true }))
    await assertReachable(page.locator("code").filter({ hasText: "123456" }))
    await assertReachable(page.getByRole("button", { name: "Revoke access", exact: true }).last())
    assert(await page.locator(".settings-main").evaluate(element => element.scrollWidth <= element.clientWidth + 1), "Settings must fit horizontally")
    await page.getByRole("button", { name: "Diagnostics", exact: true }).click()
    await page.getByRole("button", { name: "Android companion", exact: true }).click()
  }
  await page.getByRole("button", { name: "AI work", exact: true }).click()
  await page.getByRole("complementary", { name: "AI work panel", exact: true }).waitFor()
  await assertReachable(page.getByRole("button", { name: "Copy MagicDNS HTTPS address", exact: true }))
  await assertReachable(page.getByRole("button", { name: "Revoke access", exact: true }).last())
  assert(await page.locator(".settings-main").evaluate(element => element.scrollWidth <= element.clientWidth + 1), "Companion must fit beside the AI work dock")
  await page.getByRole("button", { name: "AI work", exact: true }).click()
  await page.getByRole("button", { name: "Providers", exact: true }).click()
  assert.equal(await page.locator(".settings-scroll").evaluate(element => getComputedStyle(element).overflowY), "hidden")
  assert.equal(await page.locator(".provider-detail").evaluate(element => getComputedStyle(element).overflowY), "auto")
  assert.deepEqual(errors, [])
  console.log("PASS: running companion, MagicDNS, pairing code, paired devices and category navigation at three viewport sizes and beside the dock; provider scrolling preserved")
} catch (error) { console.error("Pending requests:", [...pending]); throw error }
finally { await browser.close() }
