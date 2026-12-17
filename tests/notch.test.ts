import { describe, expect, it } from "vitest"
import { notchStatusCopy, notchWindowHeight, notchWindowWidth } from "../src/components/hud/NotchBar"
import type { Utterance } from "../src/lib/types"

const utterance = (overrides: Partial<Utterance> = {}): Utterance => ({
  heard: "",
  partial: "",
  plan: [],
  doing: null,
  result: null,
  awaiting: null,
  ...overrides,
})

describe("notch status", () => {
  it("shows the live activity before a previous result", () => {
    expect(notchStatusCopy({ orb: "thinking", muted: false, chatWork: "Preparing your request…", utterance: utterance({
      result: { say: "The prior request finished.", delivery: { emotion: "focused", pace: 1, energy: .5, pause_before_ms: 0, emphasis: [] } },
    }) })).toBe("Preparing your request…")
  })

  it("shows approval and confirmation as attention states", () => {
    expect(notchStatusCopy({ orb: "idle", muted: false, chatWork: null, utterance: utterance({ awaiting: { tier: "amber", preview: "Review this action." } }) })).toBe("Review needed")
    expect(notchStatusCopy({ orb: "idle", muted: false, chatWork: null, utterance: utterance({ awaiting: { tier: "red", preview: "Confirm this action." } }) })).toBe("Confirmation needed")
  })

  it("keeps a running work label visible when the orb is idle", () => {
    expect(notchStatusCopy({ orb: "idle", muted: false, chatWork: "Saving the approved change…", utterance: utterance() })).toBe("Saving the approved change…")
  })

  it("does not describe exhausted input checks as readiness or completed work", () => {
    const limited = utterance({ plan: [{ id: "goal-input-observer", label: "The original input may still be running.", tier: "green", status: "waiting" }] })
    expect(notchStatusCopy({ orb: "idle", muted: false, chatWork: null, utterance: limited })).toBe("Checks paused — work may continue")
    expect(notchStatusCopy({ orb: "idle", muted: true, chatWork: null, utterance: limited })).toBe("Checks paused — work may continue")
    expect(notchStatusCopy({ orb: "idle", muted: false, chatWork: null, utterance: { ...limited, awaiting: { tier: "red", preview: "Exact change" } } })).toBe("Confirmation needed")
  })

  it("distinguishes a completed result from readiness and mute", () => {
    expect(notchStatusCopy({ orb: "idle", muted: false, chatWork: null, utterance: utterance({
      result: { say: "The file was saved.", delivery: { emotion: "focused", pace: 1, energy: .5, pause_before_ms: 0, emphasis: [] } },
    }) })).toBe("Result ready")
    expect(notchStatusCopy({ orb: "idle", muted: false, chatWork: null, utterance: utterance() })).toBe("Ready for your next move")
    expect(notchStatusCopy({ orb: "idle", muted: true, chatWork: null, utterance: utterance() })).toBe("Microphone muted")
  })

  it("shows captured-goal Stop separately from readiness, task results and queued work", () => {
    const pending = utterance({ plan: [{ id: "goal-stop-request", label: "Original Stop queued", tier: "green", status: "waiting" }] })
    expect(notchStatusCopy({ orb: "idle", muted: false, chatWork: null, utterance: pending })).toBe("Checking captured-goal Stop")
    expect(notchStatusCopy({ orb: "thinking", muted: false, chatWork: "Working", utterance: pending })).toBe("Checking captured-goal Stop")
    const uncertain = { ...pending, plan: [...pending.plan, { id: "goal-stop-unconfirmed", label: "Native work may continue", tier: "amber" as const, status: "waiting" as const }] }
    expect(notchStatusCopy({ orb: "idle", muted: true, chatWork: null, utterance: uncertain })).toBe("Stop unconfirmed — work may continue")
    const confirmed = utterance({ plan: [{ id: "goal-stop-confirmed", label: "Native cleanup joined", tier: "green", status: "done" }] })
    expect(notchStatusCopy({ orb: "idle", muted: false, chatWork: null, utterance: confirmed })).toBe("Captured goal stopped")
    expect(notchStatusCopy({ orb: "listening", muted: false, chatWork: null, utterance: uncertain })).toBe("Listening")
    expect(notchStatusCopy({ orb: "idle", muted: false, chatWork: null, utterance: { ...uncertain, awaiting: { tier: "red", preview: "Review this exact action" } } })).toBe("Confirmation needed")
    expect(notchStatusCopy({ orb: "idle", muted: false, chatWork: null, utterance: { ...uncertain, awaiting: { tier: "amber", preview: "Review this exact action" } } })).toBe("Review needed")
  })
})

describe("native command island window sizing", () => {
  it("keeps a compact native sensor until the island is visible", () => {
    expect(notchWindowWidth(false)).toBe(184)
    expect(notchWindowWidth(true)).toBe(480)
  })

  it("keeps the configured reveal band inside the hidden native window", () => {
    expect(notchWindowHeight({ enabled: true, detailsOpen: false, expanded: false, topOffset: 32 })).toBe(46)
    expect(notchWindowHeight({ enabled: true, detailsOpen: false, expanded: false, topOffset: 0 })).toBe(22)
  })

  it("reserves detail-panel space and fully hides a disabled island", () => {
    expect(notchWindowHeight({ enabled: true, detailsOpen: true, expanded: true, topOffset: 8 })).toBe(560)
    expect(notchWindowHeight({ enabled: false, detailsOpen: false, expanded: false, topOffset: 32 })).toBe(0)
  })

  it("keeps the collapsed island fully visible during its hide delay", () => {
    expect(notchWindowHeight({ enabled: true, detailsOpen: false, expanded: false, visible: true, topOffset: 8 })).toBe(64)
    expect(notchWindowHeight({ enabled: true, detailsOpen: false, expanded: false, visible: true, topOffset: 32 })).toBe(88)
    expect(notchWindowHeight({ enabled: true, detailsOpen: false, expanded: false, visible: false, topOffset: 32 })).toBe(46)
  })

  it("keeps edge hover in the small hit area and expands only after a reveal trigger", () => {
    expect(notchWindowHeight({ enabled: true, detailsOpen: false, expanded: false, topOffset: 8 })).toBe(22)
    expect(notchWindowWidth(false)).toBe(184)
    expect(notchWindowHeight({ enabled: true, detailsOpen: false, expanded: true, topOffset: 8 })).toBe(176)
    expect(notchWindowWidth(true)).toBe(480)
  })

  it("reserves bounded scroll space for saved cards on the first expanded reveal", () => {
    expect(notchWindowHeight({ enabled: true, detailsOpen: false, expanded: true, topOffset: 8, pluginCardCount: 1 })).toBe(296)
    expect(notchWindowHeight({ enabled: true, detailsOpen: false, expanded: true, topOffset: 8, pluginCardCount: 5 })).toBe(560)
    expect(notchWindowHeight({ enabled: true, detailsOpen: false, expanded: false, topOffset: 8, pluginCardCount: 5 })).toBe(22)
    expect(notchWindowHeight({ enabled: true, detailsOpen: true, expanded: true, topOffset: 8, pluginCardCount: 5 })).toBe(560)
  })
})
