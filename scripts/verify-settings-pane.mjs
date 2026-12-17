import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const origin = process.argv[4] || "http://127.0.0.1:1420"
const out = "scratch/workbench-qa/settings-pane"
await mkdir(out, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" })
page.setDefaultTimeout(20_000)
const errors = [], evidence = []
page.on("pageerror", error => errors.push(error.message))
try {
  await page.goto(`${origin}/tests/fixtures/settings.html?split=1`, { waitUntil: "domcontentloaded", timeout: 90_000 })
  await page.getByRole("heading", { name: "Providers", exact: true }).waitFor()
  for (const size of [{ width: 1280, height: 800 }, { width: 1440, height: 900 }, { width: 960, height: 640 }]) {
    await page.setViewportSize(size)
    const navigation = page.getByRole("navigation", { name: "Settings categories" })
    for (const category of ["Providers", "Harness", "Voice", "Listening", "Appearance", "Monitoring", "Privacy & spend", "Daily workflow", "Android companion", "Diagnostics"]) {
      await navigation.getByRole("button", { name: category, exact: true }).click()
      await page.locator(".settings-page-title").getByRole("heading", { name: category, exact: true }).waitFor()
      // Daily preferences save independently. A clean app draft has no shared footer here.
      if (category === "Daily workflow") {
        assert.equal(await page.locator(".settings-save-bar").count(), 0)
        await page.getByRole("button", { name: "Save daily preferences", exact: true }).click({ trial: true })
      }
      const bounds = await page.locator(".settings-workspace").evaluate(root => {
        const r = root.closest(".wb-route-host").getBoundingClientRect()
        const visible = element => { const rect = element.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 }
        const controls = [...root.querySelectorAll(".settings-main input, .settings-main select, .settings-main button")].filter(visible)
        return { routeWidth: r.width, contentWidth: root.getBoundingClientRect().width, mainWidth: root.querySelector(".settings-main").clientWidth, providerWidth: root.querySelector(".provider-detail")?.clientWidth,
          clipped: controls.filter(element => { const c = element.getBoundingClientRect(); return c.left < r.left - 1 || c.right > r.right + 1 }).map(element => element.getAttribute("aria-label") || element.textContent || element.tagName),
          footerBottom: root.querySelector(".settings-save-bar")?.getBoundingClientRect().bottom,
          dailySaveBottom: root.querySelector('.daily-preferences-form button[type="submit"]')?.getBoundingClientRect().bottom, bottom: r.bottom }
      })
      evidence.push({ ...size, category, ...bounds })
      assert(bounds.contentWidth <= bounds.routeWidth + 1, "Settings root must fit the visible route host")
      assert.deepEqual(bounds.clipped, [], `${category} controls must fit the actual Settings pane: ${JSON.stringify(bounds)}`)
      if (category === "Daily workflow") {
        assert(bounds.dailySaveBottom <= bounds.bottom + 1, "Daily save button must be reachable in the pane")
      } else {
        assert(bounds.footerBottom <= bounds.bottom + 1, `${category} save bar must remain in the pane`)
      }
      if (category === "Providers") {
        assert(bounds.providerWidth >= Math.min(260, bounds.routeWidth - 64), "Provider form must retain usable width")
        await page.getByRole("button", { name: "Test connection", exact: true }).scrollIntoViewIfNeeded()
        assert(await page.getByRole("button", { name: "Test connection", exact: true }).isVisible())
        assert(await page.getByRole("button", { name: "Add provider", exact: true }).first().isVisible(), "Add provider must remain reachable")
      }
      if (size.width === 1280 && ["Providers", "Voice", "Diagnostics"].includes(category)) await page.screenshot({ path: `${out}/${category.toLowerCase()}.png` })
    }
    const search = page.getByRole("textbox", { name: "Search settings" })
    await search.focus()
    assert(await search.evaluate(input => { const style = getComputedStyle(input.closest(".settings-search")); return style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2 }), "Settings search must have a visible focus indicator")
  }
  assert.deepEqual(errors, [])
  await writeFile(`${out}/result.json`, JSON.stringify({ passed: true, evidence, errors }, null, 2))
  console.log("Settings pane checks passed: ten categories across three split/dock sizes and visible search focus.")
} catch (error) {
  await writeFile(`${out}/failure.json`, JSON.stringify({ evidence, errors, error: String(error) }, null, 2))
  await page.screenshot({ path: `${out}/failure.png` })
  throw error
} finally { await browser.close() }
