import { createRoot } from "react-dom/client"
import { MapViewPrimitive } from "../../src/components/intelligent-ui/primitives/DataVisuals"
import "../../src/styles/theme.css"

const host = document.getElementById("root")
if (!host) throw new Error("Lazy map fixture host missing")
createRoot(host).render(<main className="p-8 max-w-4xl"><h1>Map loading fixture</h1><MapViewPrimitive markers={[]} title="Local map loading check" /></main>)
