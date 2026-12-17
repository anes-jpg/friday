import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { ExtensionSurfaceCards } from "../src/components/extensions/ExtensionSurfaceCards"
import { enabledExtensionSurfaces, extensionSchema, useExtensions, type ExtensionPackage } from "../src/lib/extensions"
import {
  applyNotchExtensionSurfaces, FRIDAY_NOTCH_EXTENSIONS_EVENT, FRIDAY_NOTCH_EXTENSIONS_REQUEST_EVENT,
  notchExtensionSurfacesSchema, notchExtensionSurfacesSnapshot, subscribeNotchExtensionPublisher,
  subscribeNotchExtensionSurfaces, useNotchExtensionSurfaces,
} from "../src/lib/notch-extension-surfaces"

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn(), emitTo: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: mocks.invoke }))
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen, emitTo: mocks.emitTo }))

const initialExtensions = useExtensions.getState()
const stops: Array<(() => void) | undefined> = []
const listeners = new Map<string, (event: { payload: unknown }) => void>()
let durable: { revision: number; packages: ExtensionPackage[] }
const packageWithCards = (enabled = false): ExtensionPackage => extensionSchema.parse({
  id: "saved-helper", name: "Saved helper", kind: "plugin", version: "1.0.0", description: "",
  instructions: "Instructions stay in the main window.", source: "local", enabled, commands: [],
  surfaces: [
    { id: "island-note", slot: "notch", kind: "note", title: "My saved note", body: "Read the brief.", tone: "cyan" },
    { id: "work-note", slot: "workbench", kind: "status", title: "Workspace only", body: "Saved text.", tone: "neutral" },
  ],
})
const payload = (revision = 1) => ({ revision, cards: enabledExtensionSurfaces([packageWithCards(true)], "notch") })
function receive(event: string, value: unknown) { listeners.get(event)?.({ payload: value }) }
function latestPublished() {
  return mocks.emitTo.mock.calls.filter(call => call[1] === FRIDAY_NOTCH_EXTENSIONS_EVENT).at(-1)?.[2] as unknown
}
function startPublisher() { const stop = subscribeNotchExtensionPublisher(); stops.push(stop); return stop }
function startReceiver() { const stop = subscribeNotchExtensionSurfaces(); stops.push(stop); return stop }

beforeEach(() => {
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} })
  listeners.clear()
  durable = { revision: 7, packages: [packageWithCards(false)] }
  useExtensions.setState({ ...initialExtensions, packages: [], revision: 0, ready: false, busy: false, error: null }, true)
  useNotchExtensionSurfaces.setState({ revision: -1, cards: [] }, true)
  mocks.listen.mockReset().mockImplementation(async (name: string, listener: (event: { payload: unknown }) => void) => {
    listeners.set(name, listener)
    return vi.fn(() => { if (listeners.get(name) === listener) listeners.delete(name) })
  })
  mocks.emitTo.mockReset().mockImplementation(async (_target: string, event: string, value: unknown) => receive(event, value))
  mocks.invoke.mockReset().mockImplementation(async (command: string, args: unknown) => {
    if (command === "extension_list") return structuredClone(durable)
    if (command === "extension_save") {
      const input = args as { revision: number; packages: unknown }
      if (input.revision !== durable.revision) throw new Error("Extensions changed in another window.")
      durable = { revision: durable.revision + 1, packages: extensionSchema.array().parse(input.packages) }
      return structuredClone(durable)
    }
    throw new Error("Unexpected command: " + command)
  })
})
afterEach(() => {
  for (const stop of stops.splice(0)) stop?.()
  useExtensions.setState(initialExtensions, true)
  useNotchExtensionSurfaces.setState({ revision: -1, cards: [] }, true)
  vi.unstubAllGlobals()
})

describe("persisted extension display lifecycle", () => {
  it("saves a new authored empty surfaces array without stripping it at the desktop boundary", async () => {
    await useExtensions.getState().hydrate()
    const authored = { ...packageWithCards(false), surfaces: [] }
    await useExtensions.getState().save([authored])
    expect(mocks.invoke).toHaveBeenLastCalledWith("extension_save", { revision: 7, packages: [authored] })
    useExtensions.setState({ packages: [], ready: false })
    await useExtensions.getState().hydrate()
    expect(useExtensions.getState().packages[0].surfaces).toEqual([])
    expect(useExtensions.getState().packages[0].enabled).toBe(false)
  })

  it("hydrates disabled, enables both slots, reloads, edits, disables and uninstalls saved cards", async () => {
    startPublisher(); startReceiver()
    await vi.waitFor(() => expect(listeners.size).toBe(2))
    await useExtensions.getState().hydrate()
    await vi.waitFor(() => expect(useNotchExtensionSurfaces.getState().revision).toBe(7))
    expect(useNotchExtensionSurfaces.getState().cards).toEqual([])
    await useExtensions.getState().save([packageWithCards(true)])
    await vi.waitFor(() => expect(useNotchExtensionSurfaces.getState().revision).toBe(8))
    expect(useNotchExtensionSurfaces.getState().cards[0].surface.title).toBe("My saved note")
    expect(enabledExtensionSurfaces(useExtensions.getState().packages, "workbench")[0].surface.title).toBe("Workspace only")

    useExtensions.setState({ packages: [], ready: false })
    await useExtensions.getState().hydrate()
    await vi.waitFor(() => expect(useNotchExtensionSurfaces.getState().cards).toHaveLength(1))
    expect(useExtensions.getState().packages).toEqual(durable.packages)
    const edited = packageWithCards(true)
    const editedCard = edited.surfaces?.[0]
    if (!editedCard) throw new Error("Expected authored island card")
    editedCard.title = "Updated saved note"
    await useExtensions.getState().save([edited])
    await vi.waitFor(() => expect(useNotchExtensionSurfaces.getState().cards[0].surface.title).toBe("Updated saved note"))
    await useExtensions.getState().save([{ ...edited, enabled: false }])
    await vi.waitFor(() => expect(useNotchExtensionSurfaces.getState().cards).toEqual([]))
    expect(enabledExtensionSurfaces(useExtensions.getState().packages, "workbench")).toEqual([])
    await useExtensions.getState().save([])
    await vi.waitFor(() => expect(useNotchExtensionSurfaces.getState().revision).toBe(11))
    expect(durable.packages).toEqual([])
    expect(mocks.invoke.mock.calls.every(call => call[0] === "extension_list" || call[0] === "extension_save")).toBe(true)
  })

  it("leaves displayed cards and revision unchanged after a rejected save", async () => {
    durable.packages = [packageWithCards(true)]
    await useExtensions.getState().hydrate()
    startPublisher(); startReceiver()
    await vi.waitFor(() => expect(useNotchExtensionSurfaces.getState().revision).toBe(7))
    mocks.invoke.mockRejectedValueOnce(new Error("Extensions changed in another window."))
    await expect(useExtensions.getState().save([])).rejects.toThrow("another window")
    expect(useExtensions.getState().packages).toEqual(durable.packages)
    expect(useNotchExtensionSurfaces.getState().cards).toHaveLength(1)
    expect(useNotchExtensionSurfaces.getState().revision).toBe(7)
  })

  it("publishes no unhydrated or disabled cards and never includes instructions or commands", () => {
    useExtensions.setState({ ready: true, revision: 4, packages: [packageWithCards(true), { ...packageWithCards(false), id: "disabled" }] })
    const snapshot = notchExtensionSurfacesSnapshot()
    expect(snapshot.cards).toHaveLength(1)
    expect(JSON.stringify(snapshot)).not.toContain("Instructions stay")
    expect(snapshot.cards[0]).not.toHaveProperty("instructions")
    expect(snapshot.cards[0]).not.toHaveProperty("commands")
    expect(snapshot.cards[0].surface.slot).toBe("notch")
    useExtensions.setState({ ready: false })
    expect(notchExtensionSurfacesSnapshot().cards).toEqual([])
  })

  it("renders only text and provenance with no actionable markup or bridge controls", () => {
    const cards = payload().cards
    cards[0].surface.title = "<script>execute()</script>"
    cards[0].surface.body = '<img src=x onerror="confirm()">'
    const html = renderToStaticMarkup(<ExtensionSurfaceCards cards={cards} label="Enabled command island widgets" />)
    expect(html).toContain("Saved helper")
    expect(html).toContain("&lt;script&gt;")
    expect(html).toContain("&lt;img")
    expect(html).not.toMatch(/<(button|a|script|img|input)\b/i)
    expect(renderToStaticMarkup(<ExtensionSurfaceCards cards={[]} label="Empty" />)).toBe("")
  })
})

describe("separate Notch extension display bridge", () => {
  it("rejects stale, duplicate, unsupported and executable card envelopes", () => {
    expect(applyNotchExtensionSurfaces(payload(4))).toBe(true)
    const current = useNotchExtensionSurfaces.getState()
    for (const invalid of [
      payload(3), null, [], { ...payload(5), instructions: "Injected" },
      { revision: 5, cards: [payload().cards[0], payload().cards[0]] },
      { revision: 5, cards: [{ ...payload().cards[0], commands: [] }] },
      { revision: 5, cards: [{ ...payload().cards[0], surface: { ...payload().cards[0].surface, slot: "workbench" } }] },
      { revision: 5, cards: [{ ...payload().cards[0], surface: { ...payload().cards[0].surface, onClick: "approve" } }] },
      { revision: Number.MAX_SAFE_INTEGER + 1, cards: [] },
      { revision: 5, cards: Array.from({ length: 9 }, (_, index) => ({ ...payload().cards[0], surface: { ...payload().cards[0].surface, id: "card-" + index } })) },
      { revision: 5, cards: [payload().cards[0], { ...payload().cards[0], packageName: "Different name", surface: { ...payload().cards[0].surface, id: "other" } }] },
    ]) {
      expect(applyNotchExtensionSurfaces(invalid)).toBe(false)
      expect(useNotchExtensionSurfaces.getState()).toBe(current)
    }
    expect(applyNotchExtensionSurfaces({ revision: 5, cards: [] })).toBe(true)
    expect(useNotchExtensionSurfaces.getState().cards).toEqual([])
  })

  it("bounds cards to the installed package/surface limits and matches unicode text limits", () => {
    const cards = Array.from({ length: 800 }, (_, index) => ({
      ...payload().cards[0], packageId: "package-" + Math.floor(index / 8),
      surface: { ...payload().cards[0].surface, id: "card-" + index },
    }))
    expect(notchExtensionSurfacesSchema.safeParse({ revision: 1, cards }).success).toBe(true)
    expect(notchExtensionSurfacesSchema.safeParse({ revision: 1, cards: [...cards, { ...cards[0], packageId: "extra" }] }).success).toBe(false)
    const card = payload().cards[0]
    card.surface.title = "😀".repeat(40)
    card.surface.body = "雪".repeat(600)
    expect(applyNotchExtensionSurfaces({ revision: 1, cards: [card] })).toBe(true)
    card.surface.title += "x"
    expect(applyNotchExtensionSurfaces({ revision: 2, cards: [card] })).toBe(false)
  })

  it("registers a receiver before requesting a snapshot and does not require active voice work", async () => {
    const order: string[] = []
    mocks.listen.mockImplementation(async (name: string, listener: (event: { payload: unknown }) => void) => {
      order.push("listen"); listeners.set(name, listener); return vi.fn()
    })
    mocks.emitTo.mockImplementation(async (target: string, event: string) => {
      order.push("request")
      expect(target).toBe("main"); expect(event).toBe(FRIDAY_NOTCH_EXTENSIONS_REQUEST_EVENT)
      receive(FRIDAY_NOTCH_EXTENSIONS_EVENT, payload(9))
    })
    startReceiver()
    await vi.waitFor(() => expect(useNotchExtensionSurfaces.getState().revision).toBe(9))
    expect(order).toEqual(["listen", "request"])
  })

  it("deduplicates unrelated busy/error changes and replays latest saved data for a new Notch mount", async () => {
    useExtensions.setState({ ready: true, revision: 2, packages: [packageWithCards(true)] })
    startPublisher()
    await vi.waitFor(() => expect(latestPublished()).toEqual(payload(2)))
    const count = mocks.emitTo.mock.calls.length
    useExtensions.setState({ busy: true, error: "Only display ownership matters" })
    await Promise.resolve()
    expect(mocks.emitTo.mock.calls).toHaveLength(count)
    receive(FRIDAY_NOTCH_EXTENSIONS_REQUEST_EVENT, undefined)
    await vi.waitFor(() => expect(mocks.emitTo.mock.calls).toHaveLength(count + 1))
    expect(latestPublished()).toEqual(payload(2))
  })

  it("drops an invalid store snapshot without emitting and recovers on the next valid save", async () => {
    const invalid = packageWithCards(true)
    const invalidCard = invalid.surfaces?.[0]
    if (!invalidCard) throw new Error("Expected authored island card")
    invalidCard.title = "x".repeat(81)
    useExtensions.setState({ ready: true, revision: 2, packages: [invalid] })
    startPublisher()
    await vi.waitFor(() => expect(listeners.has(FRIDAY_NOTCH_EXTENSIONS_REQUEST_EVENT)).toBe(true))
    await Promise.resolve()
    expect(mocks.emitTo).not.toHaveBeenCalled()
    useExtensions.setState({ revision: 3, packages: [packageWithCards(true)] })
    await vi.waitFor(() => expect(latestPublished()).toEqual(payload(3)))
  })

  it("ignores late receive events and releases a listener resolved after cleanup", async () => {
    let finish: ((stop: () => void) => void) | undefined
    let obsolete: ((event: { payload: unknown }) => void) | undefined
    mocks.listen.mockImplementation((_name: string, listener: (event: { payload: unknown }) => void) => {
      obsolete = listener
      return new Promise<() => void>(resolve => { finish = resolve })
    })
    const stop = startReceiver()
    await vi.waitFor(() => expect(mocks.listen).toHaveBeenCalledOnce())
    stop?.(); stop?.()
    const release = vi.fn()
    finish?.(release)
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce())
    obsolete?.({ payload: payload(9) })
    expect(useNotchExtensionSurfaces.getState().revision).toBe(-1)
    expect(mocks.emitTo).not.toHaveBeenCalled()
  })

  it("releases publisher store/listener subscriptions and prevents a late emit", async () => {
    useExtensions.setState({ ready: true })
    const stop = startPublisher()
    await vi.waitFor(() => expect(mocks.emitTo).toHaveBeenCalled())
    const count = mocks.emitTo.mock.calls.length
    const request = listeners.get(FRIDAY_NOTCH_EXTENSIONS_REQUEST_EVENT)
    stop?.(); stop?.()
    useExtensions.setState({ ready: true, revision: 4, packages: [packageWithCards(true)] })
    request?.({ payload: undefined })
    await Promise.resolve()
    expect(mocks.emitTo.mock.calls).toHaveLength(count)
    expect(listeners.has(FRIDAY_NOTCH_EXTENSIONS_REQUEST_EVENT)).toBe(false)
  })

  it("does not subscribe or publish in the browser fallback", async () => {
    vi.stubGlobal("window", {})
    expect(startPublisher()).toBeUndefined()
    expect(startReceiver()).toBeUndefined()
    await Promise.resolve()
    expect(mocks.listen).not.toHaveBeenCalled()
    expect(mocks.emitTo).not.toHaveBeenCalled()
  })
})
