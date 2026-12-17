import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { applyNotchAction, FRIDAY_NOTCH_ACTION_EVENT, requestNotchAction } from "../src/lib/notch-bridge"
import { useFriday } from "../src/lib/store"
import { emptyWorkbench, useWorkbench } from "../src/lib/workbench"
import { useHarnessWorkspace, type HarnessVoiceDestination } from "../src/lib/harness-workspace"

const native = vi.hoisted(() => ({ emitTo: vi.fn(), invoke: vi.fn() }))
vi.mock("@tauri-apps/api/event", () => ({ emitTo: native.emitTo }))
vi.mock("../src/lib/ipc", async importOriginal => ({ ...await importOriginal<typeof import("../src/lib/ipc")>(), invokeCommand: native.invoke }))

describe("desktop island workspace routing", () => {
  beforeEach(() => {
    const memory = new Map<string, string>()
    const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => memory.set(key, value) }
    vi.stubGlobal("localStorage", storage)
    vi.stubGlobal("sessionStorage", storage)
    useFriday.setState({ tab: "home", paletteOpen: false, activeThreadId: "current", utteranceOwner: null })
    useWorkbench.setState({ ...emptyWorkbench(), storageError: null })
    useHarnessWorkspace.setState({ selectedSessionId: null, voiceTarget: null })
    native.emitTo.mockReset().mockResolvedValue(undefined)
    native.invoke.mockReset().mockResolvedValue(undefined)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("opens the real work dock and preserves dirty documents", () => {
    const workbench = useWorkbench.getState()
    workbench.open({ id: "draft", title: "Notes", kind: "text", content: "Unsaved work", saved: "Old text", pane: "side", readOnly: false })
    workbench.configure({ dock: false, dockTab: "terminal" })
    expect(applyNotchAction({ type: "work" })).toBe(true)
    expect(useFriday.getState().tab).toBe("chat")
    expect(useWorkbench.getState().layout).toMatchObject({ dock: true, dockTab: "activity" })
    expect(useWorkbench.getState().documents[0]).toMatchObject({ content: "Unsaved work", saved: "Old text" })
  })

  it("opens the workspace palette, then returns to chat without leaving it open", () => {
    applyNotchAction({ type: "palette" })
    expect(useFriday.getState()).toMatchObject({ tab: "home", paletteOpen: true })
    applyNotchAction({ type: "chat" })
    expect(useFriday.getState().paletteOpen).toBe(false)
  })

  it("opens the exact instruction message and rejects an obsolete island snapshot", () => {
    const owner = { threadId: "original", requestId: "request", runId: "run", messageId: "message" }
    useFriday.setState({ utteranceOwner: owner })
    expect(applyNotchAction({ type: "instruction", owner })).toBe(true)
    expect(useFriday.getState().activeThreadId).toBe("original")
    expect(sessionStorage.getItem("friday-open-message")).toBe("message")
    useFriday.setState({ activeThreadId: "other", utteranceOwner: { ...owner, requestId: "new-request" } })
    expect(applyNotchAction({ type: "instruction", owner })).toBe(false)
    expect(useFriday.getState().activeThreadId).toBe("other")
  })

  it("targets the main window and leaves the island store unchanged", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} })
    await requestNotchAction({ type: "palette" })
    expect(native.emitTo).toHaveBeenCalledWith("main", FRIDAY_NOTCH_ACTION_EVENT, { type: "palette" })
    expect(native.invoke).toHaveBeenCalledWith("show_console")
    expect(useFriday.getState()).toMatchObject({ tab: "home", paletteOpen: false })
  })

  it("opens the captured Harness instruction without requiring a legacy chat thread", () => {
    const destination: HarnessVoiceDestination = { kind: "harness", sessionId: "original-session", sdkSessionId: "original-sdk", projectId: "original-folder", root: "C:/original", runtimeId: "original-runtime", runtimeGeneration: "generation-a", sessionKey: "original-session-key", providerProfileId: "original-provider", model: "original-model" }
    const owner = { threadId: null, requestId: "voice-request", destination }
    useFriday.setState({ utteranceOwner: owner })
    useHarnessWorkspace.getState().selectSession("another-session")
    expect(applyNotchAction({ type: "instruction", owner })).toBe(true)
    expect(useHarnessWorkspace.getState().selectedSessionId).toBe("original-session")
    expect(useWorkbench.getState().layout).toMatchObject({ dock: true, dockTab: "harness" })
    expect(useFriday.getState().activeThreadId).toBe("current")
    expect(useFriday.getState().tab).toBe("chat")
  })

  it("rejects a stale Harness island destination even with the same request and thread ids", () => {
    const destination: HarnessVoiceDestination = { kind: "harness", sessionId: "original-session", sdkSessionId: "original-sdk", projectId: null, root: null, runtimeId: "original-runtime", runtimeGeneration: "generation-a", sessionKey: "original-session-key", providerProfileId: "provider", model: "model" }
    const owner = { threadId: null, requestId: "voice-request", destination }
    for (const drift of [{ sessionId: "other" }, { sdkSessionId: "other" }, { projectId: "other" }, { root: "C:/other" }, { runtimeId: "other" }, { runtimeGeneration: "other" }, { sessionKey: "other" }, { providerProfileId: "other" }, { model: "other" }]) {
      useFriday.setState({ utteranceOwner: { ...owner, destination: { ...destination, ...drift } } })
      expect(applyNotchAction({ type: "instruction", owner })).toBe(false)
      expect(useFriday.getState().tab).toBe("home")
    }
    useFriday.setState({ utteranceOwner: { threadId: null, requestId: owner.requestId } })
    expect(applyNotchAction({ type: "instruction", owner })).toBe(false)
  })

  it("keeps the current workspace when native delivery fails", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} })
    native.emitTo.mockRejectedValueOnce(new Error("Main window unavailable"))
    await expect(requestNotchAction({ type: "work" })).rejects.toThrow("Main window unavailable")
    expect(native.invoke).not.toHaveBeenCalled()
    expect(useFriday.getState().tab).toBe("home")
  })
})
