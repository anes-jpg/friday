import { z } from "zod"

export const BAKERY_STYLE_IDS = ["hearth", "market", "night"] as const
export const BAKERY_PRODUCT_IDS = ["sourdough", "baguette", "viennoiserie", "flatbread", "seasonal"] as const

export const BAKERY_STYLES = {
  hearth: { name: "Hearth / warm paper", description: "A measured wordmark, paper-led palette and a kiln-red signal.", paper: "#eee4d3", ink: "#28241e", accent: "#b95135", support: "#657568" },
  market: { name: "Market print", description: "Large type, sharp print contrast and a graphic bag pattern.", paper: "#f3e9d5", ink: "#20231f", accent: "#d05e37", support: "#bf984e" },
  night: { name: "Last tray", description: "A deep ink ground, flour-white lettering and a restrained copper mark.", paper: "#24221e", ink: "#f3e8d5", accent: "#d17a50", support: "#c3a875" },
} as const

export const BAKERY_PRODUCTS = [
  { id: "sourdough", label: "Sourdough loaves", packaging: "loaf bag and front label" },
  { id: "baguette", label: "Baguettes", packaging: "long paper sleeve" },
  { id: "viennoiserie", label: "Viennoiserie", packaging: "pastry box and seal" },
  { id: "flatbread", label: "Flatbreads", packaging: "wrap and product label" },
  { id: "seasonal", label: "Seasonal bakes", packaging: "limited-run label set" },
] as const

export const bakeryKitSchema = z.object({
  direction: z.enum(BAKERY_STYLE_IDS),
  productLine: z.array(z.enum(BAKERY_PRODUCT_IDS)).min(1).max(BAKERY_PRODUCT_IDS.length),
  line: z.string().max(180).default(""),
  productionNotes: z.string().max(1200).default(""),
}).strict()

export type BakeryKit = z.infer<typeof bakeryKitSchema>
export type BakeryStyleId = (typeof BAKERY_STYLE_IDS)[number]
export type BakeryProductId = (typeof BAKERY_PRODUCT_IDS)[number]

export function newBakeryKit(): BakeryKit {
  return bakeryKitSchema.parse({ direction: "hearth", productLine: ["sourdough", "baguette", "viennoiserie"] })
}
