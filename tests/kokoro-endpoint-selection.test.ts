import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), invoke: vi.fn(), decode: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ invokeCommand: mocks.invoke }))

const audio = { length: 22050, sampleRate: 22050, duration: 1 } as AudioBuffer

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  mocks.invoke.mockRejectedValue(new Error("No recovery service in this fixture"))
  mocks.decode.mockResolvedValue(audio)
  vi.stubGlobal("fetch", mocks.fetch)
  vi.stubGlobal("window", { AudioContext: class {
    state = "running"
    decodeAudioData = mocks.decode
  } })
})

afterEach(() => { vi.unstubAllGlobals() })

describe("selected local speech service", () => {
  it("never substitutes the default service when a custom endpoint is unavailable", async () => {
    mocks.fetch.mockImplementation(async (url: string) => new Response(
      url === "http://127.0.0.1:8880/v1/audio/speech" ? new Uint8Array(128) : null,
      { status: url === "http://127.0.0.1:8880/v1/audio/speech" ? 200 : 503 },
    ))
    const { fetchKokoroSpeech } = await import("../src/lib/kokoro")
    expect(await fetchKokoroSpeech("Selected service only.", "en_US-amy-medium", "http://127.0.0.1:8891/v1")).toBeNull()
    expect(mocks.fetch.mock.calls.map(call => call[0])).toEqual(["http://127.0.0.1:8891/v1/audio/speech"])
    expect(mocks.decode).not.toHaveBeenCalled()
  })

  it("keeps localhost retries on the selected port and path", async () => {
    const selected = "http://localhost:8891/custom/v1/audio/speech"
    mocks.fetch.mockImplementation(async (url: string) => new Response(
      url === selected ? new Uint8Array(128) : null,
      { status: url === selected ? 200 : 503 },
    ))
    const { fetchKokoroSpeech } = await import("../src/lib/kokoro")
    expect(await fetchKokoroSpeech("Selected service only.", "en_US-amy-medium", "http://localhost:8891/custom/v1/")).toBe(audio)
    expect(mocks.fetch.mock.calls.map(call => call[0])).toEqual([
      "http://127.0.0.1:8891/custom/v1/audio/speech",
      selected,
    ])
    const payload = JSON.parse(mocks.fetch.mock.calls[1][1].body as string) as { voice: string }
    expect(payload.voice).toBe("en_US-amy-medium")
  })
})
