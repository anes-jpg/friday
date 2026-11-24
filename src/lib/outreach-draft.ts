/** Subject remains embedded in the existing durable outreach text. */
export function parseOutreachDraft(text: string): { subject: string; body: string } {
  const match = /^Subject:[ \t]*([^\r\n]*)\r?\n(?:\r?\n)?/i.exec(text)
  return match ? { subject: match[1], body: text.slice(match[0].length) } : { subject: "", body: text }
}
export function formatOutreachDraft(subject: string, body: string): string {
  return subject ? `Subject: ${subject.replace(/[\r\n]/g, " ")}\n\n${body}` : body
}
