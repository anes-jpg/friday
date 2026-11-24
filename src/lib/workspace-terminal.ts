import { z } from "zod"
import { invokeCommand, isDesktop } from "./ipc"

const terminalSchema = z.object({
  session_id: z.string().min(1).max(100), project_id: z.string(), project_root: z.string(), run_id: z.string(),
  state: z.enum(["running", "stopping", "stopped", "exited", "failed"]), started_at: z.string(),
  exit_code: z.number().nullable(), error: z.string().nullable(), evidence_path: z.string(),
})
const outputSchema = terminalSchema.extend({
  start_offset: z.number().int().nonnegative(), next_offset: z.number().int().nonnegative(), total_offset: z.number().int().nonnegative(),
  bytes: z.array(z.number().int().min(0).max(255)).max(32768), truncated: z.boolean(),
})
export type WorkspaceTerminal = z.infer<typeof terminalSchema>
export function terminalOutput(raw: unknown, session: Pick<WorkspaceTerminal, "session_id" | "project_id" | "project_root">, after: number) {
  const output = outputSchema.parse(raw)
  if (output.session_id !== session.session_id || output.project_id !== session.project_id || output.project_root !== session.project_root
    || output.next_offset !== output.start_offset + output.bytes.length || output.total_offset < output.next_offset
    || output.start_offset < after || (!output.truncated && output.start_offset !== after)) throw new Error("Terminal output no longer matches its captured session.")
  return output
}
export async function listWorkspaceTerminals(projectId: string) {
  if (!isDesktop) return []
  return z.array(terminalSchema).max(16).parse(await invokeCommand<unknown>("workspace_terminal_list", { projectId }))
}
export async function readWorkspaceTerminal(session: WorkspaceTerminal, after: number) {
  return terminalOutput(await invokeCommand<unknown>("workspace_terminal_read", { sessionId: session.session_id, projectId: session.project_id, after }), session, after)
}
export function sendWorkspaceTerminalInput(session: WorkspaceTerminal, input: string) {
  if (!isDesktop) throw new Error("Interactive terminals require the Windows app.")
  if (!input || new TextEncoder().encode(input).byteLength > 16384) throw new Error("Paste or type at most 16 KiB at a time.")
  return invokeCommand<void>("workspace_terminal_input", { sessionId: session.session_id, projectId: session.project_id, input })
}
export function resizeWorkspaceTerminal(session: WorkspaceTerminal, cols: number, rows: number) {
  return invokeCommand<void>("workspace_terminal_resize", { sessionId: session.session_id, projectId: session.project_id, cols, rows })
}
export function stopWorkspaceTerminal(session: WorkspaceTerminal) {
  return invokeCommand<void>("workspace_terminal_stop", { sessionId: session.session_id, projectId: session.project_id })
}
