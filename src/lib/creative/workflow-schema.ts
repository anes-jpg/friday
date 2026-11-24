import { z } from "zod"

const identity = z.string().min(1).max(200)
export const workflowSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["running", "review", "approval", "failed", "cancelled", "interrupted", "completed"]),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  context: z.object({ projectId: identity.optional(), threadId: identity, providerProfileId: identity, expectedProjectRoot: z.string().max(32768).optional() }),
  steps: z.array(z.object({
    nodeId: z.string().uuid(),
    status: z.enum(["pending", "running", "review", "approval", "completed", "failed", "cancelled", "interrupted"]),
    attempts: z.array(z.object({ requestId: z.string().uuid(), runId: identity.optional() })).max(32),
    error: z.string().max(4000).optional(),
  })).max(64),
  updatedAt: z.string(),
})
export type Workflow = z.infer<typeof workflowSchema>
export type WorkflowStep = Workflow["steps"][number]

// Only native previews matching this shape may offer a confirmation control.
export const workflowPreviewSchema = z.object({
  id: identity, run_id: identity, heard: z.string(), tier: z.enum(["Green", "Amber", "Red", "green", "amber", "red"]),
  status: z.literal("awaiting_confirm"), diff: z.string().nullable().optional(),
  expires_at: z.number().nullable().optional(),
  steps: z.array(z.object({ description: z.string(), completed: z.boolean(), tier: z.string() })),
})
export type WorkflowPreview = z.infer<typeof workflowPreviewSchema>
