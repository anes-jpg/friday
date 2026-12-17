import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Authored example artwork. This does not call a model or invent engine presets.
const own = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(own, '../../..')
const palette = { ink: '#202729', paper: '#E5E3DD', accent: '#A8BBC6' }
const recipe = {
  direction: 'monument', layoutVersion: 'directional', name: 'Civic Assembly',
  tagline: 'Places shaped together.', industry: 'Independent architecture practice',
  audience: 'Community-led organizations planning shared spaces.',
  headline: 'Make space for common ground.', accent: palette.accent,
  paper: palette.paper, ink: palette.ink, typeface: 'sans', mark: 'monogram',
  markVariation: 1, fontSource: 'board',
}
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const xml = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character])
const sources = [
  { file: 'manrope.ttf', license: 'manrope-OFL.txt', family: 'CivicDisplay', weight: '200 800', sha256: '3ae11c49db0455a3cc33e37d380f20fdb8c7f8b41dc07625c177e3d87a9d6ae6', licenseSha256: '58172e0c0fac2cda8a37b348164bb55e44b0e69051e557e92b1d3f6910141f7b', cached: 'scratch/brand-typography-2026-12-09/extended-v2/manrope', sourceUrl: 'https://github.com/google/fonts/tree/83c62e30d87daa70216dab6b984d00d20d96d585/ofl/manrope' },
  { file: 'work-sans.ttf', license: 'work-sans-OFL.txt', family: 'CivicBody', weight: '100 900', sha256: 'f50f61f2ba738e239442d40bf1069adb195c224b6a5a73a581fc2f3ed62a9f63', licenseSha256: '749aca05078664ce682dce1b1b10096ac397cb088c1a6df4e1bb56f0092a9272', cached: 'scratch/brand-typography-2026-12-09/extended-v2/worksans', sourceUrl: 'https://github.com/google/fonts/tree/83c62e30d87daa70216dab6b984d00d20d96d585/ofl/worksans' },
]
await Promise.all(['import', 'studies', 'applications', 'fonts', 'licenses'].map(folder => mkdir(path.join(own, folder), { recursive: true })))
let fontCss = ''
for (const source of sources) {
  const localFont = path.join(own, 'fonts', source.file)
  const localLicense = path.join(own, 'licenses', source.license)
  let font = await readFile(localFont).catch(() => readFile(path.join(root, source.cached, 'fonts/primary.ttf')))
  if (hash(font) !== source.sha256) {
    // The older typography cache can contain a different Work Sans revision.
    // Recover only hash-matched bytes already embedded in the exact v4 baseline.
    const baseline = await readFile(path.join(root, 'scratch/brand-directional-layouts-2026-12-10/brief-matrix-v4/civic/01-identity-board.svg'), 'utf8')
    const match = [...baseline.matchAll(/data:font\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=]+)/g)]
      .map(value => Buffer.from(value[1], 'base64')).find(bytes => hash(bytes) === source.sha256)
    if (!match) throw new Error(`The v4 baseline does not contain ${source.file}.`)
    font = match
  }
  const license = await readFile(localLicense).catch(() => readFile(path.join(root, source.cached, 'licenses/primary-OFL.txt')))
  if (hash(font) !== source.sha256 || hash(license) !== source.licenseSha256) throw new Error(`Unexpected source bytes for ${source.file}; use the v4 matrix originals.`)
  await writeFile(localFont, font)
  await writeFile(localLicense, license)
  fontCss += `@font-face{font-family:${source.family};src:url(data:font/ttf;base64,${font.toString('base64')}) format('truetype');font-weight:${source.weight};font-style:normal;}`
}

// Hand-drawn glyph outlines, not converted font text. Height is 100 design units.
// Squared beams share the symbol's piers; soft inner returns keep dense lettering open.
const glyphs = {
  C: [68, 'M68 0H22C8 0 0 8 0 22V78C0 92 8 100 22 100H68V86H24C17 86 14 83 14 76V24C14 17 17 14 24 14H68Z'],
  I: [14, 'M0 0H14V100H0Z'],
  V: [76, 'M0 0H15L38 81L61 0H76L46 100H30Z'],
  A: [72, 'M0 100V22C0 8 8 0 22 0H50C64 0 72 8 72 22V100H58V65H14V100ZM14 51H58V24C58 17 55 14 48 14H24C17 14 14 17 14 24Z'],
  S: [68, 'M68 0H22C8 0 0 8 0 22V36C0 49 8 56 22 56H44C51 56 54 59 54 66V76C54 83 51 86 44 86H0V100H46C60 100 68 92 68 78V64C68 50 60 42 46 42H24C17 42 14 39 14 32V24C14 17 17 14 24 14H68Z'],
  E: [60, 'M0 0H60V14H14V42H52V56H14V86H60V100H0Z'],
  M: [88, 'M0 100V0H16L44 51L72 0H88V100H74V25L49 71H39L14 25V100Z'],
  B: [72, 'M0 0H44C61 0 70 9 70 25V29C70 39 65 46 58 49C66 52 72 60 72 71V75C72 91 62 100 46 100H0ZM14 14V42H43C52 42 56 37 56 29V27C56 18 52 14 43 14ZM14 56V86H44C53 86 58 82 58 73V70C58 61 53 56 44 56Z'],
  L: [58, 'M0 0H14V86H58V100H0Z'],
  Y: [72, 'M0 0H16L36 38L56 0H72L43 54V100H29V54Z'],
}
const nameLetters = 'CIVIC ASSEMBLY'
const advances = { CI: 14, IV: 13, VI: 13, IC: 14, AS: 13, SS: 12, SE: 13, EM: 14, MB: 14, BL: 13, LY: 8 }
function lettering(x, y, scale, color) {
  let cursor = 0
  const paths = []
  for (let index = 0; index < nameLetters.length; index++) {
    const letter = nameLetters[index]
    if (letter === ' ') { cursor += 44; continue }
    const glyph = glyphs[letter]
    if (!glyph) throw new Error(`Missing authored glyph: ${letter}`)
    paths.push(`<path d="${glyph[1]}" transform="translate(${x + cursor * scale} ${y}) scale(${scale})" fill="${color}" fill-rule="evenodd"/>`)
    cursor += glyph[0]
    if (index < nameLetters.length - 1 && nameLetters[index + 1] !== ' ') cursor += advances[letter + nameLetters[index + 1]] ?? 14
  }
  return { paths: paths.join(''), width: cursor * scale }
}
const letterWidth = lettering(0, 0, 1, palette.ink).width

// Two unequal rooms, one continuous ground. Outer silhouette and both voids are
// one filled path; the symbol is neither a letter nor four sliced components.
const symbolPath = 'M0 128V32H48V0H128V128ZM20 52V108H48V52ZM68 20V108H108V20Z'
function symbol(x, y, size, color) {
  return `<path d="${symbolPath}" transform="translate(${x} ${y}) scale(${size / 128})" fill="${color}" fill-rule="evenodd"/>`
}
function signature(x, y, width, color) {
  const scale = width / (letterWidth + 188)
  return `<g transform="translate(${x} ${y}) scale(${scale})">${symbol(0, 0, 128, color)}${lettering(188, 14, 1, color).paths}</g>`
}
function svg(width, height, title, content, { font = true, background = palette.paper, description = '' } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><title>${xml(title)}</title>${description ? `<desc>${xml(description)}</desc>` : ''}${font ? `<defs><style>${fontCss}</style></defs>` : ''}${background ? `<path d="M0 0H${width}V${height}H0Z" fill="${background}"/>` : ''}${content}</svg>\n`
}
const text = (value, x, y, size = 22, { color = palette.ink, family = 'CivicBody', weight = 400, spacing = 0, anchor = 'start' } = {}) => `<text x="${x}" y="${y}" fill="${color}" font-family="${family}, sans-serif" font-size="${size}" font-weight="${weight}" letter-spacing="${spacing}" text-anchor="${anchor}">${xml(value)}</text>`
const rule = (x, y, width, color = palette.ink, thickness = 1) => `<path d="M${x} ${y}h${width}" fill="none" stroke="${color}" stroke-width="${thickness}"/>`
const vertical = (x, y, height, color = palette.ink, width = 1) => `<path d="M${x} ${y}v${height}" fill="none" stroke="${color}" stroke-width="${width}"/>`
const box = (x, y, width, height, fill, stroke = 'none', thickness = 1) => `<path d="M${x} ${y}h${width}v${height}h-${width}Z" fill="${fill}" stroke="${stroke}" stroke-width="${thickness}"/>`
const arrow = (x, y, direction = 'right', color = palette.ink, scale = 1) => `<path d="M0 24H66M44 2L66 24L44 46" transform="translate(${x} ${y}) scale(${scale})${direction === 'left' ? ' translate(66 0) scale(-1 1)' : direction === 'up' ? ' translate(24 66) rotate(-90)' : ''}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="square" stroke-linejoin="miter"/>`
async function output(relative, source) { await writeFile(path.join(own, relative), source) }

const manifest = {
  format: 'friday-identity-study', version: 1, name: recipe.name,
  rationale: 'Shared ground: two unequal rooms share one continuous datum. The smaller room remains a real space rather than a subordinate fragment. Custom-drawn lettering repeats the piers and horizontal beams, with open inner returns for a calm, readable long name. This fictional architecture-practice study is authored example work, not an automatically invented engine result; creative approval and minimum-size rules remain unestablished.',
  provenance: { kind: 'authored', source: 'Codex-authored fictional Civic Assembly example; manually specified symbol and lettering paths in generate.mjs, 10 December 2026.' },
  variants: {
    primary: { background: palette.paper, symbol: 'primary-symbol.svg', wordmark: 'primary-wordmark.svg', horizontalLockup: 'primary-horizontal-lockup.svg' },
    reverse: { background: palette.ink, symbol: 'reverse-symbol.svg', wordmark: 'reverse-wordmark.svg', horizontalLockup: 'reverse-horizontal-lockup.svg' },
  },
}
await output('import/identity-study.json', JSON.stringify(manifest, null, 2) + '\n')
for (const [variant, color] of [['primary', palette.ink], ['reverse', palette.paper]]) {
  const options = { font: false, background: null }
  await output(`import/${variant}-symbol.svg`, svg(160, 160, `Civic Assembly ${variant} symbol`, symbol(16, 16, 128, color), options))
  await output(`import/${variant}-wordmark.svg`, svg(letterWidth + 40, 140, `Civic Assembly ${variant} wordmark`, lettering(20, 20, 1, color).paths, options))
  await output(`import/${variant}-horizontal-lockup.svg`, svg(letterWidth + 228, 168, `Civic Assembly ${variant} horizontal lockup`, signature(20, 20, letterWidth + 188, color), options))
}
await output('recipe.json', JSON.stringify(recipe, null, 2) + '\n')

// Selected concept: scale and spelling are deliberately visible on one sheet.
let selected = text('CIVIC ASSEMBLY / AUTHOR STUDY', 64, 66, 17, { spacing: 2 })
selected += text('Shared ground', 64, 138, 52, { family: 'CivicDisplay', weight: 600 })
selected += text('Two unequal rooms. One continuous datum.', 64, 180, 25)
selected += symbol(78, 260, 320, palette.ink)
selected += signature(530, 315, 970, palette.ink)
selected += text('A long name drawn as one considered line.', 530, 466, 23)
selected += text('Squared outer beams; open, softened inner returns.', 530, 503, 23)
selected += rule(64, 636, 1472)
selected += text('OPTICAL REVIEW / NATIVE VIEWPORTS', 64, 682, 16, { spacing: 2 })
for (const [index, size] of [32, 24, 16].entries()) {
  const x = 78 + index * 235
  selected += box(x - 14, 724, 128, 105, palette.paper, palette.ink)
  selected += symbol(x + (100 - size) / 2, 742, size, palette.ink)
  selected += text(`${size} px`, x + 50, 809, 17, { anchor: 'middle' })
  selected += box(840 + index * 235, 724, 128, 105, palette.ink)
  selected += symbol(840 + index * 235 + (128 - size) / 2, 742, size, palette.paper)
  selected += text(`${size} px`, 904 + index * 235, 809, 17, { color: palette.paper, anchor: 'middle' })
}
selected += text('Review at 100% device scale. These samples establish no approved minimum size.', 64, 895, 22)
selected += text('Unapproved authored concept / original vector construction / no site or engineering claim', 64, 958, 16)
await output('studies/01-shared-ground-selected.svg', svg(1600, 1000, 'Civic Assembly — shared ground selected study', selected))

const alternativePath = 'M0 0H52V16H16V52H0ZM76 0H128V52H112V16H76ZM0 76H16V112H52V128H0ZM112 76H128V128H76V112H112Z'
let alternative = text('CIVIC ASSEMBLY / ALTERNATIVE STUDY', 64, 66, 17, { spacing: 2 })
alternative += text('Four entrances', 64, 138, 52, { family: 'CivicDisplay', weight: 600 })
alternative += text('Rejected: equal corner fragments make a generic frame.', 64, 180, 25)
alternative += `<path d="${alternativePath}" transform="translate(110 270) scale(2.5)" fill="${palette.ink}"/>`
alternative += text('One place, four approaches.', 590, 342, 48, { family: 'CivicDisplay', weight: 500 })
alternative += text('The idea describes access, but the corners carry no', 590, 408, 25)
alternative += text('specific relationship to the practice or its name.', 590, 448, 25)
alternative += text('At reduced sizes, the isolated pieces lose their rhythm.', 590, 510, 25)
alternative += rule(64, 660, 1472)
alternative += text('Why the selected study is stronger', 64, 732, 32, { family: 'CivicDisplay', weight: 600 })
alternative += text('A shared floor is one continuous figure. Unequal rooms preserve individual identities', 64, 792, 25)
alternative += text('inside a common space, rather than four interchangeable corners around a void.', 64, 834, 25)
alternative += text('Discarded alternative / not included in the import bundle / no creative approval implied', 64, 958, 16)
await output('studies/02-four-entrances-rejected.svg', svg(1600, 1000, 'Civic Assembly — four entrances rejected study', alternative))

// An authored illustrative courtyard plan, not a photograph or real construction.
// The shared empty court, entrances and circulation are functional content.
function planDrawing(x, y, scale = 1, { dark = false, labels = true } = {}) {
  const ink = dark ? palette.paper : palette.ink
  let drawing = box(0, 0, 600, 430, 'none', ink, 2)
  drawing += box(18, 18, 160, 176, dark ? palette.accent : palette.accent, ink, 2)
  drawing += box(18, 212, 160, 200, 'none', ink, 2)
  drawing += box(422, 18, 160, 176, 'none', ink, 2)
  drawing += box(422, 212, 160, 200, dark ? palette.accent : palette.accent, ink, 2)
  drawing += box(202, 74, 196, 282, 'none', ink, 2)
  drawing += `<path d="M178 100H202M178 300H202M398 100H422M398 300H422M260 430V356M340 430V356" fill="none" stroke="${ink}" stroke-width="2"/>`
  drawing += `<path d="M230 400V377M242 400V377M254 400V377M346 400V377M358 400V377M370 400V377" fill="none" stroke="${ink}" stroke-width="2"/>`
  for (const [bx, by] of [[225, 120], [350, 120], [225, 280], [350, 280]]) drawing += box(bx, by, 25, 6, ink)
  drawing += `<path d="${labels ? 'M-35 215H240M360 215H635M300-30V170M300 255V460' : 'M-35 215H635M300-30V460'}" fill="none" stroke="${ink}" stroke-width="1" stroke-dasharray="14 5 2 5"/>`
  if (labels) {
    drawing += text('MEETING', 98, 91, 15, { anchor: 'middle', weight: 500, color: palette.ink }) + text('ROOM', 98, 114, 15, { anchor: 'middle', color: palette.ink })
    drawing += text('WORKSHOP', 98, 314, 15, { anchor: 'middle', color: ink })
    drawing += text('SHARED', 300, 203, 16, { anchor: 'middle', color: ink, weight: 500 }) + text('COURT', 300, 229, 16, { anchor: 'middle', color: ink })
    drawing += text('QUIET ROOM', 502, 110, 15, { anchor: 'middle', color: ink })
    drawing += text('COMMON', 502, 303, 15, { anchor: 'middle', color: palette.ink }) + text('TABLE', 502, 326, 15, { anchor: 'middle', color: palette.ink })
    drawing += text('ENTRY', 300, 490, 13, { anchor: 'middle', color: ink, spacing: 2 })
  }
  return `<g transform="translate(${x} ${y}) scale(${scale})">${drawing}</g>`
}

let cover = signature(60, 62, 510, palette.ink)
cover += text('Independent architecture practice', 60, 156, 18)
cover += rule(60, 206, 780)
cover += text('Make space for', 60, 320, 67, { family: 'CivicDisplay', weight: 500 })
cover += text('common ground.', 60, 400, 67, { family: 'CivicDisplay', weight: 500 })
cover += text('Places shaped together.', 63, 457, 25)
cover += planDrawing(154, 604, 0.98, { labels: false })
cover += text('SHARED-SPACE STUDY', 60, 1160, 17, { spacing: 2 })
cover += text('Concept report', 840, 1160, 18, { anchor: 'end' })
cover += rule(60, 1191, 780)
cover += text('Fictional practice / illustrative plan / not for construction', 60, 1225, 15)
await output('applications/report-cover.svg', svg(900, 1273, 'Civic Assembly — shared-space report cover', cover))

let spread = vertical(900, 0, 1273, palette.ink)
spread += text('SHARED-SPACE STUDY', 64, 70, 16, { spacing: 2 })
spread += text('Places shaped', 64, 183, 61, { family: 'CivicDisplay', weight: 500 })
spread += text('together.', 64, 260, 61, { family: 'CivicDisplay', weight: 500 })
spread += rule(64, 320, 760)
spread += text('The shared court', 64, 378, 29, { weight: 500 })
spread += text('A common route connects rooms with different uses.', 64, 430, 25)
spread += text('The courtyard gives each room a shared address', 64, 471, 25)
spread += text('while leaving space for its own work and rhythm.', 64, 512, 25)
spread += text('Threshold', 64, 642, 23, { weight: 600 })
spread += text('An open entry makes the common route visible.', 64, 682, 24)
spread += text('Connection', 64, 778, 23, { weight: 600 })
spread += text('Rooms meet the same court, rather than a corridor.', 64, 818, 24)
spread += text('Shared ground', 64, 914, 23, { weight: 600 })
spread += text('One continuous floor ties different activities together.', 64, 954, 24)
spread += text('ILLUSTRATIVE CONCEPT', 970, 70, 16, { spacing: 2 })
spread += text('An arrangement for gathering', 970, 138, 36, { family: 'CivicDisplay', weight: 500 })
spread += planDrawing(1028, 290, 1.08)
spread += rule(970, 940, 760)
spread += text('Spatial relationship / diagram only', 970, 982, 21)
spread += text('Room names and circulation illustrate a fictional brief.', 970, 1028, 23)
spread += text('No site, scale, capacity or construction dimensions are set.', 970, 1066, 23)
spread += signature(64, 1165, 350, palette.ink)
spread += text('02 / Concept narrative', 824, 1214, 16, { anchor: 'end' })
spread += text('03 / Shared-space arrangement', 1736, 1214, 16, { anchor: 'end' })
await output('applications/report-spread.svg', svg(1800, 1273, 'Civic Assembly — concept report facing pages', spread))

let hoarding = signature(80, 65, 680, palette.paper)
hoarding += text('Independent architecture practice', 80, 182, 25, { color: palette.paper })
hoarding += rule(80, 245, 2240, palette.paper)
hoarding += text('Make space for', 80, 417, 105, { color: palette.paper, family: 'CivicDisplay', weight: 500 })
hoarding += text('common ground.', 80, 550, 105, { color: palette.paper, family: 'CivicDisplay', weight: 500 })
hoarding += text('Places shaped together.', 83, 700, 38, { color: palette.paper })
hoarding += planDrawing(1610, 310, 1.05, { dark: true, labels: false })
hoarding += text('FICTIONAL PRACTICE / CONCEPT HOARDING', 80, 838, 18, { color: palette.paper, spacing: 2 })
hoarding += text('Shared spaces. Different possibilities.', 2320, 838, 22, { color: palette.paper, anchor: 'end' })
await output('applications/site-hoarding.svg', svg(2400, 900, 'Civic Assembly — shared-space concept hoarding', hoarding, { background: palette.ink }))

let directory = signature(64, 64, 600, palette.ink)
directory += text('Places shaped together.', 64, 190, 24)
directory += box(0, 260, 900, 192, palette.ink)
directory += text('G', 64, 395, 119, { color: palette.paper, family: 'CivicDisplay', weight: 500 })
directory += text('Ground level', 246, 373, 53, { color: palette.paper, family: 'CivicDisplay', weight: 500 })
for (const [index, [destination, direction]] of [['Shared court', 'up'], ['Meeting room', 'right'], ['Workshop', 'left']].entries()) {
  const y = 560 + index * 205
  directory += text(destination, 64, y + 28, 54, { family: 'CivicDisplay', weight: 500 })
  directory += arrow(735, y - 22, direction, palette.ink, 1.15)
  directory += rule(64, y + 98, 772)
}
directory += text('Concept directory / fictional destinations and directions', 64, 1245, 18)
await output('applications/wayfinding-directory.svg', svg(900, 1300, 'Civic Assembly — shared-space directory concept', directory))

let blade = symbol(64, 64, 100, palette.paper)
blade += text('Shared court', 235, 279, 105, { family: 'CivicDisplay', weight: 500, color: palette.paper })
blade += arrow(1244, 208, 'right', palette.paper, 2.25)
blade += text('Civic Assembly / concept sign / fictional destination', 64, 449, 19, { color: palette.paper })
await output('applications/wayfinding-blade.svg', svg(1500, 500, 'Civic Assembly — shared-court directional sign concept', blade, { background: palette.ink }))

const items = [
  ['studies/01-shared-ground-selected.svg', 'Selected study / shared ground'],
  ['studies/02-four-entrances-rejected.svg', 'Rejected study / four entrances'],
  ['applications/report-cover.svg', 'Report / cover'], ['applications/report-spread.svg', 'Report / facing spread'],
  ['applications/site-hoarding.svg', 'Hoarding / flat concept artwork'],
  ['applications/wayfinding-directory.svg', 'Wayfinding / directory'], ['applications/wayfinding-blade.svg', 'Wayfinding / blade'],
]
await output('index.html', `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Civic Assembly / authored study</title><style>body{margin:0;background:${palette.paper};color:${palette.ink};font:18px/1.5 system-ui,sans-serif}main{max-width:1600px;margin:auto;padding:48px}h1{font-size:48px;margin:0 0 12px}p{max-width:850px}section{margin:64px 0}img{display:block;max-width:100%;height:auto;border:1px solid #20272944}a{color:inherit}h2{font-size:24px;font-weight:500}@media(max-width:600px){main{padding:20px}h1{font-size:34px}section{margin:36px 0}}</style><main><h1>Civic Assembly</h1><p>An authored fictional identity. Shared ground: two unequal rooms on one continuous datum, carried into custom lettering and architectural documents.</p><p>These are editable vector application concepts. No photograph, actual client approval, construction specification, autonomous generation or creative score is claimed. <a href="README.md">Read source and review notes</a>.</p>${items.map(([file, title]) => `<section><h2>${title}</h2><a href="${file}"><img src="${file}" alt="${title}" loading="lazy"></a></section>`).join('')}</main></html>\n`)
const files = []
for (const folder of ['import', 'studies', 'applications', 'fonts', 'licenses']) for (const file of await readdir(path.join(own, folder))) {
  const name = `${folder}/${file}`, bytes = await readFile(path.join(own, name))
  files.push({ file: name, bytes: bytes.length, sha256: hash(bytes) })
}
await output('source-receipt.json', JSON.stringify({ name: recipe.name, format: 'authored-example-source-receipt', version: 1, recipeSource: 'scratch/brand-directional-layouts-2026-12-10/brief-matrix-v4/report.json#civic', authorship: manifest.provenance, fontSources: sources.map(({ cached, ...source }) => source), masterSpelling: nameLetters, masterLetterWidth: letterWidth, files }, null, 2) + '\n')
console.log(JSON.stringify({ result: 'generated', name: recipe.name, importFiles: 7, studySheets: 2, applicationSets: 3, applicationSvgs: 5, masterLetterWidth: letterWidth, ownedFolder: path.relative(root, own) }, null, 2))
