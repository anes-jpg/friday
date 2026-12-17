import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { strFromU8, unzipSync } from "fflate"

const modules = process.argv[2] || "C:/Users/anesx/node_modules"
const { chromium } = createRequire(path.resolve(modules, "service-answer-verifier-loader.js"))("playwright")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1478"
const out = path.resolve(process.argv[5] || "scratch/service-answer-adoption-2026-12-14/browser-v1")
await mkdir(out, { recursive: true })
const checks = [], errors = [], screenshots = [], layouts = [], downloads = [], externalRequests = []
const check = (name, value) => { assert.ok(value, name); checks.push(name) }
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true, reducedMotion: "reduce" })
const page = await context.newPage()
page.setDefaultTimeout(20000)
page.on("pageerror", error => errors.push(error.message))
page.on("request", request => { if (!request.url().startsWith(origin + "/") && !request.url().startsWith("data:") && !request.url().startsWith("blob:")) externalRequests.push(request.url()) })
const editor = () => page.getByRole("textbox", { name: "Page copy and navigation", exact: true })
const importer = () => page.locator("details.service-answer-import")
const adopt = () => importer().getByRole("button", { name: "Use answer as editable draft", exact: true })
const saved = () => page.evaluate(() => window.serviceProfileFixture.saved())
const recovery = () => page.evaluate(() => window.serviceProfileFixture.recovery())
const writes = () => page.evaluate(() => window.serviceProfileFixture.calls.filter(call => call.command === "workspace_save").length)
const answer = kind => page.evaluate(kind => window.serviceProfileFixture.answerText(kind), kind)
const openImporter = async kind => {
  await importer().locator("summary").click()
  await importer().getByRole("combobox", { name: "Project answer", exact: true }).selectOption("answer-" + kind)
  await importer().getByRole("combobox", { name: "Replace deliverable", exact: true }).selectOption((await saved()).draft.deliverables[0].id)
}
const download = async button => {
  const pending = page.waitForEvent("download")
  await button.click()
  const result = await pending, filename = path.join(out, result.suggestedFilename())
  await result.saveAs(filename); downloads.push(filename)
  return { filename, bytes: new Uint8Array(await readFile(filename)) }
}
const captureRefusal = async name => {
  const alert = page.getByRole("alert").filter({ hasText: "40,000-character deliverable limit" })
  await alert.scrollIntoViewIfNeeded()
  const layout = await page.evaluate(() => {
    const error = document.querySelector(".project-error"), shell = document.querySelector(".services-workspace")
    const box = error.getBoundingClientRect(), surface = shell.getBoundingClientRect()
    return { width: innerWidth, scrollWidth: document.documentElement.scrollWidth, alert: { left: box.left, right: box.right, width: box.width, height: box.height }, surface: { left: surface.left, right: surface.right } }
  })
  layouts.push({ name, ...layout })
  check(name + ": refusal is readable within the viewport without horizontal overflow", layout.scrollWidth <= layout.width + 1 && layout.alert.left >= 0 && layout.alert.right <= layout.width + 1 && layout.alert.height >= 20)
  const file = path.join(out, name + ".png")
  await page.screenshot({ path: file }); screenshots.push(file)
}
let failure
try {
  await page.goto(origin + "/tests/fixtures/service-profile-review.html", { waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.serviceProfileFixture), null, { timeout: 180000 })
  await page.evaluate(() => window.serviceProfileFixture.seedAnswers())
  await page.getByRole("button", { name: "Deliverables", exact: true }).click()
  await editor().waitFor()
  const initial = await saved(), originalText = initial.draft.deliverables[0].text
  check("Existing saved engagement starts with complete bilingual text", await editor().inputValue() === originalText)
  const dirty = "My unsaved draft · مسودة محفوظة\nKeep the owner's punctuation."
  await editor().fill(dirty)
  await page.getByText("Unsaved changes", { exact: true }).waitFor()
  const dirtyRecovery = await recovery(), dirtyWrites = await writes()
  check("Dirty draft has a recovery copy before import", JSON.parse(dirtyRecovery).draft.deliverables[0].text === dirty)
  await openImporter("oversized")
  check("Only current-project answers are offered", !await importer().getByRole("option", { name: "Foreign answer must not be offered", exact: true }).count())
  await adopt().click()
  await page.getByRole("alert").filter({ hasText: "40,000-character deliverable limit" }).waitFor()
  check("Oversized answer is refused without changing the dirty editor", await editor().inputValue() === dirty)
  check("Oversized answer leaves the exact recovery copy unchanged", await recovery() === dirtyRecovery)
  check("Oversized answer performs no workspace persistence", await writes() === dirtyWrites && JSON.stringify((await saved()).draft) === JSON.stringify(initial.draft))
  check("Refusal explains the shorter-excerpt and full-file alternatives", await page.getByRole("alert").textContent().then(text => text.includes("Your draft is unchanged") && text.includes("shorter excerpt") && text.includes("attach it in Delivery")))
  for (const theme of ["dark", "light"]) {
    await page.evaluate(theme => window.serviceProfileFixture.theme(theme), theme)
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1040 }); await captureRefusal("refused-" + theme + "-" + width)
    }
  }
  await importer().getByRole("combobox", { name: "Project answer", exact: true }).selectOption("answer-surrogate")
  await adopt().click()
  check("An emoji crossing the length boundary is refused whole", await editor().inputValue() === dirty && await recovery() === dirtyRecovery && await writes() === dirtyWrites)
  await page.reload({ waitUntil: "commit" }); await page.waitForFunction(() => Boolean(window.serviceProfileFixture))
  await page.evaluate(() => window.serviceProfileFixture.seedAnswers())
  await page.getByRole("button", { name: "Deliverables", exact: true }).click()
  check("Reload after refusal restores the original unsaved draft", await editor().inputValue() === dirty && await recovery() === dirtyRecovery)
  await openImporter("short")
  await page.evaluate(() => window.serviceProfileFixture.editorCurrent(false))
  await adopt().click()
  check("A detached editor cannot adopt an answer", await editor().inputValue() === dirty && await recovery() === dirtyRecovery && JSON.stringify((await saved()).draft) === JSON.stringify(initial.draft))
  await page.evaluate(() => window.serviceProfileFixture.editorCurrent(true))
  await adopt().click()
  const short = await answer("short")
  check("Short answer is adopted without trimming, normalization or line-ending changes", await page.evaluate(text => JSON.parse(window.serviceProfileFixture.recovery()).draft.deliverables[0].text === text, short))
  await importer().getByRole("combobox", { name: "Project answer", exact: true }).selectOption("answer-boundary")
  await adopt().focus(); await page.keyboard.press("Enter")
  const boundary = await answer("boundary"), adoptedRecovery = await recovery()
  check("Exactly 40,000 UTF-16 units are adopted with the complete Unicode tail", boundary.length === 40_000 && JSON.parse(adoptedRecovery).draft.deliverables[0].text === boundary && boundary.endsWith("EXACT-ANSWER-END  \n"))
  check("Adoption keeps the existing textarea limit aligned with validation", await editor().getAttribute("maxlength") === "40000")
  check("Adoption leaves unrelated deliverables and saved content untouched", JSON.stringify(JSON.parse(adoptedRecovery).draft.deliverables.slice(1)) === JSON.stringify(initial.draft.deliverables.slice(1)) && JSON.stringify((await saved()).draft) === JSON.stringify(initial.draft))
  await page.evaluate(() => window.serviceProfileFixture.failWrites(true))
  const writesBeforeFail = await writes()
  await page.getByRole("button", { name: "Save engagement", exact: true }).click()
  await page.getByRole("alert").filter({ hasText: "Fixture disk write failed" }).waitFor()
  check("Failed save preserves exact adopted recovery and saved original", await recovery() === adoptedRecovery && JSON.stringify((await saved()).draft) === JSON.stringify(initial.draft) && await writes() === writesBeforeFail + 1)
  check("Failed save retains dirty state for retry", await page.getByText("Unsaved changes", { exact: true }).isVisible() && await page.getByRole("button", { name: "Save engagement", exact: true }).isEnabled())
  await page.reload({ waitUntil: "commit" }); await page.waitForFunction(() => Boolean(window.serviceProfileFixture))
  await page.getByRole("button", { name: "Deliverables", exact: true }).click()
  check("Reload after failed save keeps the exact boundary answer in recovery", await recovery() === adoptedRecovery && JSON.parse(await recovery()).draft.deliverables[0].text === boundary)
  const retryWrites = await writes()
  await page.getByRole("button", { name: "Save engagement", exact: true }).click()
  await page.waitForFunction(text => window.serviceProfileFixture.saved().draft.deliverables[0].text === text, boundary)
  await page.getByRole("status").filter({ hasText: "Engagement saved on this device" }).waitFor()
  const savedBoundary = await saved()
  check("Retry saves the complete boundary answer exactly once", await writes() === retryWrites + 1 && savedBoundary.draft.deliverables[0].text === boundary)
  check("Successful save clears recovery and advances the actual content revision", await recovery() === null && savedBoundary.draft.contentRevision === initial.draft.contentRevision + 1 && !await page.getByText("Unsaved changes", { exact: true }).count())
  const textDownload = await download(page.getByRole("button", { name: "Save & download Page copy and navigation", exact: true }))
  check("Markdown download preserves every UTF-8 byte including the sentinel and whitespace", Buffer.from(textDownload.bytes).equals(Buffer.from(boundary, "utf8")))
  await page.getByRole("button", { name: "Delivery", exact: true }).click()
  const pack = await download(page.getByRole("button", { name: "Export draft handoff ZIP", exact: true }))
  const archive = unzipSync(pack.bytes), manifest = JSON.parse(strFromU8(archive["manifest.json"]))
  check("Handoff ZIP retains the complete adopted answer with its existing heading", strFromU8(archive["deliverables/1.md"]) === "# " + initial.draft.deliverables[0].name + "\n\n" + boundary)
  check("Handoff ZIP does not infer client acceptance", manifest.acceptance === null)
  const finalRecord = JSON.stringify((await saved()).draft)
  await page.reload({ waitUntil: "commit" }); await page.waitForFunction(() => Boolean(window.serviceProfileFixture))
  await page.getByRole("button", { name: "Deliverables", exact: true }).click()
  check("Clean reload restores the exact saved boundary text", JSON.stringify((await saved()).draft) === finalRecord && (await saved()).draft.deliverables[0].text === boundary && await recovery() === null)
  check("No unexpected native calls", await page.evaluate(() => window.serviceProfileFixture.unexpected.length === 0))
  check("No browser runtime exceptions", errors.length === 0)
  check("No external provider or service requests", externalRequests.length === 0)
} catch (error) { failure = error; try { await page.screenshot({ path: path.join(out, "failure.png"), fullPage: true }) } catch {} }
finally {
  const fixtureCalls = await page.evaluate(() => window.serviceProfileFixture ? { calls: window.serviceProfileFixture.calls, unexpected: window.serviceProfileFixture.unexpected } : null).catch(() => null)
  await writeFile(path.join(out, "report.json"), JSON.stringify({ passed: !failure, checks, errors, externalRequests, screenshots, layouts, downloads, fixtureCalls, failure: failure ? { message: failure.message, stack: failure.stack } : null, scope: "Production answer adoption/recovery/save/download/ZIP in Chromium; native persistence and attachment IPC mocked. No Windows, microphone, provider or client-approval acceptance." }, null, 2))
  await browser.close()
}
if (failure) throw failure
console.log("Passed " + checks.length + " answer adoption checks; " + screenshots.length + " captures; " + downloads.length + " downloads.")
