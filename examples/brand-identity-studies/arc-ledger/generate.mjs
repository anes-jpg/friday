// Original fictional study. Core Node only; no font tracing or reference-logo reuse.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import os from 'node:os'

const root = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(root, '../../..')
const baseline = path.join(repo, 'scratch/brand-directional-layouts-2026-12-10/brief-matrix-v4')
const metadata = JSON.parse(await readFile(path.join(baseline, 'report.json'), 'utf8')).records.find(record => record.recipe.name === 'Arc Ledger')
const { recipe, fonts } = metadata
const { paper, ink, accent } = recipe
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const localFonts = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(),'AppData/Local'), 'FRIDAY/font-library/google-fonts-83c62e30d87d/ofl')
for (const folder of ['import', 'concepts', 'applications', 'fonts', 'licenses']) await mkdir(path.join(root, folder), { recursive: true })
for (const font of fonts) {
  for (const [relative, expected] of [[font.file, font.sha256], [font.license.file, font.license.sha256]]) {
    const file = path.join(root, relative)
    let bytes
    try { bytes = await readFile(file) } catch {
      const family = font.role === 'primary' ? 'spacegrotesk' : 'manrope'
      const source = path.join(localFonts, family, relative.startsWith('licenses/') ? 'OFL.txt' : font.originalName)
      bytes = await readFile(source)
      if (sha(bytes) !== expected) throw new Error(`Source hash mismatch: ${source}`)
      await copyFile(source, file)
    }
    if (sha(bytes) !== expected) throw new Error(`Source hash mismatch: ${relative}`)
  }
}
const primary = await readFile(path.join(root, 'fonts/primary.ttf'))
const supporting = await readFile(path.join(root, 'fonts/supporting.ttf'))
const fontCss = `@font-face{font-family:Display;src:url(data:font/ttf;base64,${primary.toString('base64')}) format('truetype');font-weight:300 700}@font-face{font-family:Body;src:url(data:font/ttf;base64,${supporting.toString('base64')}) format('truetype');font-weight:200 800}text{font-family:Body,sans-serif}.display{font-family:Display,sans-serif}.small{font-size:14px}.label{font-size:12px;letter-spacing:1.3px}.rule{stroke:${ink};stroke-opacity:.22}`
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
const text = (value, x, y, size, options = '') => `<text x="${x}" y="${y}" font-size="${size}" ${options}>${esc(value)}</text>`
const line = (x1,y1,x2,y2) => `<path d="M${x1} ${y1}H${x2}" class="rule"/>`
const rect = (x,y,w,h,color,extra='') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}" ${extra}/>`
const svg = (w,h,title,content) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="${ink}"><title>${esc(title)}</title><defs><style>${fontCss}</style></defs>${content}</svg>`
// Two opposing posting tracks share an open, rectangular register.
// 18-unit rails and visible 10-unit diagonal separations distinguish the entries.
const symbolPaths = '<path d="M10 52V36C10 22 18 14 32 14H68C82 14 90 22 90 36V38L72 48V36C72 33 71 32 68 32H32C29 32 28 33 28 36V42Z"/><path d="M90 48V64C90 78 82 86 68 86H32C18 86 10 78 10 64V62L28 52V64C28 67 29 68 32 68H68C71 68 72 67 72 64V58Z"/>'
const symbol = (x,y,size,color=ink) => `<g transform="translate(${x} ${y}) scale(${size/100})" fill="${color}">${symbolPaths}</g>`
// Every glyph is drawn here. The lettering is not outlined Space Grotesk.
// A,C,D,G,R share 10-unit rails, square counters and curved outer corners.
const glyphs = {
  A: ['M0 70V18C0 6 7 0 19 0H35C47 0 54 6 54 18V70H44V42H10V70ZM10 32H44V18C44 12 42 10 35 10H19C12 10 10 12 10 18Z',54],
  R: ['M0 70V0H32C47 0 54 8 54 21C54 31 50 37 42 40L57 70H45L30 42H10V70ZM10 32H32C40 32 44 29 44 21C44 13 40 10 32 10H10Z',57],
  C: ['M54 18H44C43 12 40 10 34 10H21C13 10 10 14 10 22V48C10 56 13 60 21 60H34C40 60 43 58 44 52H54C53 64 46 70 34 70H21C7 70 0 62 0 48V22C0 8 7 0 21 0H34C46 0 53 6 54 18Z',54],
  L: ['M0 0H10V60H49V70H0Z',49],
  E: ['M0 0H49V10H10V30H42V40H10V60H49V70H0Z',49],
  D: ['M0 0H30C48 0 57 10 57 28V42C57 60 48 70 30 70H0ZM10 10V60H30C42 60 47 54 47 42V28C47 16 42 10 30 10Z',57],
  G: ['M56 18H46C45 12 42 10 36 10H22C14 10 10 14 10 22V48C10 56 14 60 22 60H46V42H30V32H56V70H22C7 70 0 62 0 48V22C0 8 7 0 22 0H36C48 0 55 6 56 18Z',56],
}
const kern = { AR: -1, RC: 1, LE: 1, ED: 1, DG: 1, GE: 1, ER: 0 }
let position = 0, previous = '', lettering = ''
for (const letter of 'ARC LEDGER') {
  if (letter === ' ') { position += 24; previous = ''; continue }
  position += kern[previous+letter] || 0
  const [d,width] = glyphs[letter]
  lettering += `<path fill-rule="evenodd" transform="translate(${position} 0)" d="${d}"/>`
  position += width + 10; previous = letter
}
const wordWidth = position - 10
const wordmark = (x,y,width,color=ink) => `<g transform="translate(${x} ${y}) scale(${width/wordWidth})" fill="${color}">${lettering}</g>`
const lockup = (x,y,width,color=ink) => `<g transform="translate(${x} ${y}) scale(${width/(wordWidth+112)})" fill="${color}"><g transform="translate(0 -15)">${symbolPaths}</g><g transform="translate(112 0)">${lettering}</g></g>`
const master = (w,h,title,content) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><title>${esc(title)}</title>${content}</svg>\n`
const manifest = {
  format: 'friday-identity-study', version: 1, name: recipe.name,
  rationale: 'Paired entries: two opposing posting tracks enclose one shared register. Rounded outer corners and square inner rails recur in the separately drawn ARC LEDGER capitals, connecting reconciliation with clarity. Fictional authored concept for review; no client approval or autonomous-generation claim.',
  provenance: { kind: 'authored', source: 'FRIDAY / Codex authored fictional vector study, 10 December 2026; original symbol and letter paths in generate.mjs; supplied references used for quality comparison only.' },
  variants: { primary: { background: paper, symbol: 'symbol.svg', wordmark: 'wordmark.svg', horizontalLockup: 'horizontal-lockup.svg' }, reverse: { background: ink, symbol: 'symbol-reverse.svg', wordmark: 'wordmark-reverse.svg', horizontalLockup: 'horizontal-lockup-reverse.svg' } },
}
await writeFile(path.join(root,'import/identity-study.json'), JSON.stringify(manifest,null,2)+'\n')
for (const variant of ['primary','reverse']) {
  const color = variant === 'primary' ? ink : paper, names = manifest.variants[variant]
  await writeFile(path.join(root,'import',names.symbol), master(100,100,`${recipe.name} ${variant} symbol`,symbol(0,0,100,color)))
  await writeFile(path.join(root,'import',names.wordmark), master(wordWidth,70,`${recipe.name} ${variant} wordmark`,wordmark(0,0,wordWidth,color)))
  await writeFile(path.join(root,'import',names.horizontalLockup), master(wordWidth+112,100,`${recipe.name} ${variant} horizontalLockup`,lockup(0,15,wordWidth+112,color)))
}
const header = (eyebrow, number) => `${text('ARC LEDGER',48,42,12,'letter-spacing="1.8"')}${text(eyebrow,48,88,14)}${text(number,1080,42,12)}`
await writeFile(path.join(root,'concepts/01-paired-entries.svg'), svg(1200,740,'Selected concept — paired entries',rect(0,0,1200,740,paper)+header('01 / PAIRED ENTRIES — SELECTED CONCEPT', '01')+symbol(70,160,310)+wordmark(470,260,650)+text('Two entries. One clear register.',470,400,27,'class="display"')+text('Rounded outer corners / square counters / matched rail weight',470,443,16)+line(48,550,1152,550)+text('The shared opening becomes a frame for important information.',48,605,21)+text('Selection is an authored design decision; client review remains open.',48,654,16)))
const rejected = '<path d="M10 72V28H30V52H48V10H68V52H88V72Z"/><path d="M10 82H88V92H10Z"/>'
await writeFile(path.join(root,'concepts/02-summed-columns.svg'),svg(1200,740,'Rejected concept — summed columns',rect(0,0,1200,740,paper)+header('02 / SUMMED COLUMNS — REJECTED ALTERNATIVE','02')+`<g transform="translate(80 165) scale(3.1)" fill="${ink}">${rejected}</g>`+text('Too close to a generic chart.',470,280,39,'class="display"')+text('A clear category cue, but little ownership.',470,335,22)+text('It also gives the lettering no useful shared grammar.',470,380,19)+line(48,550,1152,550)+text('Rejected before application development.',48,605,21)))

// Application 1: icon samples at their true CSS-pixel dimensions.
let icons = ''
for (const [i,size] of [64,48,32,24,16].entries()) {
  const x=74+i*210
  icons += rect(x,190,size,size,ink,`rx="${Math.round(size*.22)}"`)+symbol(x+size*.1,190+size*.1,size*.8,paper)+text(`${size} × ${size} px`,x,294,14)+text(size>=32?'Comfortable rail separation':'Optical review required',x,324,12)
}
await writeFile(path.join(root,'applications/01-app-icon.svg'),svg(1200,780,'Arc Ledger app icon and native-size samples',rect(0,0,1200,780,paper)+header('APP ICON / NATIVE PIXEL SAMPLES','01')+icons+line(48,382,1152,382)+rect(48,432,680,290,ink)+symbol(76,470,170,paper)+wordmark(280,520,400,paper)+text('Paired entries',784,474,32,'class="display"')+text('One shared register.',784,520,23)+text('Symbol samples only.',784,590,16)+text('No wordmark minimum is certified.',784,620,16)+text('Vector concept / 100% browser scale',784,672,13)))

// Application 2: operational data follows a ledger rather than decorative charts.
let table = ''
const rows=[['Studio deposit','Income','08 DEC','+ £2,400.00'],['Workspace','Expense','07 DEC','− £460.00'],['Project balance','Income','06 DEC','+ £1,850.00'],['Software','Expense','05 DEC','− £85.00']]
rows.forEach((row,i)=>{const y=705+i*66;table+=line(300,y-29,1340,y-29)+text(row[0],300,y+7,17)+text(row[1],650,y+7,15)+text(row[2],885,y+7,13)+text(row[3],1340,y+7,18,'text-anchor="end" class="display"')})
const graph = '<path d="M390 505V480H510V490H630V452H750V468H870V425H990V441H1110V401H1210V389H1315" fill="none" stroke="'+ink+'" stroke-width="4" stroke-linejoin="round"/>'
await writeFile(path.join(root,'applications/02-product-overview.svg'),svg(1400,1080,'Arc Ledger fictional financial overview',rect(0,0,1400,1080,paper)+rect(0,0,240,1080,ink)+lockup(28,40,182,paper)+['Overview','Transactions','Invoices','Reports'].map((s,i)=>text(s,30,170+i*54,17,`fill="${paper}"${i===0?' font-weight="700"':''}`)).join('')+rect(15,143,4,32,accent)+text('CONCEPT WORKSPACE',28,970,11,`fill="${paper}" letter-spacing="1"`)+text('Fictional data',28,1004,14,`fill="${paper}"`)+text('YOUR BUSINESS / OVERVIEW',300,58,12,'letter-spacing="1.2"')+text('A clearer view of',300,125,47,'class="display"')+text('your business.',300,179,47,'class="display"')+rect(1135,88,205,44,ink,'rx="6"')+text('Review transactions',1152,116,14,`fill="${paper}"`)+line(300,218,1340,218)+text('AVAILABLE BALANCE',300,260,12,'letter-spacing="1.1"')+text('£ 18,420.00',300,322,53,'class="display"')+text('THIS MONTH',1050,260,12,'letter-spacing="1.1"')+text('+ £3,705.00',1050,305,31,'class="display"')+rect(300,347,1038,187,'#E3E8D6')+text('Cash balance / GBP / fictional',320,374,12)+line(375,410,1315,410)+line(375,510,1315,510)+text('£18k',318,415,12)+text('£16k',318,515,12)+graph+text('01 DEC',390,564,12)+text('08 DEC',1308,564,12,'text-anchor="end"')+text('Recent entries',300,622,26,'class="display"')+text('DESCRIPTION',300,659,11,'letter-spacing="1.1"')+text('TYPE',650,659,11,'letter-spacing="1.1"')+text('DATE',885,659,11,'letter-spacing="1.1"')+text('AMOUNT',1340,659,11,'letter-spacing="1.1" text-anchor="end"')+table+line(300,974,1340,974)+text('All amounts, entries and dates are fictional. Static application concept.',300,1017,14)))

// Application 3: cover and facing worksheet; no fictitious contact or claims.
await writeFile(path.join(root,'applications/03-onboarding-cover.svg'),svg(840,1188,'Arc Ledger onboarding document cover',rect(0,0,840,1188,paper)+lockup(54,64,308)+text('GETTING STARTED / 01',54,207,12,'letter-spacing="1.6"')+text('A clearer view',54,316,70,'class="display"')+text('starts here.',54,399,70,'class="display"')+rect(54,475,732,497,ink)+symbol(137,440,565,accent)+text('A clearer view of your business.',54,1040,27,'class="display"')+text('FICTIONAL PRODUCT CONCEPT / ONBOARDING STUDY',54,1126,12,'letter-spacing="1"')))
const worksheet = [
  ['01','Name your workspace','Use a name you recognize.'],
  ['02','Choose your reporting period','Start with the dates you need to understand.'],
  ['03','Review your opening entries','Match the source before you rely on a balance.'],
]
let steps=''
worksheet.forEach(([n,title,note],i)=>{const y=224+i*255;steps+=line(54,y-44,786,y-44)+text(n,54,y,16)+text(title,117,y,28,'class="display"')+text(note,117,y+43,17)+rect(117,y+82,665,66,'#E3E8D6')+text('Your notes',137,y+122,15)})
await writeFile(path.join(root,'applications/04-onboarding-worksheet.svg'),svg(840,1188,'Arc Ledger onboarding worksheet',rect(0,0,840,1188,paper)+lockup(54,54,234)+text('Set up with clarity.',54,140,45,'class="display"')+steps+line(54,1008,786,1008)+text('Your information belongs in a reviewed workflow.',54,1059,20,'class="display"')+text('Editable document artwork. These fields are illustrative, not connected.',54,1100,15)+text('02',760,1144,13)))

// Proposed rules live in this review sheet, outside the strict import metadata.
let samples = ''
for(const [i,size] of [32,24,16].entries()) for(const [j,bg] of [paper,ink].entries()) samples+=rect(58+i*170,196+j*110,140,88,bg)+symbol(80+i*170,218+j*110,size,j?paper:ink)+text(`${size}px`,123+i*170,249+j*110,13,`fill="${j?paper:ink}"`)
await writeFile(path.join(root,'optical-review.svg'),svg(1200,820,'Arc Ledger optical review — proposed rules, not approved',rect(0,0,1200,820,paper)+header('OPTICAL REVIEW / PROPOSED, NOT APPROVED','R1')+samples+wordmark(620,217,500)+wordmark(620,323,280)+wordmark(620,394,170)+line(48,474,1152,474)+text('Clear space proposal',48,530,27,'class="display"')+text('One 18-unit rail around complete signatures.',48,577,19)+text('Small-size observation',620,530,27,'class="display"')+text('At 16px the curved ends soften; open centre remains.',620,577,17)+text('No certified print minimum or wordmark minimum.',620,617,17)+text('Engine preflight remains unmeasured for authored masters.',48,723,18)+text('Inspect these samples at 100%; document scaling changes the apparent size.',48,763,15)))
const cards = [
  ['Selected study','concepts/01-paired-entries.svg'],['Rejected study','concepts/02-summed-columns.svg'],['App icon','applications/01-app-icon.svg'],['Product overview','applications/02-product-overview.svg'],['Onboarding cover','applications/03-onboarding-cover.svg'],['Onboarding worksheet','applications/04-onboarding-worksheet.svg'],['Optical review','optical-review.svg'],
]
await writeFile(path.join(root,'index.html'),`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Arc Ledger — authored identity study</title><style>${fontCss}*{box-sizing:border-box}body{margin:0;background:${paper};color:${ink};font:16px Body,sans-serif}main{max-width:1440px;margin:auto;padding:48px}h1{font:500 clamp(36px,6vw,76px) Display,sans-serif;letter-spacing:-.04em;margin:30px 0}p{max-width:760px;line-height:1.6}a{color:inherit}nav{display:flex;gap:24px;flex-wrap:wrap;margin:24px 0 48px}figure{margin:0 0 56px}img{display:block;width:100%;height:auto;border:1px solid #19232025}figcaption{padding:14px 0}small{font-size:14px}@media(max-width:600px){main{padding:24px}}</style><main><small>AUTHORED FICTIONAL CONCEPT / 10 DECEMBER 2026</small><h1>Paired entries.<br>One clear register.</h1><p>Arc Ledger connects two opposing posting tracks around one open register. The same square counters, rails and rounded outer corners connect symbol and original drawn lettering.</p><p>This is authored example artwork for the existing FRIDAY import workflow. Client approval, physical production and autonomous generation remain unproven.</p><nav><a href="README.md">Rationale &amp; provenance</a><a href="import/identity-study.json">Import manifest</a><a href="generate.mjs">Editable construction source</a></nav>${cards.map(([label,url])=>`<figure><a href="${url}"><img src="${url}" alt="${label} — Arc Ledger"></a><figcaption>${label} / editable SVG</figcaption></figure>`).join('')}</main></html>`)
const files = []
for (const [role,relative] of [['manifest','import/identity-study.json'],...Object.values(manifest.variants).flatMap(set=>['symbol','wordmark','horizontalLockup'].map(role=>[role,'import/'+set[role]]))]) {const bytes=await readFile(path.join(root,relative));files.push({role,file:relative,bytes:bytes.length,sha256:sha(bytes)})}
await writeFile(path.join(root,'source-record.json'),JSON.stringify({name:recipe.name,recipe,concept:'Paired entries',authorship:'Original manually specified symbol and uppercase glyph paths by Codex; reviewed fictional example, not autonomous product output.',fonts,files,applications:cards.filter(([,url])=>url.startsWith('applications/')).map(([label,file])=>({label,file})),limitations:['Vector application concepts; no photographic evidence.','Proposed optical rules only; engine preflight stays unmeasured.','No approved print or wordmark minimum.','Financial data are fictional.']},null,2)+'\n')
console.log(JSON.stringify({root,masters:6,importFiles:7,concepts:2,applicationSets:3,applicationPages:4,wordWidth},null,2))
