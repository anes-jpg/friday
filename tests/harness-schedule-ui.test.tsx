import type { ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import type { HarnessDestination, HarnessScheduleRecord, HarnessScheduleRun, HarnessTiming } from "../src/lib/harness-schedules"

vi.mock("../src/lib/ipc", () => ({ isDesktop: true, invokeCommand: vi.fn() }))
vi.mock("../src/lib/daily-work", () => ({ useDailyWork: { getState: () => ({ preferences: { timezone: "Africa/Lagos" } }) } }))
vi.mock("../src/lib/dsh-harness", () => ({ listDshSessions: vi.fn(), getDshSession: vi.fn() }))
vi.mock("../src/lib/work-navigation", () => ({ openHarnessSession: vi.fn() }))
vi.mock("../src/components/ui/dialog", () => {
  const Container = ({ children }: { children?: ReactNode }) => <div>{children}</div>
  return { Dialog: Container, DialogContent: Container, DialogHeader: Container, DialogTitle: Container, DialogDescription: Container, DialogFooter: Container }
})

import { defaultHarnessTiming, harnessTimingUnchanged, HarnessScheduleEditor } from "../src/surfaces/console/HarnessScheduleEditor"
import { harnessOccurrenceLabel } from "../src/surfaces/console/HarnessScheduleHistory"

const target = { sessionId: "source-conversation", sdkSessionId: "sdk-source", context: { projectId: "saved-project", root: "C:/saved-root", profile: "sdk", provider: "configured-provider", model: "exact-model", providerFingerprint: "a".repeat(64) } }
function schedule(timing: HarnessTiming, destination: HarnessDestination = { kind: "session", target }): HarnessScheduleRecord {
  return { id: "schedule", revision: 7, definition: { schemaVersion: 1, title: "Saved schedule", prompt: "  Exact saved prompt.\n\nKeep these spaces.  ", timing, destination, plannerIdentity: "pinned", normalizedRule: { anchorMs: 1000 }, startWhenIdle: true, latePolicy: "coalesce" }, destinationGeneration: 1, enabled: true, nextDueMs: 4000, lastAttemptId: null, activeAttemptId: null, floorEndMs: null, blockedCode: null }
}
function renderEditor(value: HarnessScheduleRecord) {
  return renderToStaticMarkup(<HarnessScheduleEditor schedule={value} onClose={() => {}} onSaved={async () => {}} />)
}
function occurrence(coalescedCount: number | null, originalDueMs = 1000, occurrenceAtMs = 2000): HarnessScheduleRun {
  return { key: { attemptId: "attempt", automationId: "schedule", definitionRevision: 7, snapshotSha256: "b".repeat(64) }, definition: schedule({ kind: "after", after_seconds: 30 }).definition, destinationGeneration: 1, trigger: { kind: "scheduled", decision: { originalDueMs, occurrenceAtMs, nextDueMs: 3000, coalescedCount } }, acceptedAtMs: 2001, target, deliveryGroupId: null, leaseId: null, delivery: "acknowledged", turn: "running", cleanup: "not_requested", notification: "pending", runtimeOwner: null, fridayTurnId: null, sdkMessageId: null, sdkTurn: null, stopRequestedAtMs: null, finishedAtMs: null, code: null }
}

describe("Harness schedule editor saved timing", () => {
  it("preserves an unchanged After rule and its saved due cursor", () => {
    const saved = schedule({ kind: "after", after_seconds: 3600 })
    expect(harnessTimingUnchanged(saved, structuredClone(saved.definition.timing))).toBe(true)
    expect(harnessTimingUnchanged(saved, { kind: "after", after_seconds: 3601 })).toBe(false)
    expect(harnessTimingUnchanged(undefined, saved.definition.timing)).toBe(false)
    const html = renderEditor(saved)
    expect(html).toContain("Saved timing retained")
    expect(html).toContain("Fixed next due:")
    expect(html).toContain("1970-01-01T00:00:04.000Z")
    expect(html).not.toContain("Preview upcoming occurrences")
    expect(html).toContain('type="number"')
    expect(html).toContain('value="3600"')
    expect(saved.definition.normalizedRule).toEqual({ anchorMs: 1000 })
  })
  it("keeps an ended one-shot ended during unrelated edits", () => {
    const saved = { ...schedule({ kind: "after", after_seconds: 3600 }), nextDueMs: null }
    expect(renderEditor(saved)).toContain("Saving unchanged timing will not restart an ended one-shot.")
  })
  it("renders the seven native timing modes and ISO weekdays", () => {
    const html = renderEditor(schedule({ kind: "weekly", time: "09:00", time_zone: "Africa/Lagos", weekdays: [1, 3, 7] }))
    for (const kind of ["after", "at", "every", "daily", "weekly", "cron", "rrule"] as const) expect(html).toContain(`value="${kind}"`)
    expect(html).toContain('value="Africa/Lagos"')
    expect(html.match(/type="checkbox"[^>]*checked=""/g)).toHaveLength(5)
    for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]) expect(html).toContain(day)
    expect(defaultHarnessTiming("weekly", "UTC")).toMatchObject({ weekdays: [1, 2, 3, 4, 5], time_zone: "UTC" })
  })
  it("renders every destination while retaining exact saved context and preset", () => {
    const html = renderEditor(schedule({ kind: "daily", time: "09:00", time_zone: "UTC" }, { kind: "new_once", create: { context: target.context, agentPreset: "exact-preset" } }))
    for (const kind of ["session", "new_once", "new"]) expect(html).toContain(`value="${kind}"`)
    for (const value of ["C:/saved-root", "saved-project", "configured-provider", "exact-model", "exact-preset"]) expect(html).toContain(value)
    expect(html).toContain("Retain captured saved context")
    expect(html).toContain("  Exact saved prompt.\n\nKeep these spaces.  ")
  })
})

describe("Harness occurrence labels", () => {
  it("distinguishes known skipped times, unknown counts and ordinary scheduled runs", () => {
    expect(harnessOccurrenceLabel(occurrence(4))).toBe("Scheduled · 4 missed times skipped")
    expect(harnessOccurrenceLabel(occurrence(1))).toBe("Scheduled · 1 missed time skipped")
    expect(harnessOccurrenceLabel(occurrence(null))).toBe("Scheduled · missed times combined into one run")
    expect(harnessOccurrenceLabel(occurrence(null, 1000, 1000))).toBe("Scheduled occurrence")
    expect(harnessOccurrenceLabel(occurrence(0))).toBe("Scheduled occurrence")
    expect(harnessOccurrenceLabel({ ...occurrence(null), trigger: { kind: "manual", request_id: "manual" } })).toBe("Manual occurrence")
  })
})
