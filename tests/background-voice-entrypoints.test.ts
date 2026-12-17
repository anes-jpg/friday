import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const nativeSource = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8")
const appSource = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8")

function section(source: string, start: string, end: string): string {
  const startIndex = source.indexOf(start)
  const endIndex = source.indexOf(end, startIndex + start.length)
  if (startIndex < 0 || endIndex < 0) throw new Error(`Missing voice entry point: ${start}`)
  return source.slice(startIndex, endIndex)
}

// These source contracts guard native dispatch while Windows input checks are separate.
describe("outside-app voice entry points", () => {
  it("dispatches both native voice edges without activating the main window", () => {
    const voice = section(nativeSource, "if is_alt_shift || is_alt_space {", "if let Ok(alt_shift_space)")
    expect(voice).toContain('app.get_webview_window("main")')
    expect(voice).toContain('bar.emit("global-shortcut-voice-toggle", "pressed")')
    expect(voice).toContain('bar.emit("global-shortcut-voice-toggle", "released")')
    expect(voice).toContain("ShortcutState::Released")
    expect(voice).not.toMatch(/\.(?:show|unminimize|set_focus)\s*\(/)
  })

  it("changes dictation mode without activating the main window", () => {
    const dictation = section(nativeSource, "if let Ok(alt_shift_d)", ".build(),")
    expect(dictation).toContain('bar.emit("global-shortcut-dictation", "toggle")')
    expect(dictation).not.toMatch(/\.(?:show|unminimize|set_focus)\s*\(/)
  })

  it("starts wake-word capture without opening FRIDAY", () => {
    const wake = section(appSource, '>("friday://wake-word-detected", () => {', "}).then(register);")
    expect(wake).toContain("startVoiceCapture();")
    expect(wake).not.toMatch(/invokeCommand\(\s*["'](?:show_main_window|show_console|show_bar)["']/)
  })

  it("keeps explicit console navigation able to restore and focus FRIDAY", () => {
    const consoleShortcut = section(nativeSource, "if let Ok(alt_shift_space)", "if let Ok(alt_shift_d)")
    expect(consoleShortcut).toContain("console.show()")
    expect(consoleShortcut).toContain("console.unminimize()")
    expect(consoleShortcut).toContain("console.set_focus()")
    expect(consoleShortcut).toContain('console.emit("global-shortcut-console", "toggle")')
  })

  it("keeps native press and release connected to capture start and stop", () => {
    const handler = section(appSource, "const handleVoiceToggleShortcut", 'listen<string>("global-shortcut-voice-toggle"')
    expect(handler).toContain('voiceShortcut.press("native", useFriday.getState().orb === "listening")')
    expect(handler).toContain('voiceShortcut.release("native")')
    expect(handler).toContain('if (action === "start") startVoiceCapture();')
    expect(handler).toContain('if (action === "stop") stopVoiceCapture();')
    expect(handler).not.toMatch(/document\.(?:hidden|visibilityState)|isVisible\s*\(/)
  })
})
