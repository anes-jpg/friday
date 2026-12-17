import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import path from "node:path"
import assert from "node:assert/strict"

const require = createRequire(path.resolve(process.argv[2] || "C:/Users/anesx/node_modules", "produced-study-verifier.js"))
const { chromium } = require("playwright")
const { unzipSync, strFromU8 } = createRequire(path.resolve("package.json"))("fflate")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1475"
const out = path.resolve(process.argv[5] || "scratch/brand-produced-study-2026-12-10/browser-v1")
await mkdir(out, { recursive: true })
const studyDirectory = path.resolve("examples/brand-identity-studies/civic-assembly/import")
const manifestBytes = await readFile(path.join(studyDirectory, "identity-study.json")), manifest = JSON.parse(manifestBytes)
const originalFiles = [{ name: "identity-study.json", bytes: [...manifestBytes], mime: "application/json" }]
for (const variant of Object.values(manifest.variants)) for (const role of ["symbol", "wordmark", "horizontalLockup"]) {
  const name = variant[role]
  originalFiles.push({ name, bytes: [...await readFile(path.join(studyDirectory, name))], mime: "image/svg+xml" })
}
for (const file of originalFiles) file.sha256 = createHash("sha256").update(Buffer.from(file.bytes)).digest("hex")
const checks = [], screenshots = [], downloads = [], errors = [], externalRequests = [], developmentMessages = [], sourceHashes = []
for (const name of ["tests/fixtures/brand-client-rollout.tsx", "src/lib/brand-produced-study.ts", "src/components/project/BrandProducedStudyReview.tsx", "src/components/project/BrandStudio.tsx", "src/components/project/BrandIdentityStudyImport.tsx", "src/lib/brand-identity-study.ts", "scripts/verify-brand-produced-study.mjs"]) sourceHashes.push({ name, sha256: createHash("sha256").update(await readFile(name)).digest("hex") })
const check = (name, condition) => { assert.ok(condition, name); checks.push(name) }
const browser = await chromium.launch({ headless: true, executablePath })
const contexts = []
async function open() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true })
  contexts.push(context)
  const page = await context.newPage()
  page.setDefaultTimeout(25000)
  page.on("pageerror", error => errors.push(error.message))
  page.on("request", request => { if (/^https?:/u.test(request.url()) && new URL(request.url()).origin !== origin) externalRequests.push(new URL(request.url()).origin) })
  page.on("websocket", socket => socket.on("framereceived", event => { const payload = String(event.payload); if (/full-reload|"type":"error"/u.test(payload)) developmentMessages.push(payload) }))
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html", { waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await studio(page)
  await page.getByLabel("Identity name", { exact: true }).fill(manifest.name)
  await idle(page)
  return page
}
async function idle(page) {
  await page.locator(".brand-studio[aria-busy=false][data-preview-state=ready]").waitFor()
  await page.locator(".identity-generator[aria-busy=false]").waitFor()
  await page.waitForFunction(() => { const image = document.querySelector(".identity-generator-artwork .identity-canvas > img"); return image?.complete && image.naturalWidth > 0 })
}
async function studio(page) {
  if (!await page.locator(".brand-studio").count()) await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  await idle(page)
}
const draft = page => page.evaluate(() => JSON.parse(localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`)).draft)
const assetCount = page => page.evaluate(() => window.rolloutFixture.assetCount())
const nativeCalls = page => page.evaluate(() => window.rolloutFixture.calls.filter(call => /produced_brand_stud/u.test(call.command)))
const studyIdle = page => page.locator(".identity-study[aria-busy=false]").waitFor()
async function screenshot(page, name, selector = ".identity-study") {
  const file = path.join(out, name + ".png"); await page.locator(selector).screenshot({ path: file }); screenshots.push(file)
}
async function capture(page, options = {}) {
  return page.evaluate(async ({ files, status, count, baseUrl }) => {
    const [projects, brands, generation, produced, settings] = await Promise.all([import("/src/lib/projects.ts"), import("/src/lib/brand-kit.ts"), import("/src/lib/brand-generation.ts"), import("/src/lib/brand-produced-study.ts"), import("/src/lib/settings.ts")])
    const id = window.rolloutFixture.projectIds.project
    const profile = { id: "produced-fixture-provider", name: "Explicit fixture provider", baseUrl, model: "exact-local-or-remote/model", lightModel: "exact-small/model", apiMode: "chat", hasKey: false, fallback: false }
    settings.useSettings.setState(state => ({ loaded: true, saved: { ...state.saved, activeProfileId: profile.id, profiles: [profile] } }))
    const project = { ...projects.useProjects.getState().projects.find(value => value.id === id), rootPath: "C:/fixture/brand-producing", providerId: profile.id, threadId: "produced-fixture-thread" }
    projects.useProjects.setState(state => ({ activeId: id, projects: state.projects.map(value => value.id === id ? project : value) }))
    const brand = JSON.parse(localStorage.getItem(`friday-brand-recovery-v1:${id}`)).draft
    const prepared = generation.captureBrandGeneration(project, brand, brands.brandRecord(id))
    const provider = settings.useSettings.getState().saved.profiles.find(value => value.id === profile.id)
    if (!provider) throw new Error("Fixture provider did not persist")
    if (JSON.stringify({ id: provider.id, baseUrl: provider.baseUrl, model: provider.model, lightModel: provider.lightModel, apiMode: provider.apiMode, ...(provider.requestHeaders ? { requestHeaders: provider.requestHeaders } : {}), fallback: provider.fallback }) !== JSON.stringify({ id: profile.id, baseUrl: profile.baseUrl, model: profile.model, lightModel: profile.lightModel, apiMode: profile.apiMode, ...(profile.requestHeaders ? { requestHeaders: profile.requestHeaders } : {}), fallback: profile.fallback })) throw new Error("Fixture provider was normalized differently: " + JSON.stringify({ provider, profile }))
    let receipt
    try { receipt = produced.createBrandGenerationReceipt(prepared, { projectId: id, expectedProjectRoot: project.rootPath, projectProviderId: provider.id, projectThreadId: project.threadId, provider }) }
    catch (error) { throw new Error(`${error instanceof Error ? error.message : String(error)} :: ${JSON.stringify({ provider, projectProviderId: project.providerId, expectedProviderId: prepared.expectedProviderId })}`) }
    const owner = { requestId: crypto.randomUUID(), projectId: id, threadId: project.threadId, providerProfileId: profile.id, expectedProjectRoot: project.rootPath }
    produced.acceptBrandGenerationUpdate(receipt.id, { kind: "dispatched", owner })
    const runId = crypto.randomUUID()
    produced.acceptBrandGenerationUpdate(receipt.id, { kind: "run", owner, runId, status })
    const nativeOwner = { runId, requestId: owner.requestId, projectId: id, threadId: project.threadId, providerProfileId: profile.id, projectRoot: project.rootPath }
    const candidates = Array.from({ length: count }, (_, index) => ({ manifestActionId: `manifest-${index + 1}`, relativePath: `produced-${index + 1}/identity-study.json` }))
    const results = Object.fromEntries(candidates.map(candidate => [candidate.manifestActionId, { ...nativeOwner, canonicalProjectRoot: "\\\\?\\C:\\fixture\\brand-producing", manifestActionId: candidate.manifestActionId, manifestPath: "C:/fixture/brand-producing/" + candidate.relativePath, files }]))
    window.rolloutFixture.setProducedStudies(nativeOwner, candidates, results)
    return { receiptId: receipt.id, owner: nativeOwner, candidates }
  }, { files: originalFiles, status: options.status || "completed", count: options.count ?? 2, baseUrl: options.baseUrl || "http://127.0.0.1:11434/v1" })
}
async function inspect(page) {
  await page.getByRole("button", { name: "Check generated files", exact: true }).click()
  await page.getByLabel("Produced identity study", { exact: true }).waitFor()
}
async function review(page) {
  await page.getByRole("button", { name: "Review produced study", exact: true }).click()
  await page.getByRole("button", { name: "Adopt study for this draft", exact: true }).waitFor()
  await studyIdle(page)
}
async function invalidate(page, change) {
  if (change === "replaced") { await capture(page); return }
  await page.evaluate(async () => {
    const produced = await import("/src/lib/brand-produced-study.ts")
    const receipt = produced.readBrandGenerationReceipt(window.rolloutFixture.projectIds.project)
    produced.acceptBrandGenerationUpdate(receipt.id, { kind: "settled", owner: receipt.owner, runId: receipt.runId, status: "cancelled" })
  })
}
let failure, activePage
try {
  activePage = await open()
  const page = activePage, captured = await capture(page), before = await draft(page), initialAssets = await assetCount(page)
  check("Receipt contains the exact selected local endpoint and model names", await page.evaluate(async () => {
    const { readBrandGenerationReceipt } = await import("/src/lib/brand-produced-study.ts")
    const receipt = readBrandGenerationReceipt(window.rolloutFixture.projectIds.project)
    return receipt.provider.baseUrl === "http://127.0.0.1:11434/v1" && receipt.provider.model === "exact-local-or-remote/model" && !Object.hasOwn(receipt.provider, "hasKey")
  }))
  await page.getByRole("button", { name: "Client queue fixture", exact: true }).click()
  await page.getByRole("button", { name: "Brand kit fixture", exact: true }).click(); await studio(page)
  check("The generation receipt survives the editor unmount/remount", await page.getByText("Study from this generation", { exact: true }).isVisible() && await page.evaluate(async expected => (await import("/src/lib/brand-produced-study.ts")).readBrandGenerationReceipt(window.rolloutFixture.projectIds.project).id === expected, captured.receiptId))
  await inspect(page)
  check("Only native recorded candidates populate the selected-study control", await page.getByLabel("Produced identity study", { exact: true }).locator("option").allTextContents().then(values => JSON.stringify(values) === JSON.stringify(captured.candidates.map(candidate => candidate.relativePath))))
  await page.getByLabel("Produced identity study", { exact: true }).selectOption("manifest-2")
  const loaded = await page.evaluate(async candidate => {
    const produced = await import("/src/lib/brand-produced-study.ts")
    const receipt = produced.readBrandGenerationReceipt(window.rolloutFixture.projectIds.project)
    const files = await produced.loadProducedBrandStudy(receipt, candidate)
    return Promise.all(files.map(async file => ({ name: file.name, bytes: [...new Uint8Array(await file.arrayBuffer())] })))
  }, captured.candidates[1])
  for (const original of originalFiles) check(`Native review boundary preserves exact ${original.name} bytes/hash`, loaded.some(file => file.name === original.name && createHash("sha256").update(Buffer.from(file.bytes)).digest("hex") === original.sha256))
  await review(page)
  check("The selected second candidate reaches the resolver with its exact owner", (await nativeCalls(page)).filter(call => call.command === "resolve_produced_brand_study").every(call => call.input.manifestActionId === "manifest-2" && Object.entries(captured.owner).every(([key, value]) => call.input[key] === value)))
  check("Review renders all six role variants and writes no asset or draft", await page.locator(".identity-study-masters figure").count() === 6 && await assetCount(page) === initialAssets && JSON.stringify(await draft(page)) === JSON.stringify(before))
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1040 })
    check(`Produced-study review fits ${width}px`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    await screenshot(page, `review-${width}`)
  }
  await page.getByRole("button", { name: "Fixture theme", exact: true }).click()
  await screenshot(page, "review-light-390")
  await page.getByRole("button", { name: "Fixture theme", exact: true }).click()
  await page.setViewportSize({ width: 1440, height: 1040 })
  await page.getByRole("button", { name: "Adopt study for this draft", exact: true }).click(); await studyIdle(page); await idle(page)
  const adopted = await draft(page)
  check("Explicit adoption publishes one complete six-master study", adopted.board.identityStudy.name === manifest.name && await assetCount(page) === initialAssets + 6)
  await page.getByRole("button", { name: "Undo board edit", exact: true }).click(); await idle(page)
  check("One undo removes the complete adopted study", !(await draft(page)).board.identityStudy)
  await page.getByRole("button", { name: "Redo board edit", exact: true }).click(); await idle(page)
  check("One redo restores every adopted master without new writes", JSON.stringify((await draft(page)).board.identityStudy) === JSON.stringify(adopted.board.identityStudy) && await assetCount(page) === initialAssets + 6)
  const pendingDownload = page.waitForEvent("download")
  await page.getByRole("button", { name: "Export editable kit", exact: true }).click()
  const download = await pendingDownload, archivePath = path.join(out, "produced-review-identity-kit.zip")
  await download.saveAs(archivePath); downloads.push(archivePath)
  const archive = unzipSync(new Uint8Array(await readFile(archivePath)))
  for (const original of originalFiles.filter(file => file.mime === "image/svg+xml")) check(`ZIP preserves the exact original ${original.name}`, Object.values(archive).some(bytes => createHash("sha256").update(bytes).digest("hex") === original.sha256))
  const exportedManifest = JSON.parse(strFromU8(archive["manifest.json"])), reusable = JSON.parse(strFromU8(archive[exportedManifest.identityStudy.filename]))
  check("Reusable export manifest preserves the original metadata and complete role sets", reusable.name === manifest.name && reusable.rationale === manifest.rationale && JSON.stringify(reusable.provenance) === JSON.stringify(manifest.provenance) && Object.keys(reusable.variants).length === 2)
  await screenshot(page, "adopted-workspace", ".identity-generator")
  await page.reload({ waitUntil: "commit", timeout: 60000 }); await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 }); await studio(page)
  check("Reload retains the produced receipt, reviewed recovery and exact adopted study", await page.evaluate(async expected => {
    const produced = await import("/src/lib/brand-produced-study.ts"), draft = JSON.parse(localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`)).draft
    return produced.readBrandGenerationReceipt(window.rolloutFixture.projectIds.project).id === expected.id && JSON.stringify(draft.board.identityStudy) === JSON.stringify(expected.study)
  }, { id: captured.receiptId, study: adopted.board.identityStudy }))

  activePage = await open()
  const guarded = activePage
  for (const stage of ["resolve", "prepare", "ready", "adopt"]) for (const change of ["cancelled", "replaced"]) {
    await capture(guarded); await inspect(guarded)
    const baseline = await draft(guarded), count = await assetCount(guarded)
    if (stage === "resolve") await guarded.evaluate(() => window.rolloutFixture.holdProducedRead())
    if (stage === "prepare") await guarded.evaluate(() => window.rolloutFixture.holdStudyFileRead())
    if (stage === "resolve" || stage === "prepare") {
      await guarded.getByRole("button", { name: "Review produced study", exact: true }).click()
      await guarded.waitForFunction(stage => stage === "resolve" ? window.rolloutFixture.producedReadPending : window.rolloutFixture.studyFileReadPending, stage)
      await invalidate(guarded, change)
      await guarded.evaluate(stage => stage === "resolve" ? window.rolloutFixture.releaseProducedRead() : window.rolloutFixture.releaseStudyFileRead(), stage)
    } else {
      await review(guarded)
      if (stage === "adopt") {
        await guarded.evaluate(() => window.rolloutFixture.holdAssetWrite())
        await guarded.getByRole("button", { name: "Adopt study for this draft", exact: true }).click()
        await guarded.waitForFunction(() => window.rolloutFixture.writePending)
        await invalidate(guarded, change)
        await guarded.evaluate(() => window.rolloutFixture.releaseAssetWrite())
      } else {
        await invalidate(guarded, change)
        await guarded.getByRole("button", { name: "Adopt study for this draft", exact: true }).click()
      }
    }
    await studyIdle(guarded)
    await guarded.locator(".identity-study > .project-error").waitFor()
    check(`${change} during ${stage} keeps the previous draft and rolls back all unpublished assets`, JSON.stringify(await draft(guarded)) === JSON.stringify(baseline) && await assetCount(guarded) === count)
    check(`${change} during ${stage} cannot offer a completed adoption`, !(await draft(guarded)).board.identityStudy)
  }
  await capture(guarded, { count: 0 }); await guarded.getByRole("button", { name: "Check generated files", exact: true }).click()
  await guarded.getByText(/No recorded identity-study manifest was produced/u).waitFor()
  check("An empty native journal offers no review or automatic adoption", await guarded.getByRole("button", { name: "Review produced study", exact: true }).count() === 0 && !(await draft(guarded)).board.identityStudy)
  await capture(guarded); await guarded.evaluate(() => window.rolloutFixture.failProducedList("Fixture native journal says the producing run has not completed."))
  await guarded.getByRole("button", { name: "Check generated files", exact: true }).click()
  await guarded.getByText("Fixture native journal says the producing run has not completed.", { exact: true }).waitFor()
  check("A failed native journal check retains a visible error and no review candidate", await guarded.getByRole("button", { name: "Review produced study", exact: true }).count() === 0)
  await capture(guarded, { status: "failed" })
  check("Failed requests cannot inspect produced files", await guarded.getByRole("button", { name: "Check generated files", exact: true }).isDisabled())
  for (const kind of ["root", "project", "provider", "thread", "draft"]) {
    await capture(guarded, { baseUrl: "https://remote.example/v1" })
    const calls = (await nativeCalls(guarded)).length
    if (kind === "draft") await guarded.getByLabel("Campaign headline", { exact: true }).fill("Edited after the generation")
    else await guarded.evaluate(async kind => {
      const projects = await import("/src/lib/projects.ts"), settings = await import("/src/lib/settings.ts"), id = window.rolloutFixture.projectIds.project
      if (kind === "provider") settings.useSettings.setState(state => ({ saved: { ...state.saved, profiles: state.saved.profiles.map(profile => ({ ...profile, model: "changed-exact-model" })) } }))
      else if (kind === "project") projects.useProjects.setState({ activeId: window.rolloutFixture.projectIds.other })
      else projects.useProjects.setState(state => ({ projects: state.projects.map(project => project.id === id ? { ...project, ...(kind === "root" ? { rootPath: "C:/different-client" } : { threadId: "different-thread" }) } : project) }))
    }, kind)
    await guarded.getByRole("button", { name: "Check generated files", exact: true }).click()
    await guarded.locator(".identity-study-review .project-error").first().waitFor()
    check(`Changed ${kind} refuses before any native file inspection`, (await nativeCalls(guarded)).length === calls && !(await draft(guarded)).board.identityStudy)
  }
  check("No browser exceptions or provider/network requests occurred", errors.length === 0 && externalRequests.length === 0)
  check("No unexpected development reloads or errors occurred", developmentMessages.length === 0)
  for (const source of sourceHashes) check(`Selected source stayed unchanged: ${source.name}`, createHash("sha256").update(await readFile(source.name)).digest("hex") === source.sha256)
} catch (error) {
  failure = error.stack || String(error)
  try { if (activePage) await screenshot(activePage, "failure", "body") } catch {}
} finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ passed: !failure, evidence: "Real Chromium UI using explicitly mocked native list/resolve/storage; authored Civic Assembly files. No native or model-generation acceptance claim.", checks, screenshots, downloads, sourceHashes, originalHashes: originalFiles.map(({ name, sha256 }) => ({ name, sha256 })), errors, externalRequests, developmentMessages, failure }, null, 2))
  for (const context of contexts) await context.close()
  await browser.close()
}
if (failure) throw new Error(failure)
console.log(JSON.stringify({ passed: true, checks: checks.length, screenshots: screenshots.length, downloads: downloads.length, report: path.join(out, "report.json") }, null, 2))
