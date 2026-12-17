import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const { chromium } = createRequire(path.resolve(process.argv[2] || 'C:/Users/anesx/node_modules', 'authored-studies-loader.js'))('playwright')
const { unzipSync, strFromU8 } = createRequire(path.resolve('package.json'))('fflate')
const executablePath = process.argv[3] || 'C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe'
const origin = process.argv[4] || 'http://127.0.0.1:1475'
const out = path.resolve(process.argv[5] || 'scratch/brand-authored-studies-2026-12-10/roundtrip-v1')
await mkdir(out, { recursive: false })
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const baseline = JSON.parse(await readFile('scratch/brand-directional-layouts-2026-12-10/brief-matrix-v4/report.json', 'utf8'))
const specs = [{ id: 'arc-ledger', baseline: 'fintech' }, { id: 'field-notes', baseline: 'creator' }, { id: 'civic-assembly', baseline: 'civic' }]
const sources = ['scripts/verify-brand-authored-studies.mjs', 'tests/fixtures/brand-client-rollout.tsx', 'tests/fixtures/brand-client-rollout.html', 'scratch/brand-directional-layouts-2026-12-10/brief-matrix-v4/report.json', 'src/styles/brand-studio.css', 'src/styles/brand-identity-generator.css']
for (const dir of ['src/lib', 'src/components/project']) for (const file of await readdir(dir)) if (/^brand.*\.ts$/i.test(file) || /^Brand.*\.tsx$/.test(file)) sources.push(`${dir}/${file}`)
async function filesBelow(dir) { const output = []; for (const entry of await readdir(dir, { withFileTypes: true })) { const file = `${dir}/${entry.name}`; if (entry.isDirectory()) output.push(...await filesBelow(file)); else output.push(file) } return output }
for (const spec of specs) sources.push(...await filesBelow(`examples/brand-identity-studies/${spec.id}`))
const freeze = async () => Object.fromEntries(await Promise.all(sources.map(async file => [file, hash(await readFile(file))])))
const before = await freeze(), results = []
await writeFile(path.join(out, 'source-before.json'), JSON.stringify(before, null, 2))
const browser = await chromium.launch({ headless: true, executablePath })
let failure
try {
  for (const spec of specs) {
    const dir = path.join(out, spec.id), source = path.resolve(`examples/brand-identity-studies/${spec.id}`)
    await mkdir(dir)
    const matrix = baseline.records.find(record => record.id === spec.baseline)
    assert.ok(matrix, `Baseline ${spec.baseline} exists`)
    const recipe = matrix.recipe, manifest = JSON.parse(await readFile(path.join(source, 'import/identity-study.json'), 'utf8'))
    const importNames = ['identity-study.json', ...['primary', 'reverse'].flatMap(variant => ['symbol', 'wordmark', 'horizontalLockup'].map(role => manifest.variants[variant][role]))]
    const originals = await Promise.all(importNames.map(async name => ({ name, mimeType: name.endsWith('.json') ? 'application/json' : 'image/svg+xml', buffer: await readFile(path.join(source, 'import', name)) })))
    const expected = originals.filter(input => input.mimeType === 'image/svg+xml')
    const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true })
    const page = await context.newPage(), checks = [], errors = [], externalRequests = [], developmentMessages = [], downloads = [], screens = [], sceneProbes = [], guidelineChecks = []
    page.setDefaultTimeout(30000)
    page.on('pageerror', error => errors.push(error.message))
    page.on('request', request => { if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== new URL(origin).origin) externalRequests.push(request.url()) })
    page.on('websocket', socket => socket.on('framereceived', event => { if (/full-reload|"type":"error"/.test(String(event.payload))) developmentMessages.push(String(event.payload)) }))
    const check = (label, value) => { assert.ok(value, `${spec.id}: ${label}`); checks.push(label) }
    const idle = async () => {
      await page.locator('.brand-studio[aria-busy=false][data-preview-state=ready]').waitFor()
      await page.locator('.identity-generator[aria-busy=false]').waitFor()
      await page.waitForFunction(() => { const image = document.querySelector('.identity-generator-artwork .identity-canvas > img'); return image?.complete && image.naturalWidth > 0 })
    }
    const studio = async () => { if (!await page.locator('.brand-studio').count()) { const tab = page.getByRole('tab', { name: 'Studio', exact: true }); if (await tab.count()) await tab.click(); else await page.getByRole('button', { name: 'Brand Studio', exact: true }).click() } await idle() }
    const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem(`friday-brand-recovery-v1:${window.rolloutFixture.projectIds.project}`)).draft)
    const currentSvg = () => page.locator('.identity-generator-artwork .identity-canvas > img').evaluate(image => decodeURIComponent(image.src.split(',')[1]))
    const assets = () => page.evaluate(() => window.rolloutFixture.assetCount())
    const screen = async (name, selector = '.identity-study') => { const file = path.join(dir, `${name}.png`); await page.locator(selector).screenshot({ path: file }); screens.push(file) }
    const review = async files => { const pending = page.waitForEvent('filechooser'); await page.getByRole('button', { name: /^(Review study files|Review replacement study)$/ }).click(); await (await pending).setFiles(files); await page.getByRole('button', { name: 'Adopt study for this draft', exact: true }).waitFor(); await page.locator('.identity-study[aria-busy=false]').waitFor(); await page.waitForFunction(() => [...document.querySelectorAll('.identity-study-masters img')].every(image => image.complete && image.naturalWidth > 0)) }
    const download = async (label, filename) => { const pending = page.waitForEvent('download'); await page.getByRole('button', { name: label, exact: true }).click(); const item = await pending, file = path.join(dir, filename); await item.saveAs(file); downloads.push(file); await idle(); return file }
    let studyFailure
    try {
      await page.goto(`${origin}/tests/fixtures/brand-client-rollout.html?binaryAssets=1`, { waitUntil: 'commit', timeout: 60000 })
      await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
      await page.getByLabel('Brand / business name', { exact: true }).fill(recipe.name); await studio()
      const suppliedOriginal = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 100"><title>Prior ${recipe.name} supplied asset</title><path fill="${recipe.ink}" d="M0 0h80v100H0zM100 0h80v100h-80z"/></svg>`
      await page.getByLabel('Import logo', { exact: true }).setInputFiles({ name: 'preserved-original.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(suppliedOriginal) }); await idle()
      // Fixed baseline typography is fixture setup: exact licensed bytes enter the existing
      // importer. Study review/adoption, history, save and downloads below use actual UI.
      const fonts = await Promise.all(matrix.fonts.map(async font => {
        const local = spec.id === 'civic-assembly' ? font.role === 'primary' ? 'fonts/manrope.ttf' : 'fonts/work-sans.ttf' : spec.id === 'field-notes' ? `fonts/${font.originalName}` : font.file
        const licenseFile = spec.id === 'civic-assembly' ? font.role === 'primary' ? 'licenses/manrope-OFL.txt' : 'licenses/work-sans-OFL.txt' : spec.id === 'field-notes' ? `fonts/${font.role === 'primary' ? 'syne' : 'worksans'}-OFL.txt` : font.license.file
        const bytes = await readFile(path.join(source, local)), licenseText = await readFile(path.join(source, licenseFile), 'utf8')
        check(`${font.role} source font and license match unchanged baseline hashes`, hash(bytes) === font.sha256 && hash(Buffer.from(licenseText)) === font.license.sha256)
        return { role: font.role, bytes: [...bytes], name: font.originalName, license: { ...font.license, file: undefined, text: licenseText } }
      }))
      await page.evaluate(async ({ recipe, fonts }) => {
        const { importBrandAsset } = await import('/src/lib/brand-board-assets.ts')
        const { writeBrandRecovery } = await import('/src/lib/brand-recovery.ts')
        const projectId = window.rolloutFixture.projectIds.project, key = `friday-brand-recovery-v1:${projectId}`, raw = localStorage.getItem(key), value = JSON.parse(raw), draft = value.draft, board = { ...draft.board }
        for (const font of fonts) {
          const role = font.role === 'primary' ? 'customFont' : 'supportingFont', { file: _file, ...license } = font.license
          board[role] = { ...await importBrandAsset(board, role, new File([new Uint8Array(font.bytes)], font.name, { type: 'font/ttf' }), new AbortController().signal), license }; board.assetImports++
        }
        board.font = 'custom'
        writeBrandRecovery(projectId, { ...draft, name: recipe.name, identityRecipe: recipe, board }, undefined, raw)
      }, { recipe, fonts })
      await page.reload({ waitUntil: 'commit' }); await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 }); await studio()
      const initial = await draft(), assetCount = await assets()
      check('Fixture opens unchanged recipe, palette and both licensed fonts', isDeepStrictEqual(initial.identityRecipe, recipe) && initial.board.customFont.sha256 === matrix.fonts.find(font => font.role === 'primary').sha256 && initial.board.supportingFont.sha256 === matrix.fonts.find(font => font.role === 'supporting').sha256)
      await review(originals)
      check('Seven-file review shows six independent role masters without writes', await page.locator('.identity-study-masters figure').count() === 6 && await assets() === assetCount && isDeepStrictEqual(await draft(), initial))
      await screen('review-desktop')
      await page.setViewportSize({ width: 390, height: 1000 }); await screen('review-narrow')
      check('Review remains inside 390px viewport', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      await page.setViewportSize({ width: 1440, height: 1040 })
      await page.getByRole('button', { name: 'Adopt study for this draft', exact: true }).click(); await idle()
      const adopted = await draft()
      check('Explicit adoption retains prior original and writes exactly six masters', adopted.board.identityStudy.name === recipe.name && adopted.board.logo.id === initial.board.logo.id && await assets() === assetCount + 6)
      await page.getByRole('button', { name: 'Undo board edit', exact: true }).click(); await idle()
      check('Undo restores supplied original while preserving redo assets', !(await draft()).board.identityStudy && (await currentSvg()).includes('data-identity-asset="original"') && await assets() === assetCount + 6)
      await page.getByRole('button', { name: 'Redo board edit', exact: true }).click(); await idle()
      check('Redo restores every adopted master role', isDeepStrictEqual((await draft()).board.identityStudy, adopted.board.identityStudy))
      const expectedSceneSources = await page.evaluate(async ({ manifest, originals }) => {
        const { sanitizeBrandSvg } = await import('/src/lib/brand-board-assets.ts')
        return Object.fromEntries(['primary', 'reverse'].flatMap(variant => ['symbol', 'wordmark', 'horizontalLockup'].map(role => [`${variant}:${role}`, sanitizeBrandSvg(originals.find(input => input.name === manifest.variants[variant][role]).text)])))
      }, { manifest, originals: expected.map(input => ({ name: input.name, text: input.buffer.toString('utf8') })) })
      const expectedSceneHashes = Object.fromEntries(Object.entries(expectedSceneSources).map(([role, svg]) => [role, hash(Buffer.from(svg))]))
      const applicationFolder = spec.id === 'field-notes' ? 'sources' : 'applications'
      const applicationFiles = (await readdir(path.join(source, applicationFolder))).filter(file => file.endsWith('.svg') && (spec.id !== 'field-notes' || /^0[1-5]-/.test(file)))
      const applications = []
      for (const file of applicationFiles) {
        const art = await context.newPage(), rasterFile = path.join(dir, `application-${path.basename(file, '.svg')}.png`)
        try { await art.goto(pathToFileURL(path.join(source, applicationFolder, file)).href); await art.evaluate(() => document.fonts.ready); await art.locator('svg').screenshot({ path: rasterFile }) } finally { await art.close() }
        const bytes = await readFile(rasterFile), name = path.basename(rasterFile)
        applications.push({ source: `${applicationFolder}/${file}`, rasterFile, bytes: bytes.length, sha256: hash(bytes) })
        await page.getByLabel('Import application image', { exact: true }).setInputFiles(rasterFile)
        await page.getByRole('status').filter({ hasText: `${name} imported and checked` }).waitFor(); await idle()
      }
      check('Every authored application imports as a real PNG with editable source retained separately', applicationFiles.length >= 4 && (await draft()).board.applications.length === applicationFiles.length && await assets() === assetCount + 6 + applicationFiles.length)
      const buttons = page.locator('.identity-scene-list button')
      for (const [index, id] of [[0, 'board'], [2, 'digital'], [3, 'campaign'], [6, 'application-gallery']]) {
        await buttons.nth(index).click(); await idle()
        const svg = await currentSvg(); await writeFile(path.join(dir, `${id}.svg`), svg)
        const art = await context.newPage()
        try {
          await art.setContent(svg); await art.evaluate(() => document.fonts.ready)
          const probe = await art.evaluate(async () => ({ parserError: Boolean(document.querySelector('parsererror')), fonts: [...document.fonts].map(font => ({ family: font.family, status: font.status })), roles: await Promise.all([...document.querySelectorAll('use[data-identity-study]')].map(async use => {
            const image = document.querySelector(use.getAttribute('href'))?.querySelector('image'), href = image?.getAttribute('href'), parsed = href ? new DOMParser().parseFromString(decodeURIComponent(href.split(',')[1]), 'image/svg+xml') : null
            const source = href ? decodeURIComponent(href.split(',')[1]) : ''
            return { variant: use.getAttribute('data-identity-variant'), role: use.getAttribute('data-identity-role'), title: parsed?.querySelector('title')?.textContent, source, isolated: image?.getAttribute('preserveAspectRatio') === 'xMidYMid meet' }
          })) }))
          probe.roles = probe.roles.map(({ source, ...role }) => ({ ...role, sourceSha256: hash(Buffer.from(source)) }))
          sceneProbes.push({ id, ...probe })
          check(`${id} scene keeps adopted master roles isolated and fonts loaded`, !probe.parserError && (id === 'application-gallery' || ['symbol', 'wordmark'].every(role => probe.roles.some(item => item.role === role))) && probe.roles.every(role => role.isolated && role.sourceSha256 === expectedSceneHashes[`${role.variant}:${role.role}`]) && !svg.includes('data-identity-mark="') && probe.fonts.every(font => font.status === 'loaded'))
          const file = path.join(dir, `${id}.png`); await art.locator('svg').screenshot({ path: file }); screens.push(file)
        } finally { await art.close() }
      }
      await buttons.nth(0).click(); await idle()
      const svg = await currentSvg(), svgFile = await download('Page SVG', 'download-board.svg'), pngFile = await download('Page PNG', 'download-board.png')
      check('Actual SVG download equals visible authored board', await readFile(svgFile, 'utf8') === svg)
      check('Actual PNG download has complete PNG signature', (await readFile(pngFile)).subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
      const zipFile = await download('Export editable kit', 'identity-kit.zip'), files = unzipSync(new Uint8Array(await readFile(zipFile))), exportManifest = JSON.parse(strFromU8(files['manifest.json']))
      check('Kit preserves prior supplied logo bytes', Buffer.from(files['originals/original-logo.svg']).equals(Buffer.from(suppliedOriginal)))
      const masterHashes = exportManifest.identityStudy.originals.map(master => ({ ...master, exportedSha256: hash(files[master.filename]), inputSha256: hash(expected.find(input => input.name === master.originalName).buffer) }))
      check('All six exported masters equal exact input bytes and recorded hashes', masterHashes.length === 6 && masterHashes.every(master => master.exportedSha256 === master.inputSha256 && master.sha256 === master.inputSha256))
      check('Both selected licensed fonts survive portable archive unchanged', matrix.fonts.every(font => hash(files[`fonts/${font.role}.ttf`]) === font.sha256 && hash(files[`licenses/${font.role}-OFL.txt`]) === font.license.sha256))
      check('Every placed application retains byte-exact PNG original in archive', exportManifest.applications.length === applications.length && applications.every(application => exportManifest.applications.some(item => hash(files[item.filename]) === application.sha256)))
      const preflight = JSON.parse(strFromU8(files['preflight.json']))
      check('Deterministic preflight has no failed checks and leaves master metrics unmeasured', preflight.counts.fail === 0 && ['signature-clear-space', 'signature-minimum-size', 'contrast-supplied-images'].every(id => preflight.checks.find(check => check.id === id)?.status === 'unmeasured') && JSON.parse(strFromU8(files['tokens.json'])).clearSpace.startsWith('Unmeasured;'))
      const reimport = Object.entries(files).filter(([name]) => name.startsWith('identity-study/')).map(([name, bytes]) => ({ name: path.basename(name), mimeType: name.endsWith('.json') ? 'application/json' : 'image/svg+xml', buffer: Buffer.from(bytes) }))
      await review(reimport)
      check('Exported seven-file bundle passes the same real review UI', reimport.length === 7 && await page.locator('.identity-study-masters figure').count() === 6 && await assets() === assetCount + 6 + applications.length)
      await page.getByRole('button', { name: 'Keep current identity', exact: true }).click()
      await page.getByRole('button', { name: 'Apply to brand draft', exact: true }).click(); await idle()
      const applied = await draft()
      await page.getByRole('button', { name: 'Confirm facts & save', exact: true }).click(); await page.getByRole('status').filter({ hasText: 'Brand facts reviewed and saved' }).waitFor()
      check('Canonical save retains exact adopted identity and selected recipe', await page.evaluate(expected => { const saved = window.rolloutFixture.readBrand(); return JSON.stringify(saved.board.identityStudy) === JSON.stringify(expected.board.identityStudy) && JSON.stringify(saved.identityRecipe) === JSON.stringify(expected.identityRecipe) }, applied))
      await page.reload({ waitUntil: 'commit' }); await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 }); await studio()
      const reopened = await page.evaluate(() => window.rolloutFixture.readBrand())
      check('Reload opens saved masters and preserved original without fallback', isDeepStrictEqual(reopened.board.identityStudy, applied.board.identityStudy) && isDeepStrictEqual(reopened.identityRecipe, applied.identityRecipe) && isDeepStrictEqual(reopened.board.logo, initial.board.logo) && isDeepStrictEqual(reopened.board.applications, applied.board.applications) && (await currentSvg()).includes('data-identity-study="') && await assets() === assetCount + 6 + applications.length)
      await screen('adopted-desktop', '.identity-generator')
      await page.setViewportSize({ width: 390, height: 1000 }); await idle(); await screen('adopted-narrow', '.identity-generator')
      check('Saved adopted workspace remains inside 390px viewport', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      const demo = path.join(dir, 'demo'); await mkdir(demo)
      for (const [name, bytes] of Object.entries(files)) { const file = path.resolve(demo, name); assert.ok(file.startsWith(demo + path.sep), 'Archive path remains in owned demo'); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, bytes) }
      const guide = await context.newPage()
      guide.on('pageerror', error => errors.push(`offline guide: ${error.message}`))
      guide.on('request', request => { if (/^https?:/.test(request.url())) externalRequests.push(request.url()) })
      try {
        await guide.setViewportSize({ width: 1440, height: 1000 }); await guide.goto(pathToFileURL(path.join(demo, 'guidelines.html')).href); await guide.evaluate(() => document.fonts.ready)
        await guide.waitForFunction(() => [...document.images].every(image => image.complete && image.naturalWidth > 0))
        for (const width of [1440, 390]) { await guide.setViewportSize({ width, height: 1000 }); const probe = await guide.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, chapters: document.querySelectorAll('.page').length, images: document.images.length })); guidelineChecks.push(probe); check(`Offline guidelines and every image fit ${width}px viewport`, probe.scrollWidth <= width + 1 && probe.images === exportManifest.scenes.length + exportManifest.photographicApplications.length) }
        await guide.screenshot({ path: path.join(dir, 'guidelines-narrow.png') }); screens.push(path.join(dir, 'guidelines-narrow.png'))
      } finally { await guide.close() }
      check('No page exceptions, external requests or unexpected development reloads', !errors.length && !externalRequests.length && !developmentMessages.length)
      results.push({ id: spec.id, name: recipe.name, result: 'passed', checks, masterHashes, applications, preflight: preflight.counts, downloads, screens, sceneProbes, guidelineChecks, errors, externalRequests, developmentMessages })
    } catch (error) {
      studyFailure = error.stack || String(error)
      await page.screenshot({ path: path.join(dir, 'failure.png'), fullPage: true }).catch(() => {})
      await writeFile(path.join(dir, 'failure.html'), await page.content()).catch(() => {})
      results.push({ id: spec.id, result: 'failed', failure: studyFailure, checks, errors, externalRequests, developmentMessages, downloads, screens, sceneProbes })
    } finally { await writeFile(path.join(dir, 'report.json'), JSON.stringify(results.at(-1), null, 2)); await context.close() }
    console.log(JSON.stringify({ id: spec.id, result: studyFailure ? 'failed' : 'passed', checks: checks.length }))
    if (studyFailure) throw new Error(studyFailure)
  }
} catch (error) { failure = error.stack || String(error) }
finally {
  await browser.close()
  const after = await freeze(), drift = sources.filter(file => before[file] !== after[file])
  await writeFile(path.join(out, 'source-after.json'), JSON.stringify(after, null, 2))
  if (drift.length) failure = `${failure || ''}\nSource drift during run: ${drift.join(', ')}`
  const report = { result: failure ? 'failed' : 'passed', studies: results.length, checks: results.reduce((sum, result) => sum + result.checks.length, 0), results, sourceInputs: sources.length, drift, failure, limits: ['Three isolated Chromium fixture contexts; native IPC/storage mocked.', 'Baseline recipes and exact licensed font originals are fixture setup through the existing asset importer. Study review, explicit adoption, undo/redo, save/reload, file downloads and reimport use the real UI.', 'Manual authored fictional identities; no autonomous generation, client creative approval, print fabrication, external provider, installed Windows or public release certification.'] }
  await writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ result: report.result, studies: report.studies, checks: report.checks, report: path.join(out, 'report.json'), failure }, null, 2))
}
if (failure) process.exitCode = 1
