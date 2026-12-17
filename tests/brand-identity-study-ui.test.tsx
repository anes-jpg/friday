import { describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { BrandIdentityStudyImport } from "../src/components/project/BrandIdentityStudyImport"
import { BrandIdentityGenerator } from "../src/components/project/BrandIdentityGenerator"
import { brandIdentityStudySchema, newBrandBoard, type BrandBoard } from "../src/lib/brand-board"
import type { IdentityStudyImportPreview, IdentityStudyManifest } from "../src/lib/brand-identity-study"
import { defaultIdentityRecipe } from "../src/lib/brand-identity-kit"

const manifest: IdentityStudyManifest = {
  format: "friday-identity-study", version: 1, name: "Atelier Atlas", rationale: "A carved A with an open counter and a measured wordmark.",
  provenance: { kind: "authored", source: "Local design study <review>" },
  variants: { primary: { background: "#112233", symbol: "symbol.svg", wordmark: "wordmark.svg", horizontalLockup: "lockup.svg" } },
}
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 10L5 0L10 10Z"/></svg>'
const dataUrl = `data:image/svg+xml;base64,${btoa(svg)}`
const preview: IdentityStudyImportPreview[] = (["symbol", "wordmark", "horizontalLockup"] as const).map(role => ({ variant: "primary", role, background: "#112233", dataUrl, file: new File([svg], manifest.variants.primary[role], { type: "image/svg+xml" }) }))
function studyBoard(): BrandBoard {
  const asset = (name: string) => ({ id: crypto.randomUUID(), name, mime: "image/svg+xml", bytes: svg.length, sha256: "a".repeat(64) })
  return { ...newBrandBoard("study-ui-test"), identityStudy: brandIdentityStudySchema.parse({ version: 1, id: crypto.randomUUID(), name: manifest.name, rationale: manifest.rationale, provenance: manifest.provenance, variants: { primary: { background: "#112233", symbol: asset("symbol.svg"), wordmark: asset("wordmark.svg"), horizontalLockup: asset("lockup.svg") } } }) }
}
function renderImport(options: { review?: boolean; disabled?: boolean; phase?: "reviewing" | "adopting"; name?: string; active?: boolean; error?: string } = {}) {
  const onReview = vi.fn(), onAdopt = vi.fn(), onCancel = vi.fn(), onRemove = vi.fn()
  const html = renderToStaticMarkup(<BrandIdentityStudyImport name={options.name ?? manifest.name} ownerKey="draft-one" study={options.active ? studyBoard().identityStudy : undefined} review={options.review ? { manifest, preview } : undefined} disabled={Boolean(options.disabled)} phase={options.phase} error={options.error} onReview={onReview} onAdopt={onAdopt} onCancel={onCancel} onRemove={onRemove} />)
  return { html, onReview, onAdopt, onCancel, onRemove }
}
function buttonAttributes(html: string, label: string): string {
  const button = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].find(match => match[2].includes(label))
  expect(button, `Missing button: ${label}`).toBeDefined()
  return button?.[1] || ""
}

describe("identity study review surface", () => {
  it("shows the file requirements before offering adoption", () => {
    const { html, onReview, onAdopt } = renderImport()
    expect(html).toContain("one JSON manifest and three outlined SVG masters")
    expect(html).toContain('multiple=""')
    expect(html).toContain('accept=".json,.svg"')
    expect(html).not.toContain("Adopt study for this draft")
    expect(onReview).not.toHaveBeenCalled()
    expect(onAdopt).not.toHaveBeenCalled()
  })

  it("requires explicit adoption after displaying every role on its approved ground", () => {
    const { html, onAdopt } = renderImport({ review: true })
    expect(html).toContain("Review before adoption")
    for (const role of ["symbol", "wordmark", "horizontal lockup"]) expect(html).toContain(`Primary ${role} on approved #112233 ground`)
    const wrappers = [...html.matchAll(/src="data:image\/svg\+xml;charset=utf-8,([^"]+)"/g)]
    expect(wrappers).toHaveLength(3)
    for (const wrapper of wrappers) expect(decodeURIComponent(wrapper[1])).toContain('fill="#112233"')
    expect(html).toContain("Adopt study for this draft")
    expect(html).toContain("Keep current identity")
    expect(html).toContain("keeps your original board logo")
    expect(html).toContain("This changes the draft")
    expect(html).toContain("Local design study &lt;review&gt;")
    expect(onAdopt).not.toHaveBeenCalled()
  })

  it.each(["reviewing", "adopting"] as const)("keeps %s cancellable while blocking file selection and adoption", phase => {
    const { html } = renderImport({ review: true, disabled: true, phase })
    expect(html).toContain('aria-busy="true"')
    expect(buttonAttributes(html, "Adopt study for this draft")).toContain('disabled=""')
    expect(html).toMatch(/<input[^>]*type="file"[^>]*disabled=""/)
    expect(buttonAttributes(html, `Cancel ${phase === "reviewing" ? "review" : "adoption"}`)).not.toContain('disabled=""')
  })

  it("disables an unnamed import and explains how to recover", () => {
    const { html } = renderImport({ name: "  " })
    expect(html).toContain("Enter an identity name before reviewing a study.")
    expect(html).toMatch(/<input[^>]*type="file"[^>]*disabled=""/)
  })

  it("shows removal as a draft change with an undo path", () => {
    const { html, onRemove } = renderImport({ active: true, error: "Reimport the missing master." })
    expect(html).toContain("Active in this identity kit")
    expect(html).toContain("Remove study from draft")
    expect(html).toContain("Undo in the board toolbar restores the study")
    expect(html).toContain('role="alert">Reimport the missing master.')
    expect(onRemove).not.toHaveBeenCalled()
  })
})

describe("identity study output readiness", () => {
  function renderGenerator(board: BrandBoard, name = manifest.name) {
    return renderToStaticMarkup(<BrandIdentityGenerator recipe={defaultIdentityRecipe(name)} board={board} onRecipeChange={() => undefined} onApply={() => undefined} onBusyChange={() => undefined} />)
  }
  it("does not display fallback artwork or allow export while saved masters are unopened", () => {
    const html = renderGenerator(studyBoard())
    expect(html).toContain("Loading the saved identity study masters…")
    expect(html).toContain("Waiting for identity assets and fonts")
    expect(buttonAttributes(html, "Export editable kit")).toContain('disabled=""')
    expect(html).not.toContain('alt="" loading="lazy"')
    expect(html).not.toContain("Explore mark variations")
  })
  it("blocks export on name mismatch while keeping the name editable for recovery", () => {
    const html = renderGenerator(studyBoard(), "Different identity")
    expect(html).toContain("This study belongs to a different identity name.")
    const input = html.match(/Identity name(<input[^>]*>)/)?.[1]
    expect(input).toContain('aria-invalid="true"')
    expect(input).not.toContain("disabled")
    expect(buttonAttributes(html, "Export editable kit")).toContain('disabled=""')
    expect(html).not.toContain('alt="" loading="lazy"')
  })
})
