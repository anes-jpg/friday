import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"
import { build, preview } from "vite"

const [moduleRoot, executablePath] = process.argv.slice(2)
if (!moduleRoot || !executablePath) throw new Error("Usage: node scripts/verify-dsh-runtime-setup.mjs <existing-playwright-node_modules> <chromium-exe>")
const { chromium } = createRequire(resolve(moduleRoot, "dsh-runtime-loader.cjs"))("playwright")
const output = "scratch/dsh-runtime-ui-qa"
await mkdir(output, { recursive: true })
await build({ build: { outDir: `${output}/compiled`, rollupOptions: { input: "tests/fixtures/dsh-runtime-setup.html" } } })
const server = await preview({ build: { outDir: `${output}/compiled` }, preview: { host: "127.0.0.1", port: 1458, strictPort: true, open: false } })
const browser = await chromium.launch({ executablePath, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const checks = [], errors = []
page.on("pageerror", error => errors.push(error.message))
const snapshot = () => page.evaluate(() => window.dshRuntimeFixture.snapshot())
try {
  await page.goto("http://127.0.0.1:1458/tests/fixtures/dsh-runtime-setup.html")
  const install = page.getByRole("button", { name: "Install runtime · 87 MB", exact: true })
  await install.waitFor()
  assert.equal((await snapshot()).calls.filter(call => call.command === "dsh_runtime_install" || call.command === "dsh_session_start").length, 0, "Opening setup must not install or start anything")
  await install.click()
  await page.waitForFunction(() => window.dshRuntimeFixture.snapshot().installing)
  assert.equal(await page.getByRole("button", { name: "Installing…", exact: true }).isDisabled(), true)
  await page.evaluate(() => window.dshRuntimeFixture.finishInstall())
  const start = page.getByRole("button", { name: "Start selected session", exact: true })
  await start.waitFor()
  assert.equal((await snapshot()).calls.filter(call => call.command === "dsh_session_start").length, 0)
  checks.push("Installation is explicit, has a disabled pending state, and never automatically starts a provider session")

  await page.getByRole("button", { name: "Repair runtime", exact: true }).click()
  await page.waitForFunction(() => window.dshRuntimeFixture.snapshot().installing)
  await page.evaluate(() => window.dshRuntimeFixture.finishInstall("Hash verification failed. Previous installation retained."))
  await page.getByRole("alert").filter({ hasText: "Hash verification failed" }).waitFor()
  assert.equal(await start.isEnabled(), true)
  assert.equal((await snapshot()).calls.findLast(call => call.command === "dsh_runtime_install").args.repair, true)
  checks.push("Repair errors remain visible while a retained installation stays available")

  await page.setViewportSize({ width: 390, height: 844 })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Runtime controls must fit a narrow dock")
  await page.screenshot({ path: `${output}/runtime-narrow.png` })
  await start.click()
  await page.waitForFunction(() => window.dshRuntimeFixture.snapshot().starting)
  await page.getByRole("button", { name: "Select second session", exact: true }).click()
  await page.evaluate(() => window.dshRuntimeFixture.finishStart())
  await page.getByRole("heading", { name: "Selected session needs another runtime", exact: true }).waitFor()
  await page.getByRole("status").filter({ hasText: "The active runtime uses another provider or model" }).waitFor()
  assert.deepEqual((await snapshot()).calls.find(call => call.command === "dsh_session_start").args, { sessionId: "first-session", projectId: "first-folder" })
  assert.equal(await page.getByText("Runtime connected to this session’s saved provider and workspace.", { exact: true }).count(), 0, "A late startup receipt must not be painted beside another session")
  assert.equal(await page.getByRole("button", { name: "Repair runtime", exact: true }).count(), 0)
  checks.push("Narrow controls fit; startup keeps the original session/folder, suppresses late success, and explains provider/model mismatch after selection changes")
  assert.deepEqual(errors, [])
  await writeFile(`${output}/verification.json`, JSON.stringify({ checks, errors, scope: "Mounted production setup controls with synthetic IPC; native installation and provider behavior are separate checks" }, null, 2))
  console.log(JSON.stringify({ checks, errors }, null, 2))
} finally {
  await browser.close()
  await new Promise(resolveClose => server.httpServer.close(resolveClose))
}
