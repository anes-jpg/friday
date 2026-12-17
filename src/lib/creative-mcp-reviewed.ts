import { executeAiTurn } from "./ai"
import { invokeCommand, isDesktop } from "./ipc"
import { useMcp } from "./mcp"
import { useProjects } from "./projects"
import { canCommitCreativeMcpObservation, creativeMcpCall, creativeMcpDispatchLabel, creativeMcpOperationSchema, dispatchAfterCreativeMcpClaim, observeCreativeMcp, sameCreativeMcpValue, type CreativeMcpObservation, type CreativeMcpOperation, type CreativeMcpPreview, type CreativeMcpServiceStateSnapshot } from "./creative-mcp-contract"

async function currentOwner(operation: CreativeMcpOperation) {
  if (!isDesktop) throw new Error("Creative service execution requires the Windows app.")
  const op = creativeMcpOperationSchema.parse(structuredClone(operation))
  if (!useMcp.getState().ready || useMcp.getState().busy) throw new Error("Wait for creative connections to finish loading.")
  await useMcp.getState().hydrate()
  if (useMcp.getState().error || useMcp.getState().busy) throw new Error("Refresh the creative connection before continuing.")
  const workspace = useProjects.getState()
  if (!workspace.ready || workspace.loadError) throw new Error("The owning folder is not ready.")
  const project = workspace.projects.find(row => row.id === op.projectId)
  if (!project || project.rootPath !== op.expectedProjectRoot || (project.providerId && project.providerId !== op.providerProfileId)) throw new Error("The owning folder or provider changed. Prepare a new operation.")
  const server = useMcp.getState().servers.find(row => row.config.id === op.connection.id)
  if (!server || server.status.state !== "connected" || server.status.sessionId !== op.sessionId || !sameCreativeMcpValue(server.config, op.connection) || !server.status.tools.some(tool => tool.name === op.tool)) throw new Error("The creative connection changed. Reconnect and prepare a new operation.")
  return op
}
export async function inspectCreativeMcpOperation(operation: CreativeMcpOperation) {
  if (!isDesktop) throw new Error("Creative service execution requires the Windows app.")
  const op = creativeMcpOperationSchema.parse(operation)
  const saved = await invokeCommand<unknown>("get_request_run", { requestId: op.requestId })
  // This read is bounded by the existing native history implementation. Missing
  // history remains uncertainty, never permission to replay a mutation.
  const history = saved === null ? [] : await invokeCommand<unknown>("get_thread_tool_history", { threadId: op.threadId })
  return observeCreativeMcp(op, saved, history)
}
export interface CreativeMcpDispatchFence {
  /** Atomically compare-and-save this exact prepared operation as attempted. */
  beginDispatch: (captured: CreativeMcpOperation) => Promise<void>
  /** Synchronous current-generation/status check. Called immediately before executeAiTurn. */
  assertStillDispatchable: (captured: CreativeMcpOperation) => void
}
export interface CreativeMcpServiceStateCallbacks {
  /** Atomically tombstone prepared/active state before native cancellation; must not acquire a service busy mutex. */
  requestCancellation?: (captured: CreativeMcpOperation) => Promise<void>
  /** Atomically inspect current status and save only when `canCommit` accepts that current snapshot. */
  observeIfCurrent?: (captured: CreativeMcpOperation, observation: CreativeMcpObservation, canCommit: (current: CreativeMcpServiceStateSnapshot) => boolean) => Promise<void>
}
export async function submitCreativeMcpOperation(operation: CreativeMcpOperation, fence: CreativeMcpDispatchFence, serviceState?: CreativeMcpServiceStateCallbacks) {
  const op = await currentOwner(operation)
  const existing = await inspectCreativeMcpOperation(op)
  if (existing.status !== "missing") return existing
  // This is the final asynchronous owner/session recheck. beginDispatch is the
  // last awaited gate and atomically claims this exact request/generation.
  await currentOwner(op)
  const toolCall = creativeMcpCall(op)
  const label = creativeMcpDispatchLabel(op)
  const { requestId, threadId, projectId, providerProfileId, expectedProjectRoot } = op
  const captured = structuredClone(op)
  // The helper keeps the synchronous current-generation fence adjacent to the
  // IPC call, with no await between fence and dispatch.
  await dispatchAfterCreativeMcpClaim(captured, fence.beginDispatch, fence.assertStillDispatchable, () => executeAiTurn(label, [], "command", { requestId, threadId, projectId, providerProfileId, expectedProjectRoot, sourceIds: [], toolCall }))
  const observation = await inspectCreativeMcpOperation(op)
  await serviceState?.observeIfCurrent?.(captured, observation, current => canCommitCreativeMcpObservation(captured, current, observation))
  return observation
}
export async function confirmCreativeMcpOperation(operation: CreativeMcpOperation, expectedPreview: CreativeMcpPreview, confirmation: "confirm") {
  if (confirmation !== "confirm") throw new Error("This action requires explicit confirmation.")
  const op = await currentOwner(operation)
  const current = await inspectCreativeMcpOperation(op)
  if (current.status !== "approval" || !sameCreativeMcpValue(current.preview, expectedPreview)) throw new Error("The preview changed. Refresh and review it again.")
  await currentOwner(op)
  await invokeCommand("confirm_plan", { planId: current.preview.id, confirmation })
  return inspectCreativeMcpOperation(op)
}
export async function cancelCreativeMcpOperation(operation: CreativeMcpOperation, serviceState?: CreativeMcpServiceStateCallbacks) {
  if (!isDesktop) throw new Error("Creative service execution requires the Windows app.")
  const op = creativeMcpOperationSchema.parse(operation)
  // Tombstone the store state first, without joining the service's submit/poll
  // queue. The native cancellation tombstone also covers not-yet-started runs.
  await serviceState?.requestCancellation?.(structuredClone(op))
  await invokeCommand("cancel_request", { requestId: op.requestId })
  const observation = await inspectCreativeMcpOperation(op)
  await serviceState?.observeIfCurrent?.(structuredClone(op), observation, current => canCommitCreativeMcpObservation(op, current, observation))
  return observation
}
