import { describe, expect, it, vi } from "vitest"
import { VoiceShortcut } from "../src/lib/voice-shortcut"

describe("voice shortcut ownership", () => {
  it("ignores DOM release before a native tap release", () => {
    let time = 0
    const shortcut = new VoiceShortcut("native", () => time)
    expect(shortcut.press("native", false)).toBe("start")
    time = 100
    expect(shortcut.release("browser")).toBeNull()
    time = 150
    expect(shortcut.release("native")).toBeNull()
  })
  it("stops a native hold even if DOM release arrives first", () => {
    let time = 10
    const shortcut = new VoiceShortcut("native", () => time)
    shortcut.press("native", false)
    time = 600
    expect(shortcut.release("browser")).toBeNull()
    expect(shortcut.release("native")).toBe("stop")
    expect(shortcut.release("native")).toBeNull()
  })
  it("preserves browser tap and hold semantics while ignoring key repeat", () => {
    let time = 0
    const shortcut = new VoiceShortcut("browser", () => time)
    expect(shortcut.press("browser", false)).toBe("start")
    time = 100
    expect(shortcut.press("browser", true)).toBeNull()
    expect(shortcut.release("browser")).toBeNull()
    expect(shortcut.press("browser", false)).toBe("start")
    time = 500
    expect(shortcut.release("browser")).toBe("stop")
  })
  it("toggles existing listening off without restarting on repeated press", () => {
    const shortcut = new VoiceShortcut("native")
    expect(shortcut.press("native", true)).toBe("stop")
    expect(shortcut.press("native", false)).toBeNull()
    expect(shortcut.release("native")).toBeNull()
    expect(shortcut.press("native", false)).toBe("start")
  })
  it("uses performance time even when the wall clock changes", () => {
    const performanceTime = vi.spyOn(performance, "now").mockReturnValue(100)
    const wallTime = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000)
    try {
      const shortcut = new VoiceShortcut("browser")
      shortcut.press("browser", false)
      wallTime.mockReturnValue(1_900_000_000_000)
      performanceTime.mockReturnValue(250)
      expect(shortcut.release("browser")).toBeNull()
      expect(wallTime).not.toHaveBeenCalled()
    } finally { performanceTime.mockRestore(); wallTime.mockRestore() }
  })
})
