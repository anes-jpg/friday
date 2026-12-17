import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined })
  vi.stubGlobal("sessionStorage", { setItem: vi.fn() })
})
afterEach(() => vi.unstubAllGlobals())
async function setup() {
  const [{ useProjects }, { useDailyWork }, { useFriday }, { restoreLaunchView }] = await Promise.all([
    import("../src/lib/projects"), import("../src/lib/daily-work"), import("../src/lib/store"), import("../src/lib/launch-view"),
  ])
  let finish!: () => void
  const opening = new Promise<void>(resolve => { finish = resolve })
  useProjects.setState({ hydrate: () => opening })
  useDailyWork.setState({ ready: true, launchReady: false, hydrate: async () => undefined, preferences: { ...useDailyWork.getState().preferences, restoreView: true, previousView: "studio", previousWorkView: "brand" } })
  useFriday.setState({ tab: "home" })
  return { useDailyWork, useFriday, restoreLaunchView, finish }
}
describe("launch route restoration", () => {
  it("preserves a user's app selection while saved work is still opening", async () => {
    const state = await setup(), restoring = state.restoreLaunchView(() => false)
    state.useFriday.getState().setTab("settings")
    state.finish(); await restoring
    expect(state.useFriday.getState().tab).toBe("settings")
    expect(state.useDailyWork.getState().launchReady).toBe(true)
    expect(sessionStorage.setItem).not.toHaveBeenCalled()
  })
  it("restores the requested previous app and project view when no navigation happened", async () => {
    const state = await setup(), restoring = state.restoreLaunchView(() => false)
    state.finish(); await restoring
    expect(state.useFriday.getState().tab).toBe("studio")
    expect(sessionStorage.setItem).toHaveBeenCalledWith("friday-work-view", "brand")
  })
  it("restores the saved folder directory into Work without changing the launch defaults", async () => {
    const state = await setup()
    state.useDailyWork.setState(current => ({ preferences: { ...current.preferences, previousView: "projects", previousWorkView: "directory" } }))
    const restoring = state.restoreLaunchView(() => false)
    state.finish(); await restoring
    expect(state.useFriday.getState().tab).toBe("projects")
    expect(sessionStorage.setItem).toHaveBeenCalledWith("friday-work-view", "directory")
    expect(state.useDailyWork.getState().launchReady).toBe(true)
  })
  it("starts at Home when restoration is disabled", async () => {
    const state = await setup()
    state.useDailyWork.setState(current => ({ preferences: { ...current.preferences, restoreView: false } }))
    const restoring = state.restoreLaunchView(() => false)
    state.finish(); await restoring
    expect(state.useFriday.getState().tab).toBe("home")
    expect(sessionStorage.setItem).toHaveBeenCalledWith("friday-work-view", "today")
  })
  it("does not navigate after its host closes", async () => {
    const state = await setup(), restoring = state.restoreLaunchView(() => true)
    state.finish(); await restoring
    expect(state.useFriday.getState().tab).toBe("home")
    expect(state.useDailyWork.getState().launchReady).toBe(false)
  })
})
