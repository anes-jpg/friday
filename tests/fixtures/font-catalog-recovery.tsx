import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { mockIPC } from "@tauri-apps/api/mocks"
import "../../src/styles/theme.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/brand-studio.css"

const calls: string[] = []
mockIPC(async command => {
  calls.push(command)
  if (command !== "font_library_catalog") throw new Error("Unexpected font recovery fixture command: " + command)
  const response = await fetch("/scratch/font-library-2026-11-25/catalog.json")
  if (!response.ok) throw new Error("Fixture catalog is unavailable.")
  return response.json()
})
const { BrandFontLibrary } = await import("../../src/components/project/BrandFontLibrary")
const { Button } = await import("../../src/components/ui/button")
Object.assign(window, { fontCatalogFixture: { calls } })

function Fixture() {
  const [open, setOpen] = useState(false)
  return <main className="mx-auto flex max-w-3xl flex-col gap-6 p-6">
    <h1>Font collection recovery</h1>
    <Button type="button" variant="outline" aria-expanded={open} onClick={() => setOpen(value => !value)}>Browse installed font collection</Button>
    {open && <BrandFontLibrary disabled={false} onChoose={() => { throw new Error("This recovery check must not import originals.") }} />}
  </main>
}
const host = document.getElementById("root")
if (!host) throw new Error("Font recovery fixture host is missing")
createRoot(host).render(<Fixture />)
