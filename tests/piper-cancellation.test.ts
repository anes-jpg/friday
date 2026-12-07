import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PiperSpeakResult } from "../src/lib/piper"

const mocks = vi.hoisted(() => ({
  desktop: true,
  invoke: vi.fn(),
  fetch: vi.fn(),
  play: vi.fn(),
  stop: vi.fn(),
}))

vi.mock("../src/lib/ipc", () => ({
  get isDesktop() { return mocks.desktop },
  invokeCommand: mocks.invoke,
}))
vi.mock("../src/lib/kokoro", () => ({
  fetchKokoroSpeech: mocks.fetch,
  playKokoroBuffer: mocks.play,
  stopKokoroAudio: mocks.stop,
  shapeHumanProsody: (text: string) => ({ processedText: text }),
  KOKORO_VOICES: {},
}))
vi.mock("../src/lib/phrasebank", () => ({
  matchPhraseBank: () => null,
  playPhraseInstant: vi.fn(),
  playInstantAcousticCue: vi.fn(),
  PHRASE_BANK_CATALOG: {},
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

const audio = { length: 22050, sampleRate: 22050, duration: 1 } as AudioBuffer
const spoken: PiperSpeakResult = {
  success: true, text: "Hello", sample_count: 22050, sample_rate: 22050, duration_ms: 1000, style: "calm",
}

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.stubGlobal("window", { setInterval, clearInterval })
  mocks.desktop = true
  mocks.invoke.mockImplementation((command: string) => Promise.resolve(command === "piper_prepare" ? "prepared-request" : undefined))
  mocks.fetch.mockResolvedValue(audio)
  mocks.play.mockResolvedValue(undefined)
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("Piper request cancellation", () => {
  it("reports bundled voice readiness when native Sherpa models are unavailable", async () => {
    mocks.invoke.mockImplementation((command: string) => Promise.resolve(command === "get_piper_engine_status"
      ? { ready: false, is_playing: false, active_style: "calm", sample_rate: 22050, num_speakers: 0 }
      : { ready: true }))
    const { ipcGetPiperStatus } = await import("../src/lib/piper")
    expect((await ipcGetPiperStatus()).ready).toBe(true)
    expect(mocks.invoke).toHaveBeenCalledWith("get_speech_service_status")
  })

  it("discards native success that arrives after stop", async () => {
    const native = deferred<PiperSpeakResult>()
    mocks.invoke.mockImplementation((command: string) => command === "piper_speak" ? native.promise : Promise.resolve(command === "piper_prepare" ? "prepared-request" : undefined))
    const { ipcPiperSpeak, ipcPiperStop } = await import("../src/lib/piper")
    const pending = ipcPiperSpeak("Hello")
    await Promise.resolve()
    expect(mocks.invoke).toHaveBeenCalledWith("piper_speak", expect.any(Object))
    await ipcPiperStop()
    native.resolve(spoken)
    expect(await pending).toMatchObject({ success: false, cancelled: true, sample_count: 0 })
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it("does not start fallback after a stopped native request rejects", async () => {
    const native = deferred<PiperSpeakResult>()
    mocks.invoke.mockImplementation((command: string) => command === "piper_speak" ? native.promise : Promise.resolve(command === "piper_prepare" ? "prepared-request" : undefined))
    const { ipcPiperSpeak, ipcPiperStop } = await import("../src/lib/piper")
    const pending = ipcPiperSpeak("Hello")
    await Promise.resolve()
    expect(mocks.invoke).toHaveBeenCalledWith("piper_speak", expect.any(Object))
    await ipcPiperStop()
    native.reject(new Error("Synthesis cancelled"))
    expect(await pending).toMatchObject({ cancelled: true })
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.play).not.toHaveBeenCalled()
  })

  it("does not play fallback audio returned after stop", async () => {
    mocks.desktop = false
    const fetched = deferred<AudioBuffer>()
    mocks.fetch.mockReturnValue(fetched.promise)
    const { ipcPiperSpeak, ipcPiperStop } = await import("../src/lib/piper")
    const pending = ipcPiperSpeak("Hello")
    await ipcPiperStop()
    fetched.resolve(audio)
    expect(await pending).toMatchObject({ cancelled: true })
    expect(mocks.play).not.toHaveBeenCalled()
  })

  it("keeps newer speech levels running when an older native response completes", async () => {
    const first = deferred<PiperSpeakResult>()
    const second = deferred<PiperSpeakResult>()
    mocks.invoke.mockImplementation((command: string, args?: { text?: string }) => command === "piper_speak"
      ? args?.text === "Old" ? first.promise : second.promise
      : Promise.resolve("prepared-request"))
    const { ipcPiperSpeak } = await import("../src/lib/piper")
    const old = ipcPiperSpeak("Old", "calm", 1, vi.fn())
    await Promise.resolve()
    const onLevel = vi.fn()
    const current = ipcPiperSpeak("New", "calm", 1, onLevel)
    await Promise.resolve()
    first.resolve(spoken)
    expect(await old).toMatchObject({ cancelled: true })
    const calls = onLevel.mock.calls.length
    vi.advanceTimersByTime(80)
    expect(onLevel.mock.calls.length).toBeGreaterThan(calls)
    second.resolve(spoken)
    expect(await current).toMatchObject({ success: true })
  })

  it("ignores an older playback completion while a newer fallback is pending", async () => {
    mocks.desktop = false
    const playback = deferred<void>()
    const nextAudio = deferred<AudioBuffer>()
    mocks.fetch.mockResolvedValueOnce(audio).mockReturnValueOnce(nextAudio.promise)
    mocks.play.mockReturnValueOnce(playback.promise)
    const { ipcPiperSpeak, ipcGetPiperStatus } = await import("../src/lib/piper")
    const old = ipcPiperSpeak("Old")
    await Promise.resolve()
    const current = ipcPiperSpeak("New")
    const callbacks = mocks.play.mock.calls[0][1] as { onEnd?: () => void }
    callbacks.onEnd?.()
    playback.resolve()
    expect(await old).toMatchObject({ cancelled: true })
    expect((await ipcGetPiperStatus()).is_playing).toBe(true)
    nextAudio.resolve(audio)
    await current
  })

  it("keeps native cancellation terminal even without a local stop call", async () => {
    mocks.invoke.mockImplementation((command: string) => Promise.resolve(command === "piper_prepare"
      ? "prepared-request" : { ...spoken, success: false, cancelled: true, sample_count: 0 }))
    const { ipcPiperSpeak } = await import("../src/lib/piper")
    expect(await ipcPiperSpeak("Hello")).toMatchObject({ cancelled: true })
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it("still uses fallback for an unavailable native engine", async () => {
    mocks.invoke.mockRejectedValue(new Error("Model unavailable"))
    const { ipcPiperSpeak } = await import("../src/lib/piper")
    expect(await ipcPiperSpeak("Hello")).toMatchObject({ success: true, sample_count: 22050 })
    expect(mocks.play).toHaveBeenCalledOnce()
  })

  it("preserves the selected voice and local endpoint when desktop speech falls back", async () => {
    mocks.invoke.mockImplementation((command: string) => command === "piper_speak"
      ? Promise.reject(new Error("Model unavailable"))
      : Promise.resolve(command === "piper_prepare" ? "prepared-request" : undefined))
    const { speakFriday } = await import("../src/lib/voice")
    await speakFriday("Read this with the selected local voice.", {
      profile: "en_US-amy-medium",
      kokoroEndpoint: "http://127.0.0.1:8891/v1",
    })
    expect(mocks.fetch).toHaveBeenCalledOnce()
    expect(mocks.fetch).toHaveBeenCalledWith(
      "Read this with the selected local voice.",
      "en_US-amy-medium",
      "http://127.0.0.1:8891/v1",
    )
    expect(mocks.play).toHaveBeenCalledOnce()
    expect(mocks.invoke.mock.calls.some(([command]) => command === "piper_prepare" || command === "piper_speak")).toBe(false)
  })

  it("binds the selected voice to native synthesis and keeps it on service fallback", async () => {
    mocks.invoke.mockImplementation((command: string) => command === "piper_speak"
      ? Promise.reject(new Error("The native Piper model does not match the selected voice"))
      : Promise.resolve(command === "piper_prepare" ? "prepared-request" : undefined))
    const { speakFriday } = await import("../src/lib/voice")
    await speakFriday("Read this with the selected local voice.", { profile: "friday-warm" })
    expect(mocks.invoke).toHaveBeenCalledWith("piper_speak", expect.objectContaining({
      requestId: "prepared-request",
      expectedVoice: "en_US-amy-medium",
    }))
    expect(mocks.fetch).toHaveBeenCalledWith(
      "Read this with the selected local voice.",
      "en_US-amy-medium",
      "http://127.0.0.1:8880/v1",
    )
    expect(mocks.play).toHaveBeenCalledOnce()
  })

  it("keeps cancellation terminal in the outer voice pipeline", async () => {
    mocks.invoke.mockImplementation((command: string) => Promise.resolve(command === "piper_speak"
      ? { ...spoken, success: false, cancelled: true, sample_count: 0 }
      : command === "piper_prepare" ? "prepared-request" : undefined))
    const { speakFriday } = await import("../src/lib/voice")
    await speakFriday("A cancelled request must remain silent")
    expect(mocks.invoke).toHaveBeenCalledWith("piper_speak", expect.any(Object))
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.play).not.toHaveBeenCalled()
  })

  it("does not submit speech when preparation returns after Stop", async () => {
    const prepared = deferred<string>()
    mocks.invoke.mockImplementation((command: string) => command === "piper_prepare"
      ? prepared.promise : Promise.resolve(command === "piper_speak" ? spoken : undefined))
    const { ipcPiperSpeak, ipcPiperStop } = await import("../src/lib/piper")
    const pending = ipcPiperSpeak("Stopped while preparing")
    await ipcPiperStop()
    prepared.resolve("stopped-ticket")
    expect(await pending).toMatchObject({ cancelled: true })
    expect(mocks.invoke.mock.calls.filter(([command]) => command === "piper_speak")).toHaveLength(0)
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it("ignores an older preparation reply after newer speech starts", async () => {
    const first = deferred<string>()
    const second = deferred<string>()
    let preparationCount = 0
    mocks.invoke.mockImplementation((command: string) => command === "piper_prepare"
      ? ++preparationCount === 1 ? first.promise : second.promise
      : Promise.resolve(spoken))
    const { ipcPiperSpeak } = await import("../src/lib/piper")
    const old = ipcPiperSpeak("Old")
    const current = ipcPiperSpeak("New")
    second.resolve("new-ticket")
    expect(await current).toMatchObject({ success: true })
    first.resolve("old-ticket")
    expect(await old).toMatchObject({ cancelled: true })
    const speeches = mocks.invoke.mock.calls.filter(([command]) => command === "piper_speak")
    expect(speeches).toHaveLength(1)
    expect(speeches[0][1]).toMatchObject({ requestId: "new-ticket", text: "New" })
  })
})
