import type { OpenUIPrimitive } from "./types"

const states = new Map<string, Record<string, OpenUIPrimitive>>()
export function readUIState(source: string, defaults: Map<string, OpenUIPrimitive>): Record<string, OpenUIPrimitive> {
  const saved = states.get(source)
  const result: Record<string, OpenUIPrimitive> = {}
  for (const [key, value] of defaults) result[key] = saved && typeof saved[key] === typeof value ? saved[key] : value
  return result
}
export function saveUIState(source: string, state: Record<string, OpenUIPrimitive>) {
  states.delete(source)
  states.set(source, state)
  if (states.size > 24) { const oldest = states.keys().next().value; if (oldest !== undefined) states.delete(oldest) }
}
