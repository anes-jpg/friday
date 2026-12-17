import { describe, expect, it } from "vitest"
import { BRAND_BOARD_LAYOUTS, brandBoardApplications, brandBoardMediaEntries, brandBoardSchema, newBrandBoard, placeBrandApplication, removeBrandApplication, type BrandBoardAsset } from "../src/lib/brand-board"
import { brandCanvasImageTarget, brandCanvasRegions, brandCanvasRegionsFit } from "../src/lib/brand-canvas"

const asset = (number: number): BrandBoardAsset => ({ id: `550e8400-e29b-41d4-a716-${String(number).padStart(12, "0")}`, name: `image-${number}.png`, mime: "image/png", bytes: 12, sha256: "a".repeat(64), width: 2, height: 2 })
describe("direct brand canvas editing", () => {
  for (const layout of BRAND_BOARD_LAYOUTS) it(`${layout} has unique bounded content regions and editable images`, () => {
    const board = { ...newBrandBoard("canvas-test"), layout }, regions = brandCanvasRegions(board)
    expect(brandCanvasRegionsFit(board)).toBe(true)
    expect(new Set(regions.map(region => region.id)).size).toBe(regions.length)
    expect(regions.some(region => brandCanvasImageTarget(region.target))).toBe(true)
    expect(regions.some(region => region.target === "font")).toBe(true)
    expect(regions.some(region => region.target === "color")).toBe(true)
  })
  it("retains existing upload-order boards without migrating their original metadata", () => {
    const board = { ...newBrandBoard("canvas-test"), applications: [asset(1), asset(2)] }
    expect(brandBoardApplications(board)).toEqual(board.applications)
    expect(board).not.toHaveProperty("applicationSlots")
  })
  it("placing the fourth image first leaves the first three slots empty", () => {
    const board = placeBrandApplication({ ...newBrandBoard("canvas-test"), layout: "campaign" }, asset(1), 3)
    expect(brandBoardApplications(board).slice(0, 4)).toEqual([undefined, undefined, undefined, asset(1)])
    expect(brandBoardMediaEntries(board)).toEqual([["application:3", asset(1)]])
  })
  it("replaces exactly the selected image without shifting neighboring tiles", () => {
    let board = newBrandBoard("canvas-test")
    for (let i = 0; i < 6; i++) board = placeBrandApplication(board, asset(i + 1))
    const next = placeBrandApplication(board, asset(7), 2)
    expect(brandBoardApplications(next).map(item => item?.id)).toEqual([1, 2, 7, 4, 5, 6].map(i => asset(i).id))
    expect(next.applications).toHaveLength(6)
    expect(board.applications?.map(item => item.id)).toEqual([1, 2, 3, 4, 5, 6].map(i => asset(i).id))
  })
  it("reuses an original across tiles without duplicating the stored asset", () => {
    const board = placeBrandApplication(placeBrandApplication(newBrandBoard("canvas-test"), asset(1), 0), asset(1), 3)
    expect(board.applications).toEqual([asset(1)])
    expect(brandBoardApplications(board)[3]).toEqual(asset(1))
  })
  it("removes placements while preserving other slot identities and fills the first empty slot on append", () => {
    const board = removeBrandApplication(placeBrandApplication(placeBrandApplication(newBrandBoard("canvas-test"), asset(1), 0), asset(2), 3), asset(1).id)
    const next = placeBrandApplication(board, asset(3))
    expect(brandBoardApplications(next).slice(0, 4)).toEqual([asset(3), undefined, undefined, asset(2)])
  })
  it("rejects invalid slots, overflow and dangling original references", () => {
    expect(() => placeBrandApplication(newBrandBoard("canvas-test"), asset(1), 6)).toThrow()
    expect(brandCanvasImageTarget("application:99")).toBeUndefined()
    expect(() => brandBoardSchema.parse({ ...newBrandBoard("canvas-test"), applicationSlots: [asset(1).id, null, null, null, null, null] })).toThrow()
  })
})
