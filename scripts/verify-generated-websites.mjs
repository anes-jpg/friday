import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { resolve } from "node:path"

// Run against FRIDAY's real managed preview. No routes or native APIs are mocked.
// node scripts/verify-generated-websites.mjs <node_modules> <chromium.exe> <url> <preset> [output-directory]
const [modules, executablePath, inputUrl, preset, outputDirectory] = process.argv.slice(2)
assert.ok(modules && executablePath && inputUrl, "Supply Playwright node_modules, Chromium executable, preview URL and preset")
assert.ok(["business", "portal", "dashboard", "content"].includes(preset), "Choose business, portal, dashboard or content")
const origin = new URL(inputUrl)
assert.equal(origin.protocol, "http:", "Use the actual HTTP managed preview")
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname), "Only loopback previews are supported")
assert.ok(!origin.username && !origin.password && !origin.search && !origin.hash, "Preview URLs cannot contain credentials, a query or a fragment")
assert.equal(origin.pathname, "/", "Supply the preview's root URL")
const out = resolve(outputDirectory || `scratch/bts-live/browser/${preset}-${new Date().toISOString().replace(/[:.]/g, "-")}`)
await mkdir(out, { recursive: true })

const { chromium } = createRequire(resolve(modules, "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" })
page.setDefaultTimeout(30_000)
const authenticatedPreset = preset === "portal" || preset === "dashboard"
const checks = [], screenshots = [], pageErrors = [], consoleErrors = [], httpFailures = [], requestFailures = [], authMutations = []
const apiResponses = [], externalRequests = []
const urlLabel = value => { const url = new URL(value); return `${url.origin}${url.pathname}` }
const isLoopback = value => ["127.0.0.1", "localhost", "[::1]"].includes(new URL(value).hostname)
const isIcon = value => /\/(?:favicon\.ico|favicon\.svg)$/.test(new URL(value).pathname)

page.on("pageerror", error => pageErrors.push(error.message))
page.on("console", message => {
  if (message.type() === "error") consoleErrors.push(message.text())
})
page.on("request", request => {
  if (!/^https?:/.test(request.url())) return
  const record = { method: request.method(), url: urlLabel(request.url()) }
  if (!isLoopback(request.url())) externalRequests.push(record)
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method()) && /\/api\/auth\//.test(new URL(request.url()).pathname)) authMutations.push(record)
})
page.on("response", response => {
  if (!/^https?:/.test(response.url())) return
  const record = { url: urlLabel(response.url()), status: response.status() }
  if (/\/(?:api\/auth|api\/rpc|rpc)(?:\/|$)/.test(new URL(response.url()).pathname)) apiResponses.push(record)
  if (isLoopback(response.url()) && response.status() >= 400 && !isIcon(response.url())) httpFailures.push(record)
})
page.on("requestfailed", request => {
  const error = request.failure()?.errorText || "Unknown network failure"
  // Route changes may cancel prefetches. Keep actual connection/resource failures.
  if (/^https?:/.test(request.url()) && isLoopback(request.url()) && error !== "net::ERR_ABORTED" && !isIcon(request.url())) {
    requestFailures.push({ url: urlLabel(request.url()), error })
  }
})

async function sameOrigin(pathname) {
  await page.waitForURL(url => url.origin === origin.origin && url.pathname === pathname, { timeout: 90_000 })
}

async function homeReady() {
  await sameOrigin("/")
  await page.getByRole("navigation").getByRole("link", { name: "Home", exact: true }).waitFor()
  await page.locator("pre").waitFor()
  assert.ok((await page.locator("pre").innerText()).trim().length > 100, "The real starter page rendered its title")
  if (preset !== "content") await page.getByRole("heading", { name: "API Status", exact: true }).waitFor()
  if (authenticatedPreset) await page.getByText("Connected", { exact: true }).waitFor()
}

async function capture(name) {
  assert.equal(new URL(page.url()).origin, origin.origin, "Navigation stays in the selected preview")
  const bounds = await page.evaluate(() => ({
    viewport: innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }))
  assert.ok(bounds.document <= bounds.viewport + 1 && bounds.body <= bounds.viewport + 1, `${name} has horizontal page overflow: ${JSON.stringify(bounds)}`)
  const filename = `${name}.png`
  await page.screenshot({ path: resolve(out, filename), fullPage: true })
  screenshots.push({ file: filename, url: urlLabel(page.url()), bounds })
}

async function checkAuthForms() {
  await page.getByRole("navigation").getByRole("link", { name: "Dashboard", exact: true }).click()
  await sameOrigin("/login")
  await page.getByRole("heading", { name: "Create Account", exact: true }).waitFor()
  checks.push("unauthenticated Dashboard navigation redirects to the actual login route")
  await capture("registration-narrow")

  await page.getByLabel("Name", { exact: true }).fill("X")
  await page.getByLabel("Email", { exact: true }).fill("browser-check@example.invalid")
  await page.getByLabel("Password", { exact: true }).fill("short")
  await page.locator("form").getByRole("button", { name: "Sign Up", exact: true }).click()
  await page.getByText("Name must be at least 2 characters", { exact: true }).waitFor()
  await page.getByText("Password must be at least 8 characters", { exact: true }).waitFor()
  assert.deepEqual(authMutations, [], "Invalid registration is rejected before an auth mutation")
  checks.push("registration name/password validation prevents submission")
  await capture("registration-validation-narrow")

  await page.getByRole("button", { name: "Already have an account? Sign In", exact: true }).click()
  await page.getByRole("heading", { name: "Welcome Back", exact: true }).waitFor()
  await page.getByLabel("Email", { exact: true }).fill("browser-check@example.invalid")
  await page.getByLabel("Password", { exact: true }).fill("short")
  await page.locator("form").getByRole("button", { name: "Sign In", exact: true }).click()
  await page.getByText("Password must be at least 8 characters", { exact: true }).waitFor()
  assert.deepEqual(authMutations, [], "Invalid sign-in is rejected before an auth mutation")
  checks.push("sign-in password validation prevents submission")
  await capture("sign-in-validation-narrow")
  await page.setViewportSize({ width: 1440, height: 1000 })
  await capture("sign-in-desktop")

  await page.getByRole("button", { name: "Need an account? Sign Up", exact: true }).click()
  await page.getByRole("heading", { name: "Create Account", exact: true }).waitFor()
  await capture("registration-desktop")
  checks.push("both form switches and desktop/narrow form bounds")
  await page.getByRole("navigation").getByRole("link", { name: "Home", exact: true }).click()
  await homeReady()
  checks.push("client navigation returns to the connected homepage")
}

const report = () => ({
  preset, origin: origin.origin, checkedAt: new Date().toISOString(), checks, screenshots,
  pageErrors, consoleErrors, httpFailures, requestFailures, apiResponses, externalRequests, authMutations,
  accountFlow: "Not tested: no account was created and no successful sign-in was attempted.",
  limitation: "Browser evidence covers the actual scaffold and, where present, API health, protected navigation and client-side auth validation. Native generation/install/build/shutdown and database persistence require separate evidence.",
})

try {
  const response = await page.goto(origin.href, { waitUntil: "domcontentloaded", timeout: 90_000 })
  assert.ok(response?.ok(), `The real homepage returned HTTP ${response?.status() ?? "no response"}`)
  await homeReady()
  checks.push("actual homepage HTTP success and rendered starter content")
  if (authenticatedPreset) checks.push("actual API health is Connected")
  await capture("homepage-desktop")
  await page.setViewportSize({ width: 415, height: 900 })
  await capture("homepage-narrow")
  checks.push("homepage bounds at 1440px and 415px")
  if (authenticatedPreset) await checkAuthForms()
  else {
    await page.getByRole("navigation").getByRole("link", { name: "Home", exact: true }).click()
    await homeReady()
    checks.push("actual Home navigation")
  }
  assert.deepEqual(pageErrors, [], "No browser runtime exceptions")
  assert.deepEqual(httpFailures, [], "No failing local HTTP resources or API responses")
  assert.deepEqual(requestFailures, [], "No failed local connections or resources")
  assert.deepEqual(authMutations, [], "This verification does not mutate accounts")
  assert.deepEqual(consoleErrors.filter(message => /hydration|uncaught|unhandled|application error|failed to fetch|internal server/i.test(message)), [], "No reported rendering or application failures")
  await writeFile(resolve(out, "browser-report.json"), JSON.stringify({ passed: true, ...report() }, null, 2))
  console.log(`Actual ${preset} browser checks passed. Evidence: ${out}`)
} catch (error) {
  await writeFile(resolve(out, "browser-report.json"), JSON.stringify({ passed: false, ...report(), error: String(error), body: await page.locator("body").innerText().catch(() => "Unavailable") }, null, 2))
  await page.screenshot({ path: resolve(out, "failure.png"), fullPage: true }).catch(() => {})
  throw error
} finally {
  await browser.close()
}
