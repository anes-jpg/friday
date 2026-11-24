import { describe, expect, it } from "vitest"
import { browserActionArgs, browserDownloadArgs, type PageSnapshot } from "../src/lib/browser-session"

const snapshot: PageSnapshot = { label: "browser-session-one", snapshotId: "snapshot-one", url: "https://example.com/", title: "Example", text: "Example page", actions: [{ node: 1, label: "Name", role: "input", kind: "fill", value: "Old", disabled: false, options: [] }] }
describe("reviewed browser targets", () => {
  it("carries the exact window, snapshot, page and control into review", () => {
    expect(browserActionArgs(snapshot, snapshot.actions[0], "New")).toEqual({ label: snapshot.label, snapshotId: snapshot.snapshotId, url: snapshot.url, control: "Name", node: 1, action: "fill", value: "New" })
  })
  it("rejects absent and disabled controls rather than manufacturing success", () => {
    expect(() => browserActionArgs(snapshot, { ...snapshot.actions[0], node: 2 }, "New")).toThrow()
    expect(() => browserActionArgs(snapshot, { ...snapshot.actions[0], disabled: true }, "New")).toThrow()
  })
  it("rejects a control copied from a different frame", () => {
    const framed = { ...snapshot, actions: [{ ...snapshot.actions[0], frame: "frame-1", frameUrl: "https://example.com/form" }] }
    expect(browserActionArgs(framed,framed.actions[0],"New")).toMatchObject({frame:"frame-1",frameUrl:"https://example.com/form"})
    expect(() => browserActionArgs(framed, { ...framed.actions[0], frame: "frame-2" }, "New")).toThrow()
  })
  it("stages exact selected metadata without a file path or file bytes", () => {
    const control = { ...snapshot.actions[0], kind: "upload" as const, multiple: false }
    const page = { ...snapshot, actions: [control] }
    const preview = { token: "selected-token", files: [{ name: "résumé.pdf", size: 12, type: "application/pdf", lastModified: 1, sha256: "a".repeat(64) }] }
    expect(browserActionArgs(page, control, "", preview)).toEqual({ label: page.label, snapshotId: page.snapshotId, url: page.url, control: control.label, node: control.node, action: "upload", uploadToken: preview.token, files: preview.files })
    expect(() => browserActionArgs(page, control, "")).toThrow(/Choose files/)
    expect(() => browserActionArgs(page, control, "", { ...preview, files: [...preview.files, ...preview.files] })).toThrow()
    expect(() => browserActionArgs(page, control, "", { ...preview, files: [{ ...preview.files[0], size: 4194305 }] })).toThrow()
    expect(() => browserActionArgs(page, control, "", { ...preview, files: [{ ...preview.files[0], sha256: "made-up" }] })).toThrow()
  })
  it("binds downloads to the current page and rejects unsafe addresses and names",()=>{
    expect(browserDownloadArgs(snapshot,"https://example.com/report","résumé.pdf")).toEqual({label:snapshot.label,snapshotId:snapshot.snapshotId,url:snapshot.url,downloadUrl:"https://example.com/report",filename:"résumé.pdf"})
    for(const url of ["file:///C:/private","javascript:alert(1)","https://user:secret@example.com"]) expect(()=>browserDownloadArgs(snapshot,url,"report.pdf")).toThrow()
    for(const name of ["../other","CON.txt","report.","x:y"]) expect(()=>browserDownloadArgs(snapshot,"https://example.com/report",name)).toThrow()
  })
  it("allows only an exact reviewed web popup on a click",()=>{
    const control={...snapshot.actions[0],kind:"click" as const},page={...snapshot,actions:[control]}
    expect(browserActionArgs(page,control,"",null,"https://example.com/popup").popupUrl).toBe("https://example.com/popup")
    expect(()=>browserActionArgs(snapshot,snapshot.actions[0],"",null,"https://example.com/popup")).toThrow()
    expect(()=>browserActionArgs(page,control,"",null,"file:///C:/private")).toThrow()
  })
})
