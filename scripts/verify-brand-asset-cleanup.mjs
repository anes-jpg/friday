import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import assert from "node:assert/strict"

const require = createRequire(path.resolve(process.argv[2], "brand-asset-cleanup-loader.js"))
const { chromium } = require("playwright")
const origin = process.argv[4], out = path.resolve(process.argv[5] || "scratch/brand-asset-cleanup-2026-11-16/browser")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const checks = [], errors = [], screenshots = [], downloads = [], observations = []
const logo = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100"><path fill="#df663b" d="M10 90 60 10h40l50 80h-35L80 35 45 90z"/></svg>')
const photo = await readFile("public/brand-mockups/laptop.jpg")
const check = (name, result) => { assert.ok(result, name); checks.push(name); console.log(`Passed ${checks.length}: ${name}`) }
let activePage, failure
async function screenshot(name) {
  const file = path.join(out, `${name}.png`)
  await activePage.screenshot({ path: file, fullPage: true }); screenshots.push(file)
}
async function idle(page) {
  await page.waitForFunction(() => document.querySelector(".brand-studio")?.getAttribute("aria-busy") === "false" && document.querySelector(".brand-mockup-studio")?.getAttribute("aria-busy") === "false")
}
async function state(page) {
  return page.evaluate(() => {
    const brand = window.rolloutFixture.readBrand(), namespace = brand.board.assetNamespace
    return { namespace, ids: window.rolloutFixture.assetIds(namespace).sort(), saved: JSON.stringify(window.rolloutFixture.records), recovery: localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`) }
  })
}
async function fixture() {
  console.log("Opening isolated brand editor…")
  const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, acceptDownloads: true })
  const page = await context.newPage(); activePage = page; page.setDefaultTimeout(20000)
  page.on("pageerror", error => errors.push(error.message))
  await page.goto(`${origin}/tests/fixtures/brand-client-rollout.html`, { waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await page.getByLabel("Brand / business name", { exact: true }).fill("Atelier Atlas")
  await page.getByRole("button", { name: "Brand Studio", exact: true }).click(); await idle(page)
  await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "saved-original.svg", mimeType: "image/svg+xml", buffer: logo })
  await page.getByRole("status").filter({ hasText: "saved-original.svg imported and checked" }).waitFor(); await idle(page)
  await page.getByRole("button", { name: "Confirm facts & save", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Brand facts reviewed and saved" }).waitFor()
  return { context, page }
}
async function countRestored(page, before) {
  await page.waitForFunction(({ namespace, ids }) => !window.rolloutFixture.writePending && JSON.stringify(window.rolloutFixture.assetIds(namespace).sort()) === JSON.stringify(ids), before, { timeout: 10000 })
}
async function download(page, label, name) {
  const pending = page.waitForEvent("download")
  await page.getByRole("button", { name: label, exact: true }).click()
  const item = await pending, file = path.join(out, name)
  await item.saveAs(file); downloads.push(file); return readFile(file)
}
try {
  console.log("Checking actual browser IndexedDB storage…")
  {
    const context = await browser.newContext(), page = await context.newPage(); activePage = page
    const storageUrl = `${origin}/tests/fixtures/brand-asset-cleanup-storage.html`
    await page.route(storageUrl, route => route.fulfill({ contentType: "text/html", body: "<!doctype html><html><head><meta charset=utf-8><title>Isolated asset storage</title></head><body>Isolated IndexedDB verification</body></html>" }))
    await page.goto(storageUrl, { waitUntil: "domcontentloaded", timeout: 60000 })
    const result = await page.evaluate(async () => {
      const storage = await import("/src/lib/creative/storage.ts")
      const namespace = "550e8400-e29b-41d4-a716-446655440090", first = "550e8400-e29b-41d4-a716-446655440091", second = "550e8400-e29b-41d4-a716-446655440092"
      await storage.putAsset(namespace, first, new Blob(["discarded bytes"], { type: "text/plain" }))
      await storage.putAsset(namespace, second, new Blob(["retained exact bytes"], { type: "text/plain" }))
      await storage.removeAsset(namespace, first)
      let unavailable = false
      try { await storage.getAsset(namespace, first, "text/plain") } catch (error) { unavailable = String(error).includes("Saved asset is unavailable") }
      const retained = await (await storage.getAsset(namespace, second, "text/plain")).text()
      await storage.removeAsset(namespace, first)
      return { desktop: "__TAURI_INTERNALS__" in window, unavailable, retained, idempotent: true }
    })
    check("Actual IndexedDB removal deletes the exact asset", !result.desktop && result.unavailable)
    check("Actual IndexedDB removal preserves neighboring original bytes", result.retained === "retained exact bytes")
    check("Actual IndexedDB removal is idempotent", result.idempotent)
    await context.close()
  }
  {
    const { context, page } = await fixture()
    await page.getByLabel("Choose finished mockup images", { exact: true }).setInputFiles({ name: "recovery-original.jpg", mimeType: "image/jpeg", buffer: photo })
    await page.getByRole("status").filter({ hasText: "1 finished mockup added" }).waitFor(); await idle(page)
    const before = await state(page)
    check("Accepted recovery artwork uses one physical row", before.ids.length === 2 && before.recovery.includes("recovery-original.jpg"))
    await page.evaluate(() => window.rolloutFixture.holdAssetWrite())
    await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "cancelled-original.svg", mimeType: "image/svg+xml", buffer: logo })
    await page.waitForFunction(() => window.rolloutFixture.writePending)
    await page.locator(".brand-studio").getByRole("button", { name: "Cancel", exact: true }).click()
    await page.evaluate(() => window.rolloutFixture.releaseAssetWrite())
    await countRestored(page, before); await idle(page)
    check("Cancelled late write leaves no hidden physical asset", JSON.stringify((await state(page)).ids) === JSON.stringify(before.ids))
    check("Cancellation preserves saved and recovered originals", JSON.stringify(await state(page)) === JSON.stringify(before))
    await screenshot("cancelled-write-preserved-draft")
    await page.reload({ waitUntil: "commit" }); await page.waitForFunction(() => Boolean(window.rolloutFixture)); await idle(page)
    check("Accepted recovery application survives reload", await page.locator(".real-mockup-result-grid figure").count() === 1)
    check("Saved original remains byte-identical after cleanup and reload", (await download(page, "Download original logo", "saved-original.svg")).equals(logo))
    check("Recovery original remains byte-identical after cleanup and reload", (await download(page, "Download mockup original 1", "recovery-original.jpg")).equals(photo))
    await context.close()
  }
  {
    const { context, page } = await fixture(), before = await state(page)
    await page.evaluate(() => window.rolloutFixture.holdAssetWrite())
    await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "unmounted-original.svg", mimeType: "image/svg+xml", buffer: logo })
    await page.waitForFunction(() => window.rolloutFixture.writePending)
    await page.getByRole("button", { name: "Client queue fixture", exact: true }).click()
    await page.evaluate(() => window.rolloutFixture.releaseAssetWrite())
    await countRestored(page, before)
    check("Unmounted editor cleans its late asset without changing saved work", JSON.stringify(await state(page)) === JSON.stringify(before))
    await page.getByRole("button", { name: "Brand kit fixture", exact: true }).click(); await idle(page)
    check("Returning to the editor keeps the saved logo readable", (await download(page, "Download original logo", "unmount-kept-original.svg")).equals(logo))
    await context.close()
  }
  {
    const { context, page } = await fixture(), before = await state(page)
    await page.evaluate(() => { window.rolloutFixture.failAssetRemoves(true); window.rolloutFixture.holdAssetWrite() })
    await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "cleanup-failed.svg", mimeType: "image/svg+xml", buffer: logo })
    await page.waitForFunction(() => window.rolloutFixture.writePending)
    await page.locator(".brand-studio").getByRole("button", { name: "Cancel", exact: true }).click()
    await page.evaluate(() => window.rolloutFixture.releaseAssetWrite())
    await page.getByRole("alert").filter({ hasText: "cleanup also failed" }).waitFor(); await idle(page)
    const after = await state(page)
    check("Cancellation reports failed asset cleanup visibly", (await page.getByRole("alert").filter({ hasText: "cleanup also failed" }).textContent()).includes("Fixture asset cleanup failed"))
    check("Failed cleanup keeps the previous saved and recovery draft", after.saved === before.saved && after.recovery === before.recovery && after.ids.length === before.ids.length + 1)
    await screenshot("cleanup-failure-visible")
    await context.close()
  }
  {
    const { context, page } = await fixture(), before = await state(page)
    await page.evaluate(() => window.rolloutFixture.failAssetReads(true))
    await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "failed-read.svg", mimeType: "image/svg+xml", buffer: logo })
    await page.getByRole("alert").filter({ hasText: "original asset is unavailable" }).waitFor(); await idle(page)
    await countRestored(page, before)
    check("Read failure removes its unpublished physical row", JSON.stringify(await state(page)) === JSON.stringify(before))
    await page.evaluate(() => window.rolloutFixture.failAssetReads(false))
    await context.close()
  }
  {
    const { context, page } = await fixture(), before = await state(page)
    await page.evaluate(() => window.rolloutFixture.corruptAssetReads(true))
    await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "corrupt-read.svg", mimeType: "image/svg+xml", buffer: logo })
    await page.getByRole("alert").filter({ hasText: "bytes do not match" }).waitFor(); await idle(page)
    await countRestored(page, before)
    check("Checksum mismatch removes its unpublished physical row", JSON.stringify(await state(page)) === JSON.stringify(before))
    await page.evaluate(() => window.rolloutFixture.corruptAssetReads(false))
    await context.close()
  }
  {
    const { context, page } = await fixture(), before = await state(page)
    await page.getByLabel("Choose finished mockup images", { exact: true }).setInputFiles([{ name: "batch-first.jpg", mimeType: "image/jpeg", buffer: photo }, { name: "invalid-second.png", mimeType: "image/png", buffer: Buffer.from("broken pixels") }])
    await page.getByRole("alert").filter({ hasText: "Use an SVG, PNG, JPEG or WebP image" }).waitFor(); await idle(page)
    await countRestored(page, before)
    check("Failed second image rolls back the unpublished batch prefix", JSON.stringify(await state(page)) === JSON.stringify(before) && await page.locator(".real-mockup-result-grid figure").count() === 0)
    await screenshot("failed-batch-kept-original")
    await context.close()
  }
  {
    const { context, page } = await fixture()
    const before = await state(page)
    await page.evaluate(namespace => {
      for (let index = 1; index <= 126; index++) localStorage.setItem(`brand-client-rollout-fixture:asset:${namespace}:${crypto.randomUUID()}`, "[1]")
    }, before.namespace)
    const full = await state(page)
    check("Quota scenario starts with 127 physical rows", full.ids.length === 127)
    for (let attempt = 1; attempt <= 3; attempt++) {
      await page.evaluate(() => window.rolloutFixture.holdAssetWrite())
      await page.getByLabel("Choose finished mockup images", { exact: true }).setInputFiles({ name: `near-quota-cancel-${attempt}.jpg`, mimeType: "image/jpeg", buffer: photo })
      await page.waitForFunction(() => window.rolloutFixture.writePending)
      await page.locator(".brand-mockup-studio").getByRole("button", { name: "Cancel", exact: true }).click()
      await page.evaluate(() => window.rolloutFixture.releaseAssetWrite())
      await countRestored(page, full); await idle(page)
      check(`Cancellation ${attempt} restores the last physical quota slot`, (await state(page)).ids.length === 127)
    }
    await page.getByLabel("Choose finished mockup images", { exact: true }).setInputFiles({ name: "accepted-at-quota.jpg", mimeType: "image/jpeg", buffer: photo })
    await page.getByRole("status").filter({ hasText: "1 finished mockup added" }).waitFor(); await idle(page)
    const after = await state(page)
    observations.push({ name: "physical-quota", before: full.ids.length, after: after.ids.length })
    check("The recovered quota slot accepts and retains a real image", after.ids.length === 128 && await page.locator(".real-mockup-result-grid figure").count() === 1)
    check("Opaque historical assets remain preserved", full.ids.every(id => after.ids.includes(id)))
    await page.setViewportSize({ width: 390, height: 900 }); await screenshot("near-quota-narrow")
    check("Narrow cleanup result remains within the pane", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    await context.close()
  }
  check("No browser runtime exceptions", errors.length === 0)
} catch (error) { failure = error.stack || String(error); await screenshot("failure").catch(() => {}) }
finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", checks: checks.length, names: checks, errors, screenshots, downloads, observations, failure, limits: ["Native asset storage and quota are mocked; real SQLite cleanup/refusal regressions run separately.", "Saved and browser recovery references are preserved; this test does not authorize deleting historical unreferenced rows.", "Bundled photograph verifies import and exact bytes, not custom PSD rendering."] }, null, 2))
  await browser.close()
}
if (failure) { console.error(failure); process.exitCode = 1 } else console.log(`Passed ${checks.length} asset-cleanup browser checks; ${screenshots.length} captures; ${downloads.length} original exports.`)
