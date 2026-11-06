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
})
