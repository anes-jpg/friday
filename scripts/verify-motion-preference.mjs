import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const out = "scratch/workbench-qa"
await mkdir(out, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" })
const origin = process.argv[4] || "http://127.0.0.1:1420"
const errors = []
page.on("pageerror", e => errors.push(e.message))
page.setDefaultTimeout(20000)
await page.addInitScript(() => localStorage.setItem("friday_onboarded_v1_0", "true"))
const rail = page.getByRole("navigation", { name: "FRIDAY workspaces" })
async function chooseMotion(mode) {
  await rail.getByRole("button", { name: "Settings", exact: true }).click()
  await page.getByRole("button", { name: "Appearance", exact: true }).click()
  await page.getByLabel("Motion preference", { exact: true }).selectOption(mode)
  await page.getByRole("button", { name: "Save changes", exact: true }).click()
  await page.getByText("Changes saved", { exact: true }).waitFor()
}
async function showTalk() {
  await rail.getByRole("button", { name: "Talk", exact: true }).click()
  await page.getByRole("heading", { name: "Ready when you are.", exact: true }).waitFor()
}
async function entrance() {
  return page.locator(".talk-welcome-actions").evaluate(e => ({ name: getComputedStyle(e).animationName, duration: getComputedStyle(e).animationDuration }))
}
try {
  await page.goto(`${origin}/?surface=console`, { waitUntil: "domcontentloaded", timeout: 90000 })
  await showTalk()
  assert.equal((await entrance()).name, "none", "System must respect the browser reduction request")
  await chooseMotion("full")
  await showTalk()
  assert.equal(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches), true)
  assert.equal((await entrance()).name, "workspace-arrive", "Explicit Full must restore CSS entrances under OS reduction")
  assert.equal((await entrance()).duration, "0.22s")
  const samples = await page.evaluate(async () => {
    document.querySelector('.rail-destinations button[aria-label="Work"]').click()
    const frames = []
    for (let i = 0; i < 24; i++) {
      await new Promise(requestAnimationFrame)
      const marker = document.querySelector('.rail-destinations button[aria-current="page"] .wm-navigation-selection')
      frames.push({ y: marker?.getBoundingClientRect().y, time: performance.now() })
    }
    return frames
  })
  const positions = samples.map(f => f.y).filter(y => typeof y === "number")
  assert(Math.max(...positions) - Math.min(...positions) > 8, "Explicit Full must restore actual Motion movement, not just CSS metadata")
  await showTalk()
  await page.getByRole("button", { name: "Open command palette", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "FRIDAY command palette", exact: true })
  await dialog.waitFor()
  assert.equal(await dialog.evaluate(e => getComputedStyle(e).animationName), "friday-modal-enter")
  await page.keyboard.press("Escape")
  await dialog.waitFor({ state: "detached" })
  await page.reload({ waitUntil: "domcontentloaded", timeout: 90000 })
  await showTalk()
  assert.equal((await entrance()).name, "workspace-arrive", "Full must survive a reload")
  await chooseMotion("reduced")
  await showTalk()
  assert.equal((await entrance()).name, "none")
  await page.emulateMedia({ reducedMotion: "no-preference" })
  assert.equal((await entrance()).name, "none", "Explicit Reduced must still win when OS motion is enabled")
  await chooseMotion("system")
  await showTalk()
  assert.equal((await entrance()).name, "workspace-arrive")
  await page.emulateMedia({ reducedMotion: "reduce" })
  assert.equal((await entrance()).name, "none", "System must update when the browser preference changes")
  assert.deepEqual(errors, [])
  await writeFile(`${out}/motion-preference.json`, JSON.stringify({ samples, errors }, null, 2))
  console.log("PASS: System/Full/Reduced, actual navigation movement and CSS/dialog entrances under OS reduction, reload persistence, live system changes")
} catch (error) {
  await page.screenshot({ path: `${out}/motion-preference-failure.png` })
  throw error
} finally { await browser.close() }
