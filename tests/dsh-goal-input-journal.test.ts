import { describe, expect, it } from "vitest"
import { createDshGoalInputJournal, dshGoalInputEntryLabel, dshGoalInputEntryUncertain, type DshGoalInputStorage } from "../src/lib/dsh-goal-input-journal"
import { dshGoalSessionIdentity } from "../src/lib/dsh-goals"
import { anotherInputId, admittedInput, inputId, inputOwner, inputProgress, inputSession, inputText, inputTicket } from "./fixtures/goal-human-input"

function retainedStorage() {
  const values = new Map<string, string>()
  const storage: DshGoalInputStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value) } }
  return { storage, values }
}
const key = dshGoalSessionIdentity(inputSession)
describe("retained original goal inputs", () => {
  it("saves the exact UUID, owner, bytes and draft synchronously before any submission awaits", () => {
    const { storage, values } = retainedStorage()
    const journal = createDshGoalInputJournal(key, storage)
    journal.setDraft(inputText, "steer")
    const entry = journal.prepare(inputOwner, "steer", inputText, "desktop", inputId)
    expect(entry.request).toMatchObject({ ...inputOwner, requestId: inputId, text: inputText, mode: "steer" })
    expect([...values.values()][0]).toContain(inputId)
    expect(Object.isFrozen(entry.request)).toBe(true)
    expect(journal.getSnapshot().draft.text).toBe(inputText)
    expect(() => journal.prepare(inputOwner, "steer", inputText, "desktop", anotherInputId)).toThrow("draft revision")
  })
  it("retains a lost-receipt input and restores it read only without replaying", async () => {
    const { storage } = retainedStorage()
    const journal = createDshGoalInputJournal(key, storage)
    journal.setDraft(inputText)
    journal.prepare(inputOwner, "followup", inputText, "voice", inputId)
    journal.transportFailed(inputId, new Error("Reply channel closed"))
    const restored = createDshGoalInputJournal(key, storage)
    expect(restored.entryFor(inputId)).toMatchObject({ owner: inputOwner, request: { requestId: inputId, text: inputText }, ticket: null, origin: { kind: "voice", utteranceId: inputId } })
    expect(dshGoalInputEntryUncertain(restored.entryFor(inputId)!)).toBe(true)
    expect(() => restored.prepare(inputOwner, "followup", inputText, "voice", inputId)).toThrow("UUID already exists")
    await restored.accept(await inputTicket({ origin: { kind: "voice", utteranceId: inputId } }))
    expect(restored.entryFor(inputId)?.transportError).toContain("Reply channel closed")
    expect(restored.entryFor(inputId)?.request?.requestId).toBe(inputId)
    expect(restored.getSnapshot().draft.text).toBe(inputText)
  })
  it("distinguishes native admission from independently witnessed message acceptance", async () => {
    const journal = createDshGoalInputJournal(key)
    journal.prepare(inputOwner, "followup", inputText, "desktop", inputId)
    await journal.accept(await admittedInput({ accepted: false, progress: inputProgress({ throughStep: null, responseText: "" }) }))
    expect(dshGoalInputEntryLabel(journal.entryFor(inputId)!)).toBe("Admitted — awaiting message acceptance")
    await journal.accept(await admittedInput({ progress: inputProgress() }))
    expect(dshGoalInputEntryLabel(journal.entryFor(inputId)!)).toBe("Used in the recorded turn")
  })
  it("keeps witnessed native uncertainty through successful reads and reloads", async () => {
    const { storage } = retainedStorage(), journal = createDshGoalInputJournal(key, storage)
    journal.prepare(inputOwner, "followup", inputText, "desktop", inputId)
    await journal.accept(await admittedInput({ state: "unconfirmed", uncertainty: { insertion: "A conflicting source was seen" }, progress: inputProgress({ unconfirmedReason: "Child provenance is missing" }) }))
    await journal.accept(await admittedInput({ progress: inputProgress() }))
    expect(dshGoalInputEntryUncertain(journal.entryFor(inputId)!)).toBe(true)
    const restored = createDshGoalInputJournal(key, storage)
    expect(restored.entryFor(inputId)?.uncertainty.insertion).toContain("conflicting")
    expect(restored.entryFor(inputId)?.progressUncertainty).toContain("Child provenance")
    expect(dshGoalInputEntryLabel(restored.entryFor(inputId)!)).toContain("Unconfirmed")
  })
  it("keeps original evidence when a later receipt changes bytes, mode, origin or source segment", async () => {
    const journal = createDshGoalInputJournal(key)
    journal.prepare(inputOwner, "followup", inputText, "desktop", inputId)
    const original = await admittedInput({ progress: inputProgress() })
    await journal.accept(original)
    await journal.accept({ ...original, requestedMode: "inject" })
    expect(journal.entryFor(inputId)?.ticket).toEqual(original)
    expect(journal.entryFor(inputId)?.evidenceConflict).toContain("identity")
    await journal.accept({ ...original, progress: inputProgress({ responseText: "Another answer" }) })
    expect(journal.entryFor(inputId)?.ticket?.progress?.responseText).toBe(original.progress?.responseText)
    expect(dshGoalInputEntryUncertain(journal.entryFor(inputId)!)).toBe(true)
  })
  it("imports bounded original history with undisclosed text and no executable request", async () => {
    const { storage } = retainedStorage(), journal = createDshGoalInputJournal(key, storage)
    await journal.accept(await inputTicket())
    expect(journal.entryFor(inputId)).toMatchObject({ source: "history", request: null, owner: inputOwner, mode: "followup" })
    const restored = createDshGoalInputJournal(key, storage)
    expect(restored.entryFor(inputId)?.request).toBeNull()
    expect(restored.entryFor(inputId)?.ticket).toBeNull()
    await expect(journal.accept(await inputTicket({ sessionId: "someone-else" }))).rejects.toThrow("another session")
  })
  it("fails before dispatch when storage cannot retain the UUID, while keeping in-memory text", () => {
    const storage: DshGoalInputStorage = { getItem: () => null, setItem: () => { throw new Error("Storage full") } }
    const journal = createDshGoalInputJournal(key, storage)
    journal.setDraft(inputText)
    expect(() => journal.prepare(inputOwner, "followup", inputText, "desktop", inputId)).toThrow("Nothing was submitted")
    expect(journal.entryFor(inputId)?.request?.text).toBe(inputText)
    expect(journal.getSnapshot().persistenceError).toContain("Storage full")
  })
  it("announces memory-only retention and does not silently evict original IDs at its cap", () => {
    const journal = createDshGoalInputJournal(key)
    expect(journal.getSnapshot().persistenceNotice).toContain("memory only")
    for (let index = 0; index < 128; index += 1) journal.prepare(inputOwner, "followup", `Voice ${index}`, "voice", `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`)
    expect(() => journal.prepare(inputOwner, "followup", "Another input", "voice", anotherInputId)).toThrow("bound")
    expect(journal.getSnapshot().entries).toHaveLength(128)
  })
  it("preserves corrupt storage and refuses a different owner or malformed session key", () => {
    const { storage, values } = retainedStorage()
    storage.setItem(`friday:goal-human-input:v1:${encodeURIComponent(key)}`, "{broken")
    const journal = createDshGoalInputJournal(key, storage)
    expect(() => journal.prepare(inputOwner, "followup", inputText, "voice", inputId)).toThrow("Nothing was submitted")
    expect([...values.values()]).toEqual(["{broken"])
    expect(() => createDshGoalInputJournal(JSON.stringify([inputSession.id]))).toThrow("session identity")
    expect(() => createDshGoalInputJournal(key).prepare({ ...inputOwner, sessionId: "other" }, "followup", inputText, "voice", inputId)).toThrow("different saved session")
  })
})
