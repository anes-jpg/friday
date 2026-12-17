import { describe, expect, it } from "vitest"
import { projectMockupMeshPoint, type MockupPoint } from "../src/lib/brand-mockup-perspective"

const grid = (): MockupPoint[] => Array.from({ length: 16 }, (_, index) => [index % 4 * 100, Math.floor(index / 4) * 100] as const)

describe("supplied PSD warp envelopes", () => {
  it("preserves source corners and a linear mesh under both interpolations", () => {
    for (const interpolation of ["bezier", "bilinear"] as const) {
      const mesh = { points: grid(), interpolation }
      for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1], [.25, .75], [.5, .5]]) {
        const point = projectMockupMeshPoint(mesh, u, v)
        expect(point[0]).toBeCloseTo(u * 300, 7)
        expect(point[1]).toBeCloseTo(v * 300, 7)
      }
    }
  })

  it("evaluates cubic control influence instead of interpolating PSD handles as sampled vertices", () => {
    const points = grid(); points[5] = [100, 200]
    const point = projectMockupMeshPoint({ points, interpolation: "bezier" }, .5, .5)
    expect(point).toEqual([150, 164.0625])
    expect(projectMockupMeshPoint({ points, interpolation: "bilinear" }, .5, .5)[1]).toBe(175)
  })

  it("rejects an incomplete envelope", () => {
    expect(() => projectMockupMeshPoint({ points: grid().slice(1), interpolation: "bezier" }, .5, .5)).toThrow("sixteen")
  })
})
