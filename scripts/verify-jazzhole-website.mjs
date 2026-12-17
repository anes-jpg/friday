import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const { chromium } = createRequire(path.resolve(process.argv[2], "business-site-check.js"))("playwright")
const executablePath = process.argv[3], origin = process.argv[4].replace(/\/$/, "")
const out = path.resolve(process.argv[5])
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ executablePath, headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true, permissions: ["clipboard-read", "clipboard-write"] })
const page = await context.newPage()
page.setDefaultTimeout(12000)
const checks = [], errors = [], failures = [], external = [], screenshots = []
page.on("pageerror", error => errors.push(error.message))
page.on("response", response => { if (response.status() >= 400 && !response.url().includes("/missing-page")) failures.push({ url: response.url(), status: response.status() }) })
page.on("request", request => { if (!request.url().startsWith(origin + "/") && !request.url().startsWith("data:")) external.push(request.url()) })
const check = (name, value) => { assert.ok(value, name); checks.push(name); console.log(name) }
const visit = async route => {
  const response = await page.goto(origin + route, { waitUntil: "domcontentloaded", timeout: 120000 })
  await page.locator("main h1").waitFor()
  await page.evaluate(() => document.fonts.ready)
  return response
}
const loadImages = async () => {
  for (const img of await page.locator("main img").all()) { await img.scrollIntoViewIfNeeded(); await img.evaluate(image => image.decode()) }
  await page.evaluate(() => scrollTo(0, 0))
}
const capture = async name => { const file = path.join(out, name + ".png"); await page.screenshot({ path: file, fullPage: true }); screenshots.push(file) }
let failure
try {
  await visit("/")
  check("Home presents books, records and a cafe with one main heading", await page.locator("h1").count() === 1 && (await page.locator(".small-label").first().innerText()).toLowerCase().includes("books · records · cafe"))
  check("English language, unique title and useful description", await page.locator("html").getAttribute("lang") === "en" && (await page.title()).includes("Jazzhole") && (await page.locator('meta[name="description"]').getAttribute("content")).length > 80)
  check("Independent concept is visible and excluded from indexing", await page.locator(".concept-note").isVisible() && (await page.locator('meta[name="robots"]').getAttribute("content")).includes("noindex"))
  await loadImages()
  check("All five home photographs decode with honest alternatives", await page.locator("main img").evaluateAll(images => images.length === 5 && images.every(image => image.complete && image.naturalWidth > 500 && image.alt.toLowerCase().includes("stand-in"))))
  check("Local Instrument Serif and Manrope fonts load", await page.evaluate(() => document.fonts.check("400 40px Instrument") && document.fonts.check("500 14px Manrope")))
  await page.screenshot({ path: path.join(out, "home-first-fold.png") })
  await capture("home-desktop")
  await page.getByRole("link", { name: "Plan a visit", exact: true }).click()
  await page.waitForURL(origin + "/visit")
  check("Primary call to action reaches the real Visit page", await page.locator("h1").innerText().then(text => text.includes("small detour")))
  check("Map points to the exact discovered OpenStreetMap identity", await page.getByRole("link", { name: "Open the map", exact: true }).getAttribute("href") === "https://www.openstreetmap.org/node/5371377086")
  check("External map uses a safe separate tab", await page.getByRole("link", { name: "Open the map", exact: true }).getAttribute("target") === "_blank" && (await page.getByRole("link", { name: "Open the map", exact: true }).getAttribute("rel")).includes("noopener"))
  await page.getByRole("button", { name: "Copy location", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Location copied." }).waitFor()
  check("Copy location writes the real address to the clipboard", (await page.evaluate(() => navigator.clipboard.readText())).includes("Awolowo Road, Ikoyi, Lagos"))
  await page.evaluate(() => { Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: async () => { throw new DOMException("Test permission denial", "NotAllowedError") } }) })
  await page.getByRole("button", { name: "Copy location", exact: true }).click()
  check("Clipboard denial gives a usable recovery message (injected denial)", await page.getByRole("status").innerText().then(text => text.includes("Select and copy")))
  await page.locator("summary").filter({ hasText: "What are the opening hours?" }).click()
  check("Hours are explicitly unconfirmed", await page.locator("details[open]").innerText().then(text => text.includes("not been confirmed")))
  await page.locator("summary").filter({ hasText: "Can I reserve a book or order online?" }).click()
  check("No invented ordering or payments", await page.locator("details[open]").last().innerText().then(text => text.includes("no online orders")))
  const downloadEvent = page.waitForEvent("download")
  await page.getByRole("link", { name: "Sources & concept notes", exact: true }).click()
  const download = await downloadEvent
  await download.saveAs(path.join(out, download.suggestedFilename()))
  check("Sources and owner-review notes are a real download", download.suggestedFilename() === "concept-notes.txt" && !await download.failure())
  for (const route of ["/story", "/visit"]) {
    await visit(route); await loadImages()
    check(route + " renders one heading and route-specific metadata", await page.locator("h1").count() === 1 && (await page.title()).includes(route === "/story" ? "Books, records" : "Visit Ikoyi"))
    await capture(route.slice(1) + "-desktop")
  }
  for (const width of [1024, 768, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const route of ["/", "/story", "/visit"]) {
      await visit(route); await loadImages()
      check(`${route} fits ${width}px without horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      check(`${route} images have visible size at ${width}px`, await page.locator("main img").evaluateAll(images => images.every(image => image.getBoundingClientRect().width > 100 && image.getBoundingClientRect().height > 100)))
      if (width === 390) await capture((route.slice(1) || "home") + "-mobile")
    }
  }
  await visit("/")
  await page.getByRole("button", { name: "Open menu", exact: true }).click()
  check("Mobile menu exposes all three destinations", await page.getByRole("navigation", { name: "Main navigation" }).isVisible() && await page.getByRole("button", { name: "Close menu", exact: true }).getAttribute("aria-expanded") === "true")
  await page.keyboard.press("Escape")
  check("Escape closes mobile menu and restores button focus", await page.getByRole("button", { name: "Open menu", exact: true }).evaluate(button => button === document.activeElement))
  await page.getByRole("button", { name: "Open menu", exact: true }).click()
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Our story", exact: true }).click()
  await page.waitForURL(origin + "/story")
  check("Mobile route navigation works and closes the menu", await page.getByRole("button", { name: "Open menu", exact: true }).getAttribute("aria-expanded") === "false")
  await page.setViewportSize({ width: 1440, height: 1000 }); await visit("/")
  await page.keyboard.press("Tab")
  check("Keyboard starts with Skip to content", await page.locator(":focus").innerText() === "Skip to content")
  await page.keyboard.press("Enter")
  check("Skip link targets actual main content", page.url().endsWith("#main"))
  await page.emulateMedia({ reducedMotion: "reduce" }); await visit("/")
  check("Reduced motion removes hero animation", await page.locator(".hero-type").evaluate(element => getComputedStyle(element).animationName === "none"))
  const missing = await page.goto(origin + "/missing-page", { waitUntil: "domcontentloaded" })
  check("Unknown route returns a real custom 404", missing.status() === 404 && await page.getByRole("link", { name: "Back to the bookshop", exact: true }).isVisible())
  check("No third-party browser requests", external.length === 0)
  check("No runtime exceptions or failed assets", errors.length === 0 && failures.length === 0)
} catch (error) { failure = error.stack || String(error); await page.screenshot({ path: path.join(out, "failure.png"), fullPage: true }).catch(() => {}) }
finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", failure, checks, errors, failures, external, screenshots, origin }, null, 2))
  await browser.close()
}
if (failure) throw new Error(failure)
