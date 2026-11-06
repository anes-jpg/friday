import { describe, expect, it } from "vitest"
import { motionPreference, reduceMotion } from "../src/lib/motion-preference"

describe("motion preference", () => {
  it("preserves legacy settings and follows the system by default", () => {
    expect(motionPreference({ reducedMotion: false })).toBe("system")
    expect(reduceMotion({ reducedMotion: false }, true)).toBe(true)
    expect(reduceMotion({ reducedMotion: false }, false)).toBe(false)
    expect(reduceMotion({ reducedMotion: true }, false)).toBe(true)
  })
  it("honors an explicit choice independently of the system preference", () => {
    for (const systemReduced of [true, false]) {
      expect(reduceMotion({ reducedMotion: false, motion: "full" }, systemReduced)).toBe(false)
      expect(reduceMotion({ reducedMotion: true, motion: "reduced" }, systemReduced)).toBe(true)
    }
  })
})
