import { useEffect, useRef, useState } from "react"
import { Download, ImagePlus, Package, X } from "lucide-react"
import { strToU8, zipSync } from "fflate"
import { Button } from "@/components/ui/button"
import { brandBoardSchema, type BrandBoard } from "@/lib/brand-board"
import { withBrandAssetImports, loadBrandAsset } from "@/lib/brand-board-assets"
import { BRAND_MOCKUP_TEMPLATES, exportBrandMockupPng, renderBrandMockup, type MockupSourceRole, type MockupTemplateId } from "@/lib/brand-mockups"
import type { BrandKit } from "@/lib/brand-kit"
import { downloadBlob } from "@/lib/creative/archive"
import { checkFinishedMockupFiles, exportFinishedMockupSet, prepareMockupArtworkKit } from "@/lib/brand-mockup-kit"
import { openBrowserSession } from "@/lib/browser-session"
import { RealMockupLibrary } from "./RealMockupLibrary"
import { readLocalMockupTemplate } from "@/lib/local-mockup-templates"
import { REAL_MOCKUP_SOURCES } from "@/lib/brand-mockup-sources"
import "@/styles/brand-mockups.css"

export function BrandMockupStudio({ value, board, disabled, onChange, onBusyChange }: { value: BrandKit; board: BrandBoard; disabled: boolean; onChange: (value: BrandKit) => boolean | void; onBusyChange: (busy: boolean) => void }) {
  const [mode, setMode] = useState<"real" | "photo">("real")
  const [selected, setSelected] = useState<MockupTemplateId>("storefront")
  const [source, setSource] = useState<MockupSourceRole>("logo")
  const [busy, setBusy] = useState(false), [preparing, setPreparing] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("")
  const canvas = useRef<HTMLCanvasElement>(null), operation = useRef<AbortController | null>(null), alive = useRef(true), current = useRef({ value, board, disabled })
  current.current = { value, board, disabled }
  const template = BRAND_MOCKUP_TEMPLATES.find(item => item.id === selected)!
  const artwork = source.startsWith("application:") ? board.applications?.[Number(source.split(":")[1])] : board[source as "logo" | "screenshot" | "texture"]
  const sources: Array<{ id: MockupSourceRole; name: string }> = [
    ...(board.logo ? [{ id: "logo" as const, name: `Logo · ${board.logo.name}` }] : []),
    ...(board.screenshot ? [{ id: "screenshot" as const, name: `Screen · ${board.screenshot.name}` }] : []),
    ...(board.texture ? [{ id: "texture" as const, name: `Campaign artwork · ${board.texture.name}` }] : []),
    ...(board.applications || []).map((asset, index) => ({ id: `application:${index}` as MockupSourceRole, name: `Application ${index + 1} · ${asset.name}` })),
  ]
  const locked = disabled || busy
  useEffect(() => { alive.current = true; return () => { alive.current = false; operation.current?.abort(); onBusyChange(false) } }, [onBusyChange])
  useEffect(() => {
    if (!artwork && sources.length) setSource(sources[0].id)
  }, [artwork, sources.map(item => item.id).join(":" )])
  useEffect(() => {
    if (mode !== "photo" || !artwork) { setPreparing(false); setError(""); return }
    const controller = new AbortController()
    setPreparing(true); setError("")
    if (canvas.current) canvas.current.width = canvas.current.width
    void renderBrandMockup(canvas.current!, { board, name: value.name }, selected, source, loadBrandAsset, controller.signal).then(() => {
      if (!controller.signal.aborted) setPreparing(false)
    }).catch(failure => { if (!controller.signal.aborted) { setPreparing(false); setError(String(failure)) } })
    return () => controller.abort()
  }, [board, value.name, selected, source, artwork, mode])
  const select = (id: MockupTemplateId) => {
    setSelected(id); setNotice("")
    if ((id === "phone" || id === "laptop") && board.screenshot) setSource("screenshot")
    else if (board.logo) setSource("logo")
  }
  const run = async (work: (signal: AbortSignal, snapshot: { value: BrandKit; board: BrandBoard }, check: () => void) => Promise<string>) => {
    if (locked || operation.current) return
    const controller = new AbortController(), snapshot = current.current, fingerprint = JSON.stringify(snapshot.value)
    operation.current = controller; setBusy(true); onBusyChange(true); setError(""); setNotice("")
    const check = () => {
      if (!alive.current || controller.signal.aborted) throw new DOMException("Mockup operation cancelled", "AbortError")
      if (current.current.disabled || current.current.board.assetNamespace !== snapshot.board.assetNamespace || JSON.stringify(current.current.value) !== fingerprint) throw new Error("The brand changed while preparing mockups. Your newer draft was kept; try again.")
    }
    try { const message = await work(controller.signal, snapshot, check); if (alive.current && !controller.signal.aborted) setNotice(message) }
    catch (failure) { if (alive.current && (!controller.signal.aborted || failure instanceof AggregateError)) setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { if (operation.current === controller) operation.current = null; if (alive.current) { setBusy(false); onBusyChange(false) } }
  }
  const exportOne = () => void run(async (signal, snapshot, check) => {
    const blob = await exportBrandMockupPng({ board: snapshot.board, name: snapshot.value.name }, selected, source, loadBrandAsset, signal)
    check(); downloadBlob(blob, `brand-mockup-${selected}.png`)
    return `${template.name} exported at ${template.width} × ${template.height}.`
  })
  const retainOne = () => void run(async (signal, snapshot, check) => withBrandAssetImports(signal, async (importAsset, publish) => {
    if ((snapshot.board.applications?.length || 0) >= 6) throw new Error("Remove an application image before adding this mockup, or export the PNG separately.")
    const blob = await exportBrandMockupPng({ board: snapshot.board, name: snapshot.value.name }, selected, source, loadBrandAsset, signal)
    check()
    const asset = await importAsset(snapshot.board, "application", new File([blob], `brand-mockup-${selected}.png`, { type: "image/png" }))
    check()
    const next = { ...snapshot.value, board: brandBoardSchema.parse({ ...snapshot.board, applications: [...(snapshot.board.applications || []), asset], assetImports: snapshot.board.assetImports + 1 }) }
    publish(() => onChange(next))
    return `${template.name} added to application images. Save the brand to keep this revision.`
  }))
  const makeSet = (retain: boolean) => void run(async (signal, snapshot, check) => withBrandAssetImports(signal, async (importAsset, publish) => {
    const count = BRAND_MOCKUP_TEMPLATES.length
    if (retain && (snapshot.board.applications?.length || 0) + count > 6) throw new Error("Keep four application slots free for a mockup set. Export the ZIP to keep a separate set.")
    if (retain && snapshot.board.assetImports + count > 128) throw new Error("This brand has reached its asset storage limit. Export the ZIP to keep these mockups.")
    const files: Record<string, Uint8Array> = {}, applications = [...(snapshot.board.applications || [])]
    let nextBoard = snapshot.board
    for (const item of BRAND_MOCKUP_TEMPLATES) {
      check()
      const role: MockupSourceRole = (item.id === "phone" || item.id === "laptop") && snapshot.board.screenshot ? "screenshot" : snapshot.board.logo ? "logo" : source
      const blob = await exportBrandMockupPng({ board: snapshot.board, name: snapshot.value.name }, item.id, role, loadBrandAsset, signal)
      check()
      const name = `brand-mockup-${item.id}.png`
      if (retain) {
        const asset = await importAsset(nextBoard, "application", new File([blob], name, { type: "image/png" }))
        check(); applications.push(asset); nextBoard = brandBoardSchema.parse({ ...nextBoard, applications, assetImports: nextBoard.assetImports + 1 })
      } else files[name] = new Uint8Array(await blob.arrayBuffer())
    }
    check()
    if (retain) { publish(() => onChange({ ...snapshot.value, board: nextBoard })); return "Four photographic mockups added to application images. Save the brand to keep this revision." }
    files["sources.json"] = strToU8(JSON.stringify({ brand: snapshot.value.name, templates: BRAND_MOCKUP_TEMPLATES.map(item => ({ id: item.id, source: item.source })) }, null, 2))
    downloadBlob(new Blob([zipSync(files, { level: 0 }).slice().buffer as ArrayBuffer], { type: "application/zip" }), "brand-photographic-mockups.zip")
    return "Phone, laptop, billboard and storefront mockups exported with photography source notes."
  }))
  return <section className="brand-mockup-studio" aria-label="Brand mockup studio" aria-busy={busy || preparing} data-preview-state={preparing ? "loading" : error ? "error" : artwork ? "ready" : "empty"}>
    <div className="brand-mockup-mode" role="group" aria-label="Mockup workflow"><button type="button" disabled={locked} aria-pressed={mode === "real"} onClick={() => { setMode("real"); setError(""); setNotice("") }}>Real mockup templates</button><button type="button" disabled={locked} aria-pressed={mode === "photo"} onClick={() => { setMode("photo"); setError(""); setNotice("") }}>Quick photo scenes</button></div>
    {mode === "real" ? <RealMockupLibrary board={board} locked={locked}
      onPrepareLocal={template => void run(async (signal, snapshot, check) => {
        const local = await readLocalMockupTemplate(template.id, signal)
        check()
        const blob = await prepareMockupArtworkKit(snapshot.value, snapshot.board, REAL_MOCKUP_SOURCES[0], loadBrandAsset, signal, local)
        check(); downloadBlob(blob, "brand-working-mockup-" + template.id.slice(0, 12) + ".zip")
        return "Local working kit exported with the original PSD, artwork and editing instructions. Keep this source kit out of client deliverables."
      })}
      onShowBoard={() => { if (!locked) onChange({ ...value, board: brandBoardSchema.parse({ ...board, layout: "campaign" }) }) }}
      onExportSet={() => void run(async (signal, snapshot, check) => { const blob = await exportFinishedMockupSet(snapshot.board, snapshot.value.name, loadBrandAsset, signal); check(); downloadBlob(blob, "brand-application-images.zip"); return "Finished application set exported with original images and file notes." })}
      onPrepare={item => void run(async (signal, snapshot, check) => {
        const blob = await prepareMockupArtworkKit(snapshot.value, snapshot.board, item, loadBrandAsset, signal)
        check(); downloadBlob(blob, `brand-artwork-${item.id}.zip`)
        return "Artwork kit exported with your original files and template instructions."
      })}
      onImport={files => void run(async (signal, snapshot, check) => withBrandAssetImports(signal, async (importAsset, publish) => {
        checkFinishedMockupFiles(snapshot.board, files)
        let nextBoard = snapshot.board
        for (const file of files) {
          check()
          const asset = await importAsset(nextBoard, "application", file)
          check()
          nextBoard = brandBoardSchema.parse({ ...nextBoard, applications: [...(nextBoard.applications || []), asset], assetImports: nextBoard.assetImports + 1 })
        }
        check(); publish(() => onChange({ ...snapshot.value, board: nextBoard }))
        return `${files.length} finished ${files.length === 1 ? "mockup added" : "mockups added"}. Save the brand to keep this revision.`
      }))}
      onOpen={url => void run(async (_signal, _snapshot, check) => { check(); await openBrowserSession(url); return "Template source opened in the browser." })}
      onDownload={asset => void run(async (signal, snapshot, check) => { const blob = await loadBrandAsset(snapshot.board.assetNamespace, asset, signal); check(); downloadBlob(blob, asset.name); return "Original mockup image exported." })}
      onRemove={asset => { if (!locked) onChange({ ...value, board: brandBoardSchema.parse({ ...board, applications: board.applications?.filter(item => item.id !== asset.id) }) }) }}
    /> : <>
    <header><div><span className="service-eyebrow">Quick composition</span><h4>Try your artwork on a photo.</h4><p>Simple perspective previews on four bundled photographs.</p></div><span className="service-status">Offline scenes</span></header>
    <div className="brand-mockup-scenes" role="group" aria-label="Photographic scenes">{BRAND_MOCKUP_TEMPLATES.map(item => <button type="button" key={item.id} disabled={locked} aria-pressed={selected === item.id} onClick={() => select(item.id)}><img src={item.photoUrl} alt={item.description} loading="lazy" /><span><strong>{item.name}</strong><small>{item.width} × {item.height}</small></span></button>)}</div>
    <div className="brand-mockup-workspace"><figure className="brand-mockup-preview">
      {artwork ? <canvas ref={canvas} aria-label={`${template.name} photographic mockup for ${value.name || "your brand"}`} /> : <img src={template.photoUrl} alt={template.description} />}
      <figcaption>{preparing ? "Applying artwork to the photographed surface…" : artwork ? `${template.name} · ${artwork.name}` : "Import your logo or screenshot in Board details to apply it here."}</figcaption>
    </figure><div className="brand-mockup-controls">
      <label>Artwork for this scene<select aria-label="Mockup artwork" value={sources.length ? source : ""} disabled={locked || !sources.length} onChange={event => setSource(event.target.value as MockupSourceRole)}>{!sources.length && <option value="">Import an original image first</option>}{sources.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <p>Devices use your screen image when available. Signs use your original logo. Choose a campaign image to fill the surface with a finished design.</p>
      <Button type="button" variant="outline" disabled={locked || preparing || !artwork || Boolean(error)} onClick={exportOne}><Download size={16} />Export this mockup</Button>
      <Button type="button" variant="outline" disabled={locked || preparing || !artwork || (board.applications?.length || 0) >= 6} onClick={retainOne}><ImagePlus size={16} />Add this to brand kit</Button>
      <Button type="button" variant="outline" disabled={locked || !artwork} onClick={() => makeSet(false)}><Package size={16} />Export all four as ZIP</Button>
      <Button type="button" variant="outline" disabled={locked || !artwork || (board.applications?.length || 0) > 2} onClick={() => makeSet(true)}><ImagePlus size={16} />Add four to brand kit</Button>
      {(board.applications?.length || 0) > 2 && <p>Export the set as ZIP, or remove application images to free four slots.</p>}
      <small>Photographic scenes are bundled for offline use. Source details accompany the ZIP export.</small>
    </div></div>
    </>}
    {busy && <div className="brand-mockup-progress"><p role="status">Preparing mockup files…</p><Button type="button" variant="ghost" onClick={() => { operation.current?.abort(); setNotice("Mockup operation cancelled.") }}><X size={16} />Cancel</Button></div>}
    {notice && <p className="service-notice" role="status">{notice}</p>}{error && <p className="project-error" role="alert">{error}</p>}
  </section>
}
