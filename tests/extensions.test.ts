import { describe, expect, it } from "vitest"
import { parseCatalog, parseExtension, selectedExtensionInstructions, useExtensions } from "../src/lib/extensions"
import { extensionCatalog } from "../src/lib/extension-catalog"

describe("workspace extensions", () => {
  it("imports SKILL.md as disabled instructions", () => {
    const result = parseExtension('---\nname: Research Helper\ndescription: Check sources\n---\nCite the source.', "local")
    expect(result.id).toBe("research-helper"); expect(result.enabled).toBe(false); expect(result.instructions).toBe("Cite the source.")
  })
  it("rejects executable install fields and invalid ids", () => {
    expect(() => parseExtension(JSON.stringify({ ...extensionCatalog[0], install: "run arbitrary script" }), "local")).toThrow()
    expect(() => parseExtension(JSON.stringify({ ...extensionCatalog[0], id: "../escape" }), "local")).toThrow()
  })
  it("rejects duplicate catalog entries", () => {
    expect(() => parseCatalog(JSON.stringify([extensionCatalog[0], extensionCatalog[0]]), "source")).toThrow(/duplicate/)
  })
  it("disabled or uninstalled skills cannot enter a request", () => {
    useExtensions.setState({ packages: extensionCatalog })
    expect(() => selectedExtensionInstructions(["cited-research"])).toThrow(/disabled/)
    useExtensions.setState({ packages: [{ ...extensionCatalog[0], enabled: true }] })
    expect(selectedExtensionInstructions(["cited-research"])).toContain("original URLs")
    expect(() => selectedExtensionInstructions(["missing"])).toThrow(/installed/)
  })
  it("accepts safe declarative surfaces and rejects duplicate surface ids", () => {
    const result = parseExtension(JSON.stringify({
      id: "surface-plugin", name: "Surface plugin", kind: "plugin", version: "1.0.0", description: "Shows a useful status", instructions: "Keep the status visible.", enabled: false, commands: [],
      surfaces: [{ id: "runtime-status", slot: "workbench", kind: "status", title: "Runtime", body: "Connected", tone: "cyan" }],
    }), "local")
    expect(result.surfaces?.[0]).toMatchObject({ id: "runtime-status", slot: "workbench", tone: "cyan" })
    expect(() => parseExtension(JSON.stringify({
      id: "duplicate-surfaces", name: "Duplicate surfaces", kind: "skill", version: "1.0.0", description: "", instructions: "Use the surfaces.", enabled: false, commands: [],
      surfaces: [{ id: "same", slot: "workbench", kind: "note", title: "One", body: "" }, { id: "same", slot: "notch", kind: "note", title: "Two", body: "" }],
    }), "local")).toThrow(/surface IDs must be unique/)
  })
})
