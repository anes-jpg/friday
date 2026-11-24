import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("../src/lib/ipc", () => ({ invokeCommand: vi.fn() }))

class FakeSource {
  buffer: AudioBuffer | null = null
  onended: (() => void) | null = null
  connect = vi.fn()
  disconnect = vi.fn()
  start = vi.fn()
  stop = vi.fn()
}

const sources: FakeSource[] = []
const frames = new Map<number, FrameRequestCallback>()
let nextFrame = 0

function parameter() { return { setValueAtTime: vi.fn() } }

class FakeAudioContext {
  state = "running"
  currentTime = 0
  destination = {}
  createBufferSource() {
    const source = new FakeSource()
    sources.push(source)
    return source
  }
  createBiquadFilter() {
    return { type: "", frequency: parameter(), gain: parameter(), Q: parameter(), connect: vi.fn() }
  }
  createDynamicsCompressor() {
    return { threshold: parameter(), knee: parameter(), ratio: parameter(), attack: parameter(), release: parameter(), connect: vi.fn() }
  }
  createAnalyser() {
    return { frequencyBinCount: 8, connect: vi.fn(), getByteFrequencyData: (data: Uint8Array) => data.fill(64) }
  }
}

beforeEach(() => {
  vi.resetModules()
  sources.length = 0
  frames.clear()
  nextFrame = 0
  vi.stubGlobal("window", { AudioContext: FakeAudioContext })
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const id = ++nextFrame
    frames.set(id, callback)
    return id
  })
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id) })
})

afterEach(() => { vi.unstubAllGlobals() })

describe("Web Audio playback ownership without an audio device", () => {
  it("keeps the newer source and meter active when an older source ends", async () => {
    const { playKokoroBuffer, isAudioActive } = await import("../src/lib/kokoro")
    const oldEnd = vi.fn()
    const oldLevel = vi.fn()
    const old = playKokoroBuffer({} as AudioBuffer, { onEnd: oldEnd, onLevel: oldLevel })
    const oldFrame = frames.get(1)!
    const newEnd = vi.fn()
    const current = playKokoroBuffer({} as AudioBuffer, { onEnd: newEnd })
    const currentFrame = nextFrame
    sources[0].onended?.()
    await old
    expect(isAudioActive()).toBe(true)
    expect(frames.has(currentFrame)).toBe(true)
    expect(oldEnd).not.toHaveBeenCalled()
    const oldLevels = oldLevel.mock.calls.length
    oldFrame(0)
    expect(oldLevel).toHaveBeenCalledTimes(oldLevels)
    expect(nextFrame).toBe(currentFrame)
    sources[1].onended?.()
    await current
    expect(newEnd).toHaveBeenCalledOnce()
    expect(isAudioActive()).toBe(false)
  })

  it("resolves stopped playback without running stale completion callbacks", async () => {
    const { playKokoroBuffer, stopKokoroAudio, isAudioActive } = await import("../src/lib/kokoro")
    const onEnd = vi.fn()
    const pending = playKokoroBuffer({} as AudioBuffer, { onEnd })
    stopKokoroAudio()
    expect(sources[0].stop).toHaveBeenCalledOnce()
    sources[0].onended?.()
    await pending
    expect(onEnd).not.toHaveBeenCalled()
    expect(isAudioActive()).toBe(false)
    expect(frames.size).toBe(0)
  })
})
