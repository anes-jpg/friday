import { useId, type ReactNode } from "react"
import { Mail } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { parseOutreachDraft, formatOutreachDraft } from "@/lib/outreach-draft"
import "@/styles/chat-reference-patterns.css"

/** Adapted from affectUI's EmailDraft (21st.dev component44435), with local draft actions.
 * https://21st.dev/@affectui/components/email-draft
 * No default contacts, simulated sending, fabricated attachments or automatic tone rewrites.
 */
export function OutreachDraftCard({ name, recipient, text, disabled, onChange, actions }: {
  name: string; recipient: string; text: string; disabled: boolean
  onChange: (patch: { email?: string; outreach?: string }) => void; actions: ReactNode
}) {
  const id = useId()
  const { subject, body } = parseOutreachDraft(text)
  return <section className="outreach-draft-tray" aria-label="Outreach email draft">
    <header><div><Mail size={16} aria-hidden="true" /><strong>{name || "Client outreach"}</strong></div><span>Local draft</span></header>
    <div className="outreach-draft-sheet"><FieldGroup>
      <Field><FieldLabel htmlFor={`${id}-recipient`}>To</FieldLabel><Input id={`${id}-recipient`} type="email" autoComplete="email" maxLength={320} value={recipient} disabled={disabled} onChange={event => onChange({ email: event.target.value })} /></Field>
      <Field><FieldLabel htmlFor={`${id}-subject`}>Subject</FieldLabel><Input id={`${id}-subject`} maxLength={320} value={subject} disabled={disabled} onChange={event => onChange({ outreach: formatOutreachDraft(event.target.value, body) })} /></Field>
      <Field><FieldLabel htmlFor={`${id}-body`}>Outreach draft</FieldLabel><Textarea id={`${id}-body`} rows={7} maxLength={19000} value={body} disabled={disabled} onChange={event => onChange({ outreach: formatOutreachDraft(subject, event.target.value) })} /></Field>
    </FieldGroup><div className="outreach-draft-actions">{actions}</div></div>
    <footer>Review the recipient and wording. Copy or download to use this draft.</footer>
  </section>
}
