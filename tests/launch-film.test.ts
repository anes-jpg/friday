import { describe, expect, it } from "vitest"
import { newCreative, parseCreative } from "../src/lib/creative/schema"
import { LAUNCH_REFERENCES, LAUNCH_SHOTS, composeLaunchFilm, launchAssemblyJson, launchFilmDraft, launchFilmSchema, launchShotTimes, newLaunchFilm, savedLaunchFilm, storeLaunchFilmDraft, type LaunchFilm } from "../src/lib/creative/launch-film"
import { poseAt } from "../src/lib/creative/motion"

function fixture() {
  const doc = newCreative("FRIDAY launch")
  doc.assets = [
    { id: crypto.randomUUID(), name: "Real interaction.mp4", mime: "video/mp4", bytes: 100, duration: 30, width: 1920, height: 1080 },
    { id: crypto.randomUUID(), name: "Laptop mockup.png", mime: "image/png", bytes: 100, width: 1600, height: 900 },
    { id: crypto.randomUUID(), name: "Billboard mockup.png", mime: "image/png", bytes: 100, width: 1600, height: 1200 },
    { id: crypto.randomUUID(), name: "Phone mockup.png", mime: "image/png", bytes: 100, width: 900, height: 1600 },
    { id: crypto.randomUUID(), name: "Logo.png", mime: "image/png", bytes: 100, width: 200, height: 200 },
    { id: crypto.randomUUID(), name: "Music.wav", mime: "audio/wav", bytes: 100, duration: 50 },
    { id: crypto.randomUUID(), name: "Impact.wav", mime: "audio/wav", bytes: 100, duration: .5 },
  ]
  const settings = newLaunchFilm("FRIDAY")
  settings.shots = settings.shots.map((shot, index) => ({ ...shot, assetId: doc.assets[index % 4].id, sourceIn: index % 4 === 0 ? 3 : 0 }))
  settings.shots[2] = { ...settings.shots[2], assetId: doc.assets[0].id, sourceIn: 9 }
  settings.shots[0].caption = "Speak your next move."
  settings.shots[5].caption = "Meet FRIDAY."
  return { doc, settings }
}
describe("media-led launch films", () => {
  it("makes all seven hub directions into valid authored, media-led compositions", () => {
    for (const reference of LAUNCH_REFERENCES) {
      const { doc, settings } = fixture(), next = composeLaunchFilm(doc, { ...settings, reference: reference.id })
      expect(parseCreative(JSON.parse(JSON.stringify(next)))).toEqual(next)
      const fullFrame = next.motion.layers.filter(layer => /^\d\. /.test(layer.name))
      expect(fullFrame).toHaveLength(6)
      for (let time = 0; time < next.motion.duration; time += 1 / 30) expect(fullFrame.some(layer => time >= layer.start && time < layer.end)).toBe(true)
      expect(next.motion.layers.some(layer => layer.kind === "video")).toBe(true)
      expect(savedLaunchFilm(next)?.reference).toBe(reference.id)
      expect(doc.motion.layers).toEqual([])
    }
  })
  it("aligns the six scene boundaries with whole beats and leaves no blank frame", () => {
    const settings = newLaunchFilm("FRIDAY"), times = launchShotTimes({ ...settings, bpm: 112 })
    expect(times[0].start).toBe(0)
    times.forEach((timing, index) => { expect(timing.duration * 112 / 60).toBeCloseTo(LAUNCH_REFERENCES[1].beats[index]); if (index) expect(timing.start).toBe(times[index - 1].end) })
  })
  it("preserves selected media and source offsets even when settings are reordered", () => {
    const { doc, settings } = fixture()
    settings.shots.reverse()
    const next = composeLaunchFilm(doc, settings)
    for (const [index, definition] of LAUNCH_SHOTS.entries()) {
      const shot = settings.shots.find(item => item.id === definition.id)!, layer = next.motion.layers.find(item => item.name === `${index + 1}. ${definition.title}`)!
      expect(layer.assetId).toBe(shot.assetId); expect(layer.sourceOffset).toBe(shot.sourceIn)
    }
  })
  it("retains aspect ratios for tall collage media and bounds reused video source trims", () => {
    const { doc, settings } = fixture()
    settings.shots[0] = { ...settings.shots[0], assetId: doc.assets[0].id, sourceIn: 27 }
    const next = composeLaunchFilm(doc, settings), cards = next.motion.layers.filter(layer => layer.name.startsWith("Product card"))
    for (const card of cards) {
      const asset = doc.assets.find(item => item.id === card.assetId)!
      expect(card.width / card.height).toBeCloseTo(asset.width! / asset.height!)
      if (asset.duration !== undefined) expect(card.sourceOffset! + card.end - card.start).toBeLessThanOrEqual(asset.duration + 1e-8)
    }
  })
  it("keeps the final two-line caption legible and animates its opacity/position", () => {
    const { doc, settings } = fixture(); settings.shots[5].caption = "Speak your next move.\nFRIDAY handles the steps."
    const next = composeLaunchFilm(doc, settings), copy = next.motion.layers.find(layer => layer.name === "Copy · 6")!
    expect(poseAt(copy, copy.start).opacity).toBe(0)
    expect(poseAt(copy, copy.start + .2).opacity).toBe(1)
    expect(copy.text).toBe(settings.shots[5].caption)
    expect(next.motion.layers.find(layer => layer.name === "Copy plate · 6")).toBeDefined()
  })
  it("mixes supplied music and cut sound and exports an actionable shot/source plan", () => {
    const { doc, settings } = fixture(); settings.musicId = doc.assets[5].id; settings.musicOffset = 4; settings.effectId = doc.assets[6].id; settings.logoId = doc.assets[4].id; settings.motifId = doc.assets[4].id
    const next = composeLaunchFilm(doc, settings), music = next.motion.layers.find(layer => layer.name === "Music · -12 dB")!
    expect(music.sourceOffset).toBe(4); expect(music.gain).toBeCloseTo(10 ** (-12 / 20))
    expect(next.motion.layers.filter(layer => layer.name === "Cut accent · -9 dB")).toHaveLength(5)
    expect(next.motion.layers.find(layer => layer.name === "Original logo · final reveal")?.assetId).toBe(doc.assets[4].id)
    expect(next.motion.layers.find(layer => layer.name === "Continuous object handoff")?.keyframes).toHaveLength(7)
    const plan = JSON.parse(launchAssemblyJson(next)) as { shots: Array<{ id: string; file: string; sourceIn: number }>; reference: { file: string } }
    expect(plan.shots[0]).toMatchObject({ id: "hook", file: "Real interaction.mp4", sourceIn: 3 })
    expect(plan.reference.file).toBe(LAUNCH_REFERENCES[1].file)
  })
  it("replaces the prepared plan once while preserving unrelated graph and undo input", () => {
    const { doc, settings } = fixture(), once = composeLaunchFilm(doc, settings), twice = composeLaunchFilm(once, { ...settings, bpm: 100 })
    expect(twice.graph.nodes).toHaveLength(doc.graph.nodes.length + 1)
    expect(twice.graph.nodes.at(-1)?.id).toBe(once.graph.nodes.at(-1)?.id)
    expect(twice.graph.edges).toEqual(doc.graph.edges)
    expect(once.motion.duration).not.toBe(twice.motion.duration)
  })
  it("rejects missing media, too-short source and underspecified slides before changing the draft", () => {
    const { doc, settings } = fixture(), initial = JSON.stringify(doc)
    expect(() => composeLaunchFilm(doc, newLaunchFilm("FRIDAY"))).toThrow(/choose an imported/i)
    const same = { ...settings, shots: settings.shots.map(shot => ({ ...shot, assetId: doc.assets[0].id })) }
    expect(() => composeLaunchFilm(doc, same)).toThrow(/three distinct/)
    const images = { ...settings, shots: settings.shots.map((shot, index) => ({ ...shot, assetId: doc.assets[1 + index % 3].id, sourceIn: 0 })) }
    expect(() => composeLaunchFilm(doc, images)).toThrow(/real product footage/)
    expect(composeLaunchFilm(doc, { ...images, reference: "campaign" }).motion.layers.length).toBeGreaterThan(6)
    expect(() => composeLaunchFilm(doc, { ...settings, shots: settings.shots.map(shot => shot.id === "hook" ? { ...shot, sourceIn: 29 } : shot) })).toThrow(/source is too short/)
    expect(JSON.stringify(doc)).toBe(initial)
  })
  it("rejects repeated shots, oversized copy and wrong identity/audio media", () => {
    const { doc, settings } = fixture()
    expect(() => launchFilmSchema.parse({ ...settings, shots: settings.shots.map(shot => ({ ...shot, id: "hook" })) })).toThrow(/six shots/)
    expect(() => launchFilmSchema.parse({ ...settings, shots: settings.shots.map(shot => ({ ...shot, caption: "x".repeat(49) })) })).toThrow(/48 characters/)
    expect(() => composeLaunchFilm(doc, { ...settings, musicId: doc.assets[1].id })).toThrow(/audio file/)
    expect(() => composeLaunchFilm(doc, { ...settings, musicId: doc.assets[5].id, musicOffset: 49 })).toThrow(/complete film/)
    expect(() => composeLaunchFilm(doc, { ...settings, motifId: doc.assets[0].id })).toThrow(/image cutout/)
    expect(() => composeLaunchFilm(doc, { ...settings, logoId: doc.assets[0].id })).toThrow(/original logo image/)
  })
  it("requires a real interaction and purposeful opening/closing copy", () => {
    const { doc, settings } = fixture()
    expect(() => composeLaunchFilm(doc, { ...settings, shots: settings.shots.map(shot => shot.id === "interaction" ? { ...shot, assetId: doc.assets[2].id, sourceIn: 0 } : shot) })).toThrow(/Show it working/)
    expect(() => composeLaunchFilm(doc, { ...settings, shots: settings.shots.map(shot => shot.id === "hook" ? { ...shot, caption: "" } : shot) })).toThrow(/opening proposition/)
    expect(() => composeLaunchFilm(doc, { ...settings, shots: settings.shots.map(shot => shot.id === "close" ? { ...shot, caption: "" } : shot) })).toThrow(/next step/)
  })
  it("renders transient empty form copy without making the shot-time helper throw", () => {
    const { settings } = fixture()
    expect(launchShotTimes({ ...settings, productName: "" } as LaunchFilm)).toHaveLength(6)
    expect(() => launchShotTimes({ ...settings, bpm: NaN })).toThrow(/tempo/)
  })
  it("recovers incomplete setup through the creative draft and preserves the prepared film separately", () => {
    const { doc, settings } = fixture(), setup = storeLaunchFilmDraft(doc, { ...settings, productName: "", shots: settings.shots.map(shot => ({ ...shot, caption: "x".repeat(49) })) })
    expect(launchFilmDraft(parseCreative(JSON.parse(JSON.stringify(setup))))?.productName).toBe("")
    expect(savedLaunchFilm(setup)).toBeNull()
    expect(setup.motion.layers).toEqual(doc.motion.layers)
    const built = composeLaunchFilm(setup, settings)
    expect(built.graph.nodes).toHaveLength(doc.graph.nodes.length + 1)
    const changed = storeLaunchFilmDraft(built, { ...settings, bpm: 112 })
    expect(launchFilmDraft(changed)?.bpm).toBe(112)
    expect(savedLaunchFilm(changed)?.bpm).toBe(120)
    expect(changed.motion).toEqual(built.motion)
    expect(composeLaunchFilm(changed, launchFilmDraft(changed)!).graph.nodes).toHaveLength(changed.graph.nodes.length)
  })
  it("recovers an unprepared project honestly and does not manufacture a saved recipe", () => {
    const doc = newCreative("Unprepared")
    expect(savedLaunchFilm(doc)).toBeNull()
    expect(() => launchAssemblyJson(doc)).toThrow(/Prepare/)
    const settings = newLaunchFilm("Bad setup")
    doc.graph.nodes[0].prompt = "FRIDAY_LAUNCH_SETUP_V1\n" + JSON.stringify({ ...settings, shots: settings.shots.map(shot => ({ ...shot, id: "hook" })) })
    expect(launchFilmDraft(doc)).toBeNull()
  })
})
