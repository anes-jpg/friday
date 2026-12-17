import { create } from "zustand"
import { z } from "zod"
import type { ExtensionPackage } from "./extensions"
import type { McpServer } from "./mcp"
import { mcpNeedsAttention } from "./mcp-view"

export type LibraryStatus = "all" | "installed" | "active" | "pending" | "favorites" | "updates"
export type LibrarySort = "asc" | "desc"
export type LibraryLayout = "grid" | "list"
type FavoriteKind = "extension" | "mcp" | "connector" | "registry" | "app"

const storageKey = "friday-library-view-v1"
const maximumFavorites = 500
const favoriteKeySchema = z.string().min(1).max(2200).regex(/^(extension|mcp|connector|registry|app):.+$/).refine(value => !/[\u0000-\u001f\u007f]/.test(value))
const savedViewSchema = z.object({
  version: z.literal(1),
  sort: z.enum(["asc", "desc"]),
  layout: z.enum(["grid", "list"]),
  favorites: z.array(favoriteKeySchema).max(maximumFavorites).refine(values => new Set(values).size === values.length),
}).strict()
type SavedView = z.infer<typeof savedViewSchema>
const defaultView = (): SavedView => ({ version: 1, sort: "asc", layout: "grid", favorites: [] })
const unreadableNotice = "Saved Library preferences could not be read. The saved data has been kept; changes will stay in this window."

export function libraryFavoriteKey(kind: FavoriteKind, id: string): string {
  return `${kind}:${id}`
}

interface LibraryViewStore {
  status: LibraryStatus
  sort: LibrarySort
  layout: LibraryLayout
  favorites: string[]
  storageError: string | null
  setStatus: (status: LibraryStatus) => void
  setSort: (sort: LibrarySort) => void
  setLayout: (layout: LibraryLayout) => void
  toggleFavorite: (key: string) => void
}

export const useLibraryView = create<LibraryViewStore>((set, get) => {
  let preserveSavedData = false
  let restored = defaultView()
  let storageError: string | null = null
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(storageKey)
    if (raw !== null) {
      // Bound parsing too, including the worst-case JSON escaping of every key.
      if (raw.length > maximumFavorites * 2200 * 6 + 1024) throw new Error("Library preferences exceed their storage limit")
      restored = savedViewSchema.parse(JSON.parse(raw))
    }
  } catch {
    preserveSavedData = true
    storageError = unreadableNotice
  }
  const commit = (patch: Partial<Pick<LibraryViewStore, "sort" | "layout" | "favorites">>) => {
    set(patch)
    if (preserveSavedData) return
    try {
      const { sort, layout, favorites } = get()
      localStorage.setItem(storageKey, JSON.stringify(savedViewSchema.parse({ version: 1, sort, layout, favorites })))
      set({ storageError: null })
    } catch {
      set({ storageError: "Library preferences could not be saved. Changes will stay in this window." })
    }
  }
  return {
    status: "all", sort: restored.sort, layout: restored.layout, favorites: restored.favorites, storageError,
    setStatus: status => set({ status }),
    setSort: sort => commit({ sort }),
    setLayout: layout => commit({ layout }),
    toggleFavorite: key => {
      if (!favoriteKeySchema.safeParse(key).success) {
        set({ storageError: "This Library item has an invalid favorite identifier." })
        return
      }
      const favorites = get().favorites
      if (favorites.includes(key)) { commit({ favorites: favorites.filter(value => value !== key) }); return }
      if (favorites.length >= maximumFavorites) {
        set({ storageError: "Remove a favorite before saving more than 500 Library favorites." })
        return
      }
      commit({ favorites: [...favorites, key] })
    },
  }
})

export function libraryNameCompare(sort: LibrarySort): (left: string, right: string) => number {
  const direction = sort === "desc" ? -1 : 1
  return (left, right) => direction * left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" })
}

export function hasLibraryUpdate(installed: ExtensionPackage, candidate: ExtensionPackage): boolean {
  if (installed.id !== candidate.id || installed.kind !== candidate.kind || installed.source !== candidate.source) return false
  const release = /^(0|[1-9]\d*)(?:\.(0|[1-9]\d*))*$/
  if (installed.version.trim() !== installed.version || candidate.version.trim() !== candidate.version
    || !release.test(installed.version) || !release.test(candidate.version)) return false
  const before = installed.version.split("."), after = candidate.version.split(".")
  for (let index = 0; index < Math.max(before.length, after.length); index++) {
    const left = before[index] || "0", right = after[index] || "0"
    if (left.length !== right.length) return right.length > left.length
    if (left !== right) return right > left
  }
  return false
}

export function matchesLibraryConnection(server: McpServer, status: LibraryStatus, favorites: readonly string[]): boolean {
  switch (status) {
    case "all":
    case "installed": return true
    case "active": return server.status.state === "connected" || server.status.state === "connecting"
    case "pending": return server.status.state === "disconnected" || mcpNeedsAttention(server)
    case "favorites": return favorites.includes(libraryFavoriteKey("mcp", server.config.id))
    case "updates": return false
  }
}
