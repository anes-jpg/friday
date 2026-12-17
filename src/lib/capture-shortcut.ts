export type CaptureShortcutStatus = { phase: "idle" } | {
  phase: "checking" | "global" | "local" | "paused"; shortcut: string; attempt: number
} | { phase: "unavailable"; shortcut: string; attempt: number; message: string }
export interface CaptureShortcutAdapter {
  register: (shortcut: string, handler: (event: { state: "Pressed" | "Released" }) => void) => Promise<void>
  unregister: (shortcut: string) => Promise<void>
}
type Lease = { id: number; shortcut: string } & ({ mode: "binding"; pressed: () => void } | { mode: "paused" })
type KeyboardIntent = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "repeat" | "isComposing" | "defaultPrevented">

/** One logical owner; non-abortable native writes and cleanup stay serialized. */
export class CaptureShortcutController {
  private desired: Lease | null = null
  private registered: { lease: Lease; adapter: CaptureShortcutAdapter } | null = null
  private tail = Promise.resolve()
  private sequence = 0
  constructor(private load: (() => Promise<CaptureShortcutAdapter>) | undefined, private publish: (status: CaptureShortcutStatus) => void) {}
  bind(shortcut: string, pressed: () => void): () => void { return this.select({ id: ++this.sequence, shortcut, mode: "binding", pressed }) }
  pause(shortcut: string): () => void { return this.select({ id: ++this.sequence, shortcut, mode: "paused" }) }
  async settled(): Promise<void> { let pending; do { pending = this.tail; await pending } while (pending !== this.tail) }
  private select(lease: Lease): () => void {
    this.desired = lease
    this.publish({ phase: "checking", shortcut: lease.shortcut, attempt: lease.id })
    this.schedule()
    return () => { if (this.desired === lease) { this.desired = null; this.schedule() } }
  }
  private schedule() { this.tail = this.tail.then(() => this.reconcile()) }
  private async reconcile(): Promise<void> {
    const target = this.desired
    let releasing = false
    try {
      if (this.registered && this.registered.lease !== target) {
        releasing = true
        // Release only a successful registration made by this controller.
        await this.registered.adapter.unregister(this.registered.lease.shortcut)
        this.registered = null; releasing = false
      }
      if (this.desired !== target) return
      if (!target) { this.publish({ phase: "idle" }); return }
      const base = { shortcut: target.shortcut, attempt: target.id }
      if (target.mode === "paused") { if (this.load) await this.load(); if (this.desired === target) this.publish({ phase: "paused", ...base }); return }
      if (this.registered?.lease === target) return
      if (!this.load) { this.publish({ phase: "local", ...base }); return }
      const adapter = await this.load()
      if (this.desired !== target) return
      await adapter.register(target.shortcut, event => {
        if (this.desired === target && event.state === "Pressed") target.pressed()
      })
      this.registered = { lease: target, adapter }
      if (this.desired === target) this.publish({ phase: "global", ...base })
    } catch (failure) {
      const current = this.desired
      const owner = releasing ? current || this.registered?.lease : current === target ? current : null
      // Obsolete imports/replies cannot overwrite the replacement owner's status.
      if (owner) this.publish({ phase: "unavailable", shortcut: owner.shortcut, attempt: owner.id, message: (releasing ? "The previous shortcut could not be released. " : "") + (failure instanceof Error ? failure.message : String(failure)) })
    }
  }
}

export function validateCaptureShortcut(shortcut: string) {
  const parts = shortcut.split("+"), terminal = parts.pop() || ""
  if (!parts.length || parts.some(part => !["Ctrl", "Alt", "Shift"].includes(part))) throw new Error("Use a modifier and a letter, Space or F1–F24. You can use Record shortcut instead of typing.")
  if (new Set(parts).size !== parts.length) throw new Error("Use each modifier only once in the shortcut.")
  if (!/^(?:Key[A-Z]|[A-Z]|Space|F(?:[1-9]|1\d|2[0-4]))$/.test(terminal)) throw new Error("Choose a letter, Space or F1–F24 for the shortcut.")
  if (terminal === "F12") throw new Error("F12 is reserved by Windows. Choose another key for quick capture.")
  return { ctrl: parts.includes("Ctrl"), alt: parts.includes("Alt"), shift: parts.includes("Shift"), code: /^[A-Z]$/.test(terminal) ? "Key" + terminal : terminal }
}

export function captureShortcutMatches(shortcut: string, event: KeyboardIntent): boolean {
  if (event.repeat || event.isComposing || event.defaultPrevented || event.metaKey) return false
  try {
    const desired = validateCaptureShortcut(shortcut)
    const code = event.code || (event.key === " " ? "Space" : /^[a-z]$/i.test(event.key) ? "Key" + event.key.toUpperCase() : event.key)
    return event.ctrlKey === desired.ctrl && event.altKey === desired.alt && event.shiftKey === desired.shift && code === desired.code
  } catch { return false } // Keep legacy saved values readable without stealing unrelated keys.
}

export function captureShortcutFromKey(event: KeyboardIntent): string {
  if (event.metaKey || event.repeat || event.isComposing) throw new Error("Use Ctrl, Alt or Shift with a letter, Space or F1–F24.")
  const terminal = /^Key[A-Z]$/.test(event.code) ? event.code.slice(3) : event.code
  const shortcut = [...(event.ctrlKey ? ["Ctrl"] : []), ...(event.altKey ? ["Alt"] : []), ...(event.shiftKey ? ["Shift"] : []), terminal].join("+")
  validateCaptureShortcut(shortcut)
  return shortcut
}
