import { useEffect, useRef, useState } from "react"
import { ExternalLink, Maximize2, Minimize2, Monitor, PanelsTopLeft, RefreshCw, Smartphone } from "lucide-react"
import { Button } from "@/components/ui/button"
import { localPreviewSandbox, localPreviewUrl } from "@/lib/website-preview"
import "@/styles/website-preview-canvas.css"

type PreviewPage = { title: string; path: string }
type Props = { title: string; pages?: PreviewPage[] } & ({ url: string; html?: never } | { html: string; url?: never })
type Device = "responsive" | "desktop" | "mobile"

export function WebsitePreviewCanvas({ title, pages = [], url, html }: Props) {
  const [device, setDevice] = useState<Device>("responsive")
  const [expanded, setExpanded] = useState(false)
  const [revision, setRevision] = useState(0)
  const [entry, setEntry] = useState("")
  const [size, setSize] = useState({ width: 0, height: 0 })
  const dialog = useRef<HTMLDialogElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const expandButton = useRef<HTMLButtonElement>(null)
  const supportsFit = typeof CSS !== "undefined" && CSS.supports("transform", "scale(calc(400px / 1440px))")
  useEffect(() => {
    const node = viewport.current
    if (!node) return
    const observer = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect
      if (rect) setSize(previous => {
        const next = { width: Math.round(rect.width), height: Math.round(rect.height) }
        return previous.width === next.width && previous.height === next.height ? previous : next
      })
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useEffect(() => { const node = dialog.current; return () => { if (node?.open) node.close() } }, [])
  let source: string, sandbox = "allow-scripts", base = ""
  try {
    if (url) {
      base = localPreviewUrl(url, window.location.origin)
      sandbox = localPreviewSandbox(base, window.location.origin)
      source = entry ? localPreviewUrl(new URL(entry, base).href, window.location.origin) : base
    } else source = `data:text/html;charset=utf-8,${encodeURIComponent(html || "")}`
  } catch (failure) { return <p className="project-error" role="alert">{String(failure)}</p> }
  const collapse = () => {
    const node = dialog.current
    if (!node) return
    node.close(); node.show(); setExpanded(false); expandButton.current?.focus()
  }
  const toggle = () => {
    if (expanded) { collapse(); return }
    const node = dialog.current
    if (!node) return
    node.close(); node.showModal(); setExpanded(true); expandButton.current?.focus()
  }
  const dimensions = device === "desktop" ? "1440 × 900 · Fit" : device === "mobile" ? "390 × 844 · Fit" : `${size.width || "…"} × ${size.height || "…"} · Responsive`
  return <dialog open ref={dialog} className="website-canvas" data-device={device} aria-label={expanded ? "Expanded website preview" : "Website preview canvas"} aria-modal={expanded || undefined} role={expanded ? "dialog" : "region"} onCancel={event => { event.preventDefault(); collapse() }}>
    <header className="website-canvas-toolbar"><div className="website-canvas-identity"><span className="instrument-label">Website preview</span><strong title={title}>{title}</strong></div><div className="website-canvas-actions"><div className="website-canvas-devices" role="group" aria-label="Preview viewport"><Button variant="ghost" size="icon" aria-label="Responsive website preview" aria-pressed={device === "responsive"} onClick={() => setDevice("responsive")}><PanelsTopLeft size={16} /></Button><Button variant="ghost" size="icon" aria-label="Desktop website preview" title={supportsFit ? "1440 × 900, scaled to fit" : "Fixed viewport requires a current browser"} disabled={!supportsFit} aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")}><Monitor size={16} /></Button><Button variant="ghost" size="icon" aria-label="Mobile website preview" disabled={!supportsFit} aria-pressed={device === "mobile"} onClick={() => setDevice("mobile")}><Smartphone size={16} /></Button></div><Button variant="ghost" size="icon" aria-label="Refresh managed preview" onClick={() => setRevision(value => value + 1)}><RefreshCw size={16} /></Button><Button ref={expandButton} variant="outline" size="sm" aria-label={expanded ? "Collapse website preview" : "Expand website preview"} onClick={toggle}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}<span>{expanded ? "Collapse" : "Expand"}</span></Button>{base && <a className="website-canvas-open" href={source} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} /><span>Open website</span></a>}</div></header>
    <div className="website-canvas-address"><span className="website-canvas-url">{base ? new URL(base).origin : "Local HTML document"}</span>{pages.length > 0 && <label>Start at<select aria-label="Preview entry page" value={entry} onChange={event => setEntry(event.target.value)}><option value="">Home</option>{pages.filter(page => page.path !== "/").map(page => <option key={page.path} value={page.path}>{page.title}</option>)}</select></label>}<span className="website-canvas-dimensions" aria-live="polite">{dimensions}</span></div>
    <div className="website-canvas-stage"><div ref={viewport} className="website-canvas-viewport"><iframe key={`${source}:${revision}`} title={`${title} website preview`} src={source} sandbox={sandbox} referrerPolicy="no-referrer" /></div></div>
    <p className="website-canvas-note">Local preview · Does not publish your website.{base && " Open website for sign-in, clipboard and downloads."}</p>
  </dialog>
}
