import { useState } from "react"
import { createRoot } from "react-dom/client"
import { SmoothScroll } from "../../src/components/providers/SmoothScroll"
import { Slider } from "../../src/components/ui/slider"
import { SliderPrimitive } from "../../src/components/intelligent-ui/primitives/Controls"
import { MapTimelineScrubber } from "../../src/components/map/MapTimelineScrubber"
import { FridayMapCanvas } from "../../src/components/map/FridayMapCanvas"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

document.documentElement.dataset.theme = new URLSearchParams(location.search).get("theme") === "bright" ? "bright" : "dark"
function Fixture() {
  const [value, setValue] = useState(40)
  const [time, setTime] = useState(50_000)
  const [selected, setSelected] = useState(false)
  const [camera, setCamera] = useState({ center: [3.0588, 36.7538] as [number, number], zoom: 13 })
  if (new URLSearchParams(location.search).get("mode") === "map") return <main className="h-dvh"><FridayMapCanvas center={camera.center} zoom={camera.zoom} stylePreset="carbon" markers={[{ id: "test-place", title: "Fixture place", lat: 36.754, lng: 3.059, active: selected }]} onMarkerClick={() => { setSelected(true); setCamera({ center: [3.059, 36.754], zoom: 16 }) }} onViewportChange={viewport => setCamera({ center: viewport.center, zoom: viewport.zoom })} /><output className="absolute left-8 top-8 z-40 bg-black p-4 text-white" aria-label="Controlled map zoom">{camera.zoom.toFixed(1)}</output></main>
  return <main className="grid h-dvh grid-cols-2 gap-8 bg-[hsl(var(--canvas))] p-8 text-[hsl(var(--ink))]">
    <section className="flex min-h-0 flex-col gap-4">
      <h1>Isolated desktop interaction fixture</h1>
      <Slider aria-label="Single value" value={[value]} onValueChange={next => setValue(next[0])} />
      <Slider aria-label="Default value" />
      <SliderPrimitive label="Preview strength" value={value} onChange={setValue} />
      <output aria-label="Selected strength">{value}</output>
      <button onClick={() => setTime(80_000)}>External timeline update</button>
      <MapTimelineScrubber currentTime={time} minTime={0} maxTime={100_000} onTimeChange={setTime} />
      <MapTimelineScrubber />
    </section>
    <SmoothScroll className="min-h-0 rounded-2xl border p-4" showScrollbar>
      <h2>Native scrollbar and nested scrolling</h2>
      <div data-testid="nested-scroll" className="h-32 overflow-y-auto border p-4"><div className="h-[600px]">Scroll this nested region independently.</div></div>
      <div className="h-[2600px]">Long document for scrollbar, wheel and keyboard checks.</div>
    </SmoothScroll>
  </main>
}
createRoot(document.getElementById("root")!).render(<Fixture />)
