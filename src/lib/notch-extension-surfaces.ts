import { create } from "zustand"
import { z } from "zod"
import { enabledExtensionSurfaces, extensionSurfaceSchema, useExtensions } from "./extensions"

export const FRIDAY_NOTCH_EXTENSIONS_EVENT = "friday:notch-extensions"
export const FRIDAY_NOTCH_EXTENSIONS_REQUEST_EVENT = "friday:notch-extensions-request"

// Only bounded display data crosses this bridge, never package instructions,
// reviewed command arguments, provider settings or executable callbacks.
const contributionSchema = z.object({
  packageId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
  packageName: z.string().trim().min(1).max(160),
  surface: extensionSurfaceSchema.extend({ slot: z.literal("notch") }),
}).strict()
export const notchExtensionSurfacesSchema = z.object({
  revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  cards: z.array(contributionSchema).max(800),
}).strict().superRefine((value, context) => {
  const keys = value.cards.map(card => card.packageId + ":" + card.surface.id)
  if (new Set(keys).size !== keys.length) context.addIssue({ code: "custom", path: ["cards"], message: "Duplicate command island card." })
  const packages = new Map<string, { name: string; count: number }>()
  for (const card of value.cards) {
    const prior = packages.get(card.packageId)
    if (prior && prior.name !== card.packageName) context.addIssue({ code: "custom", path: ["cards"], message: "Inconsistent command island package name." })
    packages.set(card.packageId, { name: card.packageName, count: (prior?.count ?? 0) + 1 })
  }
  if (packages.size > 100 || [...packages.values()].some(packageItem => packageItem.count > 8)) {
    context.addIssue({ code: "custom", path: ["cards"], message: "Command island cards exceed installed package limits." })
  }
})
export type NotchExtensionSurfaces = z.infer<typeof notchExtensionSurfacesSchema>

export const useNotchExtensionSurfaces = create<NotchExtensionSurfaces>(() => ({ revision: -1, cards: [] }))

export function notchExtensionSurfacesSnapshot(): NotchExtensionSurfaces {
  const state = useExtensions.getState()
  return notchExtensionSurfacesSchema.parse({
    revision: state.revision,
    cards: state.ready ? enabledExtensionSurfaces(state.packages, "notch") : [],
  })
}

export function applyNotchExtensionSurfaces(value: unknown): boolean {
  const parsed = notchExtensionSurfacesSchema.safeParse(value)
  if (!parsed.success || parsed.data.revision < useNotchExtensionSurfaces.getState().revision) return false
  useNotchExtensionSurfaces.setState(parsed.data)
  return true
}

function nativeBridgeAvailable() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

/** Main-window owner: emit only when saved extension display data changes. */
export function subscribeNotchExtensionPublisher() {
  if (!nativeBridgeAvailable()) return
  let disposed = false
  let stopRequest: (() => void) | undefined
  let lastSignature = ""
  const publish = async (force = false) => {
    if (!useExtensions.getState().ready) return
    let signature = ""
    try {
      const payload = notchExtensionSurfacesSnapshot()
      signature = JSON.stringify(payload)
      if (disposed || (!force && signature === lastSignature)) return
      lastSignature = signature
      const { emitTo } = await import("@tauri-apps/api/event")
      if (!disposed) await emitTo("notch", FRIDAY_NOTCH_EXTENSIONS_EVENT, payload)
    } catch {
      if (lastSignature === signature) lastSignature = ""
    }
  }
  const stopStore = useExtensions.subscribe(() => { void publish() })
  void import("@tauri-apps/api/event").then(async ({ listen }) => {
    if (disposed) return
    stopRequest = await listen(FRIDAY_NOTCH_EXTENSIONS_REQUEST_EVENT, () => { if (!disposed) void publish(true) })
    if (disposed) { stopRequest(); return }
    void publish(true)
  }).catch(() => {})
  return () => {
    if (disposed) return
    disposed = true
    stopStore()
    stopRequest?.()
  }
}

/** Notch window: listen before requesting the current saved package revision. */
export function subscribeNotchExtensionSurfaces() {
  if (!nativeBridgeAvailable()) return
  let disposed = false
  let stopState: (() => void) | undefined
  void import("@tauri-apps/api/event").then(async ({ listen, emitTo }) => {
    if (disposed) return
    stopState = await listen<unknown>(FRIDAY_NOTCH_EXTENSIONS_EVENT, event => {
      if (!disposed) applyNotchExtensionSurfaces(event.payload)
    })
    if (disposed) { stopState(); return }
    await emitTo("main", FRIDAY_NOTCH_EXTENSIONS_REQUEST_EVENT)
  }).catch(() => {})
  return () => {
    if (disposed) return
    disposed = true
    stopState?.()
  }
}
