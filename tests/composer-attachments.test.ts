import { describe, expect, it } from "vitest"
import { composerAttachmentItems } from "../src/lib/composer-attachments"
import type { Capture } from "../src/lib/daily-work"
import type { ProjectItem } from "../src/lib/projects"

const source = (patch: Partial<Capture> = {}): Capture => ({ id: "file-a", title: "requirements.md", sourceKind: "file", text: "Reviewed local brief", path: "C:/Project A/requirements.md", projectId: "project-a", capturedAt: "2026-11-11T12:00:00Z", inbox: false, ...patch })

describe("composer saved attachment display", () => {
  it("keeps selected source identity and ordering without using another project's file", () => {
    const captures = [source(), source({ id: "file-b", title: "other.txt", projectId: "project-b" })]
    const result = composerAttachmentItems(["file-b", "file-a"], captures, [])
    expect(result.map(item => item.id)).toEqual(["file-b", "file-a"])
    expect(result.map(item => item.name)).toEqual(["other.txt", "requirements.md"])
    expect(result.every(item => item.status === "ready" && item.message === "Saved file text")).toBe(true)
    expect(result.some(item => item.url || item.size)).toBe(false)
  })
  it("reports the saved extraction error and never pretends unsupported media uploaded", () => {
    const error = "Extract this PDF's text before attaching it to a text request."
    const result = composerAttachmentItems(["file-a"], [source({ title: "brief.pdf", path: "C:/Project A/brief.pdf", text: "", extractionError: error })], [])
    expect(result[0]).toMatchObject({ kind: "pdf", status: "error", message: error })
    expect(JSON.stringify(result)).not.toMatch(/upload|progress|retry/i)
  })
  it("shows missing or empty sources as unavailable rather than ready", () => {
    const result = composerAttachmentItems(["missing", "file-a"], [source({ text: "   " })], [])
    expect(result.map(item => item.status)).toEqual(["error", "error"])
    expect(result[0].message).toContain("no longer available")
    expect(result[1].message).toContain("No readable text")
  })
  it("uses captured web excerpts and saved notes without treating source URLs as image thumbnails", () => {
    const note: ProjectItem = { id: "note-a", projectId: "project-a", type: "note", title: "Approved direction", description: "Use the reviewed brief.", status: "todo" }
    const result = composerAttachmentItems(["web-a", "note-a"], [source({ id: "web-a", sourceKind: "url", url: "https://example.com/brief" })], [note])
    expect(result[0]).toMatchObject({ status: "ready", message: "Saved web excerpt" })
    expect(result[0].url).toBeUndefined()
    expect(result[1]).toMatchObject({ status: "ready", message: "Saved note" })
  })
})
