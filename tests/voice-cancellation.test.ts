import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

interface PlaybackOptions { onLevel?: (level: number) => void; onEnd?: () => void }
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), play: vi.fn(), stop: vi.fn(), speak: vi.fn() }))

vi.mock("../src/lib/ipc", () => ({ isDesktop: false }))
vi.mock("../src/lib/piper", () => ({ ipcPiperStop: async () => {}, ipcPiperSpeak: vi.fn() }))
vi.mock("../src/lib/kokoro", () => ({
  fetchKokoroSpeech: mocks.fetch,
  playKokoroBuffer: mocks.play,
  stopKokoroAudio: mocks.stop,
  getAudioContext: () => ({}),
  shapeHumanProsody: (text: string) => ({ processedText: text }),
  KOKORO_VOICES: {},
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
const audio = { length: 22050, sampleRate: 22050, duration: 1 } as AudioBuffer

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  mocks.fetch.mockResolvedValue(null)
  mocks.play.mockResolvedValue(undefined)
  vi.stubGlobal("window", { speechSynthesis: { getVoices: () => [], addEventListener: () => {}, speak: mocks.speak, cancel: vi.fn(), speaking: true, pending: false } })
  vi.stubGlobal("localStorage", { getItem: (key: string) => key === "friday_allow_sapi_fallback" ? "true" : null })
  vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("outer speech request ownership", () => {
  it("uses the request voice and endpoint for a phrase instead of stored defaults", async () => {
    mocks.fetch.mockResolvedValue(audio)
    const { speakFriday } = await import("../src/lib/voice")
    await speakFriday("On it.", {
      profile: "en_US-amy-medium",
      kokoroEndpoint: "http://127.0.0.1:8891/v1",
    })
    expect(mocks.fetch).toHaveBeenCalledWith("On it.", "en_US-amy-medium", "http://127.0.0.1:8891/v1")
    expect(mocks.play).toHaveBeenCalledOnce()
  })

  it("does not reuse sentence audio after the local endpoint changes", async () => {
    mocks.fetch.mockResolvedValue(audio)
    const { speakFriday } = await import("../src/lib/voice")
    const text = "The same sentence belongs to its selected speech service."
    await speakFriday(text, { kokoroEndpoint: "http://127.0.0.1:8891/v1" })
    await speakFriday(text, { kokoroEndpoint: "http://127.0.0.1:8892/v1" })
    expect(mocks.fetch).toHaveBeenCalledTimes(2)
    expect(mocks.fetch.mock.calls[1]).toEqual([text, "en_GB-alba-medium", "http://127.0.0.1:8892/v1"])
  })

  it("does not reuse differently punctuated sentence audio", async () => {
    mocks.fetch.mockResolvedValue(audio)
    const { speakFriday } = await import("../src/lib/voice")
    await speakFriday("Is the project ready?")
    await speakFriday("Is the project ready.")
    expect(mocks.fetch).toHaveBeenCalledTimes(2)
    expect(mocks.fetch.mock.calls[1][0]).toBe("Is the project ready.")
  })

  it("scopes both current and prefetched sentences to their selected endpoint", async () => {
    mocks.fetch.mockResolvedValue(audio)
    const { speakFriday } = await import("../src/lib/voice")
    const text = "This first sentence contains enough plain words to start a long spoken explanation about the selected project and its current files. This second sentence provides additional context about the remaining checks and the final results for the user."
    await speakFriday(text, { kokoroEndpoint: "http://127.0.0.1:8891/v1" })
    await speakFriday(text, { kokoroEndpoint: "http://127.0.0.1:8892/v1" })
    expect(mocks.fetch).toHaveBeenCalledTimes(4)
    expect(mocks.fetch.mock.calls.map(call => call[2])).toEqual([
      "http://127.0.0.1:8891/v1", "http://127.0.0.1:8891/v1",
      "http://127.0.0.1:8892/v1", "http://127.0.0.1:8892/v1",
    ])
  })

  it("does not start opted-in system speech when a stopped fetch reports unavailable", async () => {
    const fetched = deferred<AudioBuffer | null>()
    mocks.fetch.mockReturnValue(fetched.promise)
    const { speakFriday, stopFridayVoice } = await import("../src/lib/voice")
    const onEnd = vi.fn()
    const pending = speakFriday("A cancelled fallback must stay quiet.", { onEnd })
    stopFridayVoice()
    fetched.resolve(null)
    await pending
    expect(mocks.speak).not.toHaveBeenCalled()
    expect(onEnd).not.toHaveBeenCalled()
  })

  it("cannot revive old audio after stop followed by a newer utterance", async () => {
    const first = deferred<AudioBuffer | null>()
    const second = deferred<AudioBuffer | null>()
    mocks.fetch.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const { speakFriday, stopFridayVoice } = await import("../src/lib/voice")
    const old = speakFriday("The older pending sentence.")
    stopFridayVoice()
    const current = speakFriday("The newer pending sentence.")
    first.resolve(audio)
    await old
    expect(mocks.play).not.toHaveBeenCalled()
    second.resolve(audio)
    await current
    expect(mocks.play).toHaveBeenCalledOnce()
  })

  it("stops a phrase-bank cache miss before it publishes fetched audio", async () => {
    const fetched = deferred<AudioBuffer | null>()
    mocks.fetch.mockReturnValue(fetched.promise)
    const { speakFriday, stopFridayVoice } = await import("../src/lib/voice")
    const pending = speakFriday("On it.")
    stopFridayVoice()
    fetched.resolve(audio)
    await pending
    expect(mocks.fetch).toHaveBeenCalledOnce()
    expect(mocks.play).not.toHaveBeenCalled()
    expect(mocks.speak).not.toHaveBeenCalled()
  })

  it("ignores late playback callbacks and never continues the cancelled sentence pipeline", async () => {
    const firstPlayback = deferred<void>()
    mocks.fetch.mockResolvedValue(audio)
    mocks.play.mockReturnValueOnce(firstPlayback.promise).mockResolvedValue(undefined)
    const { speakFriday, stopFridayVoice } = await import("../src/lib/voice")
    const onLevel = vi.fn()
    const onEnd = vi.fn()
    const text = "This first sentence contains enough plain words to start a long spoken explanation about the selected project and its current files. This second sentence provides additional context about the remaining checks and the final results for the user."
    const old = speakFriday(text, { onLevel, onEnd })
    await vi.waitFor(() => expect(mocks.play).toHaveBeenCalledOnce())
    const oldCallbacks = mocks.play.mock.calls[0][1] as PlaybackOptions
    stopFridayVoice()
    await speakFriday("A new request replaces that explanation.")
    oldCallbacks.onLevel?.(0.8)
    oldCallbacks.onEnd?.()
    firstPlayback.resolve()
    await old
    expect(mocks.play).toHaveBeenCalledTimes(2)
    expect(onLevel).not.toHaveBeenCalled()
    expect(onEnd).not.toHaveBeenCalled()
  })

  it("ignores stale system-speech events after a newer request starts", async () => {
    const { speakFriday } = await import("../src/lib/voice")
    const onEnd = vi.fn()
    const onLevel = vi.fn()
    await speakFriday("The old opted-in system sentence.", { onEnd, onLevel })
    const utterance = mocks.speak.mock.calls[0][0] as SpeechSynthesisUtterance
    await speakFriday("The new opted-in system sentence.")
    utterance.onstart?.call(utterance, {} as SpeechSynthesisEvent)
    utterance.onend?.call(utterance, {} as SpeechSynthesisEvent)
    utterance.onerror?.call(utterance, {} as SpeechSynthesisErrorEvent)
    expect(onEnd).not.toHaveBeenCalled()
    expect(onLevel).not.toHaveBeenCalled()
  })
})
