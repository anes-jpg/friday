import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const origin = process.argv[4] || "http://127.0.0.1:1420"
const out = "scratch/workbench-qa/delphi"
await mkdir(out, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const errors = []
page.on("pageerror", error => errors.push(error.message))
page.setDefaultTimeout(10_000)
try {
  await page.goto(`${origin}/tests/fixtures/delphi.html`, { waitUntil: "domcontentloaded", timeout: 90_000 })
  await page.getByRole("button", { name: "Regex", exact: true }).click()
  await page.getByText("3 matches", { exact: true }).waitFor()
  const pattern = page.getByRole("textbox", { name: "Regex pattern", exact: true })
  const flags = page.getByRole("textbox", { name: "Regex flags", exact: true })
  const input = page.getByRole("textbox", { name: "Regex test text", exact: true })
  await pattern.fill("(?:)")
  await flags.fill("gu")
  await input.fill("😀")
  await page.getByText("2 matches", { exact: true }).waitFor()
  await page.getByText("Index 2", { exact: true }).waitFor()
  await flags.fill("")
  await pattern.fill("(a+)+$")
  await input.fill("a".repeat(45) + "!")
  // A UI-side probe must finish while the worker is stuck in RegExp.exec.
  assert.equal(await page.evaluate(() => document.querySelector("h1")?.textContent), "Delphi Developer Studio")
  await page.getByText("Regex evaluation exceeded 1 second. Simplify the pattern or shorten the text.", { exact: true }).waitFor()
  await pattern.fill("a+")
  await page.getByText("1 matches", { exact: true }).waitFor()
  await pattern.fill("(a+)+$")
  await page.getByRole("button", { name: "JSON", exact: true }).click()
  await page.getByRole("button", { name: "Regex", exact: true }).click()
  await pattern.fill("!")
  await page.getByText('Match 1: "!"', { exact: true }).waitFor()
  await page.waitForTimeout(1_200)
  assert.equal(await page.getByText("Regex evaluation exceeded 1 second.", { exact: false }).count(), 0)
  await flags.fill("g")
  await pattern.fill("a")
  await input.fill("a".repeat(1_000))
  await page.getByText("500+ matches", { exact: true }).waitFor()
  await page.screenshot({ path: `${out}/regex-bounded.png` })
  await page.getByRole("button", { name: "JWT & UUID", exact: true }).click()
  const header = Buffer.from(JSON.stringify({ alg: "HS256" })).toString("base64url")
  const payload = { name: "José 東京 😀 \u{10ffff}" }
  await page.getByRole("textbox", { name: "JWT token", exact: true }).fill(`Bearer ${header}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.unchecked`)
  await page.getByText("Decoded only. Signature and claims have not been verified.", { exact: true }).waitFor()
  assert((await page.locator("pre").nth(1).textContent()).includes(payload.name))
  await page.getByRole("button", { name: "Diff", exact: true }).click()
  await page.getByRole("textbox", { name: "Original buffer", exact: true }).fill("original")
  await page.getByRole("textbox", { name: "Modified buffer", exact: true }).fill("modified")
  assert.deepEqual(errors, [])
  await writeFile(`${out}/result.json`, JSON.stringify({ passed: true, cases: ["default groups", "Unicode empty matches", "catastrophic backtracking timeout", "responsive controls", "replace and unmount cancellation", "bounded results", "Unicode base64url JWT", "named editors"], errors }, null, 2))
  console.log("Delphi browser checks passed: bounded responsive regex worker, Unicode JWT inspection and named editors.")
} finally {
  await browser.close()
}
