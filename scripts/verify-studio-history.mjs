import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

// The caller owns the isolated fixture server. No service request or download is allowed.
const [moduleRoot, executablePath, originValue, outputPath] = process.argv.slice(2)
if (!moduleRoot || !executablePath || !originValue || !outputPath) throw new Error("Usage: node scripts/verify-studio-history.mjs <existing-playwright-node_modules> <chromium-exe> <owned-loopback-origin> <output-directory>")
const origin = new URL(originValue)
if (origin.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(origin.hostname) || origin.pathname !== "/" || origin.search || origin.hash) throw new Error("An exact owned loopback origin is required")
const { chromium } = createRequire(path.resolve(moduleRoot, "studio-history-loader.cjs"))("playwright")
const output = path.resolve(outputPath)
await mkdir(output, { recursive: true })
const checks = [], errors = [], consoleErrors = [], externalRequests = [], downloads = []
const check = (label, value) => { assert.ok(value, label); checks.push(label); console.log(`PASS ${label}`) }
const browser = await chromium.launch({ executablePath, headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, reducedMotion: "reduce" })
await context.route("**/*", async route => {
  const url = new URL(route.request().url())
  if (["http:", "https:"].includes(url.protocol) && url.origin !== origin.origin) { externalRequests.push(url.href); await route.abort("blockedbyclient") }
  else await route.continue()
})
const page = await context.newPage()
page.setDefaultTimeout(15000)
page.on("pageerror", error => errors.push(error.message))
page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()) })
page.on("download", value => downloads.push(value.suggestedFilename()))
let failure, retained, snapshot
try {
  await page.goto(`${origin.origin}/tests/fixtures/connected-studios.html?scenario=export-completed&theme=dark`, { waitUntil: "domcontentloaded", timeout: 120000 })
  await page.waitForFunction(() => window.connectedStudiosFixture?.snapshot().ready)
  const artifact = page.getByRole("link", { name: /Open short-lived export link/ })
  await artifact.waitFor()
  check("matching retained export starts with its remote artifact available", await artifact.getAttribute("href") === "https://media.fixture.invalid/owned-export.mp4")
  retained = await page.evaluate(async originValue => {
    const { useCreativeServices } = await import(`${originValue}/src/lib/creative-services.ts`)
    const before = useCreativeServices.getState(), original = before.entries.find(value => value.service === "motion" && value.kind === "export")
    if (!original) throw new Error("The synthetic completed export is missing")
    const newer = Array.from({ length: 35 }, (_, index) => {
      const requestId = crypto.randomUUID()
      return { ...structuredClone(original), kind: "inspect", status: "completed", createdAt: 10_000 + index,
        operation: { ...structuredClone(original.operation), requestId, threadId: `retained-history-${requestId}`, label: `Newer synthetic inspection ${index + 1}`, tool: "openmotion_get_project", arguments: { projectId: original.externalProjectId } } }
    }).reverse()
    const observations = { ...before.observations }
    for (const entry of newer) observations[entry.operation.requestId] = { status: "completed", requestId: entry.operation.requestId, runId: `native-${entry.operation.requestId}`, actionId: `action-${entry.operation.requestId}`, output: { structuredContent: { projectId: original.externalProjectId } } }
    const entries = [...newer, ...before.entries]
    useCreativeServices.setState({ entries, observations })
    return { originalRequestId: original.operation.requestId, exportIndex: entries.findIndex(value => value.operation.requestId === original.operation.requestId), entryCount: entries.length, newerCount: newer.length }
  }, origin.origin)
  check("fixture retains the original export beyond thirty newer project entries", retained.exportIndex >= 35 && retained.entryCount >= 37)
  await page.getByText("Newer synthetic inspection 35", { exact: true }).waitFor()
  await artifact.waitFor()
  check("older retained export still exposes its exact owned artifact", await artifact.getAttribute("href") === "https://media.fixture.invalid/owned-export.mp4")
  check("current retained export metadata stays visible", (await page.locator(".studio-motion-card").innerText()).includes("product-launch.mp4"))
  check("displayed history remains bounded independently from source history", await page.locator('[aria-label="Creative request history"] .studio-history-row').count() <= 8)
  await page.screenshot({ path: path.join(output, "retained-export-after-35-newer.png"), fullPage: true })
  snapshot = await page.evaluate(() => window.connectedStudiosFixture.snapshot())
  check("no unexpected native operation was issued", snapshot.unexpected.length === 0)
  check("no runtime, console, external-request or download activity occurred", errors.length === 0 && consoleErrors.length === 0 && externalRequests.length === 0 && downloads.length === 0)
} catch (error) { failure = String(error?.stack || error); await page.screenshot({ path: path.join(output, "failure.png"), fullPage: true }).catch(() => {}) }
finally {
  await writeFile(path.join(output, "report.json"), JSON.stringify({ checkedAt: new Date().toISOString(), scope: "Production ConnectedStudios with synthetic retained-history injection only; no live service/native/export download acceptance", checks, retained, snapshot, errors, consoleErrors, externalRequests, downloads, failure }, null, 2))
  await browser.close()
}
if (failure) throw new Error(failure)
