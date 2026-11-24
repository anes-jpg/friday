import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const origin = process.argv[4]
const output = process.argv[5] || "scratch/screenshot-repairs-2026-11-11/responsive-header"
await mkdir(output, { recursive: true })
const page = await browser.newPage({ reducedMotion: "reduce" })
const failures = [], checks = [], evidence = [], errors = []
page.on("pageerror", error => errors.push(error.stack || error.message))
const check = (name, work) => { try { work(); checks.push(name) } catch (error) { failures.push({ name, error: String(error) }) } }
try {
  for (const theme of ["bright", "dark"]) {
    for (const [width, height] of [[1920, 1080], [1182, 974], [946, 778], [800, 740], [415, 740], [946, 500]]) {
      await page.setViewportSize({ width, height })
      await page.goto(`${origin}/tests/fixtures/responsive-header.html?theme=${theme}`, { waitUntil: "domcontentloaded" })
      await page.getByRole("button", { name: "Close", exact: true }).waitFor()
      await page.getByRole("heading", { name: "Make progress." }).waitFor()
      const geometry = await page.evaluate(() => {
        const bounds = element => {
          const rect = element.getBoundingClientRect(), target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
          return { label: element.getAttribute("aria-label") || element.textContent, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height, hit: target === element || element.contains(target) }
        }
        return { header: bounds(document.querySelector(".workspace-header")), windows: [...document.querySelectorAll(".window-actions button")].map(bounds), controls: [...document.querySelectorAll(".workspace-header button")].map(bounds), settings: bounds(document.querySelector('.rail-utilities button[aria-label="Settings"]')), overflow: document.documentElement.scrollWidth > innerWidth }
      })
      evidence.push({ theme, width, height, geometry })
      check(`${theme}/${width}x${height}: native window controls are present and reachable`, () => {
        assert.equal(geometry.windows.length, 5)
        for (const control of geometry.windows) assert.ok(control.hit && control.left >= 0 && control.right <= width + 1 && control.top >= 0 && control.bottom <= height, JSON.stringify(control))
      })
      check(`${theme}/${width}x${height}: Settings remains inside the window`, () => assert.ok(geometry.settings.hit && geometry.settings.top >= 0 && geometry.settings.bottom <= height, JSON.stringify(geometry.settings)))
      check(`${theme}/${width}x${height}: header has no horizontal overflow`, () => assert.equal(geometry.overflow, false))
      check(`${theme}/${width}x${height}: every header button has its own reachable target`, () => {
        for (const control of geometry.controls) assert.ok(control.hit && control.width >= 28 && control.left >= 0 && control.right <= width + 1 && control.top >= geometry.header.top && control.bottom <= geometry.header.bottom, JSON.stringify(control))
      })
      check(`${theme}/${width}x${height}: native window buttons stay in the top right`, () => {
        for (const control of geometry.windows) assert.ok(control.top < geometry.header.top + 24, JSON.stringify(control))
      })
      if (width >= 946) check(`${theme}/${width}x${height}: window controls stay on the first header row`, () => {
        assert.ok(geometry.header.height <= 64, JSON.stringify(geometry.header))
        for (const control of geometry.windows) assert.ok(control.top < geometry.header.top + 24, JSON.stringify(control))
      })
      await page.screenshot({ path: `${output}/${theme}-${width}x${height}.png` })
    }
  }
} finally {
  await writeFile(`${output}/report.json`, JSON.stringify({ checks, failures, errors, evidence }, null, 2))
  await browser.close()
}
console.log(JSON.stringify({ checks: checks.length, failures, errors, output }, null, 2))
assert.deepEqual(failures, [])
assert.deepEqual(errors, [])
