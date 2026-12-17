import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const bootstrap = vi.hoisted(() => ({
  hydrateProjects: vi.fn(), hydratePlaces: vi.fn(), createRoot: vi.fn(), render: vi.fn(),
  app: vi.fn(() => null), motion: vi.fn(() => null),
}))
vi.mock("react-dom/client", () => ({ default: { createRoot: bootstrap.createRoot } }))
vi.mock("../src/App", () => ({ default: bootstrap.app }))
vi.mock("../src/lib/query", () => ({ workspaceQueryClient: {} }))
vi.mock("../src/lib/projects", () => ({ useProjects: { getState: () => ({ hydrate: bootstrap.hydrateProjects }) } }))
vi.mock("../src/lib/saved-places", () => ({ useSavedPlaces: { getState: () => ({ hydrate: bootstrap.hydratePlaces }) } }))
vi.mock("../src/components/motion/FridayMotion", () => ({ FridayMotion: bootstrap.motion }))
// This exercises entrypoint behavior; stylesheet compilation has its own build
// gate and must not leave timed-out imports mutating a later case's spies.
vi.mock("../src/styles/theme.css", () => ({}))
vi.mock("../src/styles/operator-refinement.css", () => ({}))
vi.mock("../src/styles/motion-system.css", () => ({}))
vi.mock("../src/styles/frosted-shell.css", () => ({}))
vi.mock("../src/styles/frosted-chat.css", () => ({}))
vi.mock("../src/styles/frosted-workspaces.css", () => ({}))
vi.mock("../src/styles/brand-studio.css", () => ({}))
vi.mock("../src/styles/client-follow-ups.css", () => ({}))
vi.mock("../src/styles/run-recovery.css", () => ({}))
vi.mock("../src/styles/command-center.css", () => ({}))
vi.mock("../src/styles/notch-bar.css", () => ({}))

function renderedElements(value: unknown): Array<{ type: unknown; props?: { children?: unknown; role?: string } }> {
  if (!value || typeof value !== "object" || !("type" in value)) return []
  const element = value as { type: unknown; props?: { children?: unknown; role?: string } }
  const children = element.props?.children
  return [element, ...(Array.isArray(children) ? children : [children]).flatMap(renderedElements)]
}
function renderedTypes() {
  return renderedElements(bootstrap.render.mock.calls[0]?.[0]).map(element => element.type)
}

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  bootstrap.hydrateProjects.mockReset().mockResolvedValue(undefined)
  bootstrap.hydratePlaces.mockReset().mockResolvedValue(undefined)
  bootstrap.createRoot.mockReturnValue({ render: bootstrap.render })
  vi.stubGlobal("window", {})
  vi.stubGlobal("document", { getElementById: vi.fn(() => ({ id: "root" })) })
})
afterEach(() => vi.unstubAllGlobals())

describe("native Notch entrypoint isolation", () => {
  it.each([
    { currentWindow: { label: "notch" } },
    { currentWebview: { label: "notch" } },
  ])("does not hydrate a workspace or mount global notifications for the native island: %j", async metadata => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { metadata }, location: { search: "?surface=console" } })
    await import("../src/main")
    expect(bootstrap.hydrateProjects).not.toHaveBeenCalled()
    expect(bootstrap.hydratePlaces).not.toHaveBeenCalled()
    expect(renderedTypes()).toContain(bootstrap.app)
    expect(renderedTypes()).not.toContain(bootstrap.motion)
  })

  it.each(["main", "console"])("preserves ordered workspace hydration and motion for the %s window", async label => {
    let finishProjects!: () => void
    bootstrap.hydrateProjects.mockImplementation(() => new Promise<void>(resolve => { finishProjects = resolve }))
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { metadata: { currentWindow: { label } } } })
    await import("../src/main")
    expect(bootstrap.hydrateProjects).toHaveBeenCalledOnce()
    expect(bootstrap.hydratePlaces).not.toHaveBeenCalled()
    expect(renderedTypes()).toContain(bootstrap.app)
    expect(renderedTypes()).toContain(bootstrap.motion)
    finishProjects()
    await Promise.resolve()
    expect(bootstrap.hydratePlaces).toHaveBeenCalledOnce()
  })

  it("does not classify browser URL hints as a native island", async () => {
    vi.stubGlobal("window", { location: { search: "?surface=notch" } })
    await import("../src/main")
    await Promise.resolve()
    expect(bootstrap.hydrateProjects).toHaveBeenCalledOnce()
    expect(bootstrap.hydratePlaces).toHaveBeenCalledOnce()
    expect(renderedTypes()).toContain(bootstrap.motion)
  })

  it("uses current-window identity before a conflicting webview label", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { metadata: {
      currentWindow: { label: "main" }, currentWebview: { label: "notch" },
    } } })
    await import("../src/main")
    expect(bootstrap.hydrateProjects).toHaveBeenCalledOnce()
    expect(renderedTypes()).toContain(bootstrap.motion)
  })

  it.each([undefined, {}, { currentWindow: { label: 42 } }])("does not guess workspace authority from missing or invalid native metadata: %j", async metadata => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { metadata }, location: { search: "?surface=console" } })
    await import("../src/main")
    expect(bootstrap.hydrateProjects).not.toHaveBeenCalled()
    expect(bootstrap.hydratePlaces).not.toHaveBeenCalled()
    expect(renderedTypes()).not.toContain(bootstrap.app)
    expect(renderedTypes()).not.toContain(bootstrap.motion)
    expect(renderedElements(bootstrap.render.mock.calls[0]?.[0]).some(element => element.props?.role === "alert")).toBe(true)
  })

  it("renders a startup error without side effects when native identity cannot be read", async () => {
    vi.stubGlobal("window", { get __TAURI_INTERNALS__(): never { throw new Error("Unavailable native metadata") } })
    await import("../src/main")
    expect(bootstrap.hydrateProjects).not.toHaveBeenCalled()
    expect(bootstrap.hydratePlaces).not.toHaveBeenCalled()
    expect(renderedTypes()).not.toContain(bootstrap.app)
    expect(renderedElements(bootstrap.render.mock.calls[0]?.[0]).some(element => element.props?.role === "alert")).toBe(true)
  })
})
