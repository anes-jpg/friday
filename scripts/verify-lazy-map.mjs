import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import assert from "node:assert/strict"

const require = createRequire(path.resolve(process.argv[2], "lazy-map-verifier.js"))
const { chromium } = require("playwright")
const out = path.resolve(process.argv[5] || "scratch/boot-mockups-2026-11-20/lazy-map")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage({ viewport: { width: 1000, height: 800 } })
const scripts = [], errors = [], blocked = []
page.on("pageerror", error => errors.push(error.message))
page.on("request", request => { if (request.resourceType() === "script") scripts.push(request.url()) })
await page.route("**/*", route => {
  const url = new URL(route.request().url())
  if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || ["data:", "blob:"].includes(url.protocol)) return route.continue()
  blocked.push(url.origin); return route.abort()
})
let initialScripts, failure
try {
  await page.goto(process.argv[4] + "/tests/fixtures/lazy-map.html", { waitUntil: "domcontentloaded" })
  await page.getByRole("button", { name: "Vector", exact: true }).waitFor()
  assert.equal(scripts.some(name => /FridayMapCanvas|maplibre-gl/.test(name)), false, "Raster maps do not import the vector engine")
  initialScripts = scripts.length
  await page.getByRole("button", { name: "Vector", exact: true }).click()
  await page.locator(".maplibregl-canvas").waitFor()
  assert.ok(scripts.slice(initialScripts).some(name => name.includes("FridayMapCanvas")), "Vector selection imports the vector renderer")
  await page.screenshot({ path: path.join(out, "vector.png"), fullPage: true })
  await page.getByRole("button", { name: "Dark Matter", exact: true }).click()
  await page.locator(".maplibregl-canvas").waitFor({ state: "detached" })
  assert.equal(errors.length, 0, "No browser exceptions")
} catch (error) { failure = error }
finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ initialScripts, scripts, errors, publicTileOriginsBlocked: [...new Set(blocked)], failure: failure ? String(failure) : null }, null, 2))
  await browser.close()
}
if (failure) throw failure
console.log(JSON.stringify({ checks: 4, errors: errors.length, report: path.join(out, "report.json") }))
