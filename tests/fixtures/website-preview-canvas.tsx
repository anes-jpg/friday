import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { WebsitePreviewCanvas } from "../../src/components/project/WebsitePreviewCanvas"
import "../../src/styles/theme.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/website-builder.css"
import "./website-preview-canvas.css"

function Fixture() {
  const [documentMode, setDocumentMode] = useState(false)
  const target = new URLSearchParams(location.search).get("site") || "http://127.0.0.1:51830/"
  return <main className="preview-fixture"><header><h1>Preview verification</h1><button type="button" onClick={() => setDocumentMode(!documentMode)}>{documentMode ? "Use actual Next website" : "Use untrusted HTML document"}</button></header><div className="preview-fixture-layout"><aside>Project sidebar</aside><section className="website-builder"><div className="website-managed-preview">{documentMode ? <WebsitePreviewCanvas key="document" title="Untrusted HTML" html="<!doctype html><html><body><h1>Local document</h1></body></html>" /> : <WebsitePreviewCanvas key={target} title="The Jazzhole · Website" url={target} pages={[{ title: "Home", path: "/" }, { title: "Our story", path: "/story" }, { title: "Visit", path: "/visit" }]} />}</div></section><aside>AI work dock</aside></div></main>
}
createRoot(document.getElementById("root")!).render(<Fixture />)
