type ShortcutSource = "native" | "browser"
type ShortcutAction = "start" | "stop" | null

/** One event owner and a monotonic clock for tap-to-toggle / hold-to-talk. */
export class VoiceShortcut {
  private pressedAt: number | null = null
  private pressed = false
  constructor(private readonly owner: ShortcutSource, private readonly now = () => performance.now()) {}

  press(source: ShortcutSource, listening: boolean): ShortcutAction {
    if (source !== this.owner || this.pressed) return null
    this.pressed = true
    if (listening) { this.pressedAt = null; return "stop" }
    this.pressedAt = this.now()
    return "start"
  }

  release(source: ShortcutSource): ShortcutAction {
    if (source !== this.owner || !this.pressed) return null
    this.pressed = false
    const started = this.pressedAt
    this.pressedAt = null
    return started !== null && this.now() - started > 300 ? "stop" : null
  }
}
