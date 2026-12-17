import { afterEach, describe, expect, it, vi } from "vitest"
import type { ExtensionPackage } from "../src/lib/extensions"
import type { McpServer } from "../src/lib/mcp"
import { hasLibraryUpdate, libraryFavoriteKey, libraryNameCompare, matchesLibraryConnection } from "../src/lib/library-view"

const storageKey = "friday-library-view-v1"
const savedView = { version: 1, sort: "desc", layout: "list", favorites: ["extension:notes", "mcp:notes"] }
function memoryStorage(raw?: string) {
  const values = new Map<string, string>(raw === undefined ? [] : [[storageKey, raw]])
  const storage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { values.set(key, value) }),
    removeItem: vi.fn((key: string) => { values.delete(key) }),
  }
  vi.stubGlobal("localStorage", storage)
  return { storage, values }
}
async function loadView() {
  vi.resetModules()
  return (await import("../src/lib/library-view")).useLibraryView
}
function extension(version: string, patch: Partial<ExtensionPackage> = {}): ExtensionPackage {
  return { id: "notes", name: "Notes", kind: "skill", version, description: "", instructions: "Read notes", source: "Bundled · notes", enabled: true, commands: [], ...patch }
}
function connection(state: McpServer["status"]["state"], discoveryErrors: Record<string, string> = {}): McpServer {
  return { config: { id: "notes", name: "Notes", transport: "http", url: "https://fixture.invalid/notes", program: "", args: [], source: "Fixture", version: "1" }, hasCredentials: false,
    status: { state, sessionId: state === "connected" ? "session" : null, tools: [], error: null, serverVersion: null, discoveryErrors } }
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("Library view preferences", () => {
  it("restores bounded display preferences and keeps the lifecycle selection session-only", async () => {
    const { storage, values } = memoryStorage(JSON.stringify(savedView))
    const view = await loadView()
    expect(view.getState()).toMatchObject({ status: "all", sort: "desc", layout: "list", favorites: savedView.favorites, storageError: null })
    view.getState().setStatus("active")
    expect(storage.setItem).not.toHaveBeenCalled()
    view.getState().setLayout("grid")
    expect(JSON.parse(values.get(storageKey) || "null")).toEqual({ ...savedView, layout: "grid" })
    expect((await loadView()).getState().status).toBe("all")
  })

  it.each([
    "{not json", "null", "", JSON.stringify({ ...savedView, version: 2 }),
    JSON.stringify({ ...savedView, sort: "recent" }), JSON.stringify({ ...savedView, layout: "tiles" }),
    JSON.stringify({ ...savedView, status: "active" }), JSON.stringify({ ...savedView, credential: "must not load" }),
    JSON.stringify({ ...savedView, favorites: ["unknown:notes"] }), JSON.stringify({ ...savedView, favorites: ["mcp:"] }),
    JSON.stringify({ ...savedView, favorites: ["mcp:notes\nsecret"] }), JSON.stringify({ ...savedView, favorites: ["mcp:notes\n"] }),
    JSON.stringify({ ...savedView, favorites: ["mcp:notes", "mcp:notes"] }),
    JSON.stringify({ ...savedView, favorites: [`mcp:${"x".repeat(2197)}`] }),
    JSON.stringify({ ...savedView, favorites: Array.from({ length: 501 }, (_, index) => `mcp:${index}`) }),
  ])("keeps invalid saved data intact while allowing in-memory controls: %s", async raw => {
    const { storage, values } = memoryStorage(raw)
    const view = await loadView()
    expect(view.getState()).toMatchObject({ status: "all", sort: "asc", layout: "grid", favorites: [] })
    expect(view.getState().storageError).toContain("saved data has been kept")
    view.getState().setStatus("pending")
    view.getState().setLayout("list")
    view.getState().toggleFavorite("app:notes")
    expect(view.getState()).toMatchObject({ status: "pending", layout: "list", favorites: ["app:notes"] })
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(storage.removeItem).not.toHaveBeenCalled()
    expect(values.get(storageKey)).toBe(raw)
  })

  it("keeps controls available when storage access fails", async () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked") }, setItem: vi.fn() })
    const view = await loadView()
    view.getState().setSort("desc")
    view.getState().setStatus("favorites")
    expect(view.getState()).toMatchObject({ sort: "desc", status: "favorites" })
    expect(view.getState().storageError).toContain("could not be read")
  })

  it("retains changes on quota failure and clears the save error after recovery", async () => {
    const { storage, values } = memoryStorage()
    const view = await loadView()
    storage.setItem.mockImplementationOnce(() => { throw new Error("quota") })
    view.getState().toggleFavorite("mcp:notes")
    expect(view.getState().favorites).toEqual(["mcp:notes"])
    expect(view.getState().storageError).toContain("could not be saved")
    expect(values.has(storageKey)).toBe(false)
    view.getState().setSort("desc")
    expect(view.getState().storageError).toBeNull()
    expect(JSON.parse(values.get(storageKey) || "null")).toEqual({ version: 1, sort: "desc", layout: "grid", favorites: ["mcp:notes"] })
  })

  it("isolates favorites by source kind and toggles exact IDs without persisting item details", async () => {
    const { values } = memoryStorage()
    const view = await loadView()
    const keys = (["extension", "mcp", "connector", "registry", "app"] as const).map(kind => libraryFavoriteKey(kind, "notes"))
    keys.forEach(key => view.getState().toggleFavorite(key))
    view.getState().toggleFavorite("mcp:notes")
    expect(view.getState().favorites).toEqual(keys.filter(key => key !== "mcp:notes"))
    expect(Object.keys(JSON.parse(values.get(storageKey) || "null"))).toEqual(["version", "sort", "layout", "favorites"])
  })

  it("bounds new favorites and permits removal at capacity", async () => {
    const favorites = Array.from({ length: 500 }, (_, index) => `extension:${index}`)
    memoryStorage(JSON.stringify({ ...savedView, favorites }))
    const view = await loadView()
    view.getState().toggleFavorite("extension:overflow")
    expect(view.getState().favorites).toEqual(favorites)
    expect(view.getState().storageError).toContain("500")
    view.getState().toggleFavorite("extension:0")
    view.getState().toggleFavorite("extension:replacement")
    expect(view.getState().favorites).toHaveLength(500)
    expect(view.getState().favorites).toContain("extension:replacement")
    expect(view.getState().storageError).toBeNull()
  })

  it("rejects invalid new favorite keys and accepts the exact key size limit", async () => {
    memoryStorage()
    const view = await loadView()
    for (const key of ["unknown:notes", "mcp:", "mcp:bad\u0000id", "mcp:notes\n", `app:${"x".repeat(2197)}`]) view.getState().toggleFavorite(key)
    expect(view.getState().favorites).toEqual([])
    expect(view.getState().storageError).toContain("invalid")
    const key = `app:${"x".repeat(2196)}`
    view.getState().toggleFavorite(key)
    expect(view.getState().favorites).toEqual([key])
    expect(view.getState().storageError).toBeNull()
  })
})

describe("Library lifecycle helpers", () => {
  it("sorts names naturally in both directions without changing case matches", () => {
    expect(["Service 10", "service 2", "Alpha"].sort(libraryNameCompare("asc"))).toEqual(["Alpha", "service 2", "Service 10"])
    expect(["Service 10", "service 2", "Alpha"].sort(libraryNameCompare("desc"))).toEqual(["Service 10", "service 2", "Alpha"])
    expect(libraryNameCompare("asc")("NOTES", "notes")).toBe(0)
  })

  it("detects only newer numeric releases from the exact same package source", () => {
    expect(hasLibraryUpdate(extension("1.9"), extension("1.10"))).toBe(true)
    expect(hasLibraryUpdate(extension("1.0"), extension("1.0.0.1"))).toBe(true)
    expect(hasLibraryUpdate(extension("99999999999999999.9"), extension("100000000000000000.0"))).toBe(true)
    expect(hasLibraryUpdate(extension("1.0"), extension("1.0.0"))).toBe(false)
    expect(hasLibraryUpdate(extension("2"), extension("1.99"))).toBe(false)
    expect(hasLibraryUpdate(extension("1"), extension("2", { id: "other" }))).toBe(false)
    expect(hasLibraryUpdate(extension("1"), extension("2", { kind: "plugin" }))).toBe(false)
    expect(hasLibraryUpdate(extension("1"), extension("2", { source: "https://other.invalid/notes" }))).toBe(false)
  })

  it.each(["v2.0", "2.0-beta", "2.0+build", " 2.0", "2.0 ", "2.0\n", "2.0\r", "2..0", "02.0", "2.0e1", "", "latest"])("does not guess whether an opaque version is newer: %s", version => {
    expect(hasLibraryUpdate(extension("1.0"), extension(version))).toBe(false)
    expect(hasLibraryUpdate(extension(version), extension("3.0"))).toBe(false)
  })

  it("classifies real MCP states independently from partial discovery and favorite prefixes", () => {
    const healthy = connection("connected"), partial = connection("connected", { resources: "Unavailable" })
    for (const state of ["connected", "connecting", "disconnected", "error"] as const) {
      const server = connection(state)
      expect(matchesLibraryConnection(server, "all", [])).toBe(true)
      expect(matchesLibraryConnection(server, "installed", [])).toBe(true)
      expect(matchesLibraryConnection(server, "active", [])).toBe(state === "connected" || state === "connecting")
      expect(matchesLibraryConnection(server, "pending", [])).toBe(state === "disconnected" || state === "error")
      expect(matchesLibraryConnection(server, "updates", [])).toBe(false)
    }
    expect(matchesLibraryConnection(partial, "active", [])).toBe(true)
    expect(matchesLibraryConnection(partial, "pending", [])).toBe(true)
    expect(matchesLibraryConnection(healthy, "favorites", ["extension:notes", "connector:notes"])).toBe(false)
    expect(matchesLibraryConnection(healthy, "favorites", ["mcp:notes"])).toBe(true)
  })
})
