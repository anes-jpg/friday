import { beforeEach, describe, expect, it, vi } from "vitest"

const native = vi.hoisted(() => ({ desktop: true, invoke: vi.fn() }))
vi.mock("../src/lib/ipc", () => ({ get isDesktop() { return native.desktop }, invokeCommand: native.invoke }))
import { DSH_PROMPT_LIMIT, appendDshPromptContext, createDshSession, dshQuestionAnswers, dshRuntimeMatchesSession, getDshRuntimeInstallation, getDshSessionMessages, getDshUserQuestions, installDshRuntime, promptDshSession, rejectDshApproval, respondDshUserQuestion, startDshSession, stopDsh, type DshQuestionItem, type DshRpcId, type DshStatus, type DshUserQuestion } from "../src/lib/dsh-harness"
import { HARNESS_RUNTIME_DEFAULTS } from "../src/lib/harness-runtime-config"

const questions: DshQuestionItem[] = [
  { id: "format", question: "Which format?", options: [{ label: "Document" }, { label: "Slides" }], multiSelect: false },
  { id: "sources", question: "Which sources?", options: [{ label: "Notes" }, { label: "Files" }], multiSelect: true },
]
const sdkRpcId: DshRpcId = { kind: "string", value: "req_8f6f6a4a162b42dfb12a474ae4ef1b47" }
const request: DshUserQuestion = { runtimeId: "runtime-a", rpcId: sdkRpcId, requestId: "question-a", fridaySessionId: "friday-a", sessionId: "sdk-a", projectId: "folder-a", questions }
beforeEach(() => { vi.clearAllMocks(); native.desktop = true; native.invoke.mockResolvedValue(undefined) })

describe("explicit linked-work drafts", () => {
  it("preserves all existing user text and appends visible reference data", () => {
    expect(appendDshPromptContext("My request.  ", "Quoted work")).toBe("My request.  \n\nQuoted work")
    expect(appendDshPromptContext("", "Quoted work")).toBe("Quoted work")
  })
  it("accepts the editor limit and rejects overflow without silently truncating", () => {
    expect(appendDshPromptContext("x".repeat(DSH_PROMPT_LIMIT - 3), "y")).toHaveLength(DSH_PROMPT_LIMIT)
    expect(() => appendDshPromptContext("x".repeat(DSH_PROMPT_LIMIT - 2), "y")).toThrow(/select fewer/)
    expect(() => appendDshPromptContext("User request", " \n ")).toThrow(/No linked work/)
  })
})

describe("Harness structured questions", () => {
  it("carries captured runtime ownership into a prompt and a scoped Stop", async () => {
    await promptDshSession("original-session", "original-folder", "Keep this instruction here", "original-runtime")
    expect(native.invoke).toHaveBeenLastCalledWith("dsh_session_prompt", { sessionId: "original-session", projectId: "original-folder", text: "Keep this instruction here", expectedRuntimeId: "original-runtime" })
    await stopDsh("original-runtime")
    expect(native.invoke).toHaveBeenLastCalledWith("dsh_stop", { runtimeId: "original-runtime" })
    await stopDsh()
    expect(native.invoke).toHaveBeenLastCalledWith("dsh_stop")
  })
  it("rejects an explicitly empty captured runtime without turning it into a global operation", async () => {
    await expect(stopDsh("")).rejects.toThrow(/runtime identity/)
    await expect(promptDshSession("session", null, "Work", "")).rejects.toThrow(/runtime identity/)
    expect(native.invoke).not.toHaveBeenCalled()
  })
  it("reads a captured session conversation with bounded earlier-page arguments", async () => {
    await getDshSessionMessages("saved-session", "saved-folder")
    expect(native.invoke).toHaveBeenLastCalledWith("dsh_session_messages", { sessionId: "saved-session", projectId: "saved-folder", beforeSequence: null, limit: 32 })
    await getDshSessionMessages("saved-session", "saved-folder", 101, 16)
    expect(native.invoke).toHaveBeenLastCalledWith("dsh_session_messages", { sessionId: "saved-session", projectId: "saved-folder", beforeSequence: 101, limit: 16 })
    native.desktop = false
    await expect(getDshSessionMessages("saved-session", null)).rejects.toThrow(/Windows/)
  })
  it("nests new session records under the native params argument", async () => {
    const session = { projectId: "folder-a", name: "Project work", provider: "profile-a", model: "exact-model" }
    await createDshSession(session)
    expect(native.invoke).toHaveBeenLastCalledWith("dsh_session_create", { params: session })
  })
  it("requires the selected session's exact running profile, provider and model", () => {
    const session = { profile: "sdk", provider: "saved-provider", model: "exact-model" }
    const runtime: DshStatus = { runtimeId: "current-runtime", providerId: session.provider, model: session.model, profile: session.profile, running: true, initialized: true, cwd: "C:/work", pendingRequests: 0, diagnostics: [], eventCount: 0 }
    expect(dshRuntimeMatchesSession(runtime, session)).toBe(true)
    expect(dshRuntimeMatchesSession(undefined, session)).toBe(false)
    expect(dshRuntimeMatchesSession(runtime, undefined)).toBe(false)
    for (const drift of [{ runtimeId: null }, { running: false }, { initialized: false }, { profile: "sdk-minimal" }, { providerId: "another-provider" }, { model: "another-model" }, { model: " exact-model" }]) {
      expect(dshRuntimeMatchesSession({ ...runtime, ...drift }, session)).toBe(false)
    }
  })
  it("requires exact full policy and provider identity for a custom session", () => {
    const config = { ...HARNESS_RUNTIME_DEFAULTS, contextWindowTokens: 65_536 }
    const session = { profile: "sdk", provider: "saved-provider", model: "exact-model", providerFingerprint: "a".repeat(64), runtimeConfig: config }
    const runtime: DshStatus = { runtimeId: "current", providerId: session.provider, model: session.model, profile: session.profile, providerFingerprint: session.providerFingerprint, runtimeConfig: { ...config }, running: true, initialized: true, cwd: "C:/work", pendingRequests: 0, diagnostics: [], eventCount: 0 }
    expect(dshRuntimeMatchesSession(runtime, session)).toBe(true)
    for (const patch of [{ runtimeConfig: undefined }, { runtimeConfig: null }, { providerFingerprint: undefined }, { providerFingerprint: "b".repeat(64) }, { runtimeConfig: { ...config, maxOutputTokens: 8_192 } }, { runtimeConfig: { ...config, compactionThresholdPercent: 70 } }, { runtimeConfig: { ...config, retainRecentPercent: 20 } }, { runtimeConfig: { ...config, contextWindowTokens: 65_537 } }]) expect(dshRuntimeMatchesSession({ ...runtime, ...patch }, session)).toBe(false)
    expect(dshRuntimeMatchesSession(runtime, { ...session, providerFingerprint: undefined })).toBe(false)
    expect(dshRuntimeMatchesSession({ ...runtime, providerFingerprint: "malformed" }, { ...session, providerFingerprint: "malformed" })).toBe(false)
    expect(dshRuntimeMatchesSession({ ...runtime, runtimeConfig: undefined }, { ...session, runtimeConfig: undefined })).toBe(true)
    expect(dshRuntimeMatchesSession({ ...runtime, runtimeConfig: undefined }, session)).toBe(false)
    expect(dshRuntimeMatchesSession({ ...runtime, runtimeConfig: HARNESS_RUNTIME_DEFAULTS }, { ...session, runtimeConfig: undefined })).toBe(false)
    expect(dshRuntimeMatchesSession({ ...runtime, runtimeConfig: undefined, providerFingerprint: "b".repeat(64) }, { ...session, runtimeConfig: undefined })).toBe(false)
  })
  it("captures a validated new-session policy and normalizes complete defaults before IPC", async () => {
    const input = { projectId: null, name: "Custom limits", provider: "saved", model: "exact", runtimeConfig: { ...HARNESS_RUNTIME_DEFAULTS, contextWindowTokens: 65_536 } }
    await createDshSession(input)
    input.runtimeConfig.contextWindowTokens = 131_072
    expect(native.invoke.mock.calls[0][1].params.runtimeConfig.contextWindowTokens).toBe(65_536)
    await createDshSession({ ...input, runtimeConfig: { ...HARNESS_RUNTIME_DEFAULTS } })
    expect(native.invoke).toHaveBeenLastCalledWith("dsh_session_create", { params: { projectId: null, name: input.name, provider: input.provider, model: input.model } })
    native.invoke.mockClear()
    await expect(createDshSession({ ...input, runtimeConfig: { ...HARNESS_RUNTIME_DEFAULTS, maxOutputTokens: 32_768 } })).rejects.toThrow()
    expect(native.invoke).not.toHaveBeenCalled()
  })
  it("keeps exact option labels and supports custom multi-choice supplements", () => {
    expect(dshQuestionAnswers(questions, { format: { selected: ["Document"], custom: "" }, sources: { selected: ["Notes", "Files"], custom: " Also use the project brief " } })).toEqual([
      { id: "format", selected: ["Document"] },
      { id: "sources", selected: ["Notes", "Files"], custom: "Also use the project brief" },
    ])
  })
  it("starts only the captured saved session and keeps runtime repair explicit", async () => {
    await startDshSession({ id: "session-before-selection-changed", projectId: "saved-folder" })
    expect(native.invoke).toHaveBeenLastCalledWith("dsh_session_start", { sessionId: "session-before-selection-changed", projectId: "saved-folder" })
    await getDshRuntimeInstallation()
    expect(native.invoke).toHaveBeenLastCalledWith("dsh_runtime_status")
    await installDshRuntime()
    expect(native.invoke).toHaveBeenLastCalledWith("dsh_runtime_install", { repair: false })
    await installDshRuntime(true)
    expect(native.invoke).toHaveBeenLastCalledWith("dsh_runtime_install", { repair: true })
    native.desktop = false
    await expect(startDshSession({ id: "session", projectId: null })).rejects.toThrow(/Windows/)
    await expect(installDshRuntime()).rejects.toThrow(/Windows/)
  })
  it("custom single-choice text replaces selections without mutating the draft", () => {
    const draft = { format: { selected: ["Slides"], custom: "Spreadsheet" } }
    expect(dshQuestionAnswers(questions, draft)[0]).toEqual({ id: "format", selected: [], custom: "Spreadsheet" })
    expect(draft.format.selected).toEqual(["Slides"])
    expect(dshQuestionAnswers(questions, {})[1]).toEqual({ id: "sources", selected: [] })
  })
  it("sends captured runtime, logical request and folder identities with the answer", async () => {
    const answers = [{ id: "format", selected: ["Slides"] }, { id: "sources", selected: ["Notes"] }]
    await respondDshUserQuestion(request, answers)
    expect(native.invoke).toHaveBeenCalledExactlyOnceWith("dsh_respond_user_question", { sessionId: "friday-a", projectId: "folder-a", runtimeId: "runtime-a", rpcId: sdkRpcId, requestId: "question-a", answers })
  })
  it("keeps numeric and string RPC ids distinct for questions and captured approval rejection", async () => {
    const ids: DshRpcId[] = [{ kind: "number", value: "7" }, { kind: "string", value: "7" }, { kind: "number", value: "7.0" }, { kind: "number", value: "9007199254740992" }, { kind: "number", value: "9007199254740993" }, sdkRpcId]
    for (const rpcId of ids) {
      await respondDshUserQuestion({ ...request, rpcId }, null)
      expect(native.invoke).toHaveBeenLastCalledWith("dsh_respond_user_question", expect.objectContaining({ rpcId }))
      await rejectDshApproval({ runtimeId: request.runtimeId, requestId: rpcId })
      expect(native.invoke).toHaveBeenLastCalledWith("dsh_respond_approval", { runtimeId: request.runtimeId, requestId: rpcId, outcome: "rejected" })
    }
  })
  it("represents explicit dismissal separately from an empty answer list", async () => {
    await respondDshUserQuestion(request, null)
    expect(native.invoke).toHaveBeenCalledWith("dsh_respond_user_question", expect.objectContaining({ answers: null }))
  })
  it("lists real native questions and refuses browser preview writes", async () => {
    native.invoke.mockResolvedValueOnce([request])
    expect(await getDshUserQuestions()).toEqual([request])
    native.desktop = false
    await expect(getDshUserQuestions()).rejects.toThrow(/Windows/)
    await expect(respondDshUserQuestion(request, null)).rejects.toThrow(/Windows/)
    expect(native.invoke).toHaveBeenCalledTimes(1)
  })
})
