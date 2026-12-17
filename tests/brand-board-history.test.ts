import { afterEach, describe, expect, it, vi } from "vitest"
import { BrandBoardHistory, BRAND_HISTORY_LIMIT, brandHistoryShortcut } from "../src/lib/brand-board-history"
import { newBrandBoard, placeBrandApplication, type BrandBoardSnapshot, type BrandBoardAsset, type BrandBoard } from "../src/lib/brand-board"
import { FONT_LIBRARY_COMMIT } from "../src/lib/font-library"
import type { BrandKit } from "../src/lib/brand-kit"

const initial = (): BrandBoardSnapshot => ({ name: "Atelier", board: newBrandBoard("brand-history-project") })
const asset = (name: string): BrandBoardAsset => ({ id: crypto.randomUUID(), name, mime: "image/png", bytes: 4, sha256: "a".repeat(64), width: 1, height: 1 })
type BrandKitSnapshot = BrandKit & { board: BrandBoard }
const initialKit = (): BrandKitSnapshot => ({
  ...initial(), version: 1, revision: 1, arabicName: "ورشة", frenchName: "Atelier", contacts: "Owner-supplied contact", facts: "Owner-supplied facts", languages: "Arabic / French",
  palette: "Ink #302B25", typography: "Manrope", tone: "Precise", assets: "Original logo",
  bakeryRecipe: { name: "Atelier", tagline: "Made here", featuredBread: "Country loaf", direction: "daily-mill" },
})

describe("Brand Studio history", () => {
  afterEach(() => vi.useRealTimers())

  it("restores board/name edits in order and branches away from redo", () => {
    const history = new BrandBoardHistory(), start = initial()
    let current = start
    const publish = (next: BrandBoardSnapshot) => { current = next }
    history.synchronize(start)
    expect(history.state(current)).toEqual({ canUndo: false, canRedo: false })
    history.commit(current, { ...current, name: "New wordmark" }, publish)
    history.commit(current, { ...current, board: { ...current.board, layout: "campaign" } }, publish)
    expect(history.move("undo", current, publish)).toBe(true)
    expect(current.name).toBe("New wordmark"); expect(current.board.layout).toBe(start.board.layout)
    expect(history.move("undo", current, publish)).toBe(true)
    expect(current).toEqual(start)
    expect(history.move("redo", current, publish)).toBe(true)
    history.commit(current, { ...current, board: { ...current.board, baseColor: "#123456" } }, publish)
    expect(history.state(current).canRedo).toBe(false)
    expect(history.move("redo", current, publish)).toBe(false)
  })

  it("applies and restores the complete brand kit metadata with its board", () => {
    const history = new BrandBoardHistory<BrandKitSnapshot>(), start = initialKit()
    let current = start
    const publish = (next: BrandKitSnapshot) => { current = next }
    const changed: BrandKitSnapshot = {
      ...start, name: "Atelier Atlas", palette: "Clay #A84F38", typography: "Georgia / Manrope", tone: "Warm and crafted",
      bakeryRecipe: { name: "Atelier Atlas", tagline: "Slowly made", featuredBread: "Sourdough", direction: "after-dark" },
      board: { ...start.board, tagline: "Slowly made", baseColor: "#a84f38", layout: "campaign" },
    }
    expect(history.commit(current, changed, publish)).toBe(true)
    expect(current).toEqual(changed)
    expect(current.bakeryRecipe).not.toBe(changed.bakeryRecipe)
    expect(history.move("undo", current, publish)).toBe(true)
    expect(current).toEqual(start)
    expect(history.move("redo", current, publish)).toBe(true)
    expect(current).toEqual(changed)
  })

  it("does not record or consume a parent-rejected metadata-only edit", () => {
    const history = new BrandBoardHistory<BrandKitSnapshot>(), start = initialKit()
    let current = start
    const publish = (next: BrandKitSnapshot) => { current = next }
    const changed = { ...start, palette: "Clay #A84F38", tone: "Warm" }
    expect(history.commit(current, changed, () => false)).toBe(false)
    expect(current).toEqual(start)
    expect(history.state(current)).toEqual({ canUndo: false, canRedo: false })
    expect(history.commit(current, changed, publish)).toBe(true)
    expect(history.move("undo", current, () => false)).toBe(false)
    expect(current).toEqual(changed)
    expect(history.state(current)).toEqual({ canUndo: true, canRedo: false })
    expect(history.move("undo", current, publish)).toBe(true)
    expect(current).toEqual(start)
    expect(history.move("redo", current, () => false)).toBe(false)
    expect(history.state(current)).toEqual({ canUndo: false, canRedo: true })
    expect(history.move("redo", current, publish)).toBe(true)
    expect(current).toEqual(changed)
  })

  it("resets history when external metadata changes without changing the board or name", () => {
    const history = new BrandBoardHistory<BrandKitSnapshot>(), start = initialKit()
    let current = start
    const publish = (next: BrandKitSnapshot) => { current = next }
    history.commit(current, { ...current, palette: "Clay #A84F38" }, publish)
    expect(history.state(current)).toEqual({ canUndo: true, canRedo: false })
    const external = { ...current, typography: "Owner-selected typeface", bakeryRecipe: { name: "Atelier", tagline: "New owner copy", featuredBread: "Country loaf", direction: "daily-mill" as const } }
    expect(history.state(external)).toEqual({ canUndo: false, canRedo: false })
    history.synchronize(external)
    expect(history.move("undo", external, publish)).toBe(false)
    expect(history.move("redo", external, publish)).toBe(false)
    expect(history.state(external)).toEqual({ canUndo: false, canRedo: false })
  })

  it("keeps imports monotonic while complete kit metadata moves through history", () => {
    const history = new BrandBoardHistory<BrandKitSnapshot>(), start = initialKit(), logo = asset("generated-logo.png")
    start.board.assetImports = 12
    let current = start
    const publish = (next: BrandKitSnapshot) => { current = next }
    const changed = { ...start, tone: "Warm", board: { ...start.board, logo, assetImports: 15 } }
    history.commit(current, changed, publish)
    history.move("undo", current, publish)
    expect(current).toEqual({ ...start, board: { ...start.board, assetImports: 15 } })
    history.move("redo", current, publish)
    expect(current).toEqual(changed)
    history.commit(current, { ...current, typography: "Georgia", board: { ...current.board, assetImports: 0 } }, publish)
    expect(current.typography).toBe("Georgia")
    expect(current.board.assetImports).toBe(15)
    history.move("undo", current, publish)
    expect(current).toEqual(changed)
  })

  it("isolates nested kit metadata from caller and publication mutations", () => {
    const history = new BrandBoardHistory<BrandKitSnapshot>(), start = initialKit()
    const changed = { ...start, bakeryRecipe: { name: "Atelier", tagline: "Captured copy", featuredBread: "Sourdough", direction: "after-dark" as const } }
    const captured = structuredClone(changed)
    history.commit(start, changed, accepted => { if (accepted.bakeryRecipe) accepted.bakeryRecipe.tagline = "Publication mutation" })
    changed.bakeryRecipe.tagline = "Caller mutation"
    let current = captured
    const publish = (next: BrandKitSnapshot) => { current = next }
    expect(history.move("undo", current, publish)).toBe(true)
    expect(current).toEqual(start)
    expect(history.move("redo", current, publish)).toBe(true)
    expect(current).toEqual(captured)
  })

  it("restores exact removed/replaced original metadata and sparse application slots without refunding imports", () => {
    const history = new BrandBoardHistory(), original = asset("original.png"), replacement = asset("replacement.png")
    let current = { ...initial(), board: { ...placeBrandApplication(initial().board, original, 3), logo: original, assetImports: 127 } }
    const before = current
    const publish = (next: BrandBoardSnapshot) => { current = next as typeof current }
    history.commit(current, { ...current, board: { ...placeBrandApplication(current.board, replacement, 3), logo: replacement, assetImports: 128 } }, publish)
    history.move("undo", current, publish)
    expect(current.board.logo).toEqual(original)
    expect(current.board.applicationSlots).toEqual(before.board.applicationSlots)
    expect(current.board.applications).toEqual([original])
    expect(current.board.assetImports).toBe(128)
    history.move("redo", current, publish)
    expect(current.board.logo).toEqual(replacement)
    expect(current.board.applications).toEqual([replacement])
    expect(current.board.assetImports).toBe(128)
    history.commit(current, { ...current, board: { ...current.board, logo: undefined } }, publish)
    history.move("undo", current, publish)
    expect(current.board.logo).toEqual(replacement)
  })

  it("keeps font license metadata, selected font and specimen together", () => {
    const license = { spdx: "OFL-1.1" as const, text: "SIL OPEN FONT LICENSE Version 1.1", sha256: "b".repeat(64), sourceUrl: "https://github.com/google/fonts/tree/" + FONT_LIBRARY_COMMIT + "/ofl/amiri", commit: FONT_LIBRARY_COMMIT }
    const history = new BrandBoardHistory(), start = initial(), font = { ...asset("Primary.ttf"), mime: "font/ttf" as const, license }
    let current = start
    const publish = (next: BrandBoardSnapshot) => { current = next }
    history.commit(current, { ...current, board: { ...current.board, font: "custom", customFont: font, specimen: "هوية عربية", assetImports: 1 } }, publish)
    history.move("undo", current, publish)
    expect(current.board.font).toBe("Manrope"); expect(current.board.customFont).toBeUndefined()
    history.move("redo", current, publish)
    expect(current.board.customFont).toEqual(font); expect(current.board.specimen).toBe("هوية عربية")
  })

  it("does not record or consume refused and throwing publications", () => {
    const history = new BrandBoardHistory(), start = initial(), changed = { ...start, name: "Changed" }
    expect(history.commit(start, changed, () => false)).toBe(false)
    expect(() => history.commit(start, changed, () => { throw new Error("Draft refused") })).toThrow("Draft refused")
    expect(history.state(start).canUndo).toBe(false)
    history.commit(start, changed, () => true)
    expect(history.move("undo", changed, () => false)).toBe(false)
    expect(() => history.move("undo", changed, () => { throw new Error("Not accepted") })).toThrow("Not accepted")
    expect(history.state(changed)).toEqual({ canUndo: true, canRedo: false })
  })

  it("clears history on an external replacement or ownership change and rejects cross-owner commits", () => {
    const history = new BrandBoardHistory(), start = initial(), changed = { ...start, name: "Changed" }
    history.commit(start, changed, () => true)
    history.synchronize({ ...start, name: "Reopened saved draft" })
    expect(history.state(start)).toEqual({ canUndo: false, canRedo: false })
    const publish = vi.fn()
    expect(() => history.commit(start, { ...start, board: { ...start.board, assetNamespace: crypto.randomUUID() } }, publish)).toThrow("another project or namespace")
    expect(() => history.commit(start, { ...start, board: { ...start.board, projectId: "another" } }, publish)).toThrow()
    expect(publish).not.toHaveBeenCalled()
    const other = initial(); history.synchronize(other)
    expect(history.move("undo", other, publish)).toBe(false)
  })

  it("groups adjacent typing but separates pauses, different fields and post-undo edits", () => {
    vi.useFakeTimers(); vi.setSystemTime(1000)
    const history = new BrandBoardHistory(), start = initial()
    let current = start
    const publish = (next: BrandBoardSnapshot) => { current = next }
    history.commit(current, { ...current, name: "A" }, publish, "wordmark")
    vi.advanceTimersByTime(200)
    history.commit(current, { ...current, name: "Atelier B" }, publish, "wordmark")
    history.move("undo", current, publish); expect(current.name).toBe(start.name)
    history.move("redo", current, publish); expect(current.name).toBe("Atelier B")
    history.commit(current, { ...current, name: "Atelier BC" }, publish, "wordmark")
    history.move("undo", current, publish); expect(current.name).toBe("Atelier B")
    history.move("redo", current, publish)
    vi.advanceTimersByTime(900)
    history.commit(current, { ...current, name: "Atelier D" }, publish, "wordmark")
    history.move("undo", current, publish); expect(current.name).toBe("Atelier BC")
  })

  it("keeps no-op edits out of history and bounds retained snapshots", () => {
    const history = new BrandBoardHistory()
    let current = initial()
    const publish = (next: BrandBoardSnapshot) => { current = next }
    history.commit(current, current, publish)
    expect(history.state(current).canUndo).toBe(false)
    for (let index = 1; index <= BRAND_HISTORY_LIMIT + 5; index++) history.commit(current, { ...current, name: String(index) }, publish)
    let restored = 0
    while (history.move("undo", current, publish)) restored++
    expect(restored).toBe(BRAND_HISTORY_LIMIT)
    expect(current.name).toBe("5")
    history.commit(current, current, publish)
    expect(history.state(current).canRedo).toBe(true)
  })

  it("does not retain caller mutations or allow publication to rewrite retained snapshots", () => {
    const history = new BrandBoardHistory(), start = initial(), next = { ...start, board: { ...start.board, tagline: "Next" } }
    history.commit(start, next, accepted => { accepted.board.tagline = "Mutated outside history" })
    next.board.tagline = "Mutated input"
    const publish = vi.fn()
    history.move("undo", { ...start, board: { ...start.board, tagline: "Next" } }, publish)
    expect(publish.mock.calls[0][0].board.tagline).toBe("")
  })
})

describe("board history keyboard routing", () => {
  const event = { key: "z", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, isComposing: false }
  it("supports Windows and Mac undo/redo conventions", () => {
    expect(brandHistoryShortcut(event, false)).toBe("undo")
    expect(brandHistoryShortcut({ ...event, key: "Z", shiftKey: true }, false)).toBe("redo")
    expect(brandHistoryShortcut({ ...event, key: "y" }, false)).toBe("redo")
    expect(brandHistoryShortcut({ ...event, ctrlKey: false, metaKey: true }, false)).toBe("undo")
  })
  it("leaves text inputs, IME, Alt combinations and ordinary keys alone", () => {
    expect(brandHistoryShortcut(event, true)).toBeUndefined()
    for (const patch of [{ isComposing: true }, { altKey: true }, { ctrlKey: false }, { key: "a" }]) expect(brandHistoryShortcut({ ...event, ...patch }, false)).toBeUndefined()
  })
})
