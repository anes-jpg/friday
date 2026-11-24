import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import path from "node:path"
import assert from "node:assert/strict"
import { strToU8, unzipSync, zipSync } from "fflate"

const require = createRequire(path.resolve(process.argv[2], "local-mockup-verifier.js"))
const { chromium } = require("playwright")
const origin = process.argv[4], out = path.resolve(process.argv[5] || "scratch/boot-mockups-2026-11-20/local-library")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
const checks = [], errors = [], remote = [], downloads = []
page.setDefaultTimeout(30000)
page.on("pageerror", error => errors.push(error.message))
page.on("download", download => downloads.push(download.suggestedFilename()))
await page.route("**/*", route => {
  const url = new URL(route.request().url())
  if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || ["data:", "blob:"].includes(url.protocol)) return route.continue()
  remote.push(url.href); return route.abort()
})
const check = (name, result) => { assert.ok(result, name); checks.push(name) }
const library = page.locator(".local-mockup-library")
const waitIdle = () => page.waitForFunction(() => document.querySelector(".local-mockup-library")?.getAttribute("aria-busy") === "false")
const count = () => page.getByLabel("Saved PSD scene", { exact: true }).locator("option").count()
function psd(marker) {
  const bytes = Buffer.alloc(43)
  bytes.write("8BPS"); bytes.writeUInt16BE(1, 4); bytes.writeUInt16BE(3, 12); bytes.writeUInt32BE(1, 14); bytes.writeUInt32BE(1, 18); bytes.writeUInt16BE(8, 22); bytes.writeUInt16BE(3, 24); bytes[40] = marker
  return bytes
}
let failure
try {
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html", { waitUntil: "commit" })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await page.getByLabel("Brand / business name", { exact: true }).fill("Atelier Atlas")
  await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  await page.locator(".brand-studio[data-preview-state=ready]").waitFor()
  const generated = Object.fromEntries(Array.from({ length: 5 }, (_, index) => ["collection/card-" + (index + 1) + ".psd", psd(index + 1)]))
  generated["collection/license.txt"] = strToU8("Fixture source license")
  const input = process.argv[6] || { name: "five-scenes.zip", mimeType: "application/zip", buffer: Buffer.from(zipSync(generated)) }
  const expected = process.argv[7] ? JSON.parse(await readFile(process.argv[7], "utf8")).templates : Object.entries(generated).filter(([name]) => name.endsWith(".psd")).map(([name, bytes]) => ({ name: name.split("/").at(-1), bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }))
  await page.getByLabel("Choose local PSD templates or ZIP", { exact: true }).setInputFiles(input)
  await library.getByRole("status").filter({ hasText: "checked and saved locally" }).waitFor({ timeout: 120000 })
  check("Every original scene is imported", await count() === expected.length)
  const logo = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100"><path fill="#df663b" d="M10 90 60 10h40l50 80h-35L80 35 45 90z"/></svg>')
  await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "atlas-original.svg", mimeType: "image/svg+xml", buffer: logo })
  for (const item of expected) {
    await page.getByLabel("Saved PSD scene", { exact: true }).selectOption(item.sha256)
    const pending = page.waitForEvent("download", { timeout: 120000 })
    await page.getByRole("button", { name: "Export working mockup kit", exact: true }).click()
    const download = await pending, file = path.join(out, "working-" + item.sha256.slice(0, 12) + ".zip")
    await download.saveAs(file)
    const files = unzipSync(new Uint8Array(await readFile(file)))
    check("Exact original PSD exported: " + item.name, createHash("sha256").update(files["template/mockup.psd"]).digest("hex") === item.sha256)
    check("Original artwork exported: " + item.name, Buffer.from(files["artwork/logo.svg"]).equals(logo))
    check("Source license retained: " + item.name, Boolean(files["template/LICENSE.pdf"] || files["template/LICENSE.txt"]))
  }
  await page.getByLabel("Choose local PSD templates or ZIP", { exact: true }).setInputFiles({ name: "broken.psd", mimeType: "image/vnd.adobe.photoshop", buffer: Buffer.from("broken") })
  await library.getByRole("alert").waitFor(); await waitIdle()
  check("Invalid input does not remove originals", await count() === expected.length)
  await page.evaluate(() => {
    const descriptor = Object.getOwnPropertyDescriptor(Worker.prototype, "onmessage")
    if (!descriptor?.set) throw new Error("Native Worker.onmessage is unavailable in this browser")
    window.__mockupWorkerDescriptor = descriptor
    window.__mockupWorkerTerminate = Worker.prototype.terminate
    window.__mockupWorkerCompletionHeld = false
    window.__mockupWorkerTerminated = false
    Object.defineProperty(Worker.prototype, "onmessage", { ...descriptor, set(handler) {
      descriptor.set.call(this, event => {
        if (event.data?.type === "complete") { window.__mockupWorkerCompletionHeld = true; return }
        handler?.call(this, event)
      })
    } })
    Worker.prototype.terminate = function() { window.__mockupWorkerTerminated = true; return window.__mockupWorkerTerminate.call(this) }
  })
  await page.getByLabel("Choose local PSD templates or ZIP", { exact: true }).setInputFiles(input)
  await page.waitForFunction(() => window.__mockupWorkerCompletionHeld, null, { timeout: 120000 })
  await page.getByRole("button", { name: "Cancel import", exact: true }).click(); await waitIdle()
  check("Cancellation keeps the saved library", await count() === expected.length)
  check("Cancellation terminates the real import worker before its held result is stored", await page.evaluate(() => window.__mockupWorkerTerminated))
  await page.evaluate(() => {
    Object.defineProperty(Worker.prototype, "onmessage", window.__mockupWorkerDescriptor)
    Worker.prototype.terminate = window.__mockupWorkerTerminate
    delete window.__mockupWorkerDescriptor; delete window.__mockupWorkerTerminate
  })
  await page.reload({ waitUntil: "commit" }); await page.waitForFunction(() => Boolean(window.rolloutFixture))
  if (!await library.isVisible()) await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  await page.getByLabel("Saved PSD scene", { exact: true }).waitFor()
  check("Saved scenes survive reload", await count() === expected.length)
  await page.evaluate(() => {
    window.__localMockupOriginalPut = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function(value, key) {
      if (this.name === "originals" && value?.template?.name === "write-failure.psd") throw new DOMException("Fixture quota exceeded", "QuotaExceededError")
      return key === undefined ? window.__localMockupOriginalPut.call(this, value) : window.__localMockupOriginalPut.call(this, value, key)
    }
  })
  await page.getByLabel("Choose local PSD templates or ZIP", { exact: true }).setInputFiles({ name: "write-failure.psd", mimeType: "image/vnd.adobe.photoshop", buffer: psd(99) })
  await library.getByRole("alert").filter({ hasText: "quota" }).waitFor(); await waitIdle()
  check("Failed write retains the existing library", await count() === expected.length)
  const stored = await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open("friday-local-mockup-templates-v1", 1)
    request.onsuccess = () => {
      const database = request.result, transaction = database.transaction(["metadata", "originals"], "readonly")
      const metadata = transaction.objectStore("metadata").count(), originals = transaction.objectStore("originals").count()
      transaction.oncomplete = () => { database.close(); resolve({ metadata: metadata.result, originals: originals.result }) }
      transaction.onabort = () => reject(transaction.error)
    }
    request.onerror = () => reject(request.error)
  }))
  check("Failed write rolls back metadata and blobs atomically", stored.metadata === expected.length && stored.originals === expected.length)
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.__localMockupOriginalPut; delete window.__localMockupOriginalPut })
  await page.setViewportSize({ width: 415, height: 1000 })
  await library.scrollIntoViewIfNeeded()
  check("Narrow library fits without horizontal overflow", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".local-mockup-library button,.local-mockup-library select")].every(element => element.getBoundingClientRect().left >= 0 && element.getBoundingClientRect().right <= innerWidth)))
  await library.screenshot({ path: path.join(out, "local-library-narrow.png") })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await library.screenshot({ path: path.join(out, "local-library-dark.png") })
  await page.getByRole("button", { name: "Fixture theme", exact: true }).click()
  await library.screenshot({ path: path.join(out, "local-library-light.png") })
  await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "atlas-original.svg", mimeType: "image/svg+xml", buffer: logo })
  await page.evaluate(() => window.rolloutFixture.holdAllAssetReads())
  const beforeUnmount = downloads.length
  await page.getByRole("button", { name: "Export working mockup kit", exact: true }).click()
  await page.waitForFunction(() => window.rolloutFixture.readPending)
  await page.getByRole("button", { name: "Client queue fixture", exact: true }).click()
  await library.waitFor({ state: "detached" })
  await page.evaluate(() => window.rolloutFixture.releaseAssetRead())
  await page.waitForFunction(() => !window.rolloutFixture.readPending)
  check("Unmounting cancels a held working-kit export", downloads.length === beforeUnmount)
  check("No public network requests or browser exceptions", !remote.length && !errors.length)
} catch (error) { failure = error }
finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ checks, errors, remote, downloads, failure: failure ? String(failure) : null }, null, 2))
  await browser.close()
}
if (failure) throw failure
console.log("Passed " + checks.length + " local-template workflow checks; " + downloads.length + " working ZIP exports.")
