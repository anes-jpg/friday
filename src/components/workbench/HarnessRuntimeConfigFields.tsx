import { useId } from "react"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { HARNESS_RUNTIME_DEFAULTS, HARNESS_RUNTIME_FIELDS, HARNESS_RUNTIME_RULES, parseHarnessRuntimeDraft, savedHarnessRuntimeConfig, validateHarnessRuntimeConfig, type HarnessRuntimeConfig, type HarnessRuntimeDraft, type HarnessRuntimeField } from "@/lib/harness-runtime-config"
import "@/styles/harness-runtime-config.css"

const descriptions: Record<HarnessRuntimeField, string> = {
  contextWindowTokens: "Total model capacity, including its reply. Use the capacity supported by your chosen model.",
  maxOutputTokens: "Maximum tokens for each reply. This space is reserved before loading conversation history.",
  compactionThresholdPercent: "When to summarize older conversation. FRIDAY may compact sooner to leave room for tools and context.",
  retainRecentPercent: "Share of the conversation budget kept as recent messages after compaction.",
}

const number = (value: number) => value.toLocaleString("en-US")

export function HarnessRuntimeConfigFields({ draft, onChange, disabled = false }: {
  draft: HarnessRuntimeDraft
  onChange: (draft: HarnessRuntimeDraft) => void
  disabled?: boolean
}) {
  const id = useId()
  const validation = parseHarnessRuntimeDraft(draft)
  return <div className="harness-runtime-fields">
    <div className="harness-runtime-grid">
      {HARNESS_RUNTIME_FIELDS.map(key => {
        const rule = HARNESS_RUNTIME_RULES[key]
        const error = validation.ok ? undefined : validation.fieldErrors[key]
        const inputId = `${id}-${key}`
        const percent = key === "compactionThresholdPercent" || key === "retainRecentPercent"
        return <Field key={key} className="harness-runtime-field" data-invalid={Boolean(error)}>
          <FieldLabel htmlFor={inputId}>{rule.label}{percent ? " (%)" : " (tokens)"}</FieldLabel>
          <Input id={inputId} type="text" inputMode="numeric" autoComplete="off" spellCheck={false} value={draft[key]} disabled={disabled}
            aria-invalid={Boolean(error)} aria-describedby={`${inputId}-description${error ? ` ${inputId}-error` : ""}`}
            onChange={event => onChange({ ...draft, [key]: event.target.value })} />
          <FieldDescription id={`${inputId}-description`}>
            {descriptions[key]} <span className="harness-runtime-range">{number(rule.min)}–{number(rule.max)}{percent ? "%" : " tokens"}{rule.step > 1 ? ` · steps of ${number(rule.step)}` : ""}.</span>
          </FieldDescription>
          {error && <FieldError id={`${inputId}-error`}>{error}</FieldError>}
        </Field>
      })}
    </div>
    {validation.ok ? <dl className="harness-runtime-budgets" aria-label="Calculated working limits">
      <div><dt>Compaction begins by</dt><dd>{number(validation.budgets.thresholdTokens)} tokens</dd></div>
      <div><dt>Recent history kept</dt><dd>{number(validation.budgets.retainTokens)} tokens</dd></div>
      <div><dt>Summary reply limit</dt><dd>{number(validation.budgets.summaryOutputTokens)} tokens</dd></div>
    </dl> : <p className="harness-runtime-issue" role="status">{validation.issue}</p>}
  </div>
}

export function HarnessRuntimeConfigSummary({ config }: { config: unknown }) {
  let saved: HarnessRuntimeConfig | null
  try { saved = savedHarnessRuntimeConfig(config) }
  catch { return <p className="harness-runtime-issue" role="alert">This conversation has unreadable working limits. Reload it before starting or sending work; FRIDAY will not replace them with defaults.</p> }
  const effective = saved || HARNESS_RUNTIME_DEFAULTS
  const result = validateHarnessRuntimeConfig(effective)
  if (!result.ok) return null
  return <details className="harness-runtime-summary">
    <summary>Working limits <span>{saved ? "Custom" : "Standard"} · {number(effective.contextWindowTokens)} context · {number(effective.maxOutputTokens)} reply</span></summary>
    <dl className="harness-runtime-budgets">
      <div><dt>Compaction threshold</dt><dd>{effective.compactionThresholdPercent}% · by {number(result.budgets.thresholdTokens)} tokens</dd></div>
      <div><dt>Recent history retained</dt><dd>{effective.retainRecentPercent}% · {number(result.budgets.retainTokens)} tokens</dd></div>
      <div><dt>Summary reply limit</dt><dd>{number(result.budgets.summaryOutputTokens)} tokens</dd></div>
    </dl>
    <p>Saved with this conversation. To use different limits, create a new conversation.</p>
  </details>
}
