import { captureSelectedBusiness, closeBusinessSearch, listenForBusinessExtraction, openSelectedBusiness, pullSelectedBusiness, type BusinessSearchCapture, type BusinessSelection } from "./business-search"

export type BusinessResearchState = { busy: boolean; windowReady: boolean; pulling: boolean; error: string | null }
export const idleBusinessResearch: BusinessResearchState = { busy: false, windowReady: false, pulling: false, error: null }
export type BusinessResearchPorts = {
  open: typeof openSelectedBusiness; capture: typeof captureSelectedBusiness
  pull: typeof pullSelectedBusiness; close: typeof closeBusinessSearch; listen: typeof listenForBusinessExtraction
}
const desktopPorts: BusinessResearchPorts = { open: openSelectedBusiness, capture: captureSelectedBusiness, pull: pullSelectedBusiness, close: closeBusinessSearch, listen: listenForBusinessExtraction }

/** Owns one Google window and its native controls, including recovery after polling stops. */
export function createBusinessResearchSession({ ports = desktopPorts, onState, onCapture }: {
  ports?: BusinessResearchPorts; onState: (state: BusinessResearchState) => void; onCapture: (capture: BusinessSearchCapture) => void
}) {
  let state = { ...idleBusinessResearch }
  let request: { label: string; manual: boolean; unlisten?: () => void } | null = null
  const update = (patch: Partial<BusinessResearchState>) => { state = { ...state, ...patch }; onState(state) }
  const release = () => { request?.unlisten?.(); request = null }
  const message = (failure: unknown) => failure instanceof Error ? failure.message : String(failure)
  const accept = (current: NonNullable<typeof request>, result: BusinessSearchCapture) => {
    if (request !== current) return
    release(); update(idleBusinessResearch); onCapture(result)
  }
  const cancel = () => {
    const current = request
    release(); update(idleBusinessResearch)
    if (current) void ports.close(current.label).catch(failure => {
      if (!request) update({ error: message(failure) })
    })
  }
  const pull = async () => {
    const current = request
    if (!current || !state.windowReady || state.pulling) return
    current.manual = true
    update({ pulling: true, error: null })
    try { accept(current, await ports.pull(current.label)) }
    catch (failure) { if (request === current) update({ error: message(failure) }) }
    finally { if (request === current) update({ pulling: false }) }
  }
  const start = async (selection: BusinessSelection) => {
    if (state.busy || state.pulling) return
    const previous = request
    release()
    const current = { label: `business-search-${crypto.randomUUID()}`, manual: false, unlisten: undefined as (() => void) | undefined }
    request = current; update({ busy: true, windowReady: false, pulling: false, error: null })
    try {
      if (previous) await ports.close(previous.label)
      if (request !== current) return
      // Subscribe before opening: the Google window's control can be clicked immediately.
      const unlisten = await ports.listen(current.label, action => {
        if (request !== current) return
        if (action === "extract") void pull()
        else cancel()
      })
      if (request !== current) { unlisten(); return }
      current.unlisten = unlisten
      await ports.open(current.label, selection)
      if (request !== current) { await ports.close(current.label); return }
      update({ windowReady: true })
      const capture = await ports.capture(current.label, selection)
      if (!current.manual) accept(current, capture)
    } catch (failure) {
      if (request === current && !current.manual) {
        if (!state.windowReady) release()
        update({ error: message(failure) })
      }
    } finally { if (request === current || !request) update({ busy: false }) }
  }
  return { start, pull, cancel }
}
