import { brandBoardSchema, type BrandBoardSnapshot } from "./brand-board"

export const BRAND_HISTORY_LIMIT = 50
const GROUP_WINDOW_MS = 800
export type BrandHistoryDirection = "undo" | "redo"
type Publish<Snapshot extends BrandBoardSnapshot> = (snapshot: Snapshot) => boolean | void

const copy = <Snapshot extends BrandBoardSnapshot>(snapshot: Snapshot): Snapshot => {
  const cloned = structuredClone(snapshot)
  cloned.board = brandBoardSchema.parse(snapshot.board)
  return cloned
}
const owner = (snapshot: BrandBoardSnapshot) => JSON.stringify([snapshot.board.projectId, snapshot.board.assetNamespace])
const key = (snapshot: BrandBoardSnapshot) => JSON.stringify({ ...snapshot, board: { ...snapshot.board, assetImports: 0 } })

export function brandHistoryShortcut(event: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; isComposing: boolean }, editable: boolean): BrandHistoryDirection | undefined {
  if (editable || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return
  const pressed = event.key.toLowerCase()
  if (pressed === "z") return event.shiftKey ? "redo" : "undo"
  if (pressed === "y" && event.ctrlKey && !event.metaKey && !event.shiftKey) return "redo"
}

export class BrandBoardHistory<Snapshot extends BrandBoardSnapshot = BrandBoardSnapshot> {
  private past: Snapshot[] = []
  private future: Snapshot[] = []
  private present: Snapshot | undefined
  private imports = 0
  private group: string | undefined
  private changedAt = 0

  synchronize(snapshot: Snapshot) {
    const sameOwner = this.present && owner(this.present) === owner(snapshot)
    this.imports = sameOwner ? Math.max(this.imports, snapshot.board.assetImports) : snapshot.board.assetImports
    if (!this.present || key(this.present) !== key(snapshot)) {
      this.past = []; this.future = []; this.group = undefined
    }
    this.present = copy(snapshot)
  }

  state(snapshot: Snapshot) {
    const current = Boolean(this.present && key(this.present) === key(snapshot))
    return { canUndo: current && this.past.length > 0, canRedo: current && this.future.length > 0 }
  }

  commit(before: Snapshot, after: Snapshot, publish: Publish<Snapshot>, group?: string): boolean {
    if (owner(before) !== owner(after)) throw new Error("A board edit cannot move artwork to another project or namespace.")
    this.synchronize(before)
    const next = copy(after)
    next.board.assetImports = Math.max(this.imports, next.board.assetImports)
    const changed = key(before) !== key(next)
    if (publish(copy(next)) === false) return false
    if (changed) {
      const now = Date.now()
      if (!group || group !== this.group || now - this.changedAt >= GROUP_WINDOW_MS) this.past = [...this.past, copy(before)].slice(-BRAND_HISTORY_LIMIT)
      this.future = []; this.group = group; this.changedAt = now
    }
    this.imports = next.board.assetImports; this.present = next
    return true
  }

  move(direction: BrandHistoryDirection, snapshot: Snapshot, publish: Publish<Snapshot>): boolean {
    this.synchronize(snapshot)
    const source = direction === "undo" ? this.past : this.future
    const candidate = source.at(-1)
    if (!candidate) return false
    const next = copy(candidate)
    next.board.assetImports = Math.max(this.imports, snapshot.board.assetImports)
    if (publish(copy(next)) === false) return false
    source.pop()
    if (direction === "undo") this.future.push(copy(snapshot))
    else this.past.push(copy(snapshot))
    this.present = next; this.imports = next.board.assetImports; this.group = undefined
    return true
  }
}
