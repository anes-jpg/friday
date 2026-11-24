import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" })
const origin = process.argv[4] || "http://127.0.0.1:1421", errors = []
page.on("pageerror", error => errors.push(error.message)); page.setDefaultTimeout(15_000)
async function request(action) { const before = await page.evaluate(() => window.beastRace.requests.length); await action(); await page.waitForFunction(before => window.beastRace.requests.length === before + 1, before); return before }
async function complete(index, text) { await page.evaluate(({ index, text }) => window.beastRace.complete(index, text), { index, text }) }
try {
  await page.goto(`${origin}/tests/fixtures/beast-races.html`, { waitUntil: "domcontentloaded", timeout: 90_000 })
  const query = page.getByPlaceholder("e.g. AgentCore, BrowserOperator, parse_git_diff")
  for (const algorithm of ["RRF (k=60)", "BM25"]) {
    await page.getByRole("button", { name: algorithm, exact: true }).click()
    await query.fill("populated")
    await complete(await request(() => query.press("Enter")), `Code for ${algorithm}`)
    await page.getByText(`Code for ${algorithm}`, { exact: true }).waitFor()
    await query.fill("empty")
    await complete(await request(() => query.press("Enter")))
    await page.getByText("Run a search query to inspect code matches.", { exact: true }).waitFor()
    assert.equal(await page.getByText(`Code for ${algorithm}`, { exact: true }).count(), 0)
  }
  await query.fill("old")
  const old = await request(() => query.press("Enter"))
  await query.fill("new")
  const newer = await request(() => query.press("Enter"))
  await complete(newer, "Newest code"); await page.getByText("Newest code", { exact: true }).waitFor()
  await complete(old, "Stale code"); assert.equal(await page.getByText("Stale code", { exact: true }).count(), 0)
  const symbols = await request(() => page.getByRole("button", { name: "Symbol Map", exact: true }).click())
  await complete(symbols, "FoundSymbol"); await page.getByText("FoundSymbol", { exact: true }).waitFor()
  const chunk = await request(() => page.getByRole("button", { name: "AST Chunker", exact: true }).click())
  await complete(chunk, "Chunk contents"); await page.getByText("Chunk contents", { exact: true }).waitFor()
  await complete(await request(() => page.getByRole("button", { name: /^Chunk File/ }).click()))
  await page.getByText("Select an AST chunk from the left to view code and sub-tokens.", { exact: true }).waitFor()
  assert.equal(await page.getByText("Chunk contents", { exact: true }).count(), 0)
  const pending = await request(() => page.getByRole("button", { name: /^Chunk File/ }).click())
  await page.evaluate(() => window.beastRace.changeProject())
  await complete(pending, "Other project late code"); assert.equal(await page.getByText("Other project late code", { exact: true }).count(), 0)
  assert((await page.evaluate(() => window.beastRace.requests)).every(call => call.args.projectId === "project-a"))
  assert.deepEqual(errors, [])
  console.log("PASS: empty RRF/BM25/chunk results clear details; late searches/project changes are ignored; all native requests capture the project")
} finally { await browser.close() }
