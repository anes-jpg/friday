import { describe, expect, it } from "vitest"
import { desktopAppsSchema, desktopWindowsSchema, readDesktopApps } from "../src/lib/desktop-apps"
import { parseExtensionCommands } from "../src/lib/extensions"
import { extensionCatalog } from "../src/lib/extension-catalog"

describe("real desktop app boundary", () => {
  it("preserves Windows identifiers and requires actual native discovery", async () => {
    expect(desktopAppsSchema.parse([{name:"Editor",appId:"Publisher.Package!Editor"}])[0].appId).toBe("Publisher.Package!Editor")
    expect(desktopAppsSchema.parse([])).toEqual([])
    await expect(readDesktopApps()).rejects.toThrow(/Windows/)
    expect(() => desktopAppsSchema.parse([{name:"Demo"}])).toThrow()
    expect(() => desktopWindowsSchema.parse([{title:"Invented window"}])).toThrow()
  })
  it("rejects executable manifest fields and malformed command arguments", () => {
    expect(parseExtensionCommands('[{"name":"Find apps","tool":"app.list","args":{}}]')).toHaveLength(1)
    expect(() => parseExtensionCommands('[{"name":"Launch","tool":"app.open","args":[],"install":"run"}]')).toThrow()
    expect(() => parseExtensionCommands("not json")).toThrow()
    expect(() => parseExtensionCommands(" ".repeat(100_001))).toThrow(/100 KB/)
  })
  it("bundled app and connector plugins stay disabled and use real discovery tools", () => {
    const windows = extensionCatalog.find(package_ => package_.id === "desktop-apps")!
    const connectors = extensionCatalog.find(package_ => package_.id === "connector-context")!
    expect(windows.enabled).toBe(false); expect(connectors.enabled).toBe(false)
    expect(windows.commands.map(command => command.tool)).toEqual(["app.list", "window.list"])
    expect(connectors.commands.map(command => command.tool)).toEqual(["mcp.resources", "mcp.prompts"])
  })
})
