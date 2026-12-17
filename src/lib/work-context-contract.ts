import { z } from "zod"

/** Shared wire contract for the native work index, policy and request receipts. */
export const workMemoryKinds = ["project", "task", "note", "goal", "milestone", "reminder", "capture", "routine", "checkpoint", "conversation", "message", "run", "memory", "harness-session", "harness-job", "automation", "artifact"] as const
export const workMemoryKindSchema = z.enum(workMemoryKinds)
export type WorkMemoryKind = z.infer<typeof workMemoryKindSchema>
const id = z.string().min(1).max(1024)
const nullableId = id.nullable()
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/)

export const workContextScopeSchema = z.object({
  projectId: nullableId,
  expectedProjectRoot: z.string().max(32_768).nullable(),
}).strict()
export type WorkContextScope = z.infer<typeof workContextScopeSchema>

export const workMemoryNodeSchema = z.object({
  id, recordId: id, kind: workMemoryKindSchema, projectId: nullableId,
  title: z.string().min(1).max(2000), excerpt: z.string().max(12_000),
  status: z.string().max(200).nullable(), updatedAt: z.number().finite().nullable(),
  contentBytes: z.number().int().nonnegative(), fingerprint,
  available: z.boolean(), contextEligible: z.boolean(), coreMemory: z.boolean(),
}).strict()
export type WorkMemoryNode = z.infer<typeof workMemoryNodeSchema>

export const workMemoryEdgeSchema = z.object({
  id, source: id, target: id,
  kind: z.enum(["belongs_to", "uses_source", "originated_from", "continues", "produced_by", "attached_to", "shared_subject", "shared_source"]),
  label: z.string().max(200),
}).strict()
export type WorkMemoryEdge = z.infer<typeof workMemoryEdgeSchema>

export const workMemorySnapshotSchema = z.object({
  version: z.literal(1), scope: workContextScopeSchema,
  nodes: z.array(workMemoryNodeSchema).max(20_000), edges: z.array(workMemoryEdgeSchema).max(100_000),
  warnings: z.array(z.string()).max(1000), truncated: z.boolean(),
  knownNodeCount: z.number().int().nonnegative(), capturedAt: z.number().finite(),
}).strict()
export type WorkMemorySnapshot = z.infer<typeof workMemorySnapshotSchema>

/** This budget measures extra context bytes, not a model's token capacity. */
export const workContextPolicySchema = z.object({
  version: z.literal(1), revision: z.number().int().nonnegative(), scope: workContextScopeSchema,
  automatic: z.boolean(), budgetBytes: z.number().int().min(4096).max(65_536),
  compact: z.boolean(), customInstructions: z.string().max(12_000),
  pinnedNodeIds: z.array(id).max(64), excludedNodeIds: z.array(id).max(512),
  includedKinds: z.array(workMemoryKindSchema).max(workMemoryKinds.length),
}).strict().superRefine((policy, context) => {
  if (new Set(policy.pinnedNodeIds).size !== policy.pinnedNodeIds.length || new Set(policy.excludedNodeIds).size !== policy.excludedNodeIds.length || new Set(policy.includedKinds).size !== policy.includedKinds.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Context selections must not contain duplicate entries." })
  }
  if (policy.pinnedNodeIds.some(value => policy.excludedNodeIds.includes(value))) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "A context record cannot be both pinned and excluded." })
  }
  if (!policy.scope.projectId && policy.scope.expectedProjectRoot !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Personal context cannot borrow a project folder." })
  }
})
export type WorkContextPolicy = z.infer<typeof workContextPolicySchema>

export const workContextRequestSchema = z.object({
  scope: workContextScopeSchema, query: z.string().max(200_000),
  selectedNodeIds: z.array(id).max(64), threadId: nullableId, harnessSessionId: nullableId,
}).strict()
export type WorkContextRequest = z.infer<typeof workContextRequestSchema>

export const workContextIncludedSchema = z.object({
  nodeId: id, title: z.string().max(2000), kind: workMemoryKindSchema,
  content: z.string().max(65_536), fingerprint,
  reason: z.string().max(1000), bytes: z.number().int().nonnegative(),
  protected: z.boolean(), compacted: z.boolean(),
}).strict()
export type WorkContextIncluded = z.infer<typeof workContextIncludedSchema>

export const workContextPacketSchema = z.object({
  version: z.literal(1), scope: workContextScopeSchema, policyRevision: z.number().int().nonnegative(),
  requestId: nullableId, delivery: z.enum(["preview", "prepared", "submitted", "uncertain"]),
  createdAt: z.number().finite(), fingerprint, text: z.string().max(65_536),
  budgetBytes: z.number().int().min(4096).max(65_536), usedBytes: z.number().int().nonnegative(),
  included: z.array(workContextIncludedSchema).max(256),
  omitted: z.array(z.object({ nodeId: id, title: z.string().max(2000), reason: z.string().max(1000) }).strict()).max(20_000),
  warnings: z.array(z.string()).max(1000), blocked: z.boolean(),
  compaction: z.object({ method: z.enum(["none", "extractive"]), savedBytes: z.number().int().nonnegative(), sourceNodeIds: z.array(id).max(256) }).strict(),
}).strict()
export type WorkContextPacket = z.infer<typeof workContextPacketSchema>

/** The Harness journal stores provenance only, never packet/source/prompt text. */
export const harnessWorkContextReceiptSchema = z.object({
  requestId: z.string().uuid(), sessionId: id, sdkSessionId: id,
  runtimeId: id, runtimeGeneration: id, memberBindingId: nullableId, rootSdkSessionId: nullableId,
  threadId: id, projectId: nullableId, expectedProjectRoot: z.string().max(32_768).nullable(),
  providerFingerprint: fingerprint, turn: z.number().int().positive().safe(), step: z.number().int().positive().safe(),
  policyRevision: z.number().int().nonnegative().safe(), fingerprint,
  delivery: z.enum(["prepared", "submitted", "uncertain"]),
  contextEventSeq: z.number().int().nonnegative().safe().nullable(), requestEventSeq: z.number().int().nonnegative().safe().nullable(),
  included: z.array(z.object({ nodeId: id, fingerprint, bytes: z.number().int().nonnegative().safe(), protected: z.boolean(), compacted: z.boolean() }).strict()).max(256),
  usedBytes: z.number().int().nonnegative().safe(), budgetBytes: z.number().int().min(4096).max(65_536),
  createdAt: z.number().int().nonnegative().safe(), updatedAt: z.number().int().nonnegative().safe(),
}).strict().superRefine((receipt, context) => {
  const submitted = receipt.delivery === "submitted"
  const hasProof = receipt.contextEventSeq !== null && receipt.requestEventSeq !== null && receipt.contextEventSeq < receipt.requestEventSeq
  const emptyProof = receipt.contextEventSeq === null && receipt.requestEventSeq === null
  if ((submitted && !hasProof) || (!submitted && !emptyProof)) context.addIssue({ code: z.ZodIssueCode.custom, message: "Harness delivery has invalid model-attempt evidence." })
  if (receipt.usedBytes > receipt.budgetBytes || receipt.included.reduce((sum, source) => sum + source.bytes, 0) > receipt.usedBytes || receipt.updatedAt < receipt.createdAt) context.addIssue({ code: z.ZodIssueCode.custom, message: "Harness context accounting is invalid." })
  if ((!receipt.projectId && receipt.expectedProjectRoot !== null) || (receipt.memberBindingId === null) !== (receipt.rootSdkSessionId === null) || new Set(receipt.included.map(source => source.nodeId)).size !== receipt.included.length || receipt.included.some(source => source.protected && source.compacted)) context.addIssue({ code: z.ZodIssueCode.custom, message: "Harness context provenance is invalid." })
})
export type HarnessWorkContextReceipt = z.infer<typeof harnessWorkContextReceiptSchema>

export function defaultWorkContextPolicy(scope: WorkContextScope): WorkContextPolicy {
  return workContextPolicySchema.parse({
    version: 1, revision: 0, scope, automatic: false, budgetBytes: 16_384, compact: true,
    customInstructions: "", pinnedNodeIds: [], excludedNodeIds: [],
    includedKinds: ["task", "note", "goal", "milestone", "reminder", "capture", "checkpoint", "memory"],
  })
}

export function sameWorkContextScope(left: WorkContextScope, right: WorkContextScope): boolean {
  return left.projectId === right.projectId && left.expectedProjectRoot === right.expectedProjectRoot
}
