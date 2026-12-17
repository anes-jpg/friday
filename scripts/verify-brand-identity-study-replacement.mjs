import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import assert from "node:assert/strict"

const require = createRequire(path.resolve(process.argv[2] || "C:/Users/anesx/node_modules", "identity-study-replacement-verifier.js"))
const { chromium } = require("playwright")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1472"
const out = path.resolve(process.argv[5] || "scratch/brand-identity-masters-2026-12-10/replacement-regression-v1")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1440, height: 1040 } })
const page = await context.newPage(), errors = [], checks = []
page.on("pageerror", error => errors.push(error.message))
page.setDefaultTimeout(30000)
const manifest = {
  format: "friday-identity-study", version: 1, name: "ARC", rationale: "Controlled replacement regression specimen.", provenance: { kind: "authored", source: "Local verification paths" },
  variants: { primary: { background: "#ffffff", symbol: "symbol.svg", wordmark: "wordmark.svg", horizontalLockup: "lockup.svg" } },
}
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill="#112233" d="M0 100L50 0L100 100Z"/></svg>'
const files = [
  { name: "identity-study.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(manifest)) },
  ...["symbol.svg", "wordmark.svg", "lockup.svg"].map(name => ({ name, mimeType: "image/svg+xml", buffer: Buffer.from(svg) })),
]
const choose = async payloads => {
  const pending = page.waitForEvent("filechooser")
  await page.getByRole("button", { name: "Review study files", exact: true }).click()
  await (await pending).setFiles(payloads)
}
const check = (name, condition) => { assert.ok(condition, name); checks.push(name) }
let failure
try {
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html", { waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  if (!await page.locator(".brand-studio").count()) {
    const tab = page.getByRole("tab", { name: "Studio", exact: true })
    if (await tab.count()) await tab.click(); else await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  }
  await page.getByLabel("Identity name", { exact: true }).fill("ARC")
  await page.locator(".brand-studio[aria-busy=false][data-preview-state=ready]").waitFor()
  const baseline = await page.evaluate(() => ({ assets: window.rolloutFixture.assetCount(), recovery: localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`) }))
  await choose(files)
  await page.getByRole("button", { name: "Adopt study for this draft", exact: true }).waitFor()
  await page.locator(".identity-study[aria-busy=false]").waitFor()
  check("The first valid selection offers its three reviewed masters", await page.locator(".identity-study-masters figure").count() === 3)
  const invalid = files.map(file => file.name === "symbol.svg" ? { ...file, buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><text>Live text is invalid</text></svg>') } : file)
  await choose(invalid)
  await page.locator(".identity-study .project-error").waitFor()
  await page.locator(".identity-study[aria-busy=false]").waitFor()
  check("An invalid replacement clears the older prepared candidate", await page.locator(".identity-study-review").count() === 0)
  check("The older candidate can no longer be adopted", await page.getByRole("button", { name: "Adopt study for this draft", exact: true }).count() === 0)
  const after = await page.evaluate(() => ({ assets: window.rolloutFixture.assetCount(), recovery: localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`) }))
  check("Neither review writes assets or changes the current draft", after.assets === baseline.assets && after.recovery === baseline.recovery)
  check("The failed replacement leaves file review available for recovery", await page.getByRole("button", { name: "Review study files", exact: true }).isEnabled())
  check("The browser reports no page exceptions", errors.length === 0)
  await page.locator(".identity-study").screenshot({ path: path.join(out, "invalid-replacement.png") })
} catch (error) {
  failure = error.stack || String(error)
  try { await page.screenshot({ path: path.join(out, "failure.png"), fullPage: true }) } catch {}
} finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ passed: !failure, checks, errors, failure }, null, 2))
  await browser.close()
}
if (failure) throw new Error(failure)
console.log(JSON.stringify({ passed: true, checks: checks.length, report: path.join(out, "report.json") }, null, 2))
