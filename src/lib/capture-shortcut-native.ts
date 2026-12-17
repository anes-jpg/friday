import { Channel, invoke } from "@tauri-apps/api/core"
import type { CaptureShortcutAdapter } from "./capture-shortcut"

type NativeEvent = { owner: string; state: "Pressed" | "Released" }

/** A native page claim replaces only FRIDAY's capture lease, never unrelated keys. */
export function createNativeCaptureAdapterLoader(): () => Promise<CaptureShortcutAdapter> {
  let session: Promise<string> | undefined
  const claim = () => {
    if (!session) session = invoke<string>("capture_shortcut_claim").catch(failure => { session = undefined; throw failure })
    return session
  }
  return async () => {
    const current = await claim(), owner = crypto.randomUUID()
    let channel: Channel<NativeEvent> | undefined
    return {
      async register(shortcut, pressed) {
        channel = new Channel<NativeEvent>()
        channel.onmessage = event => { if (event.owner === owner) pressed({ state: event.state }) }
        await invoke("capture_shortcut_register", { session: current, owner, shortcut, handler: channel })
      },
      async unregister() { await invoke("capture_shortcut_release", { session: current, owner }); channel = undefined },
    }
  }
}
