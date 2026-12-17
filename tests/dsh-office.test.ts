import { beforeEach, describe, expect, it, vi } from "vitest"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

const native = vi.hoisted(() => ({ desktop: true, invoke: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ get isDesktop() { return native.desktop }, invokeCommand: native.invoke }))
import { DSH_OFFICE_STATUS_QUERY_KEY, cancelDshOfficeSetup, dshOfficePollInterval, dshOfficeProgressSummary, getDshOfficeStatus, installDshOfficeResources, type DshOfficeStatus } from "../src/lib/dsh-office"
import { HarnessOfficeSetup } from "../src/components/workbench/HarnessOfficeSetup"

function status(overrides: Partial<DshOfficeStatus> = {}): DshOfficeStatus {
  return { phase: "notInstalled", operationId: null, installed: false, version: "0.2.3", nodeVersion: "22.23.5", progress: null, message: "Optional Office resources are not installed.", ...overrides }
}
const working = () => status({ phase: "working", operationId: "office-operation-a", progress: { phase: "downloading", artifact: "office-kit", completedArtifacts: 2, totalArtifacts: 5, downloadedBytes: 1_048_576, extractedBytes: 2_097_152, message: "Downloading the pinned Office resources." }, message: "Office resource setup is working." })
function renderStatus(value: DshOfficeStatus) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(DSH_OFFICE_STATUS_QUERY_KEY, value)
  try { return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(HarnessOfficeSetup))) }
  finally { client.clear() }
}

beforeEach(() => { vi.clearAllMocks(); native.desktop = true; native.invoke.mockResolvedValue(status()) })

describe("optional Office resource IPC", () => {
  it("reads the native resource state without starting an install or Office operation", async () => {
    const current = working()
    native.invoke.mockResolvedValueOnce(current)
    expect(await getDshOfficeStatus()).toEqual(current)
    expect(native.invoke).toHaveBeenCalledExactlyOnceWith("dsh_office_status")
  })

  it("keeps setup and repair explicit and returns the owned background operation", async () => {
    native.invoke.mockResolvedValue(working())
    expect((await installDshOfficeResources()).operationId).toBe("office-operation-a")
    expect(native.invoke).toHaveBeenLastCalledWith("dsh_office_install", { repair: false })
    await installDshOfficeResources(true)
    expect(native.invoke).toHaveBeenLastCalledWith("dsh_office_install", { repair: true })
    expect(native.invoke).toHaveBeenCalledTimes(2)
  })

  it("cancels only the captured operation even when a later operation replaces the displayed state", async () => {
    let resolve: (value: DshOfficeStatus) => void = () => { throw new Error("No cancellation is pending") }
    native.invoke.mockImplementationOnce(() => new Promise<DshOfficeStatus>(finish => { resolve = finish }))
    const displayed = working()
    const cancelling = cancelDshOfficeSetup(displayed.operationId!)
    displayed.operationId = "office-operation-b"
    resolve({ ...displayed, message: "A later setup is working." })
    expect((await cancelling).operationId).toBe("office-operation-b")
    expect(native.invoke).toHaveBeenCalledExactlyOnceWith("dsh_office_cancel", { operationId: "office-operation-a" })
  })

  it("refuses an empty cancellation identity without looking up or cancelling a newer setup", async () => {
    for (const operationId of ["", " \n\t "]) await expect(cancelDshOfficeSetup(operationId)).rejects.toThrow(/operation identity/)
    expect(native.invoke).not.toHaveBeenCalled()
  })

  it("never falls through to fabricated browser resource status or writes", async () => {
    native.desktop = false
    await expect(getDshOfficeStatus()).rejects.toThrow(/Windows app/)
    await expect(installDshOfficeResources()).rejects.toThrow(/Windows app/)
    await expect(cancelDshOfficeSetup("office-operation-a")).rejects.toThrow(/Windows app/)
    expect(native.invoke).not.toHaveBeenCalled()
  })

  it.each([
    null, [], {}, status({ phase: "ready" as DshOfficeStatus["phase"] }),
    { ...status(), installed: "true" }, { ...status(), operationId: 7 }, { ...working(), operationId: "" },
    { ...working(), progress: { ...working().progress, downloadedBytes: -1 } },
    { ...working(), progress: { ...working().progress, extractedBytes: Number.NaN } },
    { ...working(), progress: { ...working().progress, completedArtifacts: 6 } },
  ])("refuses malformed native status rather than inventing resource readiness (%#)", async value => {
    native.invoke.mockResolvedValueOnce(value)
    await expect(getDshOfficeStatus()).rejects.toThrow(/invalid Office resource status/)
  })

  it("preserves native failure and unavailable states without calling them installed", async () => {
    for (const phase of ["error", "unavailable"] as const) {
      const failure = status({ phase, message: "The pinned resource could not be verified." })
      native.invoke.mockResolvedValueOnce(failure)
      expect(await getDshOfficeStatus()).toEqual(failure)
    }
  })

  it("preserves a rejected native action instead of treating a failed setup as complete", async () => {
    native.invoke.mockRejectedValueOnce(new Error("Pinned resource verification failed."))
    await expect(installDshOfficeResources()).rejects.toThrow("Pinned resource verification failed.")
  })
})

describe("Office setup progress and remount policy", () => {
  it("polls an observed native working operation after remount and stops at every resting phase", () => {
    expect(dshOfficePollInterval(working(), false)).toBe(700)
    expect(dshOfficePollInterval(undefined, false)).toBe(false)
    for (const phase of ["notInstalled", "installed", "error", "unavailable"] as const) {
      expect(dshOfficePollInterval(status({ phase }), false)).toBe(false)
      expect(dshOfficePollInterval(status({ phase }), true)).toBe(700)
    }
    expect(dshOfficePollInterval(undefined, true)).toBe(700)
  })

  it("shows actual resource and byte counts without inventing download completion", () => {
    expect(dshOfficeProgressSummary(working().progress)).toBe("2 of 5 resources · 1.0 MiB downloaded · 2.0 MiB extracted")
    expect(dshOfficeProgressSummary(null)).toBeNull()
  })

  it("keeps initial setup explicit and names the pinned local resources", () => {
    const html = renderStatus(status())
    expect(html).toContain("Set up Office resources")
    expect(html).toContain("Node 22.23.5")
    expect(html).toContain("Kit 0.2.3")
    expect(html).toContain("Pinned downloads")
    expect(html).toContain('class="dsh-runtime-setup"')
    expect(native.invoke).not.toHaveBeenCalled()
  })

  it("labels installed resources separately from usable Office tool integration", () => {
    const html = renderStatus(status({ phase: "installed", installed: true, message: "Pinned resources verified." }))
    expect(html).toContain("Office resources installed")
    expect(html).toContain("Repair Office resources")
    expect(html).toContain("Office conversion tools are connected and verified separately.")
    expect(html).not.toMatch(/Office ready|ready to convert|conversion ready/i)
  })

  it("mirrors native background progress and exposes cancellation after a remount", () => {
    const html = renderStatus(working())
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain("Cancel Office resource setup")
    expect(html).toContain("2 of 5 resources")
    expect(html).toContain("Downloading the pinned Office resources.")
    expect(html).toContain("office-kit")
    expect(native.invoke).not.toHaveBeenCalled()
  })

  it("does not expose an unowned cancel action when native setup has no operation handle", () => {
    const html = renderStatus({ ...working(), operationId: null })
    expect(html).not.toContain("Cancel Office resource setup")
    expect(html).toContain('aria-busy="true"')
  })

  it("shows native errors as errors and offers explicit repair", () => {
    const html = renderStatus(status({ phase: "error", message: "Office archive verification failed." }))
    expect(html).toContain('role="alert"')
    expect(html).toContain("Office archive verification failed.")
    expect(html).toContain("Repair Office resources")
    expect(html).not.toContain("Office resources installed")
  })

  it("keeps an unavailable native platform disabled", () => {
    const html = renderStatus(status({ phase: "unavailable", message: "Office resources are unavailable on this platform." }))
    expect(html).toContain("Office resources unavailable")
    expect(html).toContain("Office resources are unavailable on this platform.")
    expect(html).toMatch(/<button[^>]*disabled=""/)
  })
})
