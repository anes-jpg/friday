import { useEffect, useRef } from "react"
import { Terminal } from "@xterm/xterm"
import { readWorkspaceTerminal, resizeWorkspaceTerminal, sendWorkspaceTerminalInput, type WorkspaceTerminal } from "@/lib/workspace-terminal"
import { useProjects } from "@/lib/projects"
import "@xterm/xterm/css/xterm.css"
import "@/styles/workspace-tools.css"

export default function TerminalScreen({ session, onError }: { session: WorkspaceTerminal; onError: (error: string) => void }) {
  const host = useRef<HTMLDivElement>(null), report = useRef(onError)
  report.current = onError
  useEffect(() => {
    if (!host.current) return
    const element = host.current
    const capturedRoot = useProjects.getState().projects.find(project => project.id === session.project_id)?.rootPath
    let disposed = false, timer: ReturnType<typeof setTimeout> | undefined, offset = 0, pendingBytes = 0
    let reading = false, finished = false, failed = false, acceptingInput = session.state === "running"
    let inputQueue: Promise<void> = Promise.resolve()
    const terminal = new Terminal({ cursorBlink: false, fontSize: 12, fontFamily: "Cascadia Mono, Consolas, monospace", lineHeight: 1.4,
      scrollback: 1000, smoothScrollDuration: 0, screenReaderMode: true, disableStdin: session.state !== "running",
      linkHandler: { activate: () => undefined }, windowsPty: { backend: "conpty" } })
    terminal.open(element)
    terminal.textarea?.setAttribute("aria-label", "Interactive project terminal")
    const isOwner = () => {
      const state = useProjects.getState(), project = state.projects.find(item => item.id === session.project_id)
      // Canonical native root validation is authoritative; frontend additionally
      // rejects queued keystrokes when the user changes the selected project.
      return !disposed && !document.hidden && state.activeId === session.project_id && Boolean(capturedRoot) && project?.rootPath === capturedRoot
    }
    const input = terminal.onData(text => {
      if (!isOwner() || failed || !acceptingInput) return
      const count = new TextEncoder().encode(text).byteLength
      if (count > 16384 || pendingBytes + count > 65536) { report.current("Terminal input is too large. Paste smaller sections."); return }
      pendingBytes += count
      inputQueue = inputQueue.then(async () => { if (isOwner() && !failed && acceptingInput) await sendWorkspaceTerminalInput(session, text) })
        .catch(failure => { failed = true; if (!disposed) { terminal.options.disableStdin = true; report.current(String(failure)) } })
        .finally(() => { pendingBytes -= count })
    })
    const theme = () => {
      const computed = getComputedStyle(element)
      terminal.options.theme = { background: computed.backgroundColor, foreground: computed.color, cursor: computed.color,
        selectionBackground: computed.borderTopColor }
    }
    theme()
    const redraw = new MutationObserver(theme); redraw.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] })
    const fit = () => {
      if (!isOwner() || element.clientWidth < 40 || element.clientHeight < 40) return
      const canvas = document.createElement("canvas"), context = canvas.getContext("2d")
      if (!context) return
      context.font = `12px ${terminal.options.fontFamily}`
      const width = context.measureText("W").width || 8
      const cols = Math.max(20, Math.min(240, Math.floor((element.clientWidth - 32) / width)))
      const rows = Math.max(6, Math.min(100, Math.floor((element.clientHeight - 16) / (12 * 1.4))))
      if (terminal.cols !== cols || terminal.rows !== rows) {
        terminal.resize(cols, rows)
        if (acceptingInput && !failed) void resizeWorkspaceTerminal(session, cols, rows).catch(failure => { if (!disposed) report.current(String(failure)) })
      }
    }
    const resize = new ResizeObserver(fit); resize.observe(element); fit()
    const pump = async () => {
      if (!isOwner() || reading || failed || finished) return
      reading = true
      let delay = 100
      try {
        const output = await readWorkspaceTerminal(session, offset)
        if (!isOwner()) return
        if (output.truncated) { terminal.reset(); terminal.writeln("Earlier output exceeded the live buffer. The initial transcript is retained in run evidence.") }
        offset = output.next_offset
        if (output.bytes.length) await new Promise<void>(resolve => terminal.write(new Uint8Array(output.bytes), resolve))
        if (disposed) return
        acceptingInput = output.state === "running"
        terminal.options.disableStdin = !acceptingInput || document.hidden || failed
        if (output.error) report.current(output.error)
        finished = !acceptingInput && offset >= output.total_offset
        delay = offset < output.total_offset ? 0 : 100
      } catch (failure) { failed = true; if (!disposed) { terminal.options.disableStdin = true; report.current(String(failure)) } }
      finally { reading = false; if (isOwner() && !failed && !finished) timer = setTimeout(() => void pump(), delay) }
    }
    const visibility = () => {
      if (timer) { clearTimeout(timer); timer = undefined }
      terminal.options.disableStdin = document.hidden || !acceptingInput || failed
      if (!document.hidden) { fit(); void pump() }
    }
    document.addEventListener("visibilitychange", visibility)
    void pump()
    return () => { disposed = true; if (timer) clearTimeout(timer); document.removeEventListener("visibilitychange", visibility); input.dispose(); resize.disconnect(); redraw.disconnect(); terminal.dispose() }
  }, [session.session_id, session.project_id, session.project_root])
  return <div className="workspace-terminal" ref={host} role="group" aria-label="Project terminal output and input" />
}
