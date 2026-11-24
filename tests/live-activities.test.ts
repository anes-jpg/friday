import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { advanceTimers, changeTimer, formatActivityTime, mediaArtworkSource, parseTimerRequest, timerRemaining, useLiveActivities, type LiveTimer } from "../src/lib/live-activities"

const timer: LiveTimer = { id: "tea", label: "Tea", durationMs: 10000, remainingMs: 10000, endsAt: 11000, status: "running" }

describe("live activities", () => {
  it("accepts bounded embedded raster art and rejects external or active content", () => {
    expect(mediaArtworkSource("data:image/png;base64,aGVsbG8=")).toBe("data:image/png;base64,aGVsbG8=")
    for (const input of [null, undefined, "", "https://example.com/cover.jpg", "file:///private.jpg", "data:image/svg+xml;base64,aGVsbG8=", "data:text/html;base64,aGVsbG8=", "data:image/png;base64,evil!", `data:image/png;base64,${"A".repeat(2_800_000)}`]) expect(mediaArtworkSource(input)).toBeNull()
  })
  beforeEach(() => {
    const saved = new Map<string, string>()
    vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) })
    useLiveActivities.setState({ timers: [], timerError: null })
  })
  afterEach(() => vi.unstubAllGlobals())

  it("uses deadlines across suspended UI, preserves paused time and expires once", () => {
    expect(timerRemaining(timer, 4000)).toBe(7000)
    expect(timerRemaining(timer, 900)).toBe(10000)
    const paused = changeTimer([timer], "tea", "pause", 4000)
    expect(timerRemaining(paused[0], 900000)).toBe(7000)
    expect(advanceTimers(paused, 900000)[0].status).toBe("paused")
    const resumed = changeTimer(paused, "tea", "resume", 900000)
    expect(resumed[0].endsAt).toBe(907000)
    const finished = advanceTimers(resumed, 908000)
    expect(finished[0].status).toBe("finished")
    expect(advanceTimers(finished, 909000)[0]).toBe(finished[0])
    expect(changeTimer(finished, "tea", "cancel", 909000)).toEqual([])
  })
  it("rejects expired, missing and duplicate controls", () => {
    expect(() => changeTimer([timer], "missing", "pause", 1000)).toThrow()
    expect(() => changeTimer([timer], "tea", "pause", 11001)).toThrow()
    expect(() => changeTimer([timer], "tea", "resume", 1000)).toThrow()
  })
  it("parses only explicit timer commands", () => {
    expect(parseTimerRequest("Set a five-minute timer!")).toEqual({ seconds: 300, label: "Timer" })
    expect(parseTimerRequest("set a timer for 2 minutes and 30 seconds called tea")).toEqual({ seconds: 150, label: "tea" })
    expect(parseTimerRequest("explain how to set a 5 minute timer")).toBeNull()
    expect(parseTimerRequest("set a 5 minute timer then delete my files")).toBeNull()
    expect(parseTimerRequest("set a -5 minute timer")).toBeNull()
  })
  it("persists browser timers and controls across refreshes", async () => {
    await useLiveActivities.getState().startTimer(60, "Tea")
    const id = useLiveActivities.getState().timers[0].id
    useLiveActivities.setState({ timers: [] })
    await useLiveActivities.getState().refreshTimers()
    expect(useLiveActivities.getState().timers[0].label).toBe("Tea")
    await useLiveActivities.getState().controlTimer(id, "pause")
    expect(useLiveActivities.getState().timers[0].status).toBe("paused")
    await useLiveActivities.getState().controlTimer(id, "cancel")
    expect(useLiveActivities.getState().timers).toEqual([])
    await expect(useLiveActivities.getState().startTimer(0, "Bad")).rejects.toThrow()
    await expect(useLiveActivities.getState().startTimer(86401, "Bad")).rejects.toThrow()
  })
  it("preserves corrupt storage and reports it", async () => {
    localStorage.setItem("friday.live-timers.v1", "broken data")
    await useLiveActivities.getState().refreshTimers()
    expect(useLiveActivities.getState().timerError).toBeTruthy()
    await expect(useLiveActivities.getState().startTimer(60, "Tea")).rejects.toThrow()
    expect(localStorage.getItem("friday.live-timers.v1")).toBe("broken data")
  })
  it("formats hour-long durations without wrapping minutes", () => {
    expect(formatActivityTime(3661000)).toBe("1:01:01")
    expect(formatActivityTime(999)).toBe("00:01")
    expect(formatActivityTime(-500)).toBe("00:00")
  })
})
