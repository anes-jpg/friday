import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: vi.fn() }))
import { invokeCommand } from "../src/lib/ipc"
import { readDesktopApps } from "../src/lib/desktop-apps"

const window = { hwnd: 100, title: "Editor", process_name: "editor.exe", pid: 123, is_active: true }

describe("independent Windows discovery", () => {
  beforeEach(() => { vi.resetAllMocks() })
  it("preserves real windows when app discovery returns malformed data", async () => {
    vi.mocked(invokeCommand).mockImplementation(async command => command === "desktop_app_inventory" ? [{ name: "Missing app ID" }] : [window])
    const result = await readDesktopApps()
    expect(result.apps).toBeNull()
    expect(result.windows).toEqual([window])
    expect(result.errors).toEqual(["Installed apps: Windows returned an invalid app inventory. Refresh to read it again."])
  })
  it("preserves installed app IDs when window discovery returns malformed data", async () => {
    const apps = [{ name: "Editor", appId: "Publisher.Editor!App" }]
    vi.mocked(invokeCommand).mockImplementation(async command => command === "desktop_app_inventory" ? apps : [{ title: "No window identity" }])
    const result = await readDesktopApps()
    expect(result.apps).toEqual(apps)
    expect(result.windows).toBeNull()
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toMatch(/^Open windows: .*Refresh/)
  })
  it("reports separate native failures without inventing an empty successful inventory", async () => {
    vi.mocked(invokeCommand).mockImplementation(async command => { throw new Error(command === "desktop_app_inventory" ? "Start menu unavailable" : "Window enumeration unavailable") })
    const result = await readDesktopApps()
    expect(result.apps).toBeNull(); expect(result.windows).toBeNull()
    expect(result.errors).toHaveLength(2)
    expect(result.errors.join(" ")).toContain("Start menu unavailable")
    expect(result.errors.join(" ")).toContain("Window enumeration unavailable")
  })
  it("retains genuine empty inventories as a successful read", async () => {
    vi.mocked(invokeCommand).mockResolvedValue([])
    expect(await readDesktopApps()).toEqual({ apps: [], windows: [], errors: [] })
  })
})
