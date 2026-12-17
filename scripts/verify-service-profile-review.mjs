import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { strFromU8, unzipSync } from "fflate"

const modules = process.argv[2] || "C:/Users/anesx/node_modules"
const { chromium } = createRequire(path.resolve(modules, "service-profile-verifier-loader.js"))("playwright")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1478"
const out = path.resolve(process.argv[5] || "scratch/service-profile-review-2026-12-14/browser-v1")
await mkdir(out, { recursive: true })
const checks = [], errors = [], screenshots = [], layouts = [], downloads = [], externalRequests = []
const check = (name, value) => { assert.ok(value, name); checks.push(name) }
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true, reducedMotion: "reduce" })
const page = await context.newPage()
page.setDefaultTimeout(20000)
page.on("pageerror", error => errors.push(error.message))
page.on("request", request => { if (!request.url().startsWith(origin + "/") && !request.url().startsWith("data:") && !request.url().startsWith("blob:")) externalRequests.push(request.url()) })
const review = () => page.getByRole("region", { name: "Brand conformance review", exact: true })
const history = () => review().locator(".service-profile-review-history details")
const saveReview = () => review().getByRole("button", { name: "Save manual brand review", exact: true })
const saved = () => page.evaluate(() => window.serviceProfileFixture.saved())
const waitCount = count => page.waitForFunction(count => window.serviceProfileFixture.saved().reviews.length === count, count)
const selectText = async () => {
  await review().getByRole("combobox", { name: "Saved profile rule", exact: true }).selectOption("voice.writing")
  const id = await page.evaluate(() => window.serviceProfileFixture.saved().draft.deliverables[0].id)
  await review().getByRole("combobox", { name: "Deliverable to review", exact: true }).selectOption(`deliverable:${id}`)
}
const fillReview = async (outcome, observation, evidence) => {
  await review().getByRole("combobox", { name: "Review outcome", exact: true }).selectOption(outcome)
  await review().getByRole("textbox", { name: "Reviewer", exact: true }).fill("Samira · internal language review")
  await review().getByRole("textbox", { name: "What you observed", exact: true }).fill(observation)
  await review().getByRole("textbox", { name: "Review evidence or reference", exact: true }).fill(evidence)
}
const capture = async name => {
  const section = review()
  await section.scrollIntoViewIfNeeded()
  const file = path.join(out, name + ".png")
  await section.screenshot({ path: file }); screenshots.push(file)
  await section.locator("h5").scrollIntoViewIfNeeded()
  const contextFile = path.join(out, name + "-context.png")
  await page.screenshot({ path: contextFile }); screenshots.push(contextFile)
}
const checkLayout = async name => {
  const layout = await page.evaluate(() => {
    const section = document.querySelector(".service-profile-review"), panel = section.closest(".service-panel"), box = section.getBoundingClientRect()
    const geometries = [...section.querySelectorAll("input,select,textarea,button,details,.service-profile-rule")].map(element => {
      const bounds = element.getBoundingClientRect(), style = getComputedStyle(element)
      return { tag: element.tagName, className: element.className, left: bounds.left, right: bounds.right, width: bounds.width, radius: style.borderTopLeftRadius, borders: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth], boxShadow: style.boxShadow, outline: style.outlineWidth }
    })
    return { width: innerWidth, scrollWidth: document.documentElement.scrollWidth, left: box.left, right: box.right, panelRadius: getComputedStyle(panel).borderTopLeftRadius, geometries }
  })
  layouts.push({ name, ...layout })
  check(`${name}: document and review stay inside the viewport`, layout.scrollWidth <= layout.width + 1 && layout.left >= 0 && layout.right <= layout.width + 1)
  check(`${name}: controls and history stay inside their review surface`, layout.geometries.every(value => value.width === 0 || value.left >= layout.left - 1 && value.right <= layout.right + 1))
  const surfaces = layout.geometries.filter(value => value.className.includes("service-profile-rule") || value.className.includes("service-profile-review") || value.tag === "DETAILS")
  check(`${name}: rounded review surfaces use 12px rule plates and 16px history with one 1px border`, surfaces.length >= 4 && surfaces.every(value => value.radius === (value.className.includes("service-profile-rule") ? "12px" : "16px") && value.borders.every(width => width === "1px")))
  check(`${name}: content panel uses the compact 16px radius`, layout.panelRadius === "16px")
}
let failure
try {
  await page.goto(origin + "/tests/fixtures/service-profile-review.html", { waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.serviceProfileFixture), null, { timeout: 180000 })
  await review().waitFor()
  const initial = await saved()
  check("Real saved engagement and internally reviewed profile are seeded", initial.draft.contentRevision === 2 && initial.brand.reviewedRevision === initial.brand.revision && initial.reviews.length === 0)
  check("Fixture persists through the native workspace_save boundary", await page.evaluate(() => window.serviceProfileFixture.calls.filter(call => call.command === "workspace_save").length === 3))
  check("An unselected review cannot be saved", await saveReview().isDisabled())
  const labels = ["Saved profile rule", "Deliverable to review", "Review outcome", "Reviewer", "What you observed", "Review evidence or reference"]
  for (const label of labels) check(`Review control has its accessible label: ${label}`, await review().getByRole(label === "Saved profile rule" || label === "Deliverable to review" || label === "Review outcome" ? "combobox" : "textbox", { name: label, exact: true }).count() === 1)
  await selectText()
  const rule = review().getByRole("combobox", { name: "Saved profile rule", exact: true })
  await rule.focus(); await page.keyboard.press("Tab")
  check("Keyboard Tab reaches the deliverable selector", await review().getByRole("combobox", { name: "Deliverable to review", exact: true }).evaluate(element => document.activeElement === element))
  await review().getByText("Inspect selected deliverable text", { exact: true }).click()
  check("Selected work disclosure shows the exact bilingual saved text", await review().locator("details.service-profile-rule p").textContent() === await page.evaluate(() => window.serviceProfileFixture.initialText))
  check("The selected rule shows the exact saved wording", await review().locator("div.service-profile-rule p").textContent() === await page.evaluate(() => window.serviceProfileFixture.initialRule))
  await fillReview("needs-change", "French and Arabic structure need a final language comparison before handoff.", "")
  check("Conclusive review requires actual evidence", await saveReview().isDisabled())
  await review().getByRole("textbox", { name: "Review evidence or reference", exact: true }).fill("atlas-review-1440.png · copy block 1; language reviewer notes LANG-14")
  check("Conclusive review enables after reviewer, observation and evidence", await saveReview().isEnabled())
  await page.evaluate(() => window.serviceProfileFixture.failWrites(true))
  await saveReview().click()
  await page.getByRole("alert").filter({ hasText: "Fixture disk write failed" }).waitFor()
  check("Failed persistence leaves saved history unchanged", (await saved()).reviews.length === 0)
  check("Failed persistence retains the observation and evidence form text", await review().getByRole("textbox", { name: "What you observed", exact: true }).inputValue() === "French and Arabic structure need a final language comparison before handoff." && await review().getByRole("textbox", { name: "Review evidence or reference", exact: true }).inputValue() === "atlas-review-1440.png · copy block 1; language reviewer notes LANG-14")
  await page.evaluate(() => window.serviceProfileFixture.failWrites(false))
  await saveReview().focus(); await page.keyboard.press("Enter"); await waitCount(1)
  await page.getByRole("status").filter({ hasText: "Manual brand review saved" }).waitFor()
  check("Keyboard retry persists exactly one needs-change observation", (await saved()).reviews[0].outcome === "needs-change" && (await saved()).reviews[0].current)
  check("Successful save clears only submitted observation and evidence", await review().getByRole("textbox", { name: "What you observed", exact: true }).inputValue() === "" && await review().getByRole("textbox", { name: "Review evidence or reference", exact: true }).inputValue() === "")
  check("Review recording leaves the material content revision unchanged", (await saved()).draft.contentRevision === initial.draft.contentRevision)
  await fillReview("not-reviewed", "", ""); await saveReview().click(); await waitCount(2)
  check("Not reviewed stays an explicit outcome without inventing a pass", (await saved()).reviews[1].outcome === "not-reviewed" && await history().filter({ hasText: "Not reviewed" }).count() === 1 && !await history().filter({ hasText: "Meets recorded rule" }).count())
  const fileId = (await saved()).draft.files[0].id
  await review().getByRole("combobox", { name: "Deliverable to review", exact: true }).selectOption(`file:${fileId}`)
  await fillReview("meets-rule", "The supplied editable attachment uses the agreed concise source note.", "atlas-source.txt · manual attachment reading")
  await saveReview().click(); await waitCount(3)
  check("Attachment review names the actual saved target", (await saved()).reviews[2].target.kind === "file" && (await saved()).reviews[2].target.name === "atlas-source.txt")
  await selectText()
  for (const theme of ["dark", "light"]) {
    await page.evaluate(theme => window.serviceProfileFixture.theme(theme), theme)
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1040 }); await checkLayout(`${theme}-${width}`); await capture(`review-${theme}-${width}`)
    }
  }
  const beforeReload = JSON.stringify((await saved()).draft)
  await page.reload({ waitUntil: "commit" }); await page.waitForFunction(() => Boolean(window.serviceProfileFixture)); await review().waitFor()
  check("Clean reload restores exact persisted draft and review history", JSON.stringify((await saved()).draft) === beforeReload && await history().count() === 3)
  await selectText()
  const retainedObservation = "Compare the current wording again before saving this conclusion.", retainedEvidence = "draft-language-notes.md · unsubmitted comparison"
  await fillReview("needs-change", retainedObservation, retainedEvidence)
  await page.evaluate(() => window.serviceProfileFixture.saveProfileWriting("Use one factual sentence per paragraph. Keep the Arabic and French claims equivalent.", true))
  await page.waitForFunction(() => window.serviceProfileFixture.saved().reviews.every(value => !value.current))
  const afterProfile = await saved()
  check("Live profile edit blocks a conclusion drafted against the earlier rule", await saveReview().isDisabled() && await review().getByText("The saved brand or deliverable changed. Inspect the current rule and work before continuing; your notes are retained.", { exact: true }).isVisible())
  check("Live profile edit retains the reviewer notes and evidence", await review().getByRole("textbox", { name: "What you observed", exact: true }).inputValue() === retainedObservation && await review().getByRole("textbox", { name: "Review evidence or reference", exact: true }).inputValue() === retainedEvidence)
  await review().getByRole("button", { name: "Use current rule and deliverable", exact: true }).click()
  check("Explicit current-work refresh resets the conclusion without discarding notes", await review().getByRole("combobox", { name: "Review outcome", exact: true }).inputValue() === "not-reviewed" && await review().getByRole("textbox", { name: "What you observed", exact: true }).inputValue() === retainedObservation && await review().getByRole("textbox", { name: "Review evidence or reference", exact: true }).inputValue() === retainedEvidence && await saveReview().isEnabled())
  check("Profile-only edit leaves deliverable text and content revision unchanged", JSON.stringify(afterProfile.draft.deliverables) === JSON.stringify(initial.draft.deliverables) && afterProfile.draft.contentRevision === initial.draft.contentRevision)
  check("Profile-only edit marks reviews out of date with explicit rule and brand reasons", afterProfile.reviews.every(value => value.staleReasons.includes("The saved profile rule changed.") && value.staleReasons.includes("The saved brand revision changed.")))
  check("Historical review retains the exact captured rule", afterProfile.reviews.every(value => value.requirement.value === initial.brand.designProfile.voice.writing))
  await history().last().locator("summary").click()
  check("Stale history exposes the captured rule rather than replacing it", await history().last().locator("p.service-profile-rule").textContent() === initial.brand.designProfile.voice.writing && await history().last().textContent().then(text => text.includes("Out of date")))
  await capture("review-profile-stale-390")
  await selectText(); await fillReview("needs-change", "The current text still groups several claims together.", "copy-review-r2.md · paragraph 1"); await saveReview().click(); await waitCount(4)
  check("New review captures the current profile rule", (await saved()).reviews[3].current && (await saved()).reviews[3].requirement.value === afterProfile.brand.designProfile.voice.writing)
  await page.getByRole("button", { name: "Deliverables", exact: true }).click()
  await page.getByRole("textbox", { name: "Page copy and navigation", exact: true }).fill("Changed saved work. The reviewer must compare this new text before recording another result.")
  await page.getByRole("button", { name: "Save engagement", exact: true }).click()
  await page.waitForFunction(() => window.serviceProfileFixture.saved().draft.contentRevision === 3)
  await page.getByRole("button", { name: "Delivery", exact: true }).click(); await review().waitFor()
  check("Changed deliverable makes earlier reviews out of date", (await saved()).reviews.every(value => !value.current && value.staleReasons.includes("The deliverable content revision changed.")))
  await selectText(); await review().getByRole("combobox", { name: "Deliverable to review", exact: true }).selectOption(`file:${fileId}`)
  await fillReview("meets-rule", "Reviewed attachment against the current writing rule.", "atlas-source.txt · reading at content r3"); await saveReview().click(); await waitCount(5)
  check("Fresh attachment observation is current before removal", (await saved()).reviews[4].current)
  await page.getByRole("button", { name: "Remove attachment", exact: true }).click()
  check("Unsaved changed work blocks new conclusive review", await saveReview().isDisabled())
  await page.getByRole("button", { name: "Save engagement", exact: true }).click()
  await page.waitForFunction(() => window.serviceProfileFixture.saved().draft.files.length === 0)
  check("Removed attachment leaves its historical review stale with an explicit missing target", !(await saved()).reviews[4].current && (await saved()).reviews[4].staleReasons.includes("The reviewed deliverable or attachment target changed or is missing."))
  await selectText(); await fillReview("not-reviewed", "", ""); await saveReview().click(); await waitCount(6)
  check("Current not-reviewed observation stays separate from historical conclusive results", (await saved()).reviews.filter(value => value.current).length === 1 && (await saved()).reviews.at(-1).outcome === "not-reviewed")
  const downloadPending = page.waitForEvent("download")
  await page.getByRole("button", { name: "Export draft handoff ZIP", exact: true }).click()
  const download = await downloadPending, filename = path.join(out, download.suggestedFilename())
  await download.saveAs(filename); downloads.push(filename)
  const archive = unzipSync(new Uint8Array(await readFile(filename))), manifest = JSON.parse(strFromU8(archive["manifest.json"])), exported = JSON.parse(strFromU8(archive["profile-reviews.json"]))
  check("Handoff archive carries every historical manual observation", exported.length === 6 && exported[0].requirement.value === initial.brand.designProfile.voice.writing && exported.every(value => value.projectId === initial.item.projectId))
  check("Handoff counts exclude stale passes and do not turn not-reviewed into a pass", manifest.profileReviews.counts.total === 6 && manifest.profileReviews.counts.current === 1 && manifest.profileReviews.counts.stale === 5 && manifest.profileReviews.counts.meetsRule === 0 && manifest.profileReviews.counts.needsChange === 0 && manifest.profileReviews.counts.notReviewed === 1)
  check("Archive explicitly states manual evidence limits and client-approval separation", strFromU8(archive["README.md"]).includes("Not reviewed is not a passing result") && manifest.acceptance === null)
  const finalBeforeReload = JSON.stringify((await saved()).draft)
  await page.reload({ waitUntil: "commit" }); await page.waitForFunction(() => Boolean(window.serviceProfileFixture)); await review().waitFor()
  check("Reload retains exact review history after text and attachment changes", JSON.stringify((await saved()).draft) === finalBeforeReload && await history().count() === 6)
  await page.evaluate(() => window.serviceProfileFixture.saveProfileWriting("Draft writing rule awaiting internal review.", false))
  await selectText(); await fillReview("meets-rule", "A conclusive result must wait for internal brand review.", "pending-review.md")
  check("Unreviewed brand revision disables conclusive recording", await saveReview().isDisabled() && await review().getByText("Complete internal review of the current BrandKit revision before recording a conclusive result.", { exact: true }).isVisible())
  check("No client acceptance was inferred from profile review outcomes", (await saved()).draft.acceptance === undefined && await page.getByText("No client acceptance recorded for this revision.", { exact: true }).isVisible())
  check("Fixture observed no unexpected native calls", await page.evaluate(() => window.serviceProfileFixture.unexpected.length === 0))
  check("No browser runtime exceptions", errors.length === 0)
  check("No external service or provider requests", externalRequests.length === 0)
} catch (error) { failure = error; try { await page.screenshot({ path: path.join(out, "failure.png"), fullPage: true }) } catch {} }
finally {
  const fixtureCalls = await page.evaluate(() => window.serviceProfileFixture ? { calls: window.serviceProfileFixture.calls, unexpected: window.serviceProfileFixture.unexpected } : null).catch(() => null)
  await writeFile(path.join(out, "report.json"), JSON.stringify({ passed: !failure, checks, errors, externalRequests, screenshots, layouts, downloads, fixtureCalls, failure: failure ? { message: failure.message, stack: failure.stack } : null, scope: "Production ServiceWorkspace and profile review behavior in Chromium; native persistence/attachment IPC mocked. No Windows, microphone, provider or client-approval acceptance." }, null, 2))
  await browser.close()
}
if (failure) throw failure
console.log(`Passed ${checks.length} service profile review checks; ${screenshots.length} captures; ${downloads.length} handoff ZIP.`)
