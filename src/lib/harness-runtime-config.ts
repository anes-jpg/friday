/** Immutable working limits captured when a Harness conversation is created. */
export interface HarnessRuntimeConfig {
  schemaVersion: 1
  contextWindowTokens: number
  maxOutputTokens: number
  compactionThresholdPercent: number
  retainRecentPercent: number
}

export const HARNESS_RUNTIME_DEFAULTS: Readonly<HarnessRuntimeConfig> = Object.freeze({
  schemaVersion: 1,
  contextWindowTokens: 32_768,
  maxOutputTokens: 4_096,
  compactionThresholdPercent: 80,
  retainRecentPercent: 16,
})

export const HARNESS_RUNTIME_FIELDS = ["contextWindowTokens", "maxOutputTokens", "compactionThresholdPercent", "retainRecentPercent"] as const
export type HarnessRuntimeField = typeof HARNESS_RUNTIME_FIELDS[number]
export type HarnessRuntimeDraft = Record<HarnessRuntimeField, string>
export type HarnessRuntimeFieldErrors = Partial<Record<HarnessRuntimeField, string>>
export interface HarnessRuntimeBudgets {
  messageTokens: number
  thresholdTokens: number
  retainTokens: number
  summaryOutputTokens: number
}
export type HarnessRuntimeValidation =
  | { ok: true; config: HarnessRuntimeConfig; budgets: HarnessRuntimeBudgets }
  | { ok: false; fieldErrors: HarnessRuntimeFieldErrors; issue: string }

const rules: Readonly<Record<HarnessRuntimeField, Readonly<{ min: number; max: number; step: number; label: string }>>> = Object.freeze({
  contextWindowTokens: Object.freeze({ min: 16_384, max: 1_048_576, step: 1_024, label: "Context window" }),
  maxOutputTokens: Object.freeze({ min: 256, max: 32_768, step: 256, label: "Reply limit" }),
  compactionThresholdPercent: Object.freeze({ min: 50, max: 90, step: 1, label: "Compaction threshold" }),
  retainRecentPercent: Object.freeze({ min: 5, max: 40, step: 1, label: "Recent-history retention" }),
})
export const HARNESS_RUNTIME_RULES = rules

function invalid(issue: string, fieldErrors: HarnessRuntimeFieldErrors = {}): HarnessRuntimeValidation {
  return { ok: false, fieldErrors, issue }
}

export function validateHarnessRuntimeConfig(value: unknown): HarnessRuntimeValidation {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return invalid("Working limits must be a complete configuration.")
  const record = value as Record<string, unknown>
  const keys = ["schemaVersion", ...HARNESS_RUNTIME_FIELDS]
  if (Object.keys(record).length !== keys.length || !keys.every(key => Object.prototype.hasOwnProperty.call(record, key))) return invalid("Working limits contain missing or unsupported fields.")
  if (record.schemaVersion !== 1) return invalid("This working-limits revision is unsupported.")
  const fieldErrors: HarnessRuntimeFieldErrors = {}
  for (const key of HARNESS_RUNTIME_FIELDS) {
    const field = record[key], rule = rules[key]
    if (typeof field !== "number" || !Number.isSafeInteger(field)) fieldErrors[key] = `${rule.label} must be a whole number.`
    else if (field < rule.min || field > rule.max || field % rule.step !== 0) fieldErrors[key] = `${rule.label} must be ${rule.min.toLocaleString("en-US")}–${rule.max.toLocaleString("en-US")}${rule.step > 1 ? ` in steps of ${rule.step.toLocaleString("en-US")}` : ""}.`
  }
  if (Object.keys(fieldErrors).length) return invalid("Check the highlighted working limits.", fieldErrors)
  const config = record as unknown as HarnessRuntimeConfig
  const messageTokens = config.contextWindowTokens - config.maxOutputTokens
  const pressureBudget = messageTokens - 8_192
  if (pressureBudget < 4_096) return invalid("These limits leave less than 4,096 tokens before compaction. Increase the context window or reduce the reply limit.", { maxOutputTokens: "Leave at least 12,288 tokens between the context window and reply limit." })
  // Match the pinned service's ratio-first binary floating arithmetic exactly.
  const thresholdTokens = Math.floor(Math.min(config.contextWindowTokens * (config.compactionThresholdPercent / 100), pressureBudget))
  const retainTokens = Math.floor(messageTokens * (config.retainRecentPercent / 100))
  if (config.retainRecentPercent >= config.compactionThresholdPercent || retainTokens >= thresholdTokens) return invalid("Recent history must fit below the actual compaction trigger. Reduce retention, increase context or reduce the reply limit.", { retainRecentPercent: "Retained recent history must fit below the compaction trigger." })
  if (messageTokens - 4_096 < 4_096) return invalid("These limits leave insufficient room for the native context envelope.")
  return { ok: true, config: { ...config }, budgets: { messageTokens, thresholdTokens, retainTokens, summaryOutputTokens: Math.min(config.maxOutputTokens, 4_096) } }
}

export function parseHarnessRuntimeConfig(value: unknown): HarnessRuntimeConfig {
  const result = validateHarnessRuntimeConfig(value)
  if (!result.ok) throw new Error([result.issue, ...Object.values(result.fieldErrors)].join(" "))
  return result.config
}

/** Complete explicit defaults and absence have the same new-session identity. */
export function canonicalHarnessRuntimeConfig(value: unknown): HarnessRuntimeConfig | null {
  if (value === undefined || value === null) return null
  const config = parseHarnessRuntimeConfig(value)
  return HARNESS_RUNTIME_FIELDS.every(key => config[key] === HARNESS_RUNTIME_DEFAULTS[key]) ? null : config
}

/** Persisted native policies must already be canonical, never repaired in place. */
export function savedHarnessRuntimeConfig(value: unknown): HarnessRuntimeConfig | null {
  const config = canonicalHarnessRuntimeConfig(value)
  if (value !== undefined && value !== null && config === null) throw new Error("Saved working limits are not canonical. Reload this conversation before continuing.")
  return config
}

export function sameHarnessRuntimeConfig(a: unknown, b: unknown): boolean {
  try {
    const left = canonicalHarnessRuntimeConfig(a), right = canonicalHarnessRuntimeConfig(b)
    return left === null || right === null ? left === right : HARNESS_RUNTIME_FIELDS.every(key => left[key] === right[key])
  } catch { return false }
}

export function harnessRuntimeDraft(value: HarnessRuntimeConfig | null | undefined): HarnessRuntimeDraft {
  const config = value == null ? HARNESS_RUNTIME_DEFAULTS : parseHarnessRuntimeConfig(value)
  return {
    contextWindowTokens: String(config.contextWindowTokens),
    maxOutputTokens: String(config.maxOutputTokens),
    compactionThresholdPercent: String(config.compactionThresholdPercent),
    retainRecentPercent: String(config.retainRecentPercent),
  }
}

/** Keep partial typing local; empty strings, fractions and exponents are not zero. */
export function parseHarnessRuntimeDraft(draft: HarnessRuntimeDraft): HarnessRuntimeValidation {
  const fieldErrors: HarnessRuntimeFieldErrors = {}
  for (const key of HARNESS_RUNTIME_FIELDS) if (!/^\d+$/.test(draft[key])) fieldErrors[key] = `Enter a whole number for ${rules[key].label.toLocaleLowerCase()}.`
  if (Object.keys(fieldErrors).length) return invalid("Complete the highlighted working limits.", fieldErrors)
  return validateHarnessRuntimeConfig({ schemaVersion: 1, ...Object.fromEntries(HARNESS_RUNTIME_FIELDS.map(key => [key, Number(draft[key])])) })
}
