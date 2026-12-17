import { renderIdentityMockupPng, type IdentityMockup } from "./brand-identity-kit"
import { identityReferenceTemplateLayout, type IdentityReferenceTemplate } from "./brand-reference-templates"
import type { MockupQuad } from "./brand-mockup-perspective"

export interface ReferenceMockupBinding {
  templateId: IdentityReferenceTemplate["id"]
  layoutVersion: number
  slotId: string
  mockupId: IdentityMockup["id"]
  placement: { x: number; y: number; width: number; height: number }
  mockup: IdentityMockup
}

export interface PreparedReferenceApplication {
  mockupId: IdentityMockup["id"]
  dataUrl: string
  mime: "image/png"
  name: string
  width: number
  height: number
}

export interface PreparedReferenceMockups {
  fingerprint: string
  applications: Record<string, PreparedReferenceApplication>
}

/** Only explicitly assigned photographs belong to a reference layout. */
export function referenceMockupBindings(template: IdentityReferenceTemplate, layoutVersion: number, mockups: readonly IdentityMockup[], suppliedApplicationCount = 0, assignments: Readonly<Record<string, string>> = {}): ReferenceMockupBinding[] {
  if (suppliedApplicationCount > 0) return []
  const layout = identityReferenceTemplateLayout(template, layoutVersion)
  if (!layout) return []
  return layout.slots.flatMap(slot => {
    if (slot.kind !== "application" || !slot.mockupId) return []
    const assigned = assignments[slot.id]
    const mockup = assigned ? mockups.find(item => item.id === assigned || item.localSceneId === assigned)
      : mockups.find(item => item.localSceneId && item.category === slot.mockupId) || mockups.find(item => item.id === slot.mockupId)
    if (!mockup) return []
    return [{ templateId: template.id, layoutVersion, slotId: slot.id, mockupId: mockup.id, placement: { x: slot.x, y: slot.y, width: slot.width, height: slot.height }, mockup }]
  })
}

function mockupFingerprint(item: IdentityMockup): string {
  return JSON.stringify([
    item.id, item.localSceneId, item.category, item.filename, item.imagePath, item.width, item.height,
    item.sourceArchiveSha256, item.sourceArtworkSha256, item.sourceLayer,
    item.faces.map(face => [face.id, face.width, face.height, face.quad, face.mesh, face.svg]),
  ])
}

/** Exact content identity; stale artwork can never reuse a matching slot name. */
export function referenceMockupFingerprint(bindings: readonly ReferenceMockupBinding[]): string {
  return JSON.stringify(bindings.map(binding => [binding.templateId, binding.layoutVersion, binding.slotId, binding.mockupId, binding.placement, mockupFingerprint(binding.mockup)]))
}

function check(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException("Reference mockup preparation cancelled", "AbortError")
}

function abortable<T>(read: () => Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (settle: () => void) => {
      if (settled) return
      settled = true
      signal.removeEventListener("abort", abort)
      settle()
    }
    const abort = () => finish(() => reject(new DOMException("Reference mockup preparation cancelled", "AbortError")))
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) { abort(); return }
    try {
      void read().then(value => signal.aborted ? abort() : finish(() => resolve(value)), failure => finish(() => reject(failure)))
    } catch (failure) { finish(() => reject(failure)) }
  })
}

function snapshotMockup(item: IdentityMockup): IdentityMockup {
  return { ...item, faces: item.faces.map(face => {
    const [upperLeft, upperRight, lowerRight, lowerLeft] = face.quad
    const quad: MockupQuad = [[...upperLeft], [...upperRight], [...lowerRight], [...lowerLeft]]
    return { ...face, quad, ...(face.mesh ? { mesh: { ...face.mesh, points: face.mesh.points.map(([x, y]) => [x, y]) } } : {}), elements: face.elements.map(element => ({ ...element })) }
  }) }
}

async function pngDataUrl(blob: Blob, signal: AbortSignal): Promise<string> {
  check(signal)
  if (blob.type !== "image/png" || !blob.size) throw new Error("The reference mockup renderer did not produce a PNG image.")
  const bytes = new Uint8Array(await abortable(() => blob.arrayBuffer(), signal))
  check(signal)
  let binary = ""
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    check(signal)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  }
  const dataUrl = `data:image/png;base64,${btoa(binary)}`
  check(signal)
  return dataUrl
}

/** Compose local scene photographs once per unique artwork, without publishing partial or cancelled results. */
export async function prepareReferenceMockups(bindings: readonly ReferenceMockupBinding[], signal: AbortSignal): Promise<PreparedReferenceMockups> {
  check(signal)
  // Capture the whole batch before yielding; later brand edits belong to a new preparation.
  const snapshots = bindings.map(binding => ({ ...binding, placement: { ...binding.placement }, mockup: snapshotMockup(binding.mockup) }))
  const fingerprint = referenceMockupFingerprint(snapshots)
  const rendered = new Map<string, PreparedReferenceApplication>()
  const applications = new Map<string, PreparedReferenceApplication>()
  for (const binding of snapshots) {
    check(signal)
    const key = mockupFingerprint(binding.mockup)
    let application = rendered.get(key)
    if (!application) {
      const png = await abortable(() => renderIdentityMockupPng(binding.mockup, signal), signal)
      const dataUrl = await pngDataUrl(png, signal)
      application = { mockupId: binding.mockup.id, dataUrl, mime: "image/png", name: binding.mockup.filename, width: binding.mockup.width, height: binding.mockup.height }
      rendered.set(key, application)
    }
    applications.set(binding.slotId, { ...application })
  }
  check(signal)
  return { fingerprint, applications: Object.fromEntries(applications) }
}
