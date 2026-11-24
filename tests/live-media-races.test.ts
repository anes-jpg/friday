import { beforeEach, describe, expect, it, vi } from "vitest"
const invoke = vi.hoisted(() => vi.fn())
vi.mock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: invoke }))
import { useLiveActivities, type NowPlaying } from "../src/lib/live-activities"

const playing: NowPlaying = { sessionId: "player", title: "Track", artist: "Artist", source: "Player", playing: true, positionMs: 10, durationMs: 100, canPlay: true, canPause: true, canNext: true, canPrevious: false, artwork: "data:image/png;base64,AAAA" }
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail })
  return { promise, resolve, reject }
}
describe("Windows media read ownership", () => {
  beforeEach(() => { invoke.mockReset(); useLiveActivities.setState({ media: playing, mediaError: null }) })
  it("keeps post-control state when a prior playing/artwork poll finishes late", async () => {
    const old = deferred<NowPlaying>()
    invoke.mockImplementationOnce(() => old.promise).mockResolvedValueOnce(null).mockResolvedValueOnce({ ...playing, playing: false, artwork: null })
    const poll = useLiveActivities.getState().refreshMedia()
    await useLiveActivities.getState().controlMedia("player", "pause")
    old.resolve(playing); await poll
    expect(useLiveActivities.getState().media?.playing).toBe(false)
    expect(useLiveActivities.getState().media?.artwork).toBeNull()
    expect(invoke.mock.calls[1]).toEqual(["control_now_playing", { sessionId: "player", action: "pause" }])
  })
  it("keeps latest failure when an older successful read finishes late", async () => {
    const old = deferred<NowPlaying>()
    invoke.mockImplementationOnce(() => old.promise).mockRejectedValueOnce(new Error("Player disconnected"))
    const poll = useLiveActivities.getState().refreshMedia()
    await useLiveActivities.getState().refreshMedia()
    old.resolve(playing); await poll
    expect(useLiveActivities.getState().media).toBeNull()
    expect(useLiveActivities.getState().mediaError).toContain("Player disconnected")
  })
  it("does not let an older error erase a newer session", async () => {
    const old = deferred<NowPlaying>()
    invoke.mockImplementationOnce(() => old.promise).mockResolvedValueOnce({ ...playing, sessionId: "next-player" })
    const poll = useLiveActivities.getState().refreshMedia()
    await useLiveActivities.getState().refreshMedia()
    old.reject(new Error("Old player stopped")); await poll
    expect(useLiveActivities.getState().media?.sessionId).toBe("next-player")
    expect(useLiveActivities.getState().mediaError).toBeNull()
  })
})
