import { describe, expect, it } from "vitest"
import { BRAND_MOCKUP_TEMPLATES, brandMockupAsset, brandMockupTemplate } from "../src/lib/brand-mockups"
import { mockupHomography, projectMockupPoint, type MockupQuad } from "../src/lib/brand-mockup-perspective"
import { newBrandBoard, type BrandBoardAsset } from "../src/lib/brand-board"

describe("photographic mockup geometry", () => {
  it("projects all four source corners exactly onto the perspective photograph", () => {
    const source: MockupQuad = [[0, 0], [1, 0], [1, 1], [0, 1]]
    for (const template of BRAND_MOCKUP_TEMPLATES) {
      const matrix = mockupHomography(template.quad)
      source.forEach(([u, v], index) => {
        const [x, y] = projectMockupPoint(matrix, u, v)
        expect(x).toBeCloseTo(template.quad[index][0], 7)
        expect(y).toBeCloseTo(template.quad[index][1], 7)
      })
    }
  })
  it("preserves straight lines in the interior under projective distortion", () => {
    const matrix = mockupHomography([[50, 10], [450, 40], [360, 400], [90, 330]])
    const [first, middle, last] = [0, 0.5, 1].map(u => projectMockupPoint(matrix, u, 0.5))
    const cross = (last[0] - first[0]) * (middle[1] - first[1]) - (last[1] - first[1]) * (middle[0] - first[0])
    expect(cross).toBeCloseTo(0, 7)
  })
  it("rejects collapsed and nonfinite perspectives instead of generating corrupt images", () => {
    expect(() => mockupHomography([[0, 0], [0, 0], [0, 0], [0, 0]])).toThrow(/collapsed/)
    expect(() => mockupHomography([[0, 0], [Infinity, 0], [1, 1], [0, 1]])).toThrow(/finite/)
  })
  it("locates each bounded original image without redirecting to a different source", () => {
    const asset: BrandBoardAsset = { id: "cb73a2f0-e3c3-4203-8607-7a369543770e", name: "original.png", mime: "image/png", bytes: 4, sha256: "a".repeat(64) }
    const board = { ...newBrandBoard("project-a"), logo: asset, applications: [{ ...asset, id: "054ea45f-1e17-4ed8-b743-2c2da4e8ee4d" }] }
    expect(brandMockupAsset({ board, name: "Atlas" }, "logo")).toEqual(asset)
    expect(brandMockupAsset({ board, name: "Atlas" }, "application:0")?.id).toBe(board.applications[0].id)
    expect(brandMockupAsset({ board, name: "Atlas" }, "application:6")).toBeUndefined()
    expect(brandMockupAsset({ board, name: "Atlas" }, "screenshot")).toBeUndefined()
  })
  it("offers the four required physical contexts as attributed offline photos", () => {
    expect(BRAND_MOCKUP_TEMPLATES.map(template => template.id)).toEqual(["phone", "laptop", "billboard", "storefront"])
    for (const template of BRAND_MOCKUP_TEMPLATES) {
      expect(template.photoUrl).toMatch(/^\/brand-mockups\/[^/]+\.jpg$/)
      expect(template.source.url).toMatch(/^https:\/\//)
      expect(template.source.licenseUrl).toMatch(/^https:\/\//)
      expect(brandMockupTemplate(template.id)).toBe(template)
      for (const [x, y] of template.quad) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(template.width); expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(template.height) }
    }
  })
})
