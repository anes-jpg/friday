import { beforeEach, describe, expect, it } from "vitest"
import { captureHarnessVoiceDestination, sameHarnessVoiceDestination, useHarnessWorkspace } from "../src/lib/harness-workspace"
import type { DshSession, DshStatus } from "../src/lib/dsh-harness"
import { inputContext } from "./fixtures/goal-human-input"

const session: DshSession = { id: "friday-a", sdkSessionId: "sdk-a", projectId: "folder-a", root: "C:/original", profile: "sdk", provider: "provider-a", model: "exact-model", name: "Original work", status: "idle", createdAt: 1, updatedAt: 1, revision: 1 }
const runtime: DshStatus = { runtimeId: "runtime-a", providerId: "provider-a", model: "exact-model", profile: "sdk", running: true, initialized: true, cwd: "C:/original", pendingRequests: 0, diagnostics: [], eventCount: 0 }
beforeEach(() => useHarnessWorkspace.setState({ selectedSessionId: null, voiceTarget: null }))

describe("explicit Harness voice destination", () => {
  it("retains the exact chosen session, root, provider and runtime across panel selection changes", () => {
    const target = useHarnessWorkspace.getState().setVoiceTarget(session, runtime, inputContext("independent", session, runtime))
    useHarnessWorkspace.getState().selectSession("friday-b")
    expect(useHarnessWorkspace.getState().voiceTarget?.destination).toBe(target)
    expect(target).toEqual({ kind: "harness", sessionId: "friday-a", sdkSessionId: "sdk-a", projectId: "folder-a", root: "C:/original", runtimeId: "runtime-a", runtimeGeneration: "generation-a", sessionKey: JSON.stringify(["friday-a", "sdk-a", "folder-a", "C:/original", "sdk", "provider-a", "exact-model", null]), providerProfileId: "provider-a", model: "exact-model" })
    expect(Object.isFrozen(target)).toBe(true)
    expect(session).not.toHaveProperty("runtimeId")
  })
  it("does not opt into Harness voice just by selecting a session", () => {
    useHarnessWorkspace.getState().selectSession(session.id)
    expect(useHarnessWorkspace.getState().voiceTarget).toBeNull()
    useHarnessWorkspace.getState().setVoiceTarget(session, runtime, inputContext("independent", session, runtime))
    useHarnessWorkspace.getState().clearVoiceTarget()
    expect(useHarnessWorkspace.getState().voiceTarget).toBeNull()
    expect(useHarnessWorkspace.getState().selectedSessionId).toBe(session.id)
  })
  it("refuses stale, archived, uninitialized and mismatched runtime authority", () => {
    expect(() => captureHarnessVoiceDestination({ ...session, status: "archived" }, runtime)).toThrow(/Start/)
    for (const drift of [{ running: false }, { initialized: false }, { runtimeId: null }, { providerId: "other" }, { model: "other" }, { profile: "sdk-minimal" }]) {
      expect(() => captureHarnessVoiceDestination(session, { ...runtime, ...drift })).toThrow(/runtime/)
    }
    expect(() => captureHarnessVoiceDestination(session, undefined)).toThrow(/runtime/)
  })
  it("compares every ownership component before a late result may navigate", () => {
    const destination = captureHarnessVoiceDestination(session, runtime, inputContext("independent", session, runtime))
    expect(sameHarnessVoiceDestination(destination, { ...destination })).toBe(true)
    for (const drift of [{ sessionId: "other" }, { sdkSessionId: "other" }, { projectId: null }, { root: null }, { runtimeId: "other" }, { runtimeGeneration: "other" }, { sessionKey: "other" }, { providerProfileId: "other" }, { model: "other" }]) {
      expect(sameHarnessVoiceDestination(destination, { ...destination, ...drift })).toBe(false)
    }
  })
  it("requires fresh source context and freezes the exact active goal run and requested mode", () => {
    expect(() => captureHarnessVoiceDestination(session, runtime)).toThrow("Refresh")
    const context = inputContext("goal", session, runtime)
    const target = captureHarnessVoiceDestination(session, runtime, context, "steer")
    expect(target.goalInput).toEqual({ runId: context.owner?.runId, mode: "steer" })
    expect(Object.isFrozen(target.goalInput)).toBe(true)
    expect(sameHarnessVoiceDestination(target, { ...target, goalInput: { runId: "resumed-run", mode: "steer" } })).toBe(false)
    expect(sameHarnessVoiceDestination(target, { ...target, goalInput: { runId: target.goalInput!.runId, mode: "inject" } })).toBe(false)
    expect(() => captureHarnessVoiceDestination(session, runtime, { ...context, capturedAt: Date.now() - 5001 })).toThrow("Refresh")
    expect(() => captureHarnessVoiceDestination(session, runtime, { ...context, owner: { ...context.owner!, sessionId: "other" } })).toThrow("does not match")
  })
})
