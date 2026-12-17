import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Original geometry authored for this fictional study. No font-outline tracing.
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const output = path.join(repo, 'scratch/brand-authored-studies-2026-12-10/field-notes');
const ink = '#292330';
const paper = '#F6F1E6';
const accent = '#E6AC66';
const sourceCommit = '83c62e30d87daa70216dab6b984d00d20d96d585';
const fontRoot = process.argv[2] || path.join(process.env.LOCALAPPDATA || '', 'FRIDAY/font-library/google-fonts-83c62e30d87d/ofl');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const xml = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const fonts = [
  { key: 'syne', family: 'FNDisplay', file: 'Syne[wght].ttf', weight: '400 800', hash: 'ce5ac77142a65cab2248a1a2ebb740b1d4d9c20b52488877d3ff664d1356104a', licenseHash: 'cc43cdce6f91c57989af8459341c276655e34224e954fa69c2ad700831a742d8' },
  { key: 'worksans', family: 'FNBody', file: 'WorkSans[wght].ttf', weight: '100 900', hash: 'f50f61f2ba738e239442d40bf1069adb195c224b6a5a73a581fc2f3ed62a9f63', licenseHash: '749aca05078664ce682dce1b1b10096ac397cb088c1a6df4e1bb56f0092a9272' },
];
for (const directory of ['import', 'fonts', 'sources']) await mkdir(path.join(here, directory), { recursive: true });
for (const directory of ['baseline', 'previews']) await mkdir(path.join(output, directory), { recursive: true });
let fontCss = '';
const readFontOriginal = async (font, kind) => {
  const name = kind === 'font' ? font.file : 'OFL.txt';
  if (process.argv[2]) return readFile(path.join(fontRoot, font.key, name));
  const bundled = path.join(here, 'fonts', kind === 'font' ? font.file : `${font.key}-OFL.txt`);
  try { return await readFile(bundled); }
  catch (error) {
    if (!(error instanceof Error) || error.code !== 'ENOENT') throw error;
    return readFile(path.join(fontRoot, font.key, name));
  }
};
for (const font of fonts) {
  const bytes = await readFontOriginal(font, 'font');
  const license = await readFontOriginal(font, 'license');
  if (sha(bytes) !== font.hash || sha(license) !== font.licenseHash) throw new Error(`Unexpected ${font.key} source bytes`);
  await writeFile(path.join(here, 'fonts', font.file), bytes);
  await writeFile(path.join(here, 'fonts', `${font.key}-OFL.txt`), license);
  fontCss += `@font-face{font-family:${font.family};font-style:normal;font-weight:${font.weight};src:url(data:font/ttf;base64,${bytes.toString('base64')}) format('truetype')}\n`;
}

const glyphs = {
  F: { w: 90, d: 'M0 0H90L74 22H22V49H75L59 71H22V120H0Z' },
  i: { w: 22, d: 'M0 2H22V24H0ZM0 38H22V120H0Z' },
  e: { w: 88, d: 'M87 82H22C24 97 34 104 49 104C60 104 69 100 79 93L88 108C76 118 63 123 47 123C18 123 0 104 0 77C0 51 18 31 45 31C72 31 87 50 87 76ZM22 66H65C63 53 56 48 45 48C33 48 25 54 22 66Z' },
  l: { w: 34, d: 'M0 0H22V96Q22 102 30 102H34V120H20Q0 120 0 100Z' },
  d: { w: 92, d: 'M70 0H92V120H72V109Q60 123 43 123C17 123 0 105 0 77C0 49 17 31 43 31Q60 31 70 43ZM70 77C70 59 60 50 47 50C31 50 22 61 22 77C22 94 31 104 47 104C60 104 70 94 70 77Z' },
  N: { w: 105, d: 'M0 120V0H22L83 83V0H105V120H83L22 37V120Z' },
  o: { w: 95, d: 'M95 77C95 105 77 123 47.5 123C18 123 0 105 0 77C0 49 18 31 47.5 31C77 31 95 49 95 77ZM73 77C73 60 64 50 47.5 50C31 50 22 60 22 77C22 94 31 104 47.5 104C64 104 73 94 73 77Z' },
  t: { w: 70, d: 'M16 8H38V35H70L54 55H38V92Q38 104 51 104H64V122H48Q16 122 16 94V55H0V35H16Z' },
  s: { w: 79, d: 'M75 42L64 57C56 51 48 48 39 48C28 48 22 52 22 58C22 64 28 67 42 70L48 72C68 77 79 84 79 98C79 114 64 123 41 123C25 123 10 118 0 108L11 93C20 101 31 106 42 106C53 106 59 103 59 97C59 91 52 88 38 85L31 83C12 78 2 70 2 57C2 41 17 31 40 31C54 31 67 35 75 42Z' },
};
const letters = [...'Field Notes'];
const after = [14, 14, 10, 10, 0, 0, 14, 8, 8, 10, 0];
let pen = 0;
const wordPaths = letters.map((letter, index) => {
  if (letter === ' ') { pen += 72; return ''; }
  const glyph = glyphs[letter];
  const value = `<path transform="translate(${pen} 0)" d="${glyph.d}"/>`;
  pen += glyph.w + after[index];
  return value;
}).join('');
const wordWidth = pen;
const symbolPaths = '<path d="M0 0H96L72 24H24V64L0 40Z"/><path d="M96 96H0L24 72H72V32L96 56Z"/>';
const alternativePaths = '<path fill-rule="evenodd" d="M12 0H60L84 24V96H12ZM30 18V78H66V34H50V18Z"/><path d="M36 42H60V50H36ZM36 58H60V66H36Z"/>';
const signature = (x, y, width, color = ink) => `<g transform="translate(${x} ${y}) scale(${width / wordWidth})" fill="${color}" fill-rule="evenodd">${wordPaths}</g>`;
const symbol = (x, y, size, color = ink, alternative = false) => `<g transform="translate(${x} ${y}) scale(${size / 96})" fill="${color}" fill-rule="evenodd">${alternative ? alternativePaths : symbolPaths}</g>`;
const txt = (value, x, y, size = 20, options = {}) => `<text x="${x}" y="${y}" fill="${options.fill || ink}" font-family="${options.family || 'FNBody'}" font-size="${size}" font-weight="${options.weight || 400}"${options.spacing ? ` letter-spacing="${options.spacing}"` : ''}${options.anchor ? ` text-anchor="${options.anchor}"` : ''}>${xml(value)}</text>`;
const lines = (values, x, y, size, options = {}) => values.map((value, index) => txt(value, x, y + index * (options.leading || size * 1.15), size, options)).join('');
const box = (x, y, width, height, fill) => `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}"/>`;
const rule = (x1, y, x2, color = ink) => `<path d="M${x1} ${y}H${x2}" stroke="${color}" stroke-width="1"/>`;
const head = (width, height, title, background = paper) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img"><title>${xml(title)}</title><desc>Original authored fictional Field Notes identity study. Editable vector concept; no photographic scene or client approval is implied. Supporting fonts: Syne and Work Sans, SIL OFL 1.1.</desc><style>${fontCss}</style>${box(0, 0, width, height, background)}`;
const end = '</svg>\n';
const artifacts = [];
const source = async (name, width, height, title, content, background = paper) => {
  const svg = head(width, height, title, background) + content + end;
  await writeFile(path.join(here, 'sources', `${name}.svg`), svg);
  artifacts.push({ name, width, height, title, source: `sources/${name}.svg`, sha256: sha(svg) });
};

const rationale = 'Second look: two opposing open frames hold one shared empty field. The 45-degree openings recur in the hand-constructed F and t terminals. Soft counters and deliberately unequal letter widths keep the studio human rather than technical. The symbol can become a framing device around culture and editorial content without turning into unrelated decoration.';
const manifest = {
  format: 'friday-identity-study', version: 1, name: 'Field Notes', rationale,
  provenance: { kind: 'authored', source: 'Original SVG symbol and Field Notes letter paths constructed by the FRIDAY Codex agent for this fictional 10 December 2026 study. Supporting Syne and Work Sans fonts are licensed originals and were not traced for the logo. Manually authored example, not autonomous engine generation or an approved client identity.' },
  variants: {},
};
for (const [variant, foreground, background] of [['primary', ink, paper], ['reverse', paper, ink]]) {
  const master = (width, height, title, geometry) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><title>${title}</title><g fill="${foreground}" fill-rule="evenodd">${geometry}</g></svg>\n`;
  const files = {
    symbol: [`${variant}-symbol.svg`, master(96, 96, `Field Notes ${variant} symbol`, symbolPaths)],
    wordmark: [`${variant}-wordmark.svg`, master(wordWidth, 123, `Field Notes ${variant} drawn wordmark`, wordPaths)],
    horizontalLockup: [`${variant}-horizontal-lockup.svg`, master(wordWidth + 159, 123, `Field Notes ${variant} horizontal lockup`, `<g transform="scale(1.28125)">${symbolPaths}</g><g transform="translate(159 0)">${wordPaths}</g>`)],
  };
  const values = { background };
  for (const [role, [filename, svg]] of Object.entries(files)) {
    await writeFile(path.join(here, 'import', filename), svg);
    values[role] = filename;
  }
  manifest.variants[variant] = values;
}
await writeFile(path.join(here, 'import/identity-study.json'), JSON.stringify(manifest, null, 2) + '\n');

await source('study-01-page-tab', 1500, 1050, 'Field Notes concept A — page tab, rejected',
  txt('FIELD NOTES / STUDY A', 64, 66, 18, { spacing: 2 }) + txt('Page tab', 64, 158, 72, { family: 'FNDisplay', weight: 700 }) +
  txt('A record of what we notice.', 66, 205, 24) + symbol(100, 322, 320, ink, true) + signature(540, 408, 860) +
  rule(64, 750, 1436) + txt('REJECTED DIRECTION', 64, 806, 15, { spacing: 2, weight: 600 }) +
  lines(['A folded sheet gives an immediate editorial cue, but reads as a stationery service.', 'The inset rules become noise at small sizes. The drawing has less in common with', 'the open lettering and offers a weaker framing device for cultural work.'], 64, 856, 24, { leading: 36 }) +
  txt('Unapproved fictional concept. Original geometry; not a traced reference or installed-font outline.', 64, 1004, 16));

await source('study-02-second-look', 1500, 1050, 'Field Notes concept B — Second look, selected',
  txt('FIELD NOTES / STUDY B', 64, 66, 18, { spacing: 2 }) + txt('Second look', 64, 158, 72, { family: 'FNDisplay', weight: 700 }) +
  txt('A shared field, held open.', 66, 205, 24) + symbol(96, 330, 320) + signature(540, 408, 860) +
  rule(64, 750, 1436) + txt('SELECTED FOR DEVELOPMENT', 64, 806, 15, { spacing: 2, weight: 600 }) +
  lines(['Two opposing frames leave room for another point of view. Diagonal openings', 'return in the F and t, while round counters balance the square symbol. The device', 'can hold an image, a programme or a thought without becoming a new logo.'], 64, 856, 24, { leading: 36 }) +
  txt('Unapproved fictional concept. Drawn wordmark paths; supporting text uses exact licensed Syne / Work Sans.', 64, 1004, 16));

await source('01-business-card-front', 1004, 591, 'Field Notes business card — front',
  symbol(58, 54, 70) + txt('Independent creative studio', 946, 76, 18, { anchor: 'end' }) +
  lines(['Ideas worth paying', 'attention to.'], 58, 225, 39, { family: 'FNDisplay', weight: 600, leading: 46 }) +
  signature(58, 383, 888) + txt('ART / CULTURE / PEOPLE', 58, 551, 13, { spacing: 1.8 }) + txt('FICTIONAL STUDIO · CONCEPT ONLY', 946, 551, 11, { anchor: 'end' }));

await source('02-business-card-back', 1004, 591, 'Field Notes business card — reverse contact side',
  symbol(58, 54, 70, paper) + txt('Say hello.', 58, 222, 64, { family: 'FNDisplay', fill: paper, weight: 600 }) +
  txt('Mira Cole', 58, 322, 26, { fill: paper, weight: 600 }) + txt('Creative director', 58, 356, 18, { fill: paper }) +
  txt('studio@example.invalid', 58, 445, 24, { fill: paper }) + txt('fieldnotes.example.invalid', 58, 480, 18, { fill: paper }) +
  box(692, 54, 254, 438, accent) + symbol(723, 85, 192) +
  txt('Look again.', 723, 391, 25, { family: 'FNDisplay', weight: 600 }) + txt('Find something new.', 723, 427, 19) +
  txt('FICTIONAL CONTACT DETAILS · CONCEPT ONLY', 58, 551, 11, { fill: paper, spacing: 1.3 }), ink);

await source('03-cultural-programme-poster', 1188, 1680, 'Field Notes cultural programme — Look again',
  signature(64, 57, 402) + txt('AN OBSERVATION SERIES / 01', 1124, 84, 18, { anchor: 'end', spacing: 1.2 }) +
  rule(64, 148, 1124) + lines(['Look again.', 'Find something', 'new.'], 56, 290, 113, { family: 'FNDisplay', weight: 700, leading: 129 }) +
  box(64, 658, 1060, 622, accent) + `<clipPath id="poster-field"><rect x="64" y="658" width="1060" height="622"/></clipPath><g clip-path="url(#poster-field)">${symbol(-67, 565, 956)}${box(620, 658, 504, 622, accent)}${lines(['06—08', 'MAR 2027'], 690, 794, 63, { family: 'FNDisplay', weight: 600, leading: 76 })}${lines(['Artist talks.', 'Film screenings.', 'Open studios.'], 690, 1095, 30, { leading: 43 })}</g>` +
  txt('A programme for artists and curious people.', 64, 1341, 25, { family: 'FNDisplay', weight: 600 }) +
  rule(64, 1380, 1124) +
  txt('06.03 / 18:00', 64, 1425, 18, { weight: 600 }) + txt('Looking closer', 397, 1425, 22, { weight: 600 }) + txt('Artist conversation', 1124, 1425, 18, { anchor: 'end' }) +
  txt('07.03 / 19:00', 64, 1482, 18, { weight: 600 }) + txt('The overlooked city', 397, 1482, 22, { weight: 600 }) + txt('Film programme', 1124, 1482, 18, { anchor: 'end' }) +
  txt('08.03 / 14:00', 64, 1539, 18, { weight: 600 }) + txt('Notes in progress', 397, 1539, 22, { weight: 600 }) + txt('Open studio', 1124, 1539, 18, { anchor: 'end' }) +
  rule(64, 1577, 1124) + txt('Fictional cultural programme · vector artwork concept · venue and ticketing to be agreed', 64, 1628, 15));

await source('04-case-study-cover', 1100, 1420, 'Field Notes case study — After Hours cover',
  txt('FIELD NOTES / SELECTED WORK', 56, 65, 16, { spacing: 1.7 }) + txt('01', 1044, 65, 18, { anchor: 'end' }) +
  lines(['After', 'Hours.'], 48, 253, 166, { family: 'FNDisplay', weight: 700, leading: 157 }) +
  txt('A cultural programme that invites a second look.', 56, 493, 23) +
  box(56, 552, 988, 622, accent) + `<clipPath id="cover-field"><rect x="56" y="552" width="988" height="622"/></clipPath><g clip-path="url(#cover-field)">${symbol(299, 458, 813)}${box(56, 1023, 400, 151, paper)}${txt('Culture after closing time.', 85, 1114, 25, { family: 'FNDisplay', weight: 600 })}</g>` +
  signature(56, 1252, 590) + txt('STRATEGY / IDENTITY / EDITORIAL', 1044, 1288, 13, { anchor: 'end', spacing: 1 }) +
  txt('FICTIONAL CASE STUDY / VECTOR CONCEPT', 56, 1372, 12, { spacing: 1.1 }) + txt('2027', 1044, 1372, 16, { anchor: 'end' }));

await source('05-case-study-spread', 2200, 1420, 'Field Notes case study — editable editorial spread',
  txt('AFTER HOURS / CULTURAL PROGRAMME', 56, 65, 15, { spacing: 1.2 }) + txt('FIELD NOTES / CASE STUDY 01', 2144, 65, 15, { anchor: 'end', spacing: 1.2 }) +
  rule(56, 98, 1044) + rule(1156, 98, 2144) +
  txt('01 / THE IDEA', 56, 169, 16, { spacing: 1.6, weight: 600 }) +
  lines(['Giving the', 'overlooked', 'a stage.'], 48, 340, 119, { family: 'FNDisplay', weight: 700, leading: 122 }) +
  lines(['After Hours is a fictional cultural programme for people', 'who are curious about what happens beyond the obvious.', 'The brief asks a small series of talks, films and open', 'studios to feel like one invitation.'], 56, 738, 23, { leading: 35 }) +
  lines(['The identity leaves a field open. Opposing frames create', 'a place to hold a new point of view; the same angled', 'openings shape the studio’s drawn wordmark. Warm', 'paper and amber make room for a wide range of work.'], 56, 946, 23, { leading: 35 }) +
  txt('A consistent frame. A different perspective each time.', 56, 1215, 25, { family: 'FNDisplay', weight: 600 }) +
  box(1156, 154, 988, 763, ink) + symbol(1222, 219, 150, paper) +
  lines(['Look again.', 'Find something', 'new.'], 1220, 509, 89, { family: 'FNDisplay', fill: paper, weight: 600, leading: 96 }) +
  txt('06—08 MAR 2027', 1222, 823, 31, { fill: accent, family: 'FNDisplay', weight: 600 }) +
  txt('02 / PROGRAMME LANGUAGE', 1156, 1000, 15, { spacing: 1.2, weight: 600 }) +
  lines(['Clear invitations, a stable information grid and one graphic', 'gesture let the cultural work lead. This spread shows', 'editable vector applications, not fabricated photography.'], 1156, 1054, 23, { leading: 35 }) +
  symbol(1156, 1212, 82) + signature(1280, 1223, 520) +
  rule(56, 1325, 1044) + rule(1156, 1325, 2144) +
  txt('FICTIONAL CULTURAL PROGRAMME / UNAPPROVED CONCEPT', 56, 1370, 12, { spacing: 1 }) + txt('02', 1044, 1370, 16, { anchor: 'end' }) + txt('VECTOR SOURCE / SYNE + WORK SANS', 1156, 1370, 12, { spacing: 1 }) + txt('03', 2144, 1370, 16, { anchor: 'end' }));

let optical = txt('FIELD NOTES / OPTICAL REVIEW', 56, 62, 17, { spacing: 1.6 }) +
  txt('A shared field, at working size.', 56, 149, 58, { family: 'FNDisplay', weight: 600 }) +
  txt('Native CSS-pixel samples. These observations are not an approved minimum-size standard.', 56, 195, 21);
for (const [row, color, background] of [[0, ink, paper], [1, paper, ink]]) {
  const y = 258 + row * 172;
  optical += box(56, y, 1388, 148, background) + txt(row ? 'REVERSE' : 'PRIMARY', 82, y + 43, 14, { fill: color, spacing: 1.4 });
  for (const [index, size] of [32, 24, 16].entries()) {
    const x = 352 + index * 280;
    optical += symbol(x, y + 36, size, color) + txt(`${size}px`, x + 60, y + 56, 20, { fill: color });
  }
}
optical += rule(56, 647, 1444) + txt('DRAWN LETTERING / 260 PX', 56, 701, 14, { spacing: 1.4 }) + signature(56, 737, 260) +
  txt('DRAWN LETTERING / 720 PX', 56, 850, 14, { spacing: 1.4 }) + signature(56, 890, 720) +
  txt('PROPOSED CLEAR SPACE', 56, 1078, 14, { spacing: 1.4 }) + symbol(1100, 1018, 180) +
  `<path d="M1055 973H1325V1243H1055Z" fill="none" stroke="${ink}" stroke-dasharray="6 6"/>` +
  lines(['Study proposal: one bar thickness around a complete signature.', 'The 16px symbol keeps a 4px bar and an open centre in this vector sample.', 'Lettering should be reviewed at its destination size; the 260px sample is', 'readable on screen, but small printed contact text still needs a physical proof.', 'Engine clear-space and minimum-size metadata remain unmeasured.'], 56, 1125, 22, { leading: 34 }) +
  txt('Unapproved optical proposal. No print test, client approval or trademark clearance has occurred.', 56, 1375, 15);
await source('06-optical-review', 1500, 1420, 'Field Notes native-size symbol and drawn lettering review', optical);

const matrix = JSON.parse(await readFile(path.join(repo, 'scratch/brand-directional-layouts-2026-12-10/brief-matrix-v4/report.json'), 'utf8'));
const findCreator = (value) => {
  if (!value || typeof value !== 'object') return undefined;
  if (value.id === 'creator') return value;
  for (const child of Object.values(value)) {
    const found = findCreator(child);
    if (found) return found;
  }
  return undefined;
};
const recipeSource = findCreator(matrix);
if (!recipeSource) throw new Error('Exact creator baseline record missing');
const importHashes = [];
for (const filename of ['identity-study.json', ...Object.keys(manifest.variants).flatMap(variant => ['symbol', 'wordmark', 'horizontalLockup'].map(role => manifest.variants[variant][role]))]) {
  const bytes = await readFile(path.join(here, 'import', filename));
  importHashes.push({ file: `import/${filename}`, bytes: bytes.length, sha256: sha(bytes) });
}
await writeFile(path.join(here, 'source-record.json'), JSON.stringify({
  name: 'Field Notes', recipe: recipeSource.recipe, concept: 'Second look',
  authorship: 'Original manually specified opposing-frame symbol and mixed-case Field Notes letter paths by the FRIDAY Codex agent. Fictional, unapproved, manually authored example; not autonomous engine generation.',
  fonts: recipeSource.fonts.map((font, index) => ({ ...font, file: `fonts/${fonts[index].file}`, license: { ...font.license, file: `fonts/${fonts[index].key}-OFL.txt` } })),
  importFiles: importHashes,
  proposedRules: { clearSpace: 'One bar thickness; unapproved proposal only.', minimumSize: 'Unmeasured. Native 16/24/32px symbols reviewed on screen; no physical proof.' },
}, null, 2) + '\n');
const baseline = [];
for (const name of ['01-identity-board', '03-digital', '04-campaign']) {
  for (const extension of ['svg', 'png']) {
    const filename = `${name}.${extension}`;
    const src = path.join(repo, 'scratch/brand-directional-layouts-2026-12-10/brief-matrix-v4/creator', filename);
    const bytes = await readFile(src);
    await copyFile(src, path.join(output, 'baseline', filename));
    baseline.push({ filename, sha256: sha(bytes), source: `scratch/brand-directional-layouts-2026-12-10/brief-matrix-v4/creator/${filename}` });
  }
}
await writeFile(path.join(here, 'construction.json'), JSON.stringify({
  name: 'Field Notes', selected: 'Second look', status: 'authored fictional unapproved concept', palette: { ink, paper, accent },
  symbol: { viewBox: [0, 0, 96, 96], paths: symbolPaths, bar: 24, opening: 'opposing 45-degree terminals' },
  lettering: { viewBox: [0, 0, wordWidth, 123], glyphs, advances: after, wordSpace: 72, source: 'Original manually constructed path geometry; not a font outline.' },
  proposedClearSpace: 'One bar thickness; unapproved, not written to engine metadata.',
}, null, 2) + '\n');
await writeFile(path.join(here, 'provenance.json'), JSON.stringify({
  authored: '2026-12-10', name: 'Field Notes', recipeSource, baseline, fonts: fonts.map(({ key, family, file, weight, hash, licenseHash }) => ({ key, familyAlias: family, file, weight, sha256: hash, license: 'OFL-1.1', licenseSha256: licenseHash, sourceUrl: `https://github.com/google/fonts/tree/${sourceCommit}/ofl/${key}` })),
  references: [
    { source: 'wanted result/INOVA Brandscape _ Modern Blue Brand Identity & Logo Desig.jpg', use: 'Reviewed relationship between a symbol, custom lettering and varied applications. No reference glyphs, blue palette, loop mark or layout copied.' },
    { source: 'https://21st.dev/@ibrandify/components/editorial-service-list', use: 'Screen-catalog hierarchy reference only; source retrieval quota locked. No imported component code.' },
    { source: 'https://ui.watermelon.sh/block/hero-14', use: 'Retrieved and rejected: luminous AI website hero is unsuitable for a print identity. No imported code.' },
  ], artifacts,
}, null, 2) + '\n');

const appRoot = '../../../examples/brand-identity-studies/field-notes';
const gallery = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Field Notes — authored identity study</title><style>${fontCss}*{box-sizing:border-box}body{margin:0;background:${paper};color:${ink};font-family:FNBody,sans-serif}main{max-width:1512px;margin:auto;padding:56px}header{border-bottom:1px solid ${ink};padding-bottom:40px;margin-bottom:40px}h1{font-family:FNDisplay,sans-serif;font-size:clamp(40px,6vw,80px);letter-spacing:-.05em;margin:22px 0}p{max-width:850px;font-size:19px;line-height:1.55}a{color:inherit}small{font-size:13px;letter-spacing:.08em}section{margin:64px 0}h2{font-family:FNDisplay,sans-serif;font-size:34px;font-weight:600;margin:0 0 20px}.pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:24px}img{display:block;max-width:100%;height:auto;box-shadow:0 10px 30px #29233018}figure{margin:0;min-width:0}a{overflow-wrap:anywhere}figcaption{font-size:15px;line-height:1.5;margin:16px 0 28px}.full{width:100%}.poster{width:100%;max-width:780px}.cover{width:100%;max-width:690px}.baseline{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}.baseline img{width:100%}footer{padding:36px 0;border-top:1px solid ${ink};font-size:15px;line-height:1.7}@media(max-width:700px){main{padding:24px}.pair,.baseline{grid-template-columns:minmax(0,1fr)}section{margin:42px 0}}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto}}</style><main><header><small>FIELD NOTES / AUTHORED FICTIONAL STUDY / 10 DECEMBER 2026</small><h1>A shared field,<br>held open.</h1><p>${xml(rationale)}</p><p>Original symbol and lettering, with three editable application sets. These are vector concepts and fictional content. Their import/adopt/export workflow is verified separately; they do not prove autonomous identity generation or a 10/10 score.</p><a href="${appRoot}/README.md">Rationale, authorship and limitations</a> · <a href="${appRoot}/import/identity-study.json">Import manifest</a></header><section><h2>The identity, before the applications.</h2><div class="pair">${['study-01-page-tab','study-02-second-look'].map(name => `<figure><a href="${appRoot}/sources/${name}.svg"><img src="${appRoot}/sources/${name}.svg" alt="${name === 'study-01-page-tab' ? 'Rejected page-tab construction' : 'Selected opposing frame and hand drawn lettering'}"></a><figcaption>${name === 'study-01-page-tab' ? 'A / Page tab. Rejected for a literal stationery cue and weak small-size detail.' : 'B / Second look. Selected for a shared negative field and a diagonal repeated in the lettering.'}</figcaption></figure>`).join('')}</div></section><section><h2>01 / Business cards</h2><div class="pair">${['01-business-card-front','02-business-card-back'].map(name => `<a href="${appRoot}/sources/${name}.svg"><img src="${appRoot}/sources/${name}.svg" alt="${name}"></a>`).join('')}</div><p>Front and contact side share one symbol, one drawn name and an editorial rhythm. The contact details are deliberately fictional.</p></section><section><h2>02 / Cultural programme</h2><a href="${appRoot}/sources/03-cultural-programme-poster.svg"><img class="poster" src="${appRoot}/sources/03-cultural-programme-poster.svg" alt="Look again cultural programme poster"></a><p>The frame enlarges into programme artwork; the complete studio signature remains distinct from the expressive crop. All dates and events are fictional.</p></section><section><h2>03 / Editorial case study</h2><a href="${appRoot}/sources/04-case-study-cover.svg"><img class="cover" src="${appRoot}/sources/04-case-study-cover.svg" alt="After Hours case study cover"></a><p>After Hours: an invented cultural programme, presented as a cover and a two-page editorial spread.</p><a href="${appRoot}/sources/05-case-study-spread.svg"><img class="full" src="${appRoot}/sources/05-case-study-spread.svg" alt="After Hours editorial spread"></a></section><section><h2>Optical review</h2><a href="${appRoot}/sources/06-optical-review.svg"><img class="full" src="${appRoot}/sources/06-optical-review.svg" alt="Native 32, 24 and 16 pixel symbol samples and lettering widths"></a><p>Open the full-size source to inspect native pixel sizes. Clear space is a proposal; minimum-size and clearance metadata remain unmeasured. Screen inspection is not a physical print proof.</p></section><section><h2>Unchanged v4 baseline</h2><div class="baseline">${['01-identity-board','03-digital','04-campaign'].map(name => `<a href="baseline/${name}.svg"><img src="baseline/${name}.png" alt="Unchanged ${name} baseline"></a>`).join('')}</div><p>The exact palette, brief and licensed font bytes are retained. The new masters are manually authored paths; the baseline shows the earlier fixed construction.</p></section><footer>Supporting type: Syne and Work Sans, SIL OFL 1.1. Exact source hashes and licenses are packaged with the study.<br>Reference reviewed: supplied INOVA image. Catalogs searched: <a href="https://21st.dev/@ibrandify/components/editorial-service-list">21st editorial service list</a> and <a href="https://ui.watermelon.sh/block/hero-14">Watermelon hero-14</a>. No catalog source was copied.<br>Unapproved concept. No trademark clearance, production contact details, photography, physical print proof or market-leadership claim.</footer></main></html>`;
await writeFile(path.join(output, 'index.html'), gallery);
await writeFile(path.join(output, 'artifact-index.json'), JSON.stringify({ name: 'Field Notes', sourceRoot: 'examples/brand-identity-studies/field-notes', wordWidth, artifacts, baseline }, null, 2) + '\n');
console.log(JSON.stringify({ name: 'Field Notes', importFiles: 7, applicationSets: 3, sourceSheets: artifacts.length, wordWidth, output: path.relative(repo, output), verifiedFontHashes: fonts.map(font => font.hash) }, null, 2));
