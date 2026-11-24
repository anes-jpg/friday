// Actual FRIDAY UI in an isolated temporary browser context with authored demo data.
// No personal profile, app-source mutation, external service, or model call.
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const require = createRequire('C:/Users/anesx/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json')
const { chromium } = require('playwright')
const out = fileURLToPath(new URL('./assets/', import.meta.url))
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' })
const context = await browser.newContext({ viewport: { width: 1720, height: 1080 }, deviceScaleFactor: 1.5, reducedMotion: 'reduce' })
const page = await context.newPage()
const errors = [], blockedExternal = []
page.on('pageerror', error => errors.push(error.message))
page.on('console', message => { if (message.text().startsWith('SIGNAL capture:')) console.log(message.text()) })
await context.route('**/*', route => {
  const url = route.request().url()
  if (url.startsWith('http://127.0.0.1:1420/') || url.startsWith('data:') || url.startsWith('blob:')) return route.continue()
  blockedExternal.push(url)
  if (url.startsWith('https://registry.modelcontextprotocol.io/')) return route.fulfill({ json: { servers: [], metadata: {} } })
  return route.abort()
})
await context.addInitScript(() => {
  if (localStorage.getItem('signal-demo')) return
  localStorage.setItem('signal-demo', 'true')
  localStorage.setItem('friday_onboarded_v1_0', 'true')
  sessionStorage.setItem('friday-work-view', 'overview')
  localStorage.setItem('friday-workbench-v1', JSON.stringify({ version: 1, documents: [], closed: [], mainId: null, sideId: null, layout: { direction: 'horizontal', ratio: 5, explorer: false, dock: false, dockTab: 'activity', maximized: 'none' }, selectedSkills: [] }))
  const timestamp = '2026-11-07T10:00:00.000Z'
  const projects = [
    { id: 'signal-demo', name: 'Launch a product', kind: 'design', directive: 'Bring one clear idea to life.', tags: ['Product', 'Launch'], instructions: 'Keep the story clear. Review each result.', responseLanguage: 'en', providerId: 'demo-local', created_at: timestamp, updated_at: timestamp },
    { id: 'research-demo', name: 'Research room', kind: 'research', directive: 'Keep useful sources together.', responseLanguage: 'en', created_at: timestamp, updated_at: timestamp },
    { id: 'everyday-demo', name: 'Everyday', kind: 'general', directive: 'Keep the next step in view.', responseLanguage: 'en', created_at: timestamp, updated_at: timestamp },
  ]
  const tasks = [['Define the product story', 'done', 'high'], ['Build the launch page', 'in-progress', 'high'], ['Design the hero artwork', 'todo', 'high'], ['Edit the product film', 'todo', 'high'], ['Review the launch assets', 'todo', 'medium']].map(([title, status, priority], index) => ({ id: `task-${index}`, projectId: 'signal-demo', type: 'task', title, status, priority }))
  const notes = [
    { id: 'note-1', projectId: 'signal-demo', type: 'note', title: 'Creative direction', description: 'Monochrome typography. Chrome sculpture. A clear product story.', status: 'todo' },
    { id: 'note-2', projectId: 'signal-demo', type: 'note', title: 'Launch checklist', description: 'Brief, design, edit, review, export.', status: 'todo' },
  ]
  localStorage.setItem('friday-project-workspace-v2', JSON.stringify({ version: 2, activeId: 'signal-demo', projects, items: [...tasks, ...notes] }))
  localStorage.setItem('friday-settings-v2', JSON.stringify({
    version: 2, revision: 0, activeProfileId: 'demo-local',
    profiles: [
      { id: 'demo-local', name: 'Local model', baseUrl: 'http://127.0.0.1:11434/v1', model: 'local-model', lightModel: 'local-model', apiMode: 'chat', hasKey: false, fallback: false },
      { id: 'demo-remote', name: 'Remote endpoint', baseUrl: 'https://api.example.com/v1', model: 'your-model', lightModel: 'your-model', apiMode: 'chat', hasKey: false, fallback: false },
    ],
    voice: { profile: 'en_GB-alba-medium', endpoint: 'http://127.0.0.1:8880/v1', style: 'calm' },
    listening: { enabled: false, sensitivity: .55 },
    appearance: { theme: 'dark', reducedMotion: true, motion: 'reduced' },
    monitoring: { previewLimit: 2, storageLimitGb: 10 }, dailySpendCapUsd: 5,
  }))
})
const captured = []
const settle = async () => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(450) }
const shot = async name => { await settle(); await page.screenshot({ path: `${out}/${name}.png` }); captured.push(`${name}.png`); console.log(name) }
try {
  await page.goto('http://127.0.0.1:1420/?surface=console', { waitUntil: 'networkidle', timeout: 90000 })
  await page.getByRole('button', { name: 'Work', exact: true }).click()
  await page.locator('.project-list button').filter({ hasText: 'Launch a product' }).click()
  await page.locator('.project-heading h2').waitFor()
  await shot('product-workspace')
  await page.getByRole('tab', { name: /Tasks/ }).click()
  await shot('product-tasks')
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByLabel('Extensions', { exact: true }).click()
  await page.getByRole('heading', { name: 'Give FRIDAY new abilities.' }).waitFor()
  await page.getByRole('group', { name: 'Extension category' }).getByRole('button', { name: 'Skills', exact: true }).click()
  await shot('product-extensions')
  await page.evaluate(async () => {
    console.log('SIGNAL capture: loading creative modules')
    const [{ newCreative, parseCreative }, { useCreative }, { useFriday }, { putAsset }, { newClip, insertClip }, { mediaTime }] = await Promise.all([
      import('/src/lib/creative/schema.ts'), import('/src/lib/creative/store.ts'),
      import('/src/lib/store.ts'), import('/src/lib/creative/storage.ts'),
      import('/src/lib/opencut/timeline.ts'), import('/src/lib/opencut/time.ts'),
    ])
    console.log('SIGNAL capture: modules loaded')
    const doc = newCreative('SIGNAL · launch film', 'signal-demo')
    const sculpture = new Image()
    sculpture.src = '/marketing/friday-launch-redo-2026-11/assets/sculpture-bloom.png'
    await sculpture.decode()
    console.log('SIGNAL capture: sculpture loaded')
    await document.fonts.load('800 118px Doto')
    await document.fonts.load('500 32px Manrope')
    const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D context unavailable')
    ctx.fillStyle = '#0a0a0a'; ctx.fillRect(0, 0, 1280, 720)
    ctx.drawImage(sculpture, 660, -6, 690, 690)
    ctx.fillStyle = '#c0c3c1'; ctx.font = '600 17px Manrope'; ctx.fillText('YOUR DESKTOP / IN MOTION', 76, 91)
    ctx.fillStyle = '#f4f3ef'; ctx.font = '800 118px Doto'; ctx.fillText('FRIDAY.', 70, 335)
    ctx.font = '500 32px Manrope'; ctx.fillText('Make your next move.', 76, 402)
    ctx.fillStyle = '#a2a7a4'; ctx.font = '500 16px Manrope'; ctx.fillText('EDITABLE LAUNCH ARTWORK', 76, 643)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('Artwork could not be encoded')
    const asset = crypto.randomUUID()
    await putAsset(doc.id, asset, blob)
    console.log('SIGNAL capture: neutral artwork imported')
    doc.assets = [{ id: asset, name: 'SIGNAL artwork.png', mime: 'image/png', bytes: blob.size, width: 1280, height: 720 }]
    for (const [name, start, length] of [['Opening frame', 0, 2.5], ['Product story', 2.5, 3], ['Final reveal', 5.5, 2.5]]) doc.video.tracks = insertClip(doc.video.tracks, doc.video.tracks.main.id, newClip('image', name, length, mediaTime({ ticks: start * 120000 }), asset))
    const title = { id: crypto.randomUUID(), name: 'Titles', type: 'text', hidden: false, muted: false, elements: [] }
    const clip = newClip('text', 'Launch title', 5, mediaTime({ ticks: 0 }))
    clip.params = { ...clip.params, text: '', x: 80, y: 580, fontSize: 32, height: 60, width: 800 }
    title.elements = [clip]; doc.video.tracks.overlay = [title]
    doc.scene.background = '#151716'
    doc.scene.objects = [
      { id: crypto.randomUUID(), name: 'Chrome ring', geometry: 'torus', position: [0, 1.5, 0], rotation: [.3, .4, .2], scale: [1.5, 1.5, 1.5], color: '#d6d8d5', metalness: .78, roughness: .18, visible: true },
      { id: crypto.randomUUID(), name: 'Pearl core', geometry: 'sphere', position: [0, 1.5, 0], rotation: [0, 0, 0], scale: [.82, .82, .82], color: '#f4f3ef', metalness: .35, roughness: .18, visible: true },
      { id: crypto.randomUUID(), name: 'Platform', geometry: 'cylinder', position: [0, .15, 0], rotation: [0, 0, 0], scale: [2, .3, 2], color: '#454847', metalness: .65, roughness: .3, visible: true },
    ]
    doc.graph.nodes[0] = { ...doc.graph.nodes[0], name: 'The brief', prompt: 'One clear idea. A product worth making.', output: 'Bring the next idea to life.', status: 'ready' }
    doc.graph.nodes[1] = { ...doc.graph.nodes[1], name: 'Visual direction', prompt: 'Monochrome type. A metallic sculpture.', output: 'Neutral chrome. Clear typography. Real product proof.', status: 'ready' }
    doc.graph.nodes[2] = { ...doc.graph.nodes[2], name: 'Launch page', prompt: 'Turn the story into a responsive page.', output: 'Launch content ready to review.', status: 'draft' }
    useCreative.setState({ ready: true, document: parseCreative(doc), documents: [], view: 'video', dirty: true, past: [], future: [], busy: false, error: null })
    useFriday.getState().setTab('studio')
    console.log('SIGNAL capture: document ready')
  })
  await page.getByLabel('Creative editors').getByRole('button', { name: 'Video Studio', exact: true }).click()
  await page.getByRole('heading', { name: 'Video inspector', exact: true }).waitFor()
  await page.getByLabel('Video playhead', { exact: true }).fill('168000')
  await page.getByRole('button', { name: 'Opening frame', exact: true }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.setViewportSize({ width: 1280, height: 1180 })
  await shot('product-video-studio')
  await page.setViewportSize({ width: 1720, height: 1080 })
  await page.getByLabel('Creative editors').getByRole('button', { name: '3D Studio', exact: true }).click()
  await page.getByRole('button', { name: 'Chrome ring', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Frame scene', exact: true }).click()
  await page.locator('.studio-scene-view canvas').hover()
  await page.mouse.wheel(0, -600)
  await shot('product-3d-studio')
  await page.evaluate(async () => {
    const { useCreative } = await import('/src/lib/creative/store.ts')
    useCreative.getState().edit(doc => ({ ...doc, scene: { ...doc.scene, objects: doc.scene.objects.map(object => object.name === 'Chrome ring' ? { ...object, rotation: [-.2, .9, .6] } : object) } }))
  })
  await shot('product-3d-state-2')
  await page.evaluate(async () => {
    const { useCreative } = await import('/src/lib/creative/store.ts')
    useCreative.getState().edit(doc => ({ ...doc, scene: { ...doc.scene, objects: doc.scene.objects.map(object => object.name === 'Chrome ring' ? { ...object, rotation: [.7, 1.2, .9], scale: [1.75, 1.75, 1.75] } : object) } }))
  })
  await shot('product-3d-state-3')
  await page.getByLabel('Creative editors').getByRole('button', { name: 'Nodes', exact: true }).click()
  await page.locator('.react-flow').waitFor()
  await shot('product-nodes')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('navigation', { name: 'Settings categories' }).getByRole('button', { name: 'Providers', exact: true }).click()
  await page.getByRole('heading', { name: 'Providers', exact: true }).waitFor()
  await shot('product-providers')
  if (errors.length) throw new Error(`Browser errors: ${errors.join('; ')}`)
  await writeFile(`${out}/product-capture-notes.json`, JSON.stringify({ origin: 'http://127.0.0.1:1420', viewport: { width: 1720, height: 1080 }, pixelRatio: 1.5, demonstrationData: true, persistentContext: false, appSourceModified: false, modelCalls: 0, externalRequestsSent: 0, blockedExternal: [...new Set(blockedExternal)], files: captured, errors }, null, 2) + '\n')
  console.log('Capture complete: isolated actual UI, no browser errors.')
} catch (error) {
  await page.screenshot({ path: `${out}/product-capture-failure.png` })
  console.log((await page.locator('body').innerText()).slice(-3000))
  throw error
} finally {
  await browser.close()
}
