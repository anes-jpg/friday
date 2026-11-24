// Feature runners register here without introducing imports into the chat store.
const backgroundStops = new Map<string, () => Promise<void>>()
export function registerBackgroundStop(name: string, stop: () => Promise<void>) {
  backgroundStops.set(name, stop)
  return () => { if (backgroundStops.get(name) === stop) backgroundStops.delete(name) }
}
export async function stopBackgroundExecutions(): Promise<string[]> {
  const results = await Promise.allSettled([...backgroundStops].map(async ([name, stop]) => {
    try { await stop() } catch (error) { throw new Error(`${name}: ${String(error)}`) }
  }))
  return results.flatMap(result => result.status === "rejected" ? [String(result.reason)] : [])
}
