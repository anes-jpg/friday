import { invokeCommand, isDesktop } from "./ipc"

export const DSH_OFFICE_STATUS_QUERY_KEY = ["dsh-office-status"] as const
export const DSH_OFFICE_KIT_VERSION = "0.2.3"
export const DSH_OFFICE_NODE_VERSION = "22.23.5"
export type DshOfficePhase = "notInstalled" | "installed" | "working" | "error" | "unavailable"

export interface DshOfficeProgress {
  phase: string
  artifact: string | null
  completedArtifacts: number
  totalArtifacts: number
  downloadedBytes: number
  extractedBytes: number
  message: string
}

/** Installation is resource availability, never proof of a working Office tool. */
export interface DshOfficeStatus {
  phase: DshOfficePhase
  operationId: string | null
  installed: boolean
  version: string
  nodeVersion: string
  progress: DshOfficeProgress | null
  message: string
}

const phases = new Set<string>(["notInstalled", "installed", "working", "error", "unavailable"])
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value))
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0

function checkedStatus(value: unknown): DshOfficeStatus {
  const invalid = () => new Error("The native command returned an invalid Office resource status. Check setup again before continuing.")
  if (!record(value) || typeof value.phase !== "string" || !phases.has(value.phase)
    || (value.operationId !== null && (typeof value.operationId !== "string" || !value.operationId.trim()))
    || typeof value.installed !== "boolean" || typeof value.version !== "string" || typeof value.nodeVersion !== "string" || typeof value.message !== "string") throw invalid()
  const progress = value.progress
  if (progress !== null && (!record(progress) || typeof progress.phase !== "string" || typeof progress.message !== "string"
    || (progress.artifact !== null && typeof progress.artifact !== "string")
    || !count(progress.completedArtifacts) || !count(progress.totalArtifacts) || progress.completedArtifacts > progress.totalArtifacts
    || !count(progress.downloadedBytes) || !count(progress.extractedBytes))) throw invalid()
  return {
    phase: value.phase as DshOfficePhase,
    operationId: value.operationId as string | null,
    installed: value.installed,
    version: value.version,
    nodeVersion: value.nodeVersion,
    progress: progress === null ? null : {
      phase: (progress as Record<string, unknown>).phase as string,
      artifact: (progress as Record<string, unknown>).artifact as string | null,
      completedArtifacts: (progress as Record<string, unknown>).completedArtifacts as number,
      totalArtifacts: (progress as Record<string, unknown>).totalArtifacts as number,
      downloadedBytes: (progress as Record<string, unknown>).downloadedBytes as number,
      extractedBytes: (progress as Record<string, unknown>).extractedBytes as number,
      message: (progress as Record<string, unknown>).message as string,
    },
    message: value.message,
  }
}

function requireDesktop() {
  if (!isDesktop) throw new Error("Optional Office resource setup requires the Windows app.")
}

export async function getDshOfficeStatus(): Promise<DshOfficeStatus> {
  requireDesktop()
  return checkedStatus(await invokeCommand<unknown>("dsh_office_status"))
}

/** Native setup returns immediately; its operation continues independently. */
export async function installDshOfficeResources(repair = false): Promise<DshOfficeStatus> {
  requireDesktop()
  return checkedStatus(await invokeCommand<unknown>("dsh_office_install", { repair }))
}

/** Never discover an ambient operation after the user has chosen what to cancel. */
export async function cancelDshOfficeSetup(operationId: string): Promise<DshOfficeStatus> {
  requireDesktop()
  if (!operationId.trim()) throw new Error("A captured Office setup operation identity is required before cancelling.")
  return checkedStatus(await invokeCommand<unknown>("dsh_office_cancel", { operationId }))
}

/** Native working state restores polling when this panel mounts again. */
export function dshOfficePollInterval(status: DshOfficeStatus | undefined, actionPending: boolean): 700 | false {
  return actionPending || status?.phase === "working" ? 700 : false
}

export function dshOfficeProgressSummary(progress: DshOfficeProgress | null): string | null {
  if (!progress) return null
  const mib = (bytes: number) => (bytes / 1_048_576).toFixed(1)
  return `${progress.completedArtifacts} of ${progress.totalArtifacts} resources · ${mib(progress.downloadedBytes)} MiB downloaded · ${mib(progress.extractedBytes)} MiB extracted`
}
