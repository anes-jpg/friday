import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const root = path.resolve(process.argv[2] || ".")
const executable = process.argv[3]
const origin = process.argv[4] || "http://127.0.0.1:4174"
const output = path.join(root, "scratch/map-business-discovery-2026-11-21")
assert(executable, "Supply the existing Chromium executable path.")
const { chromium } = createRequire(path.join(root, "package.json"))("playwright")
const businesses = [
  { type: "node", id: 41001, lat: 36.7538, lon: 3.0588, tags: { name: "Café Atlas", amenity: "cafe", phone: "+213 555 000 001" } },
  { type: "node", id: 41002, lat: 36.7541, lon: 3.0591, tags: { name: "Northside Books", shop: "books" } },
  { type: "node", id: 41003, lat: 36.7542, lon: 3.0586, tags: { name: "Studio Coiffure", shop: "hairdresser" } },
  { type: "node", id: 41004, lat: 36.7535, lon: 3.0593, tags: { name: "Clinic Atlas", amenity: "clinic", website: "https://clinic.example.test" } },
]
const errors = []
const mapRequests = []
const failedRequests = []
let browser
try {
  await mkdir(output, { recursive: true })
  browser = await chromium.launch({ headless: true, executablePath: executable })
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: "reduce" })
  await context.addInitScript(() => {
    localStorage.setItem("friday_onboarded_v1_0", "true")
    localStorage.setItem("friday_onboarded", "true")
    localStorage.setItem("friday-theme", "dark")
  })
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on("pageerror", error => errors.push(error.message))
  page.on("response", response => { if (response.url().includes("tiles.openfreemap.org/planet")) mapRequests.push({ url: response.url(), status: response.status() }) })
  page.on("requestfailed", request => { if (request.url().includes("tiles.openfreemap.org")) failedRequests.push({ url: request.url(), error: request.failure()?.errorText }) })
  await page.route("https://overpass-api.de/api/interpreter", route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ elements: businesses }),
  }))
  await page.route("https://www.openstreetmap.org/api/0.6/node/*.json", route => {
    const id = Number(new URL(route.request().url()).pathname.match(/node\/(\d+)/)?.[1])
    const item = businesses.find(record => record.id === id)
    return route.fulfill({ status: item ? 200 : 404, contentType: "application/json", body: JSON.stringify({ elements: item ? [item] : [] }) })
  })

  await page.goto(`${origin}/?surface=console`, { waitUntil: "domcontentloaded", timeout: 90000 })
  await page.getByRole("navigation", { name: "FRIDAY navigation" }).getByRole("button", { name: "Monitor" }).click()
  await page.getByRole("group", { name: "Monitor destinations" }).getByRole("button", { name: "Map" }).click()
  await page.locator(".maplibregl-canvas").waitFor()
  await page.locator(".places-panel").waitFor()
  await page.getByText("4 businesses", { exact: false }).first().waitFor()
  for (let elapsed = 0; elapsed < 10000 && !mapRequests.some(response => response.status === 200); elapsed += 250) await page.waitForTimeout(250)
  assert(mapRequests.some(response => response.status === 200), "The base map should render real OpenFreeMap vector tiles")
  await page.waitForTimeout(1000)

  const cards = page.locator(".business-result")
  assert.equal(await cards.count(), 4, "The sourced fixture businesses should appear in the lead list")
  const cluster = page.locator(".map-place-marker.is-cluster")
  await cluster.first().waitFor()
  assert.equal(await page.locator(".business-map-key [data-map-category]").count(), 4, "The map key should reflect the business categories")
  await page.screenshot({ path: path.join(output, "1920x1080-clustered.png") })

  const sort = page.getByRole("combobox", { name: "Sort businesses" })
  await sort.selectOption("website")
  assert.equal(await cards.first().locator("strong").innerText(), "Clinic Atlas")
  await sort.selectOption("contact")
  assert.equal(await cards.first().locator("strong").innerText(), "Café Atlas")
  await sort.selectOption("name")
  assert.deepEqual(await cards.locator("strong").allTextContents(), ["Café Atlas", "Clinic Atlas", "Northside Books", "Studio Coiffure"])
  assert((await cards.first().innerText()).includes("away"), "Precise map listings should show distance from the current search centre")

  await sort.selectOption("nearest")
  const zoomIn = page.getByRole("button", { name: "Zoom in", exact: true })
  for (let step = 0; step < 16; step += 1) {
    await zoomIn.click()
    if (Number.parseFloat((await page.getByLabel("Map zoom").innerText()).replace("×", "")) >= 16.5) break
  }
  await page.locator(".map-place-marker.is-cluster").waitFor({ state: "detached" })
  assert.equal(await page.locator('.map-place-marker[aria-label^="View "]').count(), 4, "Close zoom should reveal individual businesses")
  await page.screenshot({ path: path.join(output, "1920x1080-individuals.png") })
  assert.deepEqual(errors, [], "The map workflow should not raise browser exceptions")
  assert(failedRequests.every(request => request.error === "net::ERR_ABORTED"), "Viewport changes may cancel tiles, but should not produce map network failures")
  const report = { checks: 9, viewport: { width: 1920, height: 1080 }, fixtureBusinesses: businesses.length, mapTileResponses: mapRequests.length, cancelledOffscreenTileRequests: failedRequests.length, pageErrors: errors }
  await writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
} finally {
  await browser?.close()
}
