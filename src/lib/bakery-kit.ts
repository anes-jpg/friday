import { strToU8, zipSync } from "fflate"
import { z } from "zod"
import type { IdentityLogoSource } from "./brand-identity-kit"
import { assessDesignProfileReadiness, buildDesignProfileDocuments, reconcileDesignProfileExport, snapshotDesignProfile, type DesignProfileSnapshot } from "./brand-design-profile"

export const BAKERY_DIRECTIONS = ["daily-mill", "market-garden", "after-dark"] as const
export type BakeryDirectionId = (typeof BAKERY_DIRECTIONS)[number]

export const bakeryKitRecipeSchema = z.object({
  name: z.string().max(48),
  tagline: z.string().max(80),
  featuredBread: z.string().max(52),
  direction: z.enum(BAKERY_DIRECTIONS),
})
export type BakeryKitInput = z.infer<typeof bakeryKitRecipeSchema>

export interface BakeryDirection {
  id: BakeryDirectionId
  name: string
  note: string
  paper: string
  panel: string
  ink: string
  accent: string
  leaf: string
  honey: string
}

export interface BakeryApplication {
  id: string
  title: string
  subtitle: string
  filename: string
  alt: string
  svg: string
}

export interface BakeryKit {
  input: BakeryKitInput
  direction: BakeryDirection
  applications: BakeryApplication[]
  originalLogo?: IdentityLogoSource
}

export const BAKERY_DIRECTION_OPTIONS: readonly BakeryDirection[] = [
  { id: "daily-mill", name: "Daily Mill", note: "Oat paper · fired clay · quiet olive", paper: "#F0E5D2", panel: "#FCF9F2", ink: "#302B25", accent: "#A84F38", leaf: "#5F674C", honey: "#C89E61" },
  { id: "market-garden", name: "Market Garden", note: "Sage paper · deep leaf · tomato skin", paper: "#E5E7D8", panel: "#F8F7ED", ink: "#2C3931", accent: "#AD573D", leaf: "#566E55", honey: "#C7A468" },
  { id: "after-dark", name: "After Dark", note: "Cocoa ink · warm ivory · toasted copper", paper: "#E9DFD0", panel: "#F7F0E5", ink: "#292522", accent: "#B55D40", leaf: "#596154", honey: "#D4B374" },
]

const directionFor = (id: BakeryDirectionId): BakeryDirection => BAKERY_DIRECTION_OPTIONS.find(option => option.id === id) || BAKERY_DIRECTION_OPTIONS[0]

function cleanLine(value: string, max: number, fallback: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) || fallback
}

function xml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;")
}

const MAX_LOGO_BYTES = 12_000_000

function checkedLogo(source: IdentityLogoSource): IdentityLogoSource {
  if (!["image/png", "image/jpeg", "image/webp", "image/svg+xml"].includes(source.mime)) throw new Error("Choose a PNG, JPEG, WebP or SVG logo.")
  if (!source.dataUrl.startsWith(`data:${source.mime}`) || !/^data:image\/(?:png|jpeg|webp|svg\+xml)(?:;charset=[\w-]+)?(?:;base64)?,/i.test(source.dataUrl)) throw new Error("The logo must be an embedded image data URL.")
  if (source.dataUrl.length > MAX_LOGO_BYTES * 1.5) throw new Error("Choose a logo below 12 MB.")
  let bytes: Uint8Array
  try {
    const separator = source.dataUrl.indexOf(",")
    const header = source.dataUrl.slice(0, separator)
    const encoded = source.dataUrl.slice(separator + 1)
    bytes = /;base64$/i.test(header)
      ? Uint8Array.from(atob(encoded), character => character.charCodeAt(0))
      : strToU8(decodeURIComponent(encoded))
  } catch { throw new Error("The embedded logo could not be read.") }
  if (!bytes.length || bytes.byteLength > MAX_LOGO_BYTES) throw new Error("Choose a non-empty logo below 12 MB.")
  if (source.bytes && (source.bytes.length !== bytes.length || source.bytes.some((value, index) => value !== bytes[index]))) throw new Error("The logo file bytes do not match its embedded preview.")
  return { dataUrl: source.dataUrl, name: cleanLine(source.name, 240, "Original logo"), mime: source.mime, bytes }
}

function originalDefinition(source?: IdentityLogoSource): string {
  return source ? `<defs><symbol id="identity-original"><title>${xml(source.name)}</title><image href="${xml(source.dataUrl)}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet"/></symbol></defs>` : ""
}

function originalLogo(cx: number, cy: number, width: number, height: number): string {
  return `<use data-identity-asset="original" href="#identity-original" x="${cx - width / 2}" y="${cy - height / 2}" width="${width}" height="${height}"/>`
}

function lines(direction: BakeryDirection): string {
  return `<defs>
    <linearGradient id="paper" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${direction.panel}"/><stop offset="1" stop-color="${direction.paper}"/></linearGradient>
    <linearGradient id="bread" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#E8BE78"/><stop offset="1" stop-color="#B96837"/></linearGradient>
    <linearGradient id="glass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".72"/><stop offset="1" stop-color="#D8CEBD" stop-opacity=".24"/></linearGradient>
    <pattern id="grain" width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="3" cy="8" r="1" fill="${direction.ink}" opacity=".08"/><circle cx="18" cy="22" r="1.2" fill="${direction.ink}" opacity=".055"/><path d="M8 19l4-1" stroke="${direction.ink}" stroke-opacity=".045"/></pattern>
    <filter id="lift" color-interpolation-filters="sRGB" x="-25%" y="-25%" width="150%" height="160%"><feGaussianBlur in="SourceAlpha" stdDeviation="22"/><feOffset dy="22"/><feComponentTransfer><feFuncA type="linear" slope=".19"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="9"/></filter>
  </defs>`
}

function frame(direction: BakeryDirection, title: string, content: string, source?: IdentityLogoSource): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900" role="img" aria-labelledby="title desc">
    <title id="title">${xml(title)}</title><desc id="desc">Coordinated bakery identity application artwork. ${xml(direction.name)} color direction.</desc>
    ${lines(direction)}${originalDefinition(source)}
    <rect width="1200" height="900" fill="${direction.paper}"/><rect width="1200" height="900" fill="url(#grain)"/>
    <g font-family="Manrope, Arial, sans-serif" fill="${direction.ink}">
      <text x="66" y="66" font-size="15" font-weight="700" letter-spacing="4">BAKERY IDENTITY  /  APPLICATION STUDY</text>
      <text x="1134" y="66" text-anchor="end" font-size="15" letter-spacing="2">${xml(direction.name.toUpperCase())}</text>
      <path d="M66 91H1134" stroke="${direction.ink}" stroke-opacity=".23"/>
      ${content}
      <path d="M66 835H1134" stroke="${direction.ink}" stroke-opacity=".23"/>
      <text x="66" y="868" font-size="13" letter-spacing="3">${xml(title.toUpperCase())}</text>
      <text x="1134" y="868" text-anchor="end" font-size="13" letter-spacing="2">ARTISAN BREAD  ·  IDENTITY SYSTEM</text>
    </g>
  </svg>`
}

function bakeryMark(direction: BakeryDirection, cx: number, cy: number, scale = 1, monochrome = false): string {
  const accent = monochrome ? direction.ink : direction.accent
  const leaf = monochrome ? direction.ink : direction.leaf
  const marks: Record<BakeryDirectionId, string> = {
    "daily-mill": `<path d="M-25 19C-34-3-18-29 2-35C22-29 37-3 28 19C16 29-12 29-25 19Z" fill="${monochrome ? "none" : direction.paper}" stroke="${accent}"/>
      <path d="M-14 3C-7-2 7-2 14 3M-15 10C-7 5 7 5 15 10" stroke="${accent}"/><path d="M0-31V-20M-5-25H5" stroke="${leaf}"/>`,
    "market-garden": `<path d="M0 25C-1 8-1-7 0-26M0-11C-20-6-25-19-23-30C-10-30-2-24 0-15M0-4C18-1 24-12 24-24C12-26 4-21 0-11" stroke="${leaf}"/>
      <path d="M-19-31C-9-36-3-33 0-28C3-37 13-39 20-34C18-24 9-21 0-24C-8-20-17-22-19-31Z" fill="${monochrome ? "none" : accent}" fill-opacity=".16" stroke="${accent}"/><path d="M-23 28H24" stroke="${direction.ink}" stroke-width="2"/>`,
    "after-dark": `<path d="M-29 21V-5C-29-20-17-32 0-32C17-32 29-20 29-5V21Z" fill="${monochrome ? "none" : direction.paper}" stroke="${accent}"/>
      <path d="M-17 20V0C-17-9-9-17 0-17C9-17 17-9 17 0V20" stroke="${leaf}"/><path d="M0-35L3-28L10-28L5-23L7-16L0-20L-7-16L-5-23L-10-28L-3-28Z" fill="${monochrome ? "none" : direction.honey}" stroke="${monochrome ? accent : direction.honey}"/><path d="M-18 26H18" stroke="${direction.ink}" stroke-width="2"/>`,
  }
  return `<g transform="translate(${cx} ${cy}) scale(${scale})" fill="none" stroke="${accent}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">${marks[direction.id]}</g>`
}

function breadLoaf(direction: BakeryDirection, x: number, y: number, scale = 1): string {
  return `<g transform="translate(${x} ${y}) scale(${scale})">
    <ellipse cx="0" cy="150" rx="150" ry="27" fill="${direction.ink}" opacity=".18" filter="url(#soft)"/>
    <path d="M-145 101C-149 36-101-13-30-22C-4-64 50-69 80-32C126-22 154 21 150 72C146 120 100 146 17 146C-59 146-128 136-145 101Z" fill="url(#bread)" stroke="#99522F" stroke-width="4"/>
    <path d="M-87 55C-66 25-45 15-20 7M-29 70C-8 39 13 28 42 19M32 83C52 54 73 42 101 35" fill="none" stroke="#FFE3AF" stroke-width="13" stroke-linecap="round" opacity=".88"/>
    <path d="M-87 55C-66 25-45 15-20 7M-29 70C-8 39 13 28 42 19M32 83C52 54 73 42 101 35" fill="none" stroke="#AF643B" stroke-width="2" stroke-linecap="round" opacity=".55"/>
    <path d="M-134 91C-114 123-72 134-32 137" fill="none" stroke="#F3D49A" stroke-width="3" opacity=".56"/>
  </g>`
}

function badge(direction: BakeryDirection, cx: number, cy: number, radius = 108, source?: IdentityLogoSource): string {
  return `<g>
    <circle cx="${cx}" cy="${cy}" r="${radius + 9}" fill="${direction.panel}" stroke="${direction.honey}" stroke-width="2"/>
    <circle cx="${cx}" cy="${cy}" r="${radius}" fill="${direction.panel}" stroke="${direction.ink}" stroke-opacity=".48" stroke-width="1.5"/>
    ${source ? originalLogo(cx, cy - 25, radius * 1.5, radius * .7) : bakeryMark(direction, cx, cy - 25, .78)}
    <path d="M${cx - 57} ${cy + 34}H${cx + 57}" stroke="${direction.accent}" stroke-width="1.5"/>
    <text x="${cx}" y="${cy + 57}" text-anchor="middle" font-family="Georgia, serif" font-size="16" font-weight="700" letter-spacing="2" fill="${direction.ink}">BAKED WITH CARE</text>
  </g>`
}

function applicationBag(kit: BakeryKitInput, direction: BakeryDirection, source?: IdentityLogoSource): string {
  const name = xml(kit.name)
  return frame(direction, "The daily loaf · paper bag", `
    <text x="74" y="157" font-size="14" letter-spacing="3" fill="${direction.accent}">01  /  TAKEAWAY</text>
    <text x="74" y="224" font-family="Georgia, serif" font-size="54" font-weight="700" letter-spacing="-1">A good day</text>
    <text x="74" y="282" font-family="Georgia, serif" font-size="54" font-weight="700" letter-spacing="-1">starts here.</text>
    <text x="74" y="326" font-size="17" fill="${direction.ink}" opacity=".72">${xml(kit.tagline)}</text>
    <ellipse cx="799" cy="728" rx="251" ry="38" fill="${direction.ink}" opacity=".20" filter="url(#soft)"/>
    <path d="M650 286C655 179 721 165 777 165C834 165 902 179 907 286" fill="none" stroke="${direction.ink}" stroke-width="25" opacity=".82"/>
    <path d="M590 272L962 272L932 745L616 745Z" fill="url(#paper)" stroke="${direction.ink}" stroke-opacity=".16" stroke-width="2" filter="url(#lift)"/>
    <path d="M620 292H938L921 711L638 711Z" fill="url(#grain)" opacity=".85"/>
    <path d="M590 272L628 309L638 711M962 272L925 309L921 711" fill="none" stroke="${direction.ink}" stroke-opacity=".13" stroke-width="2"/>
    ${source ? originalLogo(775, 438, 274, 118) : `${bakeryMark(direction, 775, 407, .7)}
    <text x="776" y="490" text-anchor="middle" textLength="274" lengthAdjust="spacingAndGlyphs" font-family="Georgia, serif" font-size="34" font-weight="700" fill="${direction.ink}">${name}</text>`}
    <path d="M688 511H864" stroke="${direction.accent}" stroke-width="2"/>
    <text x="776" y="543" text-anchor="middle" font-size="13" letter-spacing="3" fill="${direction.ink}">BREAD  ·  PASTRY  ·  COFFEE</text>
    <path d="M687 623C722 572 815 572 850 623C846 659 817 680 768 680C720 680 691 657 687 623Z" fill="url(#bread)" stroke="#99522F" stroke-width="3"/>
    <path d="M724 623L747 598M763 627L783 599M801 631L819 608" stroke="#FFE3AF" stroke-width="9" stroke-linecap="round"/>
    <path d="M751 623L766 605M790 628L804 612" stroke="#A75935" stroke-width="2"/>
    <text x="74" y="632" font-family="Georgia, serif" font-size="30" fill="${direction.ink}">${xml(kit.featuredBread)}</text>
    <text x="74" y="669" font-size="14" letter-spacing="2" fill="${direction.ink}" opacity=".72">SIGNATURE LOAF  ·  NO. 01</text>
    <circle cx="1075" cy="205" r="5" fill="${direction.accent}"/><circle cx="1098" cy="205" r="5" fill="${direction.leaf}"/><circle cx="1121" cy="205" r="5" fill="${direction.honey}"/>
  `, source)
}

function applicationWrap(kit: BakeryKitInput, direction: BakeryDirection, source?: IdentityLogoSource): string {
  return frame(direction, "Sourdough · loaf wrap", `
    <text x="73" y="157" font-size="14" letter-spacing="3" fill="${direction.accent}">02  /  LOAF WRAP</text>
    <text x="73" y="222" font-family="Georgia, serif" font-size="48" font-weight="700">A little ceremony</text>
    <text x="73" y="262" font-size="16" opacity=".7">A paper band turns the everyday loaf into a keepsake.</text>
    <ellipse cx="644" cy="708" rx="430" ry="45" fill="${direction.ink}" opacity=".18" filter="url(#soft)"/>
    ${breadLoaf(direction, 634, 420, 1.72)}
    <path d="M394 358L561 327L597 726L430 754Z" fill="url(#paper)" stroke="${direction.ink}" stroke-opacity=".2" stroke-width="2" filter="url(#lift)"/>
    <path d="M412 373L545 350L577 710L444 735Z" fill="url(#grain)" opacity=".85"/>
    <path d="M432 418L568 393M442 662L578 637" stroke="${direction.accent}" stroke-opacity=".45" stroke-width="2"/>
    ${source ? originalLogo(496, 514, 136, 100) : `${bakeryMark(direction, 496, 485, .58)}
    <text x="496" y="565" text-anchor="middle" textLength="139" lengthAdjust="spacingAndGlyphs" font-family="Georgia, serif" font-size="21" font-weight="700" fill="${direction.ink}">${xml(kit.name)}</text>`}
    <text x="496" y="599" text-anchor="middle" font-size="10" letter-spacing="2" fill="${direction.ink}">SLOW FERMENT  ·  GOOD GRAIN</text>
    <g transform="translate(865 366)"><rect width="248" height="322" rx="3" fill="${direction.panel}" stroke="${direction.ink}" stroke-opacity=".2" filter="url(#lift)"/><rect x="12" y="12" width="224" height="298" fill="none" stroke="${direction.honey}" stroke-width="1.4"/>
      ${source ? originalLogo(124, 106, 191, 80) : bakeryMark(direction, 124, 106, .48)}
      <text x="124" y="185" text-anchor="middle" textLength="191" lengthAdjust="spacingAndGlyphs" font-family="Georgia, serif" font-size="25" font-weight="700" fill="${direction.ink}">${xml(kit.featuredBread)}</text>
      <path d="M68 205H180" stroke="${direction.accent}"/>
      <text x="124" y="238" text-anchor="middle" font-size="12" letter-spacing="2" fill="${direction.ink}">AN EVERYDAY FAVOURITE</text>
      <text x="124" y="276" text-anchor="middle" font-family="Georgia, serif" font-style="italic" font-size="15" fill="${direction.ink}" opacity=".78">${xml(kit.tagline)}</text>
    </g>
    <text x="73" y="788" font-size="14" letter-spacing="2" fill="${direction.ink}" opacity=".8">FOLDED PARCHMENT  /  ${source ? "ORIGINAL LOGO PRESERVED" : "INK-ONLY PRINT VARIANT INCLUDED"}</text>
  `, source)
}

function applicationBox(kit: BakeryKitInput, direction: BakeryDirection, source?: IdentityLogoSource): string {
  return frame(direction, "Small box · pastry counter", `
    <text x="72" y="157" font-size="14" letter-spacing="3" fill="${direction.accent}">03  /  BOX SLEEVE</text>
    <text x="72" y="224" font-family="Georgia, serif" font-size="49" font-weight="700">The box that</text>
    <text x="72" y="279" font-family="Georgia, serif" font-size="49" font-weight="700">travels well.</text>
    <text x="72" y="324" font-size="16" opacity=".72">A compact, giftable finish for the pastry counter.</text>
    <ellipse cx="690" cy="700" rx="390" ry="54" fill="${direction.ink}" opacity=".2" filter="url(#soft)"/>
    <path d="M336 406L662 280L1020 408L682 552Z" fill="${direction.panel}" stroke="${direction.ink}" stroke-opacity=".28" stroke-width="3" filter="url(#lift)"/>
    <path d="M336 406L682 552L682 763L345 611Z" fill="${direction.accent}"/>
    <path d="M682 552L1020 408L1009 619L682 763Z" fill="${direction.paper}" stroke="${direction.ink}" stroke-opacity=".22" stroke-width="2"/>
    <path d="M530 334L855 465L683 539L408 407Z" fill="${direction.leaf}" opacity=".95"/>
    <path d="M530 334L855 465L683 539L408 407Z" fill="url(#grain)" opacity=".6"/>
    <g transform="translate(626 429) rotate(23)">${source ? originalLogo(0, 25, 173, 96) : `${bakeryMark(direction, 0, 0, .46)}
      <text x="0" y="73" text-anchor="middle" textLength="173" lengthAdjust="spacingAndGlyphs" font-family="Georgia, serif" font-size="23" font-weight="700" fill="${direction.panel}">${xml(kit.name)}</text>`}
      <text x="0" y="98" text-anchor="middle" font-family="Manrope, Arial, sans-serif" font-size="9" letter-spacing="2" fill="${direction.panel}">BREAD FOR THE TABLE</text>
    </g>
    <path d="M682 552V763" stroke="${direction.ink}" stroke-opacity=".2" stroke-width="2"/>
    <text x="782" y="648" font-family="Georgia, serif" font-size="25" fill="${direction.ink}" transform="rotate(-23 782 648)">${xml(kit.featuredBread)}</text>
    <circle cx="1085" cy="727" r="47" fill="${direction.accent}"/><text x="1085" y="733" text-anchor="middle" font-size="12" letter-spacing="2" fill="${direction.panel}">BAKE</text>
  `, source)
}

function applicationSeal(kit: BakeryKitInput, direction: BakeryDirection, source?: IdentityLogoSource): string {
  return frame(direction, "Bread seal · paper label", `
    <text x="73" y="157" font-size="14" letter-spacing="3" fill="${direction.accent}">04  /  PAPER SEAL</text>
    <text x="73" y="224" font-family="Georgia, serif" font-size="49" font-weight="700">Small mark.</text>
    <text x="73" y="279" font-family="Georgia, serif" font-size="49" font-weight="700">Lasting memory.</text>
    <text x="73" y="323" font-size="16" opacity=".72">A simple seal system for bags, tissue and bread paper.</text>
    <ellipse cx="828" cy="718" rx="277" ry="37" fill="${direction.ink}" opacity=".18" filter="url(#soft)"/>
    <path d="M651 381L1008 365L1051 724L682 746Z" fill="url(#glass)" stroke="${direction.panel}" stroke-width="13" filter="url(#lift)"/>
    <path d="M651 381L1008 365L1051 724L682 746Z" fill="url(#grain)" opacity=".54"/>
    <path d="M651 381L730 445L1051 724M1008 365L944 451L682 746" fill="none" stroke="${direction.panel}" stroke-width="4" opacity=".85"/>
    ${breadLoaf(direction, 835, 448, 1.08)}
    ${badge(direction, 820, 545, 113, source)}
    <text x="73" y="577" font-family="Georgia, serif" font-size="31" fill="${direction.ink}">${xml(kit.featuredBread)}</text>
    <text x="73" y="616" font-size="14" letter-spacing="2" fill="${direction.ink}" opacity=".76">SEALED FRESH  ·  MADE FOR SHARING</text>
    <g transform="translate(87 704)"><circle cx="28" cy="28" r="26" fill="${direction.accent}"/><circle cx="93" cy="28" r="26" fill="${direction.leaf}"/><circle cx="158" cy="28" r="26" fill="${direction.honey}"/>
      <text x="220" y="24" font-size="13" letter-spacing="1.5" fill="${direction.ink}">${xml(kit.name)}</text><text x="220" y="47" font-size="12" fill="${direction.ink}" opacity=".68">${xml(kit.tagline)}</text>
    </g>
  `, source)
}

function applicationCard(kit: BakeryKitInput, direction: BakeryDirection, source?: IdentityLogoSource): string {
  return frame(direction, "Bread card · counter display", `
    <text x="73" y="157" font-size="14" letter-spacing="3" fill="${direction.accent}">05  /  COUNTER CARD</text>
    <text x="73" y="222" font-family="Georgia, serif" font-size="48" font-weight="700">A note from</text>
    <text x="73" y="277" font-family="Georgia, serif" font-size="48" font-weight="700">the bakehouse.</text>
    <text x="73" y="322" font-size="16" opacity=".72">Warm, tactile pieces for the daily ritual of bread.</text>
    <ellipse cx="748" cy="753" rx="278" ry="28" fill="${direction.ink}" opacity=".16" filter="url(#soft)"/>
    <g transform="rotate(-4 755 500)" filter="url(#lift)">
      <rect x="548" y="273" width="416" height="489" rx="4" fill="${direction.panel}" stroke="${direction.ink}" stroke-opacity=".18" stroke-width="2"/>
      <rect x="566" y="291" width="380" height="453" fill="none" stroke="${direction.honey}" stroke-width="1.5"/>
      ${source ? originalLogo(755, 410, 337, 130) : `${bakeryMark(direction, 755, 377, .52)}
      <text x="755" y="466" text-anchor="middle" textLength="337" lengthAdjust="spacingAndGlyphs" font-family="Georgia, serif" font-size="38" font-weight="700" fill="${direction.ink}">${xml(kit.name)}</text>`}
      <path d="M635 493H875" stroke="${direction.accent}" stroke-width="2"/>
      <text x="755" y="530" text-anchor="middle" font-size="13" letter-spacing="3" fill="${direction.ink}">A BREAD FOR EVERY TABLE</text>
      <text x="755" y="591" text-anchor="middle" font-family="Georgia, serif" font-size="27" fill="${direction.accent}">${xml(kit.featuredBread)}</text>
      <text x="755" y="634" text-anchor="middle" font-family="Georgia, serif" font-size="17" font-style="italic" fill="${direction.ink}" opacity=".76">${xml(kit.tagline)}</text>
      <text x="755" y="700" text-anchor="middle" font-size="10" letter-spacing="2" fill="${direction.ink}" opacity=".66">THANK YOU FOR SHARING OUR TABLE</text>
    </g>
    <path d="M1035 314V730" stroke="${direction.ink}" stroke-opacity=".22"/><path d="M1026 339H1044M1026 705H1044" stroke="${direction.accent}" stroke-width="3"/>
    <text x="1084" y="540" text-anchor="middle" transform="rotate(90 1084 540)" font-size="12" letter-spacing="3" fill="${direction.ink}">PAPER STOCK  /  350 GSM CONCEPT</text>
  `, source)
}

function applicationStorefront(kit: BakeryKitInput, direction: BakeryDirection, source?: IdentityLogoSource): string {
  return frame(direction, "Shop front · awning and sign", `
    <text x="73" y="157" font-size="14" letter-spacing="3" fill="${direction.accent}">06  /  STREET PRESENCE</text>
    <text x="73" y="222" font-family="Georgia, serif" font-size="48" font-weight="700">A landmark on</text>
    <text x="73" y="277" font-family="Georgia, serif" font-size="48" font-weight="700">the morning walk.</text>
    <text x="73" y="322" font-size="16" opacity=".72">The wordmark carries from the wrapper to the street.</text>
    <rect x="326" y="356" width="661" height="407" rx="5" fill="${direction.ink}" opacity=".09" filter="url(#soft)"/>
    <rect x="345" y="360" width="632" height="387" fill="${direction.panel}" stroke="${direction.ink}" stroke-opacity=".25" stroke-width="3" filter="url(#lift)"/>
    <path d="M368 415H954V724H368Z" fill="${direction.paper}"/>
    <path d="M368 415H954V724H368Z" fill="url(#grain)"/>
    <rect x="414" y="451" width="249" height="273" fill="${direction.leaf}"/>
    <rect x="690" y="451" width="218" height="273" fill="${direction.ink}"/>
    <path d="M429 728V499Q429 466 462 466H623Q647 466 647 499V728" fill="url(#glass)" stroke="${direction.panel}" stroke-width="8"/>
    <path d="M705 728V499Q705 466 738 466H861Q892 466 892 499V728" fill="url(#glass)" stroke="${direction.panel}" stroke-width="8"/>
    <rect x="402" y="327" width="520" height="136" rx="7" fill="${direction.accent}" stroke="${direction.panel}" stroke-width="8"/>
    <path d="M402 461V489Q454 522 506 489V461M506 461V489Q558 522 610 489V461M610 461V489Q662 522 714 489V461M714 461V489Q766 522 818 489V461M818 461V489Q870 522 922 489V461" fill="${direction.panel}" stroke="${direction.accent}" stroke-width="5"/>
    ${source ? originalLogo(662, 382, 440, 76) : `${bakeryMark(direction, 461, 393, .48)}
    <text x="683" y="401" text-anchor="middle" textLength="307" lengthAdjust="spacingAndGlyphs" font-family="Georgia, serif" font-size="35" font-weight="700" fill="${direction.panel}">${xml(kit.name)}</text>`}
    <text x="683" y="431" text-anchor="middle" font-size="10" letter-spacing="3" fill="${direction.panel}">BREAD  ·  PASTRY  ·  GOOD COMPANY</text>
    <path d="M957 438V747" stroke="${direction.ink}" stroke-opacity=".34" stroke-width="2"/><path d="M976 448V737" stroke="${direction.honey}" stroke-width="2"/>
    <circle cx="445" cy="681" r="6" fill="${direction.honey}"/><circle cx="871" cy="681" r="6" fill="${direction.honey}"/>
  `, source)
}

export function buildBakeryKit(input: BakeryKitInput, source?: IdentityLogoSource): BakeryKit {
  const parsed = bakeryKitRecipeSchema.parse(input)
  const original = source ? checkedLogo(source) : undefined
  const direction = directionFor(parsed.direction)
  const normalized: BakeryKitInput = {
    name: cleanLine(parsed.name, 48, "Hearth & Harbor"),
    tagline: cleanLine(parsed.tagline, 80, ""),
    featuredBread: cleanLine(parsed.featuredBread, 52, ""),
    direction: direction.id,
  }
  const specs = [
    ["paper-bag", "The daily loaf", "Takeaway paper bag", applicationBag(normalized, direction, original)],
    ["loaf-wrap", "Sourdough wrap", "Printed paper band", applicationWrap(normalized, direction, original)],
    ["pastry-box", "Pastry counter box", "Kraft pastry box and sleeve", applicationBox(normalized, direction, original)],
    ["bread-seal", "Bread seal", "Paper-bag and tissue sticker", applicationSeal(normalized, direction, original)],
    ["counter-card", "Counter card", "Printed bread card", applicationCard(normalized, direction, original)],
    ["storefront", "Shop front", "Awning and exterior wordmark", applicationStorefront(normalized, direction, original)],
  ] as const

  return {
    input: normalized,
    direction,
    originalLogo: original,
    applications: specs.map(([id, title, subtitle, svg]) => ({
      id,
      title,
      subtitle,
      filename: `${id}.svg`,
      alt: `${title} preview for ${normalized.name}, using the ${direction.name} bakery identity.`,
      svg,
    })),
  }
}

export function bakerySvgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

type LogoVariant = "primary" | "symbol" | "reverse" | "monochrome"

function logoFilename(kit: BakeryKit, variant: LogoVariant): string {
  const originalNames: Record<LogoVariant, string> = { primary: "primary", symbol: "compact", reverse: "dark-background", monochrome: "neutral-background" }
  return `logo-${kit.originalLogo ? originalNames[variant] : variant}.svg`
}

function brandLogo(kit: BakeryKit, variant: LogoVariant): string {
  if (kit.originalLogo) {
    const width = variant === "symbol" ? 420 : 900
    const background = variant === "reverse" ? kit.direction.ink : variant === "monochrome" ? kit.direction.panel : undefined
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="260" viewBox="0 0 ${width} 260" role="img" aria-labelledby="logo-title logo-description"><title id="logo-title">${xml(kit.input.name)} original logo ${variant === "symbol" ? "compact" : variant === "reverse" ? "dark background" : variant === "monochrome" ? "neutral background" : "primary placement"}</title><desc id="logo-description">The complete supplied logo is embedded with its original colors and proportions. The placement and background are editable; the source artwork has not been redrawn, separated or recolored.</desc>${originalDefinition(kit.originalLogo)}${background ? `<rect width="100%" height="100%" fill="${background}"/>` : ""}${originalLogo(width / 2, 130, width - 80, 196)}</svg>`
  }
  const reverse = variant === "reverse"
  const monochrome = variant === "monochrome"
  const canvas = reverse ? kit.direction.ink : "none"
  const foreground = reverse ? kit.direction.panel : kit.direction.ink
  const accent = monochrome || reverse ? foreground : kit.direction.accent
  const name = xml(kit.input.name)
  const uppercaseTagline = kit.input.tagline.toUpperCase()
  const tagline = xml(uppercaseTagline)
  const markDirection = reverse ? { ...kit.direction, ink: foreground } : kit.direction
  const mark = bakeryMark(markDirection, variant === "symbol" ? 210 : 120, 126, variant === "symbol" ? 1.55 : 1.05, monochrome || reverse)
  const nameLength = Array.from(kit.input.name).length
  const taglineLength = Array.from(uppercaseTagline).length
  const nameSize = Math.min(54, 610 / Math.max(1, nameLength * .62))
  const taglineSize = Math.min(15, 606 / Math.max(1, taglineLength * .8))
  const nameWidth = Math.min(610, nameLength * nameSize * .62)
  const taglineWidth = Math.min(606, taglineLength * (taglineSize * .6 + 3))
  const wordmark = variant === "symbol" ? "" : `<text x="255" y="119" textLength="${nameWidth}" lengthAdjust="spacingAndGlyphs" font-family="Georgia, 'Times New Roman', serif" font-size="${nameSize}" font-weight="700" letter-spacing="-1" fill="${foreground}">${name}</text><text x="259" y="158" textLength="${taglineWidth}" lengthAdjust="spacingAndGlyphs" font-family="Manrope, Arial, sans-serif" font-size="${taglineSize}" letter-spacing="3" fill="${accent}">${tagline}</text>`
  const width = variant === "symbol" ? 420 : 900
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="260" viewBox="0 0 ${width} 260" role="img" aria-labelledby="logo-title logo-description"><title id="logo-title">${name} ${variant} bakery logo concept</title><desc id="logo-description">Editable ${kit.direction.name} bakery identity artwork. Text is live SVG text and the symbol is vector geometry.</desc>${canvas !== "none" ? `<rect width="100%" height="100%" fill="${canvas}"/>` : ""}<g>${mark}</g>${wordmark}</svg>`
}

function logoStudiesHtml(kit: BakeryKit): string {
  const concepts = [
    ["Oven seal", "A compact oven arch brings craft and hospitality together; use as a stamp or small circular label."],
    ["Garden ear", "A branching grain motif signals flour, field and ingredient care; use as a flexible side mark."],
    ["Night bake", "An arched oven and small star form a distinctive evening counter mark; use for a dark, premium line."],
  ] as const
  const cards = concepts.map(([title, rationale], index) => {
    const direction = BAKERY_DIRECTION_OPTIONS[index]
    if (kit.originalLogo) return `<article><p>PLACEMENT 0${index + 1}</p><img src="studies/logo-placement-0${index + 1}.svg" alt="Original logo on ${xml(direction.name)} paper"><h2>${xml(kit.input.name)}</h2><h3>${xml(direction.name)}</h3><p>Original logo colors and proportions preserved on ${xml(direction.note.toLowerCase())}.</p></article>`
    return `<article><p>STUDY 0${index + 1}</p><img src="studies/logo-study-0${index + 1}.svg" alt="${xml(title)} symbol study"><h2>${xml(kit.input.name)}</h2><h3>${xml(title)}</h3><p>${xml(rationale)}</p></article>`
  }).join("\n")
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${xml(kit.input.name)} · Logo studies</title><style>:root{color-scheme:light;--paper:${kit.direction.paper};--panel:${kit.direction.panel};--ink:${kit.direction.ink};--accent:${kit.direction.accent}}*{box-sizing:border-box}body{margin:0;padding:48px;background:var(--paper);color:var(--ink);font:16px/1.6 Manrope,Arial,sans-serif}main{max-width:1120px;margin:auto}header{border-bottom:1px solid color-mix(in srgb,var(--ink) 24%,transparent);padding-bottom:24px}h1,h2,h3{font-family:Georgia,serif}header p,article>p:last-child{color:color-mix(in srgb,var(--ink) 72%,transparent)}section{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px;margin-top:32px}article{padding:24px;background:var(--panel);border:1px solid color-mix(in srgb,var(--ink) 15%,transparent);border-radius:16px}article>img{width:100%;height:180px;object-fit:contain}article>p:first-child{color:var(--accent);letter-spacing:.16em;font-size:12px;font-weight:700}@media(max-width:720px){body{padding:20px}section{grid-template-columns:1fr}}</style><main><header><p>${kit.originalLogo ? "ORIGINAL LOGO · PLACEMENT STUDIES" : "IDENTITY STUDIES · UNAPPROVED CONCEPTS"}</p><h1>${xml(kit.input.name)}</h1><p>${xml(kit.input.tagline)}</p><p>${kit.originalLogo ? "Three material settings for the supplied logo. Its artwork, colors and proportions are preserved." : "Three visual territories. Choose one with the bakery owner before production."}</p></header><section>${cards}</section></main></html>`
}

function profileLogoRules(profile: DesignProfileSnapshot) {
  const logo = profile.profile.logo
  return [
    { label: "Usage", value: logo.usage, unresolved: "No client logo usage rule is recorded." },
    { label: "Clear space", value: logo.clearSpace, unresolved: "No client clear-space rule is recorded." },
    { label: "Minimum size", value: logo.minimumSize, unresolved: "No client minimum-size rule is recorded." },
    { label: "Restrictions", value: logo.restrictions, unresolved: "No client logo restrictions are recorded." },
  ].map(field => ({ ...field, text: field.value.trim() || field.unresolved }))
}

function bakeryLogoGuidanceHtml(profile?: DesignProfileSnapshot): string {
  if (!profile) return ""
  const fields = profileLogoRules(profile)
  return `<aside class="note logo-guidance"><h3>Client logo rules</h3><p>Review every existing mark and application against these captured rules. They are not automatically enforced or verified against the artwork.</p><ul>${fields.map(field => `<li><strong>${field.label}:</strong> ${xml(field.text)}</li>`).join("")}</ul></aside>`
}

function brandGuidelinesHtml(kit: BakeryKit, designProfileSectionsHtml = "", designProfile?: DesignProfileSnapshot): string {
  const colors = [
    ["Flour paper", kit.direction.paper], ["Reading surface", kit.direction.panel], ["Loaf ink", kit.direction.ink],
    ["Kiln accent", kit.direction.accent], ["Field leaf", kit.direction.leaf], ["Honey detail", kit.direction.honey],
  ] as const
  const swatches = colors.map(([name, color], index) => `<article><span class="swatch swatch-${index + 1}" aria-hidden="true"></span><strong>${name}</strong><code>${color}</code></article>`).join("")
  const applications = kit.applications.map(application => `<figure><img src="applications/${application.filename}" alt="${xml(application.alt)}"><figcaption>${xml(application.title)} · editable concept artwork</figcaption></figure>`).join("")
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${xml(kit.input.name)} · Bakery identity guide</title><style>:root{color-scheme:light;--paper:${kit.direction.paper};--panel:${kit.direction.panel};--ink:${kit.direction.ink};--accent:${kit.direction.accent};--leaf:${kit.direction.leaf};--honey:${kit.direction.honey}}*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.6 Manrope,Arial,sans-serif}main{max-width:1240px;margin:auto;padding:56px 40px}h1,h2{font-family:Georgia,'Times New Roman',serif;line-height:1.1}h1{font-size:clamp(42px,8vw,92px);max-width:12ch;margin:.3em 0}h2{font-size:36px;margin:0 0 20px}header{padding:30px 0 70px;border-bottom:1px solid rgb(48 43 37 / .24)}header>p:first-child,section>p:first-child{color:var(--accent);font-size:12px;font-weight:700;letter-spacing:.18em}section{padding:48px 0;border-bottom:1px solid rgb(48 43 37 / .2)}.logo{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}.logo img{width:100%;height:260px;object-fit:contain;padding:24px;background:var(--panel);border:1px solid rgb(48 43 37 / .16);border-radius:16px}.colors{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.colors article{padding:14px;background:var(--panel);border-radius:12px;display:grid;gap:8px}.colors .swatch{height:70px;border-radius:8px;border:1px solid rgb(48 43 37 / .2)}.swatch-1{background:${kit.direction.paper}}.swatch-2{background:${kit.direction.panel}}.swatch-3{background:${kit.direction.ink}}.swatch-4{background:${kit.direction.accent}}.swatch-5{background:${kit.direction.leaf}}.swatch-6{background:${kit.direction.honey}}code{font-size:13px}.type-sample{font:700 42px/1.2 Georgia,'Times New Roman',serif}.apps{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}.apps figure{margin:0}.apps img{width:100%;display:block;border-radius:12px}.apps figcaption{font-size:13px;margin-top:8px}.note{max-width:72ch;padding:16px;border-left:3px solid var(--accent);background:var(--panel)}@media(max-width:720px){main{padding:28px 20px}.logo,.colors,.apps{grid-template-columns:1fr}section{padding:32px 0}}</style><main><header><p>BAKERY IDENTITY · EDITABLE CONCEPT SYSTEM</p><h1>${xml(kit.input.name)}</h1><p>${xml(kit.input.tagline)} · ${xml(kit.input.featuredBread)}</p><p>Working direction suggestion: ${xml(kit.direction.name)} — ${xml(kit.direction.note)}. Client-authored decisions in the profile below take precedence where populated.</p></header>${designProfileSectionsHtml}<section><p>01 / MASTER MARKS</p><h2>${kit.originalLogo ? "Original signature placements" : "Wordmark & symbol"}</h2><div class="logo"><img src="identity/${logoFilename(kit, "primary")}" alt="${kit.originalLogo ? "Original logo primary placement" : "Primary bakery wordmark"}"><img src="identity/${logoFilename(kit, "symbol")}" alt="${kit.originalLogo ? "Original logo compact placement" : "Bakery symbol"}"><img src="identity/${logoFilename(kit, "reverse")}" alt="${kit.originalLogo ? "Original logo on a dark background" : "Reverse bakery wordmark"}"><img src="identity/${logoFilename(kit, "monochrome")}" alt="${kit.originalLogo ? "Original logo on a neutral background" : "Monochrome bakery wordmark"}"></div>${bakeryLogoGuidanceHtml(designProfile)}</section><section><p>02 / CONCEPT PALETTE</p><h2>Generated presentation palette</h2><div class="colors">${swatches}</div><p class="note">Generated direction colors are concept suggestions; recorded client color roles take precedence. Confirm substrate, ink limits, contrast and a real print profile with the printer before production.</p></section><section><p>03 / TYPE SUGGESTION</p><h2>Generated type suggestion</h2><p class="type-sample">${xml(kit.input.name)} · ${xml(kit.input.featuredBread)}</p><p>Concept display fallback: Georgia / Times New Roman. Concept utility fallback: Manrope / Arial. Recorded client typography roles take precedence. Confirm available font rights and actual language coverage before a client handoff.</p></section><section><p>04 / APPLICATIONS</p><h2>From table to storefront</h2><div class="apps">${applications}</div><p class="note">${kit.originalLogo ? "The supplied logo remains an embedded image in each editable SVG composition. Its original file is included in originals/. Placement, backgrounds, live text and surrounding vector shapes remain editable; raster logo pixels are not converted into vector paths. No recoloring or new symbol generation is claimed." : "The included SVGs are editable presentation compositions with live text and vector shapes."} They are concept artwork, not production dielines; package dimensions, regulatory copy, finishes and print specifications must be verified before manufacturing.</p></section></main></html>`
}

export function defaultBakeryKitInput(name: string): BakeryKitInput {
  return bakeryKitRecipeSchema.parse({ name: cleanLine(name, 48, "Hearth & Harbor"), tagline: "A slower kind of morning", featuredBread: "Country sourdough", direction: "daily-mill" })
}

export async function renderBakeryApplicationPng(application: BakeryApplication, signal?: AbortSignal): Promise<Blob> {
  if (typeof document === "undefined" || typeof Image === "undefined") throw new Error("Application previews need the browser image renderer.")
  if (signal?.aborted) throw new DOMException("Application export cancelled", "AbortError")
  const source = new Blob([application.svg], { type: "image/svg+xml;charset=utf-8" })
  const url = URL.createObjectURL(source)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (signal?.aborted) throw new DOMException("Application export cancelled", "AbortError")
    const canvas = document.createElement("canvas")
    canvas.width = 1800
    canvas.height = 1350
    const context = canvas.getContext("2d")
    if (!context) throw new Error("Could not prepare the bakery artwork canvas.")
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Could not encode a bakery application preview.")), "image/png"))
    if (signal?.aborted) throw new DOMException("Application export cancelled", "AbortError")
    return png
  } finally {
    URL.revokeObjectURL(url)
  }
}

export type BakeryPreflightStatus = "pass" | "warn" | "fail"
export interface BakeryPreflightCheck {
  id: string
  status: BakeryPreflightStatus
  title: string
  summary: string
  evidence?: string
  details?: readonly string[]
}
export interface BakeryPreflightReport {
  version: 1
  generatedAt: string
  name: string
  status: BakeryPreflightStatus
  counts: { pass: number; warn: number; fail: number }
  checks: readonly BakeryPreflightCheck[]
}

export function buildBakeryPreflight(kit: BakeryKit, generatedAt = new Date().toISOString(), designProfile?: DesignProfileSnapshot): BakeryPreflightReport {
  const validApplications = kit.applications.length === 6 && kit.applications.every(application => application.svg.startsWith("<svg ") && application.svg.includes("xmlns=\"http://www.w3.org/2000/svg\"") && application.svg.endsWith("</svg>"))
  const checks: BakeryPreflightCheck[] = [{
    id: "editable-applications",
    status: validApplications ? "pass" : "fail",
    title: "Editable application SVGs",
    summary: validApplications ? "Six non-empty SVG application compositions are included." : "One or more expected SVG application compositions are missing or malformed.",
    evidence: "This checks the generated document wrappers and count. It does not validate print dimensions, legal copy, font rendering or physical production.",
  }]
  if (designProfile) {
    const logoRules = profileLogoRules(designProfile)
    const readiness = assessDesignProfileReadiness(designProfile)
    checks.push({ id: "client-design-profile", status: readiness.status, title: "Captured client design profile", summary: readiness.summary, evidence: readiness.evidence, details: readiness.details })
    const recordedLogoRules = logoRules.filter(field => field.value.trim()).length
    checks.push({
      id: "profile-logo-guidance",
      status: "warn",
      title: recordedLogoRules ? "Profile logo rules need artwork review" : "Logo rules remain unresolved",
      summary: recordedLogoRules
        ? "Captured logo rules are included in the guide, but existing marks and applications have not been checked or adapted against them."
        : "No client logo rules are recorded; all four decisions remain unresolved.",
      evidence: "This report preserves the profile text. It does not enforce usage, measure clear space or minimum size, or inspect artwork against restrictions.",
      details: logoRules.map(field => `${field.label}: ${field.text}`),
    })
    const reconciliation = reconcileDesignProfileExport(designProfile, {
      brandName: kit.input.name,
      colors: { flour: kit.direction.paper, paper: kit.direction.panel, ink: kit.direction.ink, kiln: kit.direction.accent, leaf: kit.direction.leaf, honey: kit.direction.honey },
      typography: { display: "Georgia, Times New Roman, serif", utility: "Manrope, Arial, sans-serif" },
    })
    checks.push({
      id: "profile-export-reconciliation",
      status: reconciliation.status,
      title: "Profile versus generated bakery identity",
      summary: reconciliation.details.length ? "Some recorded profile decisions differ from the values in this bakery export. Reconcile the generated assets before handoff." : "No supported brand-name, color-role or type-role conflicts were found.",
      evidence: "This compares the brand name and recognized semantic color and typography roles with the generated bakery direction. It does not automatically rewrite artwork or assess unrecognized role names.",
      details: reconciliation.details,
    })
  }
  const counts = { pass: 0, warn: 0, fail: 0 }
  for (const check of checks) counts[check.status] += 1
  const status: BakeryPreflightStatus = counts.fail ? "fail" : counts.warn ? "warn" : "pass"
  return { version: 1, generatedAt, name: kit.input.name, status, counts, checks }
}

export function bakeryPreflightHtml(report: BakeryPreflightReport): string {
  const rows = report.checks.map(check => `<tr><td><code>${xml(check.id)}</code></td><td class="${check.status}">${xml(check.status)}</td><td><strong>${xml(check.title)}</strong><br>${xml(check.summary)}${check.evidence ? `<br><small>${xml(check.evidence)}</small>` : ""}${check.details?.length ? `<ul>${check.details.map(detail => `<li dir="auto">${xml(detail)}</li>`).join("")}</ul>` : ""}</td></tr>`).join("")
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${xml(report.name)} · Bakery kit preflight</title><style>body{margin:0;padding:32px;background:#f0e9df;color:#302b25;font:16px/1.55 Manrope,Arial,sans-serif}.page{max-width:1000px;margin:auto;padding:32px;background:#fcf9f2;border:1px solid rgb(48 43 37 / .18);border-radius:16px}h1{margin:0 0 8px}p{max-width:78ch}table{width:100%;border-collapse:collapse}th,td{padding:12px 10px;border-bottom:1px solid rgb(48 43 37 / .18);text-align:left;vertical-align:top}.pass{color:#285c40}.warn{color:#81520f}.fail{color:#a12e2e}small{color:#5b5b51}ul{margin:8px 0 0;padding-left:20px}@media(max-width:700px){body{padding:12px}.page{padding:20px}}@media print{body{padding:0;background:#fff}.page{border:0;border-radius:0;padding:0}}</style></head><body><main class="page"><p>BAKERY IDENTITY / PREFLIGHT REPORT</p><h1>${xml(report.name)}</h1><p>Status: <strong class="${report.status}">${xml(report.status)}</strong> · ${report.counts.pass} pass · ${report.counts.warn} warn · ${report.counts.fail} fail</p><p>Generated ${xml(report.generatedAt)}. This report checks included document structure and captured profile state; it is not client approval or a production certificate.</p><table><thead><tr><th>Check</th><th>Status</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table></main></body></html>`
}

export function exportBakeryKit(input: BakeryKitInput, source?: IdentityLogoSource, designProfile?: DesignProfileSnapshot): Blob {
  const capturedProfile = designProfile ? snapshotDesignProfile(designProfile) : undefined
  const kit = buildBakeryKit(input, source)
  const profileDocuments = capturedProfile ? buildDesignProfileDocuments(capturedProfile) : undefined
  const preflight = buildBakeryPreflight(kit, new Date().toISOString(), capturedProfile)
  const files: Record<string, Uint8Array> = {}
  for (const application of kit.applications) files[`applications/${application.filename}`] = strToU8(application.svg)
  for (const variant of ["primary", "symbol", "reverse", "monochrome"] as const) files[`identity/${logoFilename(kit, variant)}`] = strToU8(brandLogo(kit, variant))
  BAKERY_DIRECTION_OPTIONS.forEach((direction, index) => {
    const studyKit = { ...kit, direction }
    files[`identity/studies/logo-${kit.originalLogo ? "placement" : "study"}-0${index + 1}.svg`] = strToU8(brandLogo(studyKit, kit.originalLogo ? "monochrome" : "symbol"))
  })
  const original = kit.originalLogo
  const extensions: Record<string, string> = { "image/svg+xml": "svg", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }
  const originalPath = original ? `originals/original-logo.${extensions[original.mime]}` : undefined
  if (originalPath && original?.bytes) files[originalPath] = original.bytes
  const manifest = {
    format: "friday-bakery-kit",
    version: 1,
    brand: kit.input,
    ...(capturedProfile ? { designProfile: { file: "design-profile.json", markdown: "DESIGN.md", html: "design-profile.html", brandRevision: capturedProfile.brandRevision, reviewedRevision: capturedProfile.reviewedRevision, draft: capturedProfile.draft } } : {}),
    preflight: { json: "preflight.json", html: "preflight.html", status: preflight.status, counts: preflight.counts },
    direction: { name: kit.direction.name, note: kit.direction.note },
    colors: {
      flour: kit.direction.paper,
      paper: kit.direction.panel,
      ink: kit.direction.ink,
      kiln: kit.direction.accent,
      leaf: kit.direction.leaf,
      honey: kit.direction.honey,
    },
    typography: { display: "Georgia, Times New Roman, serif", utility: "Manrope, Arial, sans-serif" },
    originalLogo: original ? { filename: originalPath, originalName: original.name, mime: original.mime, bytes: original.bytes?.byteLength, treatment: "Original artwork and colors preserved; embedded in editable placement SVGs." } : undefined,
    applications: kit.applications.map(({ id, title, filename, alt }) => ({ id, title, filename, alt })),
  }
  files["brand-kit.json"] = strToU8(JSON.stringify(manifest, null, 2))
  const profileColorNote = capturedProfile ? "/* Generated bakery direction colors are concept values. Reconcile them with design-profile.json; blank client color roles remain unresolved. */\n" : ""
  files["brand-colors.css"] = strToU8(`${profileColorNote}:root {\n${Object.entries(manifest.colors).map(([name, value]) => `  --bakery-${name}: ${value};`).join("\n")}\n}\n`)
  files["identity/logo-studies.html"] = strToU8(logoStudiesHtml(kit))
  files["brand-guidelines.html"] = strToU8(brandGuidelinesHtml(kit, profileDocuments?.guidelinesSectionsHtml || "", capturedProfile))
  files["preflight.json"] = strToU8(JSON.stringify(preflight, null, 2))
  files["preflight.html"] = strToU8(bakeryPreflightHtml(preflight))
  if (profileDocuments) {
    files["DESIGN.md"] = strToU8(profileDocuments.markdown)
    files["design-profile.json"] = strToU8(profileDocuments.json)
    files["design-profile.html"] = strToU8(profileDocuments.guidelinesHtml)
  }
  const identityFiles = kit.originalLogo
    ? "- identity/logo-primary.svg, logo-compact.svg, logo-dark-background.svg, and logo-neutral-background.svg: editable placements of the unchanged complete original logo; no extracted symbol or recolored version is claimed.\n- identity/studies/logo-placement-01.svg through 03.svg: the original logo on three material settings, not new logo designs.\n- originals/: the supplied logo file, preserved byte-for-byte. Raster artwork remains raster; SVG sources can be edited in a compatible vector editor. The embedding is not a conversion to live vector paths."
    : "- identity/logo-primary.svg, logo-symbol.svg, logo-reverse.svg, and logo-monochrome.svg: live text and editable vector geometry.\n- identity/studies/logo-study-01.svg through 03.svg: three distinct symbol studies; select and approve a direction before production."
  files["README.md"] = strToU8(`# ${kit.input.name} · bakery identity kit\n\n${kit.input.tagline}\n\nDirection: ${kit.direction.name} — ${kit.direction.note}.\nFeatured bread: ${kit.input.featuredBread}.\n\n## Editable files\n\n${identityFiles}\n- applications/*.svg: six coordinated editable packaging, service and storefront concept compositions.\n- identity/logo-studies.html and brand-guidelines.html: offline reference pages that use the SVG files in this archive.\n- brand-colors.css and brand-kit.json: palette tokens and project manifest.\n- preflight.html and preflight.json: captured export checks; review warnings before using the concepts in client work.\n\nThe SVGs are presentation concepts, not press-ready print dielines. Verify package dimensions, dielines, materials, legal/regulatory copy, font licensing and print profiles with the owner and printer before manufacture. Mockup artwork is original vector illustration; no supplied PSD template has been composed into a photograph.\n`)
  if (profileDocuments) files["README.md"] = strToU8(`${new TextDecoder().decode(files["README.md"])}\n## Client design profile\n\nRead DESIGN.md for the captured implementation profile, design-profile.json for its structured snapshot, and design-profile.html for its standalone guidelines. The profile revision and internal review state appear in brand-kit.json. Client approval is not recorded by this export.\n`)
  return new Blob([zipSync(files)], { type: "application/zip" })
}
