import { describe, expect, it } from "vitest"
import { terminalOutput } from "../src/lib/workspace-terminal"

const session = { session_id: "shell-a", project_id: "project-a", project_root: "C:/project-a" }
const packet = { ...session, run_id: "run-a", state: "running", started_at: "2026-11-11T00:00:00Z", exit_code: null, error: null, evidence_path: "C:/evidence", start_offset: 0, next_offset: 3, total_offset: 3, bytes: [226, 130, 172], truncated: false }
describe("interactive terminal stream ownership", () => {
  it("keeps raw UTF-8 bytes and accepts a bounded missing prefix", () => {
    expect(terminalOutput(packet, session, 0).bytes).toEqual([226, 130, 172])
    expect(terminalOutput({ ...packet, start_offset: 30, next_offset: 33, total_offset: 33, truncated: true }, session, 0).truncated).toBe(true)
  })
  it("rejects output from another shell, project or folder", () => {
    for (const change of [{ session_id: "other" }, { project_id: "other" }, { project_root: "C:/other" }]) expect(() => terminalOutput({ ...packet, ...change }, session, 0)).toThrow("captured session")
  })
  it("rejects reordered, impossible and excessive output", () => {
    expect(() => terminalOutput(packet, session, 3)).toThrow()
    expect(() => terminalOutput({ ...packet, next_offset: 50 }, session, 0)).toThrow()
    expect(() => terminalOutput({ ...packet, bytes: Array.from({ length: 32769 }, () => 0) }, session, 0)).toThrow()
  })
})
