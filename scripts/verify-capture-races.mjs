import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" })
const origin = process.argv[4] || "http://127.0.0.1:1421", errors = []
page.on("pageerror", error => errors.push(error.message)); page.setDefaultTimeout(15_000)
async function reset() { await page.goto(`${origin}/tests/fixtures/capture-races.html`, { waitUntil: "domcontentloaded", timeout: 90_000 }); await page.getByRole("dialog").waitFor() }
try {
  await reset()
  await page.getByRole("button", { name: "Save to inbox", exact: true }).click()
  await page.waitForFunction(() => window.captureRace.saveCount === 1)
  await page.getByLabel("Editable preview", { exact: true }).fill("Newer unsaved draft")
  await page.evaluate(() => window.captureRace.completeSave(0))
  await page.getByText("Saved the earlier version. Your newer draft is still here.", { exact: true }).waitFor()
  assert.equal(await page.getByLabel("Editable preview", { exact: true }).inputValue(), "Newer unsaved draft")
  assert.equal(await page.evaluate(() => window.captureRace.saved[0].text), "Original draft")
  await page.getByRole("button", { name: "Save to inbox", exact: true }).click()
  await page.waitForFunction(() => window.captureRace.saveCount === 2)
  await page.evaluate(() => window.captureRace.completeSave(1))
  await page.getByRole("dialog").waitFor({ state: "hidden" })
  assert.equal(await page.evaluate(() => window.captureRace.saved[1].text), "Newer unsaved draft")
  console.log("PASS: save keeps later edits visible and a subsequent save closes the acknowledged draft")
  for (const replace of [false, true]) {
    await reset()
    await page.getByRole("button", { name: "Read webpage", exact: true }).click()
    await page.waitForFunction(() => window.captureRace.pageCount === 1)
    if (replace) await page.evaluate(() => window.captureRace.replaceDraft())
    else await page.getByLabel("Editable preview", { exact: true }).fill("Newer typed text")
    await page.evaluate(() => window.captureRace.completePage(0))
    await page.getByText("The capture changed while reading. Your newer draft was kept.", { exact: true }).waitFor()
    assert.equal(await page.getByLabel("Editable preview", { exact: true }).inputValue(), replace ? "Another capture" : "Newer typed text")
  }
  await reset()
  await page.getByRole("button", { name: "Read webpage", exact: true }).click()
  await page.waitForFunction(() => window.captureRace.pageCount === 1)
  await page.evaluate(() => window.captureRace.completePage(0))
  await page.waitForFunction(() => window.captureRace.draft.text === "Extracted article")
  assert.equal(await page.evaluate(() => window.captureRace.draft.projectId), "project-a")
  assert.deepEqual(errors, [])
  console.log("PASS: late webpage extraction cannot overwrite edits or a replacement capture; successful extraction keeps project ownership")
} finally { await browser.close() }
