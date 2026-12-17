import { beforeEach, describe, expect, it, vi } from "vitest"
import { useExtensions, type ExtensionPackage } from "../src/lib/extensions"

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: mocks.invoke }))

const initial = useExtensions.getState()
const packageItem = (enabled: boolean): ExtensionPackage => ({
  id: "saved-helper", name: "Saved helper", kind: "plugin", version: "1.0.0",
  description: "", instructions: "Keep the saved note.", source: "local", enabled,
  commands: [], surfaces: [],
})
const snapshot = (revision: number, enabled = false) => ({ revision, packages: [packageItem(enabled)] })
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail })
  return { promise, resolve, reject }
}
beforeEach(() => {
  mocks.invoke.mockReset()
  useExtensions.setState(initial, true)
})

describe("extension hydration ownership", () => {
  it("keeps the latest completed load when an older response arrives later", async () => {
    const old = deferred<unknown>(), latest = deferred<unknown>()
    mocks.invoke.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise)
    const first = useExtensions.getState().hydrate(), second = useExtensions.getState().hydrate()
    latest.resolve(snapshot(3, true)); await second
    old.resolve(snapshot(2)); await first
    expect(useExtensions.getState()).toMatchObject({ revision: 3, packages: [packageItem(true)], ready: true, error: null })
  })
  it("ignores an old load failure after a newer successful load", async () => {
    const old = deferred<unknown>()
    mocks.invoke.mockReturnValueOnce(old.promise).mockResolvedValueOnce(snapshot(3, true))
    const first = useExtensions.getState().hydrate()
    await useExtensions.getState().hydrate()
    old.reject(new Error("Old read failed")); await first
    expect(useExtensions.getState()).toMatchObject({ revision: 3, ready: true, error: null })
  })
  it.each(["response", "failure"] as const)("keeps a saved edit when a pending load ends with a stale %s", async ending => {
    useExtensions.setState({ ...snapshot(4), ready: true })
    const old = deferred<unknown>()
    mocks.invoke.mockReturnValueOnce(old.promise).mockResolvedValueOnce(snapshot(5, true))
    const loading = useExtensions.getState().hydrate()
    await useExtensions.getState().save([packageItem(true)])
    if (ending === "response") old.resolve(snapshot(4))
    else old.reject(new Error("Obsolete read failed"))
    await loading
    expect(useExtensions.getState()).toMatchObject({ revision: 5, packages: [packageItem(true)], ready: true, busy: false, error: null })
  })
  it("leaves an active save in charge and does not start another list request", async () => {
    useExtensions.setState({ ...snapshot(6), ready: true })
    const saving = deferred<unknown>()
    mocks.invoke.mockReturnValueOnce(saving.promise)
    const pending = useExtensions.getState().save([packageItem(true)])
    await useExtensions.getState().hydrate()
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    expect(mocks.invoke.mock.calls[0][0]).toBe("extension_save")
    expect(useExtensions.getState().busy).toBe(true)
    saving.resolve(snapshot(7, true)); await pending
    expect(useExtensions.getState()).toMatchObject({ revision: 7, ready: true, busy: false, error: null })
  })
  it("rejects a lower revision but permits the latest same-revision refresh", async () => {
    useExtensions.setState({ ...snapshot(9, true), ready: true })
    mocks.invoke.mockResolvedValueOnce(snapshot(8)).mockResolvedValueOnce(snapshot(9))
    await useExtensions.getState().hydrate()
    expect(useExtensions.getState().packages[0].enabled).toBe(true)
    await useExtensions.getState().hydrate()
    expect(useExtensions.getState()).toMatchObject({ revision: 9, packages: [packageItem(false)], ready: true, error: null })
  })
  it("reports a current failure and permits an explicit retry", async () => {
    mocks.invoke.mockRejectedValueOnce(new Error("Library unavailable")).mockResolvedValueOnce(snapshot(2, true))
    await useExtensions.getState().hydrate()
    expect(useExtensions.getState()).toMatchObject({ ready: false, error: "Error: Library unavailable" })
    await expect(useExtensions.getState().save([packageItem(true)])).rejects.toThrow("finish loading")
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    await useExtensions.getState().hydrate()
    expect(useExtensions.getState()).toMatchObject({ revision: 2, ready: true, error: null })
  })
  it("does not hide a failed save behind an older successful load", async () => {
    useExtensions.setState({ ...snapshot(4), ready: true })
    const old = deferred<unknown>()
    mocks.invoke.mockReturnValueOnce(old.promise).mockRejectedValueOnce(new Error("Save conflict"))
    const loading = useExtensions.getState().hydrate()
    await expect(useExtensions.getState().save([packageItem(true)])).rejects.toThrow("Save conflict")
    old.resolve(snapshot(4)); await loading
    expect(useExtensions.getState()).toMatchObject({ revision: 4, packages: [packageItem(false)], ready: true, busy: false, error: "Error: Save conflict" })
  })
})
