import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { IntelligentUIRenderer } from "../../src/components/intelligent-ui"
import { WatermelonBentoCard } from "../../src/surfaces/console/BenchoWatermelonPrimitives"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

const source = `$amount = 7
$done = false
$tab = "First"
base = 7
copy = @CopyToClipboard($amount)
root = Col([Text(@Add(base, base)), Slider($amount, 0, 20, 1, "Amount"), Button("Copy amount", copy), Button("Set done", $done), Text($done), Button("Unsupported", @Launch("tool")), Flashcard("What is seven plus seven?", "Fourteen", "Arithmetic"), Table(["Name", "Value"], [["Beta", 2], ["Alpha", 1]]), SegmentedControl($tab, ["First", "Second"], "Choice"), Celebration("Saved", "Your work is ready.")])`

function Fixture() {
  const [code, setCode] = useState(source)
  const [streaming, setStreaming] = useState(false)
  const [mounted, setMounted] = useState(true)
  return <div className="friday-workspace h-screen flex flex-col"><main className="w-full overflow-y-auto p-4">
    <label className="block">Generated source<textarea aria-label="Generated source" className="block w-full" value={code} onChange={event => setCode(event.target.value)} /></label>
    <label><input type="checkbox" checked={streaming} onChange={event => setStreaming(event.target.checked)} /> Streaming source</label>
    <button type="button" onClick={() => setMounted(value => !value)}>{mounted ? "Unmount generated view" : "Mount generated view"}</button>
    <WatermelonBentoCard className="p-4"><h1>Generated UI regression</h1></WatermelonBentoCard>
    {mounted && <IntelligentUIRenderer code={code} streaming={streaming} />}
  </main></div>
}

createRoot(document.getElementById("root")!).render(<Fixture />)
