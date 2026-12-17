import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ desktop: true, fetch: vi.fn(), context: vi.fn(), invoke: vi.fn(), play: vi.fn() }))
vi.mock("../src/lib/ipc", async importOriginal => ({
  ...await importOriginal<typeof import("../src/lib/ipc")>(),
  get isDesktop() { return mocks.desktop },
  invokeCommand: mocks.invoke,
}))
vi.mock("../src/lib/kokoro", async importOriginal => ({
  ...await importOriginal<typeof import("../src/lib/kokoro")>(),
  fetchKokoroSpeech: mocks.fetch,
  getAudioContext: mocks.context,
  playKokoroBuffer: mocks.play,
}))

beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks(); vi.useFakeTimers()
  mocks.desktop = true
  mocks.fetch.mockResolvedValue(null)
  mocks.play.mockResolvedValue(undefined)
  mocks.context.mockReturnValue({})
  const storage = new Map<string, string>()
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) })
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} })
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true })
})
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("voice phrase cache warmup ownership", () => {
  it("importing the browser workspace store creates no audio context or speech requests", async () => {
    mocks.desktop = false
    await import("../src/lib/store")
    await vi.advanceTimersByTimeAsync(4000)
    expect(mocks.context).not.toHaveBeenCalled()
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.invoke).not.toHaveBeenCalled()
  }, 15000)

  it("does not warm speech without explicit activation or in browser preview", async () => {
    const { preloadPhraseBank } = await import("../src/lib/phrasebank")
    await preloadPhraseBank("http://127.0.0.1:8880/v1", "en_GB-alba-medium")
    await preloadPhraseBank("http://127.0.0.1:8880/v1", "en_GB-alba-medium", { enabled: false })
    mocks.desktop = false
    await preloadPhraseBank("http://127.0.0.1:8880/v1", "en_GB-alba-medium", { enabled: true })
    expect(mocks.context).not.toHaveBeenCalled()
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it("refuses remote, credential-bearing or unsupported speech settings before fetching", async () => {
    const { preloadPhraseBank } = await import("../src/lib/phrasebank")
    for (const endpoint of ["https://speech.example/v1", "http://127.0.0.1.attacker.example/v1", "http://user:secret@localhost:8880/v1", "file:///v1", "http://127.0.0.1:8880/v1?token=secret"]) {
      await preloadPhraseBank(endpoint, "en_GB-alba-medium", { enabled: true })
    }
    await preloadPhraseBank("http://127.0.0.1:8880/v1", "unsupported" as "en_GB-alba-medium", { enabled: true })
    expect(mocks.context).not.toHaveBeenCalled()
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it("stops on the first unavailable phrase without a detached catalog retry", async () => {
    const { preloadPhraseBank, getPhraseBankTelemetry } = await import("../src/lib/phrasebank")
    await preloadPhraseBank("http://127.0.0.1:8880/v1", "en_GB-alba-medium", { enabled: true })
    await vi.advanceTimersByTimeAsync(10000)
    expect(mocks.fetch).toHaveBeenCalledOnce()
    expect(getPhraseBankTelemetry().cachedBuffers).toBe(0)
  })

  it("warms only critical phrases and shares a concurrent request", async () => {
    const { preloadPhraseBank, CRITICAL_PHRASE_KEYS, getPhraseBankTelemetry } = await import("../src/lib/phrasebank")
    mocks.fetch.mockResolvedValue({ duration: 1 } as AudioBuffer)
    await Promise.all([
      preloadPhraseBank("http://127.0.0.1:8880/v1", "en_GB-alba-medium", { enabled: true }),
      preloadPhraseBank("http://127.0.0.1:8880/v1", "en_GB-alba-medium", { enabled: true }),
    ])
    await vi.advanceTimersByTimeAsync(10000)
    expect(mocks.fetch).toHaveBeenCalledTimes(CRITICAL_PHRASE_KEYS.length)
    expect(getPhraseBankTelemetry().cachedBuffers).toBe(CRITICAL_PHRASE_KEYS.length)
  })

  it("does not publish a cancelled buffer or continue warming after ownership changes", async () => {
    const { preloadPhraseBank, getPhraseBankTelemetry } = await import("../src/lib/phrasebank")
    let complete: ((buffer: AudioBuffer) => void) | undefined
    mocks.fetch.mockReturnValue(new Promise<AudioBuffer>(resolve => { complete = resolve }))
    const controller = new AbortController()
    const pending = preloadPhraseBank("http://127.0.0.1:8880/v1", "en_GB-alba-medium", { enabled: true, signal: controller.signal })
    await Promise.resolve()
    controller.abort(); complete?.({ duration: 1 } as AudioBuffer)
    await pending
    expect(mocks.fetch).toHaveBeenCalledOnce()
    expect(getPhraseBankTelemetry().cachedBuffers).toBe(0)
    const count = mocks.fetch.mock.calls.length
    await preloadPhraseBank("http://127.0.0.1:8880/v1", "en_GB-alba-medium", { enabled: true, signal: controller.signal })
    expect(mocks.fetch).toHaveBeenCalledTimes(count)
  })

  it("stops an obsolete active-voice warmup and rejects service errors without retry loops", async () => {
    const { preloadPhraseBank, getPhraseBankTelemetry } = await import("../src/lib/phrasebank")
    let active = true
    mocks.fetch.mockImplementation(async () => { active = false; return { duration: 1 } as AudioBuffer })
    await preloadPhraseBank("http://localhost:8880/v1", "en_GB-alba-medium", { enabled: true, isCurrent: () => active })
    expect(mocks.fetch).toHaveBeenCalledOnce()
    expect(getPhraseBankTelemetry().cachedBuffers).toBe(0)
    mocks.fetch.mockClear().mockRejectedValue(new Error("Local service unavailable"))
    await preloadPhraseBank("http://localhost:8880/v1", "en_GB-alba-medium", { enabled: true })
    await vi.advanceTimersByTimeAsync(10000)
    expect(mocks.fetch).toHaveBeenCalledOnce()
  })

  it("keeps on-demand phrase caching and changes cache when the selected voice changes", async () => {
    mocks.desktop = false
    const { matchPhraseBank, playPhraseInstant, getPhraseBankTelemetry } = await import("../src/lib/phrasebank")
    const phrase = matchPhraseBank("On it.")
    if (!phrase) throw new Error("Fixture phrase missing")
    mocks.fetch.mockResolvedValue({ duration: 1 } as AudioBuffer)
    localStorage.setItem("friday_voice_profile", "en_GB-alba-medium")
    expect(await playPhraseInstant(phrase)).toBe(true)
    expect(await playPhraseInstant(phrase)).toBe(true)
    expect(mocks.fetch).toHaveBeenCalledOnce()
    localStorage.setItem("friday_voice_profile", "en_US-amy-medium")
    expect(await playPhraseInstant(phrase)).toBe(true)
    expect(mocks.fetch).toHaveBeenCalledTimes(2)
    expect(mocks.fetch.mock.calls[1][1]).toBe("en_US-amy-medium")
    expect(getPhraseBankTelemetry().cachedBuffers).toBe(1)
    expect(mocks.play).toHaveBeenCalledTimes(3)
  })

  it("does not play a warmed phrase from a different requested voice or endpoint", async () => {
    const { preloadPhraseBank } = await import("../src/lib/phrasebank")
    mocks.fetch.mockResolvedValue({ duration: 1, length: 22050, sampleRate: 22050 } as AudioBuffer)
    await preloadPhraseBank("http://127.0.0.1:8880/v1", "en_GB-alba-medium", { enabled: true })
    mocks.fetch.mockClear()
    const { speakFriday } = await import("../src/lib/voice")
    await speakFriday("On it.", { profile: "en_US-amy-medium", kokoroEndpoint: "http://127.0.0.1:8891/v1" })
    expect(mocks.fetch).toHaveBeenCalledOnce()
    expect(mocks.fetch).toHaveBeenCalledWith("On it.", "en_US-amy-medium", "http://127.0.0.1:8891/v1")
    expect(mocks.play).toHaveBeenCalledOnce()
  })

  it("retains the local nonverbal cue without fetching phrase audio", async () => {
    const { generateAcousticCueBuffer, playInstantAcousticCue } = await import("../src/lib/phrasebank")
    const samples = new Float32Array(2880), buffer = { getChannelData: () => samples } as unknown as AudioBuffer
    const context = { sampleRate: 24000, createBuffer: vi.fn(() => buffer) } as unknown as AudioContext
    expect(generateAcousticCueBuffer(context, 480, .12)).toBe(buffer)
    expect(context.createBuffer).toHaveBeenCalledWith(1, 2880, 24000)
    expect(samples.some(value => Math.abs(value) > .001)).toBe(true)
    playInstantAcousticCue()
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.context).not.toHaveBeenCalled()
  })

  it("active native capture still acknowledges and starts without warming speech", async () => {
    mocks.invoke.mockResolvedValue(undefined)
    const { useFriday } = await import("../src/lib/store")
    await useFriday.getState().startVoiceCapture()
    expect(mocks.invoke).toHaveBeenCalledWith("start_mic_capture", { recordingId: expect.any(String) })
    expect(useFriday.getState().orb).toBe("listening")
    await vi.advanceTimersByTimeAsync(4000)
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it("a cold native phrase goes straight to ticketed Piper without HTTP or a Web Audio context", async () => {
    mocks.invoke.mockImplementation(async (command: string) => command === "piper_prepare" ? "active-voice-ticket" : command === "piper_speak"
      ? { success: true, text: "On it.", sample_count: 2205, sample_rate: 22050, duration_ms: 100, style: "calm" } : undefined)
    const { speakFriday } = await import("../src/lib/voice")
    const onEnd = vi.fn()
    await speakFriday("On it.", { onEnd })
    expect(mocks.invoke).toHaveBeenCalledWith("piper_speak", expect.objectContaining({ requestId: "active-voice-ticket", text: "On it." }))
    expect(onEnd).toHaveBeenCalledOnce()
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.context).not.toHaveBeenCalled()
  })
})
