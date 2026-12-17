import { z } from "zod"

export const identityReferenceTemplateIdSchema = z.enum([
  "serro", "inova", "narka", "type-color", "elevate", "feminine-luxury",
  "biometric-fintech", "everything", "retech", "premium-mockup", "personal-brand", "tut-svoi",
])

export type IdentityReferenceTemplateId = z.infer<typeof identityReferenceTemplateIdSchema>

export interface IdentityReferenceTemplateSlot {
  /** Stable semantic address: changing copy, colors or assets must not change it. */
  id: string
  kind: "signature" | "symbol" | "graphic" | "headline" | "tagline" | "industry" | "audience" | "type" | "palette" | "application" | "pattern" | "construction"
  applicationRole?: "reusable-bottle" | "crewneck" | "t-shirt"
  applicationContext?: "paired-cards" | "architectural-sign" | "app-icon-device"
  /** A supplied photographic scene, composed from its editable brand surfaces. */
  mockupId?: "business-cards" | "signboard" | "shipping-box" | "t-shirt" | "tote-bag" | "phone"
  x: number
  y: number
  width: number
  height: number
  ground: "paper" | "ink" | "accent"
  size?: number
}

export interface IdentityReferenceTemplateLayout {
  version: number
  title: string
  description: string
  slots: readonly IdentityReferenceTemplateSlot[]
}

export interface IdentityReferenceTemplate {
  id: IdentityReferenceTemplateId
  title: string
  /** The exact user-supplied reference filename; it is attribution, not artwork. */
  sourceFile: string
  description: string
  width: number
  height: number
  accent: string
  paper: string
  ink: string
  slots: readonly IdentityReferenceTemplateSlot[]
  /** Optional later layouts. `slots` remains the immutable version-1 composition. */
  layouts?: readonly IdentityReferenceTemplateLayout[]
}

function withCenteredPackagingPrintLayouts(templates: readonly IdentityReferenceTemplate[]): readonly IdentityReferenceTemplate[] {
  return templates.map(template => template.id === "inova" ? {
    ...template,
    layouts: [...(template.layouts || []), {
      version: 3,
      title: "Contextual application story",
      description: "Paired business cards, architectural signage and an app-icon device study give the five-band composition distinct application contexts.",
      slots: (template.layouts?.find(layout => layout.version === 2)?.slots || template.slots).map(slot => ({
        ...slot,
        ...(slot.id === "card-application" ? { applicationContext: "paired-cards" as const }
          : slot.id === "signage-application" ? { applicationContext: "architectural-sign" as const }
            : slot.id === "mobile-application" ? { applicationContext: "app-icon-device" as const } : {}),
      })),
    }],
  } : ["elevate", "retech", "premium-mockup"].includes(template.id) ? {
    ...template,
    layouts: [{
      version: 2,
      title: `${template.title} / inset print`,
      description: `${template.description} Packaging names are centered within the tapered face.`,
      slots: template.slots,
    }],
  } : template)
}

function withSuppliedMockupLayouts(templates: readonly IdentityReferenceTemplate[]): readonly IdentityReferenceTemplate[] {
  const scenes: Record<string, NonNullable<IdentityReferenceTemplateSlot["mockupId"]>> = {
    "card-application": "business-cards", "small-application": "business-cards", "narrow-application": "business-cards",
    "mobile-application": "phone", "digital-application": "phone", "profile-application": "phone",
    "signage-application": "signboard", "banner-application": "signboard", "wide-application": "signboard",
    "bag-application": "tote-bag", "merchandise-application": "t-shirt", "printed-application": "t-shirt",
    "product-application": "shipping-box", "packaging-application": "shipping-box", "closing-application": "shipping-box",
    "hero-application": "t-shirt", "opening-application": "business-cards", "large-application": "tote-bag",
  }
  return templates.map(template => {
    const previous = template.layouts?.at(-1)
    const slots = previous?.slots || template.slots
    if (!slots.some(slot => slot.kind === "application")) return template
    return { ...template, layouts: [...(template.layouts || []), {
      version: (previous?.version || 1) + 1,
      title: "Your supplied mockups",
      description: "Your supplied photographic mockups, with editable brand artwork on each print surface.",
      slots: slots.map(slot => slot.kind === "application" ? { ...slot, mockupId: scenes[slot.id] || "shipping-box" } : slot),
    }] }
  })
}

/**
 * Original editable compositions informed by the supplied reference structures.
 * Photographs, marks and lettering in the references are not template assets.
 * Dimensions retain each reference's approximate aspect ratio at 1200px wide.
 * Slot rectangles are complete panels; render their contents inside an inset.
 * Palettes follow readable source swatch values where available; other values
 * come from flat source-image patches, including JPEG color variation.
 */
export const IDENTITY_REFERENCE_TEMPLATES: readonly IdentityReferenceTemplate[] = withSuppliedMockupLayouts(withCenteredPackagingPrintLayouts([
  {
    id: "serro", title: "Symbol & system",
    sourceFile: "Serro _ sleek minimalist tech and finance brand logo concepts.jpg",
    description: "A generous signature, paired symbol studies, a repeated mark band and an unequal application row.",
    width: 1200, height: 2200, accent: "#C6F432", paper: "#FFFFFF", ink: "#0C0C0C",
    slots: [
      { id: "primary-signature", kind: "signature", x: 0, y: 0, width: 1200, height: 500, ground: "ink", size: 152 },
      { id: "symbol-proportions", kind: "construction", x: 0, y: 516, width: 592, height: 410, ground: "ink" },
      { id: "inverse-symbol", kind: "symbol", x: 608, y: 516, width: 592, height: 410, ground: "accent" },
      { id: "repeat-band", kind: "pattern", x: 0, y: 942, width: 1200, height: 280, ground: "ink" },
      { id: "app-symbol", kind: "symbol", x: 0, y: 1238, width: 472, height: 500, ground: "paper" },
      { id: "digital-application", kind: "application", x: 488, y: 1238, width: 712, height: 500, ground: "ink" },
      { id: "color-cards", kind: "palette", x: 0, y: 1754, width: 1200, height: 320, ground: "paper" },
      { id: "closing-line", kind: "tagline", x: 0, y: 2090, width: 1200, height: 110, ground: "ink", size: 26 },
    ],
  },
  {
    id: "inova", title: "Application mosaic",
    sourceFile: "INOVA Brandscape _ Modern Blue Brand Identity & Logo Desig.jpg",
    description: "Three compact opening columns give way to an asymmetric mosaic of type, color and brand applications.",
    width: 1200, height: 1800, accent: "#0066FF", paper: "#F4F6FA", ink: "#0A1F4D",
    slots: [
      { id: "primary-signature", kind: "signature", x: 0, y: 0, width: 400, height: 310, ground: "accent", size: 58 },
      { id: "card-application", kind: "application", x: 416, y: 0, width: 360, height: 310, ground: "paper" },
      { id: "manifesto", kind: "headline", x: 792, y: 0, width: 408, height: 310, ground: "accent", size: 46 },
      { id: "type-specimen", kind: "type", x: 0, y: 326, width: 400, height: 330, ground: "paper" },
      { id: "app-symbol", kind: "symbol", x: 416, y: 326, width: 360, height: 330, ground: "accent" },
      { id: "vertical-swatches", kind: "palette", x: 792, y: 326, width: 408, height: 330, ground: "paper" },
      { id: "large-application", kind: "application", x: 0, y: 672, width: 440, height: 560, ground: "ink" },
      { id: "wide-application", kind: "application", x: 456, y: 672, width: 744, height: 328, ground: "accent" },
      { id: "symbol-field", kind: "symbol", x: 456, y: 1016, width: 360, height: 216, ground: "paper" },
      { id: "repeat-field", kind: "pattern", x: 832, y: 1016, width: 368, height: 216, ground: "accent" },
      { id: "mobile-application", kind: "application", x: 0, y: 1248, width: 360, height: 420, ground: "paper" },
      { id: "product-application", kind: "application", applicationRole: "reusable-bottle", x: 376, y: 1248, width: 444, height: 420, ground: "accent" },
      { id: "merchandise-application", kind: "application", applicationRole: "crewneck", x: 836, y: 1248, width: 364, height: 420, ground: "ink" },
      { id: "closing-line", kind: "tagline", x: 0, y: 1684, width: 1200, height: 116, ground: "paper", size: 24 },
    ],
    layouts: [{
      version: 2,
      title: "Five-band application story",
      description: "Signature and promise first, followed by type and palette, then unequal application bands lead into a compact closing signature.",
      slots: [
        { id: "primary-signature", kind: "signature", x: 0, y: 0, width: 476, height: 496, ground: "paper", size: 72 },
        { id: "card-application", kind: "application", x: 488, y: 0, width: 438, height: 496, ground: "paper" },
        { id: "brand-promise", kind: "headline", x: 938, y: 0, width: 262, height: 496, ground: "accent", size: 34 },
        { id: "type-specimen", kind: "type", x: 0, y: 508, width: 432, height: 302, ground: "paper", size: 70 },
        { id: "app-symbol", kind: "symbol", x: 444, y: 508, width: 308, height: 302, ground: "accent" },
        { id: "palette-rail", kind: "palette", x: 764, y: 508, width: 436, height: 302, ground: "paper" },
        { id: "signage-application", kind: "application", x: 0, y: 822, width: 578, height: 381, ground: "paper" },
        { id: "bag-application", kind: "application", x: 590, y: 822, width: 320, height: 381, ground: "accent" },
        { id: "symbol-field", kind: "symbol", x: 922, y: 822, width: 278, height: 381, ground: "paper" },
        { id: "mobile-application", kind: "application", x: 0, y: 1215, width: 396, height: 376, ground: "paper" },
        { id: "product-application", kind: "application", applicationRole: "reusable-bottle", x: 408, y: 1215, width: 360, height: 376, ground: "paper" },
        { id: "merchandise-application", kind: "application", applicationRole: "t-shirt", x: 780, y: 1215, width: 420, height: 376, ground: "accent" },
        { id: "closing-line", kind: "headline", x: 0, y: 1603, width: 400, height: 197, ground: "paper", size: 36 },
        { id: "closing-tagline", kind: "tagline", x: 412, y: 1603, width: 388, height: 197, ground: "paper", size: 22 },
        { id: "closing-signature", kind: "signature", x: 812, y: 1603, width: 388, height: 197, ground: "paper", size: 40 },
      ],
    }],
  },
  {
    id: "narka", title: "Architectural identity",
    sourceFile: "NARKA _ Brand Identity.jpg",
    description: "A narrow information header, monumental signature and paired construction studies lead into restrained applications.",
    width: 1200, height: 2112, accent: "#D6C6B8", paper: "#F5F5F0", ink: "#1C1C1C",
    slots: [
      { id: "offer-header", kind: "industry", x: 0, y: 0, width: 592, height: 112, ground: "ink", size: 24 },
      { id: "audience-header", kind: "audience", x: 608, y: 0, width: 592, height: 112, ground: "ink", size: 20 },
      { id: "primary-signature", kind: "signature", x: 0, y: 128, width: 1200, height: 520, ground: "ink", size: 158 },
      { id: "color-band", kind: "palette", x: 0, y: 664, width: 1200, height: 160, ground: "paper" },
      { id: "symbol-proportions", kind: "construction", x: 0, y: 840, width: 592, height: 440, ground: "ink" },
      { id: "inverse-symbol", kind: "symbol", x: 608, y: 840, width: 592, height: 440, ground: "accent" },
      { id: "wide-application", kind: "application", x: 0, y: 1296, width: 744, height: 400, ground: "paper" },
      { id: "narrow-application", kind: "application", x: 760, y: 1296, width: 440, height: 400, ground: "ink" },
      { id: "small-application", kind: "application", x: 0, y: 1712, width: 440, height: 280, ground: "accent" },
      { id: "rationale", kind: "audience", x: 456, y: 1712, width: 744, height: 280, ground: "ink", size: 26 },
      { id: "closing-line", kind: "tagline", x: 0, y: 2008, width: 1200, height: 104, ground: "ink", size: 24 },
    ],
  },
  {
    id: "type-color", title: "Type & color specimen",
    sourceFile: "Typography & Color System _ Brand Identity.jpg",
    description: "A wide application opens a dark specimen section, followed by broad graphic and color bands.",
    width: 1200, height: 2264, accent: "#F35D2B", paper: "#FFEDBD", ink: "#0C0B09",
    slots: [
      { id: "opening-application", kind: "application", x: 0, y: 0, width: 1200, height: 650, ground: "paper" },
      { id: "type-introduction", kind: "headline", x: 0, y: 666, width: 480, height: 460, ground: "ink", size: 64 },
      { id: "type-regular", kind: "type", x: 496, y: 666, width: 224, height: 460, ground: "ink" },
      { id: "type-medium", kind: "type", x: 736, y: 666, width: 224, height: 460, ground: "ink" },
      { id: "type-semibold", kind: "type", x: 976, y: 666, width: 224, height: 460, ground: "ink" },
      { id: "expressive-band", kind: "graphic", x: 0, y: 1142, width: 1200, height: 280, ground: "accent" },
      { id: "color-cards", kind: "palette", x: 0, y: 1438, width: 1200, height: 410, ground: "paper" },
      { id: "secondary-color-band", kind: "palette", x: 0, y: 1864, width: 1200, height: 272, ground: "ink" },
      { id: "closing-line", kind: "tagline", x: 0, y: 2152, width: 1200, height: 112, ground: "ink", size: 24 },
    ],
  },
  {
    id: "elevate", title: "Streetwear tiles",
    sourceFile: "ELEVATE™  Brand Identity.jpg",
    description: "A bold opening signature and alternating wide and narrow application tiles create an energetic compact board.",
    width: 1200, height: 1500, accent: "#BEFC05", paper: "#DFDED7", ink: "#191919",
    slots: [
      { id: "primary-signature", kind: "signature", x: 24, y: 24, width: 632, height: 368, ground: "accent", size: 98 },
      { id: "hero-application", kind: "application", x: 680, y: 24, width: 496, height: 368, ground: "ink" },
      { id: "color-cards", kind: "palette", x: 24, y: 416, width: 400, height: 232, ground: "paper" },
      { id: "wide-application", kind: "application", x: 448, y: 416, width: 728, height: 232, ground: "paper" },
      { id: "campaign-headline", kind: "headline", x: 24, y: 672, width: 832, height: 352, ground: "ink", size: 76 },
      { id: "identity-detail", kind: "symbol", x: 880, y: 672, width: 296, height: 352, ground: "accent" },
      { id: "printed-application", kind: "application", x: 24, y: 1048, width: 496, height: 428, ground: "paper" },
      { id: "merchandise-application", kind: "application", x: 544, y: 1048, width: 632, height: 428, ground: "ink" },
    ],
  },
  {
    id: "feminine-luxury", title: "Orange application atlas",
    sourceFile: "Designing Feminine Luxury that Speaks.jpg",
    description: "A tall application rail meets a compact identity mosaic, then expands into a large lower application field.",
    width: 1200, height: 2136, accent: "#FF5100", paper: "#DEE3DD", ink: "#000000",
    slots: [
      { id: "opening-application", kind: "application", x: 0, y: 0, width: 392, height: 688, ground: "ink" },
      { id: "wide-signature", kind: "signature", x: 416, y: 96, width: 464, height: 168, ground: "accent", size: 68 },
      { id: "compact-signature", kind: "signature", x: 904, y: 96, width: 296, height: 304, ground: "accent", size: 48 },
      { id: "graphic-detail", kind: "graphic", x: 416, y: 288, width: 240, height: 376, ground: "accent" },
      { id: "app-symbol", kind: "symbol", x: 680, y: 288, width: 200, height: 376, ground: "ink" },
      { id: "brand-promise", kind: "headline", x: 904, y: 424, width: 296, height: 240, ground: "ink", size: 34 },
      { id: "card-application", kind: "application", x: 0, y: 712, width: 392, height: 624, ground: "ink" },
      { id: "digital-application", kind: "application", x: 416, y: 712, width: 368, height: 624, ground: "paper" },
      { id: "signage-application", kind: "application", x: 808, y: 712, width: 392, height: 624, ground: "accent" },
      { id: "large-application", kind: "application", x: 0, y: 1360, width: 792, height: 776, ground: "accent" },
      { id: "closing-symbol", kind: "symbol", x: 816, y: 1360, width: 384, height: 280, ground: "ink" },
      { id: "closing-audience", kind: "audience", x: 816, y: 1664, width: 384, height: 472, ground: "ink", size: 32 },
    ],
  },
  {
    id: "biometric-fintech", title: "Digital identity stack",
    sourceFile: "Fintech Brand Identity Design for a Biometric Payment Platform.jpg",
    description: "A dominant signature sits beside a vertical palette rail, with compact symbol, type and application studies below.",
    width: 1200, height: 1500, accent: "#AAFF00", paper: "#F2F2F3", ink: "#141414",
    slots: [
      { id: "primary-signature", kind: "signature", x: 48, y: 48, width: 800, height: 464, ground: "ink", size: 120 },
      { id: "palette-rail", kind: "palette", x: 872, y: 56, width: 280, height: 736, ground: "paper" },
      { id: "app-symbol", kind: "symbol", x: 48, y: 536, width: 392, height: 256, ground: "paper" },
      { id: "repeat-field", kind: "pattern", x: 464, y: 536, width: 384, height: 256, ground: "accent" },
      { id: "type-specimen", kind: "type", x: 48, y: 816, width: 520, height: 240, ground: "ink" },
      { id: "large-symbol", kind: "symbol", x: 592, y: 816, width: 560, height: 240, ground: "accent" },
      { id: "mobile-application", kind: "application", x: 48, y: 1080, width: 520, height: 372, ground: "accent" },
      { id: "signage-application", kind: "application", x: 592, y: 1080, width: 560, height: 372, ground: "ink" },
    ],
  },
  {
    id: "everything", title: "Contrast & signature manual",
    sourceFile: "X - The Everything App.jpg",
    description: "A headline and information rail frame a matrix of complete signatures, inverse symbols and color specifications.",
    width: 1200, height: 1600, accent: "#FF6600", paper: "#EEEEEE", ink: "#000000",
    slots: [
      { id: "opening-headline", kind: "headline", x: 0, y: 0, width: 912, height: 288, ground: "ink", size: 80 },
      { id: "offer-rail", kind: "industry", x: 936, y: 0, width: 264, height: 288, ground: "accent", size: 26 },
      { id: "primary-symbol", kind: "symbol", x: 0, y: 312, width: 336, height: 328, ground: "ink" },
      { id: "primary-signature", kind: "signature", x: 360, y: 312, width: 552, height: 328, ground: "ink", size: 76 },
      { id: "audience-rail", kind: "audience", x: 936, y: 312, width: 264, height: 664, ground: "paper", size: 26 },
      { id: "accent-symbol", kind: "symbol", x: 0, y: 664, width: 336, height: 312, ground: "accent" },
      { id: "inverse-symbol", kind: "symbol", x: 360, y: 664, width: 252, height: 312, ground: "paper" },
      { id: "compact-signature", kind: "signature", x: 636, y: 664, width: 276, height: 312, ground: "ink", size: 40 },
      { id: "color-specification", kind: "palette", x: 0, y: 1000, width: 912, height: 600, ground: "paper" },
      { id: "type-rail", kind: "type", x: 936, y: 1000, width: 264, height: 280, ground: "ink" },
      { id: "closing-line", kind: "tagline", x: 936, y: 1304, width: 264, height: 296, ground: "ink", size: 28 },
    ],
  },
  {
    id: "retech", title: "Connected product board",
    sourceFile: "ReTech (fictif).jpg",
    description: "A wide identity header anchors three small product tiles above a tall application and a stacked color-and-digital column.",
    width: 1200, height: 1500, accent: "#0F5BE4", paper: "#FFFDFE", ink: "#041B45",
    slots: [
      { id: "primary-signature", kind: "signature", x: 80, y: 120, width: 1040, height: 264, ground: "accent", size: 100 },
      { id: "profile-application", kind: "application", x: 80, y: 432, width: 368, height: 360, ground: "accent" },
      { id: "app-symbol", kind: "symbol", x: 472, y: 432, width: 328, height: 360, ground: "paper" },
      { id: "card-application", kind: "application", x: 824, y: 432, width: 296, height: 360, ground: "accent" },
      { id: "merchandise-application", kind: "application", x: 80, y: 840, width: 584, height: 632, ground: "accent" },
      { id: "color-strip", kind: "palette", x: 688, y: 840, width: 432, height: 152, ground: "paper" },
      { id: "mobile-application", kind: "application", x: 688, y: 1016, width: 432, height: 456, ground: "ink" },
    ],
  },
  {
    id: "premium-mockup", title: "Application contact sheet",
    sourceFile: "Modern Logo Branding Mockup Ideas _ Premium Brand Identity Inspiration 2026.jpg",
    description: "An edge-to-edge application contact sheet with a central app symbol and a tall product column.",
    width: 1200, height: 1800, accent: "#9054F4", paper: "#CECCCD", ink: "#121826",
    slots: [
      { id: "digital-application", kind: "application", x: 0, y: 0, width: 440, height: 592, ground: "ink" },
      { id: "app-symbol", kind: "symbol", x: 456, y: 0, width: 344, height: 592, ground: "accent" },
      { id: "card-application", kind: "application", x: 816, y: 0, width: 384, height: 448, ground: "ink" },
      { id: "bag-application", kind: "application", x: 816, y: 464, width: 384, height: 624, ground: "accent" },
      { id: "banner-application", kind: "application", x: 0, y: 608, width: 368, height: 624, ground: "ink" },
      { id: "mobile-application", kind: "application", x: 384, y: 608, width: 416, height: 624, ground: "ink" },
      { id: "wide-application", kind: "application", x: 0, y: 1248, width: 800, height: 552, ground: "paper" },
      { id: "product-application", kind: "application", x: 816, y: 1104, width: 384, height: 696, ground: "paper" },
    ],
  },
  {
    id: "personal-brand", title: "Personal identity essentials",
    sourceFile: "Freelancers! Did you know that your personal brand….jpg",
    description: "One tall signature balances a compact alternate and two symbol tiles; broad type specimens and a palette complete the board.",
    width: 1200, height: 1500, accent: "#FE2901", paper: "#F0F0EE", ink: "#181818",
    slots: [
      { id: "primary-signature", kind: "signature", x: 48, y: 40, width: 544, height: 744, ground: "ink", size: 84 },
      { id: "alternate-signature", kind: "signature", x: 616, y: 40, width: 536, height: 352, ground: "accent", size: 74 },
      { id: "primary-symbol", kind: "symbol", x: 616, y: 416, width: 280, height: 368, ground: "accent" },
      { id: "inverse-symbol", kind: "symbol", x: 920, y: 416, width: 232, height: 368, ground: "paper" },
      { id: "primary-type", kind: "type", x: 48, y: 808, width: 624, height: 376, ground: "accent" },
      { id: "secondary-type", kind: "type", x: 696, y: 808, width: 456, height: 376, ground: "paper" },
      { id: "color-strip", kind: "palette", x: 48, y: 1208, width: 1104, height: 244, ground: "ink" },
    ],
  },
  {
    id: "tut-svoi", title: "Agency signature story",
    sourceFile: "Logo marketing agency- Tut svoi.jpg",
    description: "A large opening identity leads to paired construction and application rows, ending with a repeat field and final application.",
    width: 1200, height: 2136, accent: "#FC1906", paper: "#EFEFF1", ink: "#020202",
    slots: [
      { id: "primary-signature", kind: "signature", x: 0, y: 0, width: 1200, height: 672, ground: "accent", size: 146 },
      { id: "symbol-proportions", kind: "construction", x: 0, y: 688, width: 592, height: 464, ground: "paper" },
      { id: "small-application", kind: "application", x: 608, y: 688, width: 592, height: 464, ground: "ink" },
      { id: "digital-application", kind: "application", x: 0, y: 1168, width: 592, height: 464, ground: "ink" },
      { id: "color-specification", kind: "palette", x: 608, y: 1168, width: 592, height: 464, ground: "paper" },
      { id: "repeat-application", kind: "pattern", x: 0, y: 1648, width: 592, height: 488, ground: "accent" },
      { id: "closing-application", kind: "application", x: 608, y: 1648, width: 592, height: 488, ground: "ink" },
    ],
  },
]))

export function identityReferenceTemplate(id?: string): IdentityReferenceTemplate | undefined {
  return IDENTITY_REFERENCE_TEMPLATES.find(template => template.id === id)
}

export function identityReferenceTemplateLayout(template: IdentityReferenceTemplate, version = 1): IdentityReferenceTemplateLayout | undefined {
  if (version === 1) return { version, title: template.title, description: template.description, slots: template.slots }
  return template.layouts?.find(layout => layout.version === version)
}

export function identityReferenceTemplateLayouts(template: IdentityReferenceTemplate): readonly IdentityReferenceTemplateLayout[] {
  return [identityReferenceTemplateLayout(template, 1)!, ...(template.layouts || [])].sort((left, right) => left.version - right.version)
}

export function latestIdentityReferenceTemplateVersion(template: IdentityReferenceTemplate): number {
  return Math.max(1, ...(template.layouts?.map(layout => layout.version) || []))
}

export function identityReferenceTemplateCanvasId(template: IdentityReferenceTemplate, version = 1): string {
  return `reference-${template.id}${version === 1 ? "" : `-v${version}`}`
}
