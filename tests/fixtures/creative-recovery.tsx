import React from "react"
import { createRoot } from "react-dom/client"
import { CreativeTab } from "../../src/surfaces/console/CreativeTab"
import { newCreative } from "../../src/lib/creative/schema"
import { useCreative } from "../../src/lib/creative/store"
import { saveCreative, readCreativeDraft } from "../../src/lib/creative/storage"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
const first = await saveCreative(newCreative("Original project"), null)
const second = await saveCreative(newCreative("Other project"), null)
useCreative.setState({ documents: [first, second], document: first, ready: true, dirty: false, busy: false, view: "web", past: [], future: [] })
const fixture = {
  async conflict() { await saveCreative({ ...first, name: "Saved in another window" }, first.revision) },
  get state() { const s = useCreative.getState(); return { document: s.document, dirty: s.dirty, past: s.past.length, future: s.future.length } },
  recovery: readCreativeDraft,
  secondId: second.id,
}
declare global { interface Window { creativeRecovery: typeof fixture } }
window.creativeRecovery = fixture
createRoot(document.getElementById("root")!).render(<div className="friday-workspace h-screen"><CreativeTab /></div>)
