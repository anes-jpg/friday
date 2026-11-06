import { describe, expect, it, vi } from "vitest"
import { createBusinessResearchSession, type BusinessResearchPorts } from "../src/lib/business-research-session"
import type { BusinessSearchCapture, BusinessSelection } from "../src/lib/business-search"

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const selection: BusinessSelection = { name: "Atlas", city: "Oran", address: "", lat: 35.7, lng: -0.6, source: null }
const listing: BusinessSearchCapture = { url: "https://www.google.com/maps/place/Atlas", title: "Atlas", selectedName: "Atlas", text: "Atlas Oran", phones: ["041 59 02 59"], addresses: [], results: [], photos: [] }

function setup() {
  const automatic = deferred<BusinessSearchCapture>()
  const manual = deferred<BusinessSearchCapture>()
  const listener = deferred<() => void>()
  let action: (action: "extract" | "close") => void = () => {}
  const unlisten = vi.fn()
  const ports: BusinessResearchPorts = {
    listen: vi.fn(async (_label, handler) => { action = handler; return listener.promise }),
    open: vi.fn(async () => {}), capture: vi.fn(() => automatic.promise),
    pull: vi.fn(() => manual.promise), close: vi.fn(async () => {}),
  }
  const onCapture = vi.fn()
  const onState = vi.fn()
  const session = createBusinessResearchSession({ ports, onCapture, onState })
  return { session, ports, automatic, manual, listener, unlisten, onCapture, onState, action: (value: "extract" | "close") => action(value) }
}

describe("Google window extraction control", () => {
  it("registers the extraction action before Google opens and remains usable after automatic failure", async () => {
    const run = setup()
    const start = run.session.start(selection)
    expect(run.ports.open).not.toHaveBeenCalled()
    run.listener.resolve(run.unlisten)
    await vi.waitFor(() => expect(run.ports.capture).toHaveBeenCalled())
    run.automatic.reject(new Error("Several branches match"))
    await start
    expect(run.onState).toHaveBeenLastCalledWith(expect.objectContaining({ busy: false, windowReady: true }))
    expect(run.unlisten).not.toHaveBeenCalled()
    run.action("extract")
    expect(run.ports.pull).toHaveBeenCalledTimes(1)
    run.manual.resolve(listing)
    await vi.waitFor(() => expect(run.onCapture).toHaveBeenCalledWith(listing))
    expect(run.unlisten).toHaveBeenCalledTimes(1)
  })

  it("allows extraction during automatic polling and ignores duplicate clicks and late automatic results", async () => {
    const run = setup()
    run.listener.resolve(run.unlisten)
    const start = run.session.start(selection)
    await vi.waitFor(() => expect(run.ports.capture).toHaveBeenCalled())
    run.action("extract"); run.action("extract")
    expect(run.ports.pull).toHaveBeenCalledTimes(1)
    run.manual.resolve(listing)
    await vi.waitFor(() => expect(run.onCapture).toHaveBeenCalledTimes(1))
    run.automatic.resolve({ ...listing, selectedName: "Other branch" })
    await start
    expect(run.onCapture).toHaveBeenCalledTimes(1)
    expect(run.onState).toHaveBeenLastCalledWith({ busy: false, windowReady: false, pulling: false, error: null })
  })

  it("keeps extraction available when no listing is selected yet", async () => {
    const run = setup()
    run.listener.resolve(run.unlisten)
    const start = run.session.start(selection)
    await vi.waitFor(() => expect(run.ports.capture).toHaveBeenCalled())
    run.automatic.reject(new Error("Several branches match")); await start
    run.action("extract")
    run.manual.reject(new Error("Select one business listing"))
    await vi.waitFor(() => expect(run.onState).toHaveBeenLastCalledWith(expect.objectContaining({ windowReady: true, pulling: false, error: "Select one business listing" })))
    expect(run.onCapture).not.toHaveBeenCalled()
    expect(run.unlisten).not.toHaveBeenCalled()
    run.session.cancel()
  })

  it("gives a manual branch selection priority over a pending automatic snapshot", async () => {
    const run = setup()
    run.listener.resolve(run.unlisten)
    const start = run.session.start(selection)
    await vi.waitFor(() => expect(run.ports.capture).toHaveBeenCalled())
    run.action("extract")
    run.automatic.resolve({ ...listing, selectedName: "Old branch" })
    await start
    expect(run.onCapture).not.toHaveBeenCalled()
    run.manual.resolve(listing)
    await vi.waitFor(() => expect(run.onCapture).toHaveBeenCalledWith(listing))
  })

  it("cancels from the Google window and prevents an old callback replacing a new selection", async () => {
    const run = setup()
    run.listener.resolve(run.unlisten)
    const start = run.session.start(selection)
    await vi.waitFor(() => expect(run.ports.capture).toHaveBeenCalled())
    run.action("close")
    expect(run.ports.close).toHaveBeenCalledTimes(1)
    expect(run.unlisten).toHaveBeenCalledTimes(1)
    run.automatic.resolve(listing); await start
    expect(run.onCapture).not.toHaveBeenCalled()
    run.action("extract")
    expect(run.ports.pull).not.toHaveBeenCalled()
  })

  it("cleans up a late listener without opening Google after cancellation", async () => {
    const run = setup()
    const start = run.session.start(selection)
    run.session.cancel()
    run.listener.resolve(run.unlisten)
    await start
    expect(run.unlisten).toHaveBeenCalledTimes(1)
    expect(run.ports.open).not.toHaveBeenCalled()
  })
})
