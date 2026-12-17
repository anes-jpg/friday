import React from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { McpOAuthStatus } from "../../src/lib/mcp-setup"
import type { McpServer } from "../../src/lib/mcp"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

const calls: string[] = []
let status: McpOAuthStatus = { state: "idle", authorizationUrl: null, issuer: null, scopes: [], error: null }
let heldRead: Promise<void> | undefined, releaseRead: (() => void) | undefined
let activeReads = 0, peakReads = 0, failRead = false, revision = 1
const server: McpServer = { config: { id: "polling-connection", name: "Project documents", transport: "http", url: "https://documents.example/mcp", program: "", args: [], source: "Local polling fixture", version: "1.0.0" }, hasCredentials: false, status: { state: "disconnected", sessionId: null, tools: [], error: null, serverVersion: null } }
mockIPC(async (command, args) => {
  calls.push(command)
  if (command === "mcp_list") return { revision, servers: [server] }
  if (command === "mcp_oauth_status") {
    activeReads++; peakReads = Math.max(peakReads, activeReads)
    const snapshot = structuredClone(status), pending = heldRead
    try {
      if (pending) await pending
      if (failRead) { failRead = false; throw new Error("Temporary sign-in status failure") }
      return snapshot
    } finally { activeReads-- }
  }
  if (command === "mcp_oauth_start") { status = { attemptId: String(args.attemptId), state: "authorizing", authorizationUrl: "https://auth.example/authorize?state=fixture", issuer: "https://auth.example/", scopes: ["documents:read"], error: null }; return status }
  if (command === "mcp_oauth_open") { status = { ...status, state: "authorized", authorizationUrl: null }; server.hasCredentials = true; revision++; return null }
  if (command === "mcp_oauth_cancel") { if (status.attemptId === args.attemptId) status = { state: "idle", authorizationUrl: null, issuer: null, scopes: [], error: null }; return null }
  if (command === "mcp_oauth_signout") { status = { state: "idle", authorizationUrl: null, issuer: null, scopes: [], error: null }; server.hasCredentials = false; revision++; return { revision, servers: [server] } }
  throw new Error(`Unexpected polling fixture command: ${command}`)
})
const [{ McpSignIn }, { useMcp }] = await Promise.all([import("../../src/components/extensions/McpSignIn"), import("../../src/lib/mcp")])
useMcp.setState({ revision, servers: [server], ready: true, busy: false, error: null })
const host = document.getElementById("root")
if (!host) throw new Error("Polling fixture host missing")
const root = createRoot(host)
const fixture = {
  calls,
  get activeReads() { return activeReads }, get peakReads() { return peakReads },
  holdRead() { heldRead = new Promise<void>(resolve => { releaseRead = resolve }) },
  releaseRead() { heldRead = undefined; releaseRead?.(); releaseRead = undefined },
  failRead() { failRead = true },
  unmount() { root.unmount() },
}
declare global { interface Window { oauthPollFixture: typeof fixture } }
window.oauthPollFixture = fixture
root.render(<main className="min-h-screen bg-background p-4 text-foreground"><McpSignIn server={server} /></main>)
