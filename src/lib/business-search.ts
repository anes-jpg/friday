import { z } from "zod"
import { invokeCommand, isDesktop } from "./ipc"
import { safePlaceWebsite, type MapPlace } from "./places"
import { businessAddress } from "./business-workflow"

const sourceUrl = z.string().max(4000).url().refine(value => Boolean(safePlaceWebsite(value)))
const captureSchema = z.object({
  url: sourceUrl, title: z.string().max(200), text: z.string().max(20000),
  selectedName: z.string().max(180).nullable(), phones: z.array(z.string().max(120)).max(12),
  addresses: z.array(z.string().max(500)).max(8),
  website: sourceUrl.nullable().optional(), hours: z.string().max(2000).nullable().optional(), category: z.string().max(100).nullable().optional(),
  photos: z.array(sourceUrl.refine(value => /^lh[3-6]\.googleusercontent\.com$/.test(new URL(value).hostname) && new URL(value).protocol === "https:")).max(6).default([]),
  results: z.array(z.object({ title: z.string().max(200), url: sourceUrl, snippet: z.string().max(900) })).max(20),
})
export type BusinessSearchCapture = z.infer<typeof captureSchema>
let searchWindow: string | undefined
export function currentBusinessSearchWindow() { return searchWindow }
export async function openBusinessSearch(query: string, maps: boolean): Promise<string> {
  if (!isDesktop) throw new Error("Google result import runs in the Windows app.")
  searchWindow = await invokeCommand<string>("open_business_search", { query, maps, label: searchWindow ?? null })
  return searchWindow
}
export async function captureBusinessSearch(label: string): Promise<BusinessSearchCapture> {
  if (!isDesktop) throw new Error("Google result import runs in the Windows app.")
  return captureSchema.parse(await invokeCommand<unknown>("capture_business_search", { label }))
}
export type BusinessSelection = { name: string; address: string; city: string; lat: number; lng: number; source: string | null }
export function selectedBusinessRequest(place: MapPlace, city: string): BusinessSelection {
  let source: string | null = null
  if (place.researchSourceUrl) {
    const url = new URL(place.researchSourceUrl)
    if (["www.google.com", "google.com", "maps.google.com"].includes(url.hostname) && url.pathname.startsWith("/maps/place/")) source = url.href
  }
  return { name: place.name, address: businessAddress(place) || "", city, lat: place.lat, lng: place.lng, source }
}
export async function openSelectedBusiness(label: string, selection: BusinessSelection): Promise<void> {
  if (!isDesktop) throw new Error("Automatic Google Maps research runs in the Windows app.")
  await invokeCommand("open_selected_business", { label, selection })
}
export async function captureSelectedBusiness(label: string, selection: BusinessSelection): Promise<BusinessSearchCapture> {
  return captureSchema.parse(await invokeCommand<unknown>("capture_selected_business", { label, selection }))
}
export async function closeBusinessSearch(label: string): Promise<void> {
  await invokeCommand("close_business_search", { label })
}
export async function pullSelectedBusiness(label: string): Promise<BusinessSearchCapture> {
  return captureSchema.parse(await invokeCommand<unknown>("pull_selected_business", { label }))
}
/** Native menu actions are scoped to the research request, never to Google's DOM. */
export async function listenForBusinessExtraction(label: string, handler: (action: "extract" | "close") => void): Promise<() => void> {
  const { listen } = await import("@tauri-apps/api/event")
  return listen<unknown>("friday://business-research-action", event => {
    const action = z.object({ label: z.literal(label), action: z.enum(["extract", "close"]) }).safeParse(event.payload)
    if (action.success) handler(action.data.action)
  })
}
/** The search area's center is context only; never represent it as a business pin. */
export function businessSearchLead(name: string, source: string, center: [number, number], query: string, text: string): MapPlace {
  const url = safePlaceWebsite(source)
  if (!url || !name.trim() || name.trim().length > 180) throw new Error("Review the business name and source URL before saving a lead.")
  const [lng, lat] = center
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) throw new Error("Invalid search area")
  return { id: `research/${crypto.randomUUID()}`, name: name.trim(), category: "Research lead", lat, lng, tags: {},
    locationPrecision: "area", researchSourceUrl: url, researchQuery: query.slice(0, 1000), researchExcerpt: text.slice(0, 4000),
    provenance: { source: "Google browser research · user reviewed", fetchedAt: Date.now(), cached: false, stale: false } }
}
