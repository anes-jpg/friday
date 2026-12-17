import { useState } from "react"
import { createRoot } from "react-dom/client"
import { NumberTicker } from "@/components/magic/number-ticker"
import { useSettings } from "@/lib/settings"
import type { MotionPreference } from "@/lib/motion-preference"

function setMotion(preference: MotionPreference) {
  useSettings.setState(state => {
    const appearance = { ...state.saved.appearance, motion: preference, reducedMotion: preference === "reduced" }
    return { saved: { ...state.saved, appearance }, draft: { ...state.draft, appearance } }
  })
}

const initialPreference = new URLSearchParams(location.search).get("motion")
if (initialPreference === "system" || initialPreference === "full" || initialPreference === "reduced") {
  setMotion(initialPreference)
}

function NumberTickerFixture() {
  const preference = useSettings(state => state.saved.appearance.motion ?? "system")
  const [value, setValue] = useState(10_000)

  return (
    <main>
      <p>Motion preference: <output data-testid="motion-preference">{preference}</output></p>
      <button type="button" onClick={() => setMotion("system")}>System</button>
      <button type="button" onClick={() => setMotion("full")}>Full</button>
      <button type="button" onClick={() => setMotion("reduced")}>Reduced</button>
      <button type="button" onClick={() => setValue(current => current + 10_000)}>Change value</button>
      <p>Count up: <NumberTicker id="ticker-up" value={value} /></p>
      <p>Count down: <NumberTicker id="ticker-down" direction="down" value={500} startValue={100} /></p>
      <p>Decimal: <NumberTicker id="ticker-decimal" value={14.25} decimalPlaces={2} /></p>
    </main>
  )
}

createRoot(document.getElementById("root")!).render(<NumberTickerFixture />)
