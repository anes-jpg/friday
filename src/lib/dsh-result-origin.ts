import { z } from "zod"

const identity = z.string().min(1).max(200).refine(value => value.trim().length > 0 && !/[\u0000-\u001f\u007f]/.test(value))
const sourceUrl = z.string().max(2000).url().refine(value => {
  const url = new URL(value)
  return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password && !/[\u0000-\u001f\u007f]/.test(value)
})
export const dshResultActionSchema = z.object({
  id: identity, runtimeId: identity, sdkSessionId: identity,
  memberBindingId: identity.nullable(), rootSdkSessionId: identity.nullable(),
  callId: identity, requestId: identity, runId: identity.nullable(), tool: z.enum(["web.browse", "web.extract", "browser.snapshot", "browser.scrape", "browser.crawl", "web.fetch"]),
  receiptId: identity.nullable(), completedAt: z.number().int().nonnegative().safe(),
}).strict()
export const dshResultSourceSchema = z.object({
  actionId: identity, url: sourceUrl, title: z.string().max(240), excerpt: z.string().max(2400),
  kind: z.enum(["page", "search"]), partial: z.boolean(), excerptTruncated: z.boolean(),
}).strict()
/** Provenance is descriptive data; it never grants execution or source-fetch authority. */
export const dshResultOriginSchema = z.object({
  version: z.literal(1), sessionId: identity, sdkSessionId: identity, projectId: identity.nullable(),
  messageId: identity, sequence: z.number().int().positive().safe(), occurredAt: z.number().int().nonnegative().safe(),
  messageTruncated: z.boolean(), evidenceRelationship: z.literal("user_selected_session_receipts"),
  actions: z.array(dshResultActionSchema).max(6), sourcesLimited: z.boolean(),
  source: dshResultSourceSchema.optional(),
}).strict()
export type DshResultOrigin = z.infer<typeof dshResultOriginSchema>
