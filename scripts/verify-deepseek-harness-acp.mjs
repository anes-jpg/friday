#!/usr/bin/env node

/**
 * Verify the pinned DeepSeek Harness ACP carrier without contacting a model.
 *
 * Usage (PowerShell):
 *   $env:DSH_RUNTIME_BIN = 'C:\\path\\deepseek-harness-sdk-runtime-win-x64.exe'
 *   node scripts/verify-deepseek-harness-acp.mjs `
 *     --home C:\\scratch\\dsh-home `
 *     --workspace C:\\scratch\\dsh-workspace `
 *     --report C:\\scratch\\dsh-acp-report.json
 *
 * The verifier only exercises the ACP control plane. It never sends a model
 * prompt, never downloads resources, and records bounded protocol diagnostics.
 */

import { mkdir, writeFile } from "node:fs/promises"
import { spawn } from "node:child_process"
import path from "node:path"

const DEFAULT_TIMEOUT_MS = 15_000
const SHUTDOWN_TIMEOUT_MS = 3_000

function readArg(name) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

function requiredPath(name, fallback) {
  const value = readArg(name) ?? fallback
  if (!value || !path.isAbsolute(value)) throw new Error(`${name} must be an absolute path`)
  return path.resolve(value)
}

const runtimeBin = requiredPath("--runtime", process.env.DSH_RUNTIME_BIN)
const dshHome = requiredPath("--home", process.env.DSH_HOME)
const workspace = requiredPath("--workspace", process.env.DSH_WORKSPACE)
const reportPath = readArg("--report")

await mkdir(dshHome, { recursive: true })
await mkdir(workspace, { recursive: true })

function spawnAcp() {
  const child = spawn(runtimeBin, ["--profile", "acp"], {
    cwd: workspace,
    env: { ...process.env, DSH_HOME: dshHome },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  })
  child.stdout.setEncoding("utf8")
  child.stderr.setEncoding("utf8")
  return child
}

function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null) return Promise.resolve(child.exitCode)
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), timeoutMs)
    child.once("exit", code => {
      clearTimeout(timer)
      resolve(code)
    })
  })
}

function createConnection(child) {
  let buffer = ""
  let stdout = ""
  let stderr = ""
  let nextId = 0
  const pending = new Map()
  child.stdout.on("data", chunk => {
    stdout += chunk
    buffer += chunk
    for (;;) {
      const lineEnd = buffer.indexOf("\n")
      if (lineEnd < 0) break
      const line = buffer.slice(0, lineEnd).trim()
      buffer = buffer.slice(lineEnd + 1)
      if (!line) continue
      let message
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      if (message && message.id !== undefined) pending.get(message.id)?.(message)
    }
  })
  child.stderr.on("data", chunk => {
    stderr += chunk
  })
  const request = (method, params, timeoutMs = DEFAULT_TIMEOUT_MS) => new Promise((resolve, reject) => {
    const id = ++nextId
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`timeout waiting for ${method}`))
    }, timeoutMs)
    pending.set(id, message => {
      clearTimeout(timer)
      pending.delete(id)
      resolve(message)
    })
    const payload = { jsonrpc: "2.0", id, method }
    if (params !== undefined) payload.params = params
    child.stdin.write(`${JSON.stringify(payload)}\n`)
  })
  return {
    request,
    diagnostics: () => ({ stdout: stdout.slice(-4000), stderr: stderr.slice(-4000) }),
  }
}

function assertResult(message, label) {
  if (!message || message.error) {
    const detail = message?.error?.message ?? "missing JSON-RPC result"
    throw new Error(`${label}: ${detail}`)
  }
  return message.result
}

async function stopProcess(child) {
  if (child.exitCode !== null) return child.exitCode
  try { child.stdin.end() } catch { /* process may already have closed the pipe */ }
  const exited = await waitForExit(child, SHUTDOWN_TIMEOUT_MS)
  if (exited !== null) return exited
  child.kill()
  return await waitForExit(child, SHUTDOWN_TIMEOUT_MS)
}

const checks = []
const errors = []
let sessionId
let firstDiagnostics = {}
let secondDiagnostics = {}

try {
  const first = spawnAcp()
  const firstConnection = createConnection(first)
  try {
    const initialize = assertResult(await firstConnection.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: "friday-acp-verifier", version: "1.0.0" },
    }), "initialize")
    if (initialize.protocolVersion !== 1) throw new Error("ACP protocol version is not 1")
    if (!initialize.agentCapabilities?.sessionCapabilities?.list
      || !initialize.agentCapabilities?.sessionCapabilities?.resume
      || !initialize.agentCapabilities?.sessionCapabilities?.close) {
      throw new Error("ACP persistence capabilities are incomplete")
    }
    checks.push("ACP v1 initialize and persistence capabilities")

    const created = assertResult(await firstConnection.request("session/new", {
      cwd: workspace,
      mcpServers: [],
    }), "session/new")
    sessionId = created.sessionId
    if (typeof sessionId !== "string" || sessionId.length < 1) throw new Error("session/new returned no sessionId")
    checks.push("session/new returns a persistent session")

    const options = Array.isArray(created.configOptions) ? created.configOptions : []
    const reasoning = options.find(option => option?.id === "reasoning_effort")
    const advertised = reasoning?.options?.map(option => option?.value).filter(value => typeof value === "string") ?? []
    if (!advertised.includes("high")) throw new Error("reasoning_effort does not advertise high")
    assertResult(await firstConnection.request("session/set_config_option", {
      sessionId,
      configId: "reasoning_effort",
      value: "high",
    }), "session/set_config_option")
    checks.push("session config uses advertised reasoning value")

    const unknownCancel = assertResult(await firstConnection.request("session/cancel", { sessionId: "missing-session" }), "session/cancel")
    if (unknownCancel === undefined) throw new Error("unknown session cancellation had no response")
    checks.push("unknown session cancellation is a no-op")

    assertResult(await firstConnection.request("session/close", { sessionId }), "session/close")
    checks.push("session/close settles the owned session")
  } finally {
    firstDiagnostics = firstConnection.diagnostics()
    await stopProcess(first)
  }

  const second = spawnAcp()
  const secondConnection = createConnection(second)
  try {
    assertResult(await secondConnection.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: "friday-acp-verifier", version: "1.0.0" },
    }), "initialize after restart")
    const listed = assertResult(await secondConnection.request("session/list", { cwd: workspace }), "session/list after restart")
    const sessions = Array.isArray(listed.sessions) ? listed.sessions : []
    if (sessions.some(session => session?.sessionId === sessionId)) {
      checks.push("session/list retains the closed session across restart")
    } else {
      throw new Error("session/list did not retain the closed session")
    }
    assertResult(await secondConnection.request("session/resume", {
      sessionId,
      cwd: workspace,
      mcpServers: [],
    }), "session/resume after restart")
    checks.push("session/resume restores the persisted session")
    assertResult(await secondConnection.request("session/close", { sessionId }), "session/close after resume")
  } finally {
    secondDiagnostics = secondConnection.diagnostics()
    await stopProcess(second)
  }
} catch (error) {
  errors.push(error instanceof Error ? error.message : String(error))
}

const report = {
  passed: errors.length === 0,
  runtimeBin,
  dshHome,
  workspace,
  checks,
  errors,
  lifecycle: {
    first: firstDiagnostics,
    second: secondDiagnostics,
  },
  limits: [
    "ACP control-plane verification only; no model prompt or provider request was sent.",
    "The runtime carrier is trusted ACP automation and does not replace FRIDAY review, ownership, or undo controls.",
  ],
}

if (reportPath) {
  await mkdir(path.dirname(path.resolve(reportPath)), { recursive: true })
  await writeFile(path.resolve(reportPath), `${JSON.stringify(report, null, 2)}\n`, "utf8")
}
console.log(JSON.stringify(report, null, 2))
if (!report.passed) process.exitCode = 1
