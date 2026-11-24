import { useEffect, useRef, useState } from "react"
import * as THREE from "three"
import { OrbitControls } from "three/addons/controls/OrbitControls.js"
import { TransformControls } from "three/addons/controls/TransformControls.js"
import { Plus, Upload, Download, Copy, Trash2, Focus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useCreative } from "@/lib/creative/store"
import { buildScene, disposeScene, exportGlb, newSceneObject, readGlb } from "@/lib/creative/scene"
import { downloadBlob } from "@/lib/creative/archive"
import type { SceneObject } from "@/lib/creative/schema"
import { StudioToolbar } from "./StudioToolbar"

type Mode = "translate" | "rotate" | "scale"
type Viewer = { scene: THREE.Scene; root: THREE.Group; camera: THREE.PerspectiveCamera; orbit: OrbitControls; transform: TransformControls; render: () => void; renderer: THREE.WebGLRenderer }
export function SceneStudio() {
  const doc = useCreative(s => s.document)!, edit = useCreative(s => s.edit), activation = useCreative(s => s.activation)
  const [selected, setSelected] = useState<string>(), [geometry, setGeometry] = useState<SceneObject["geometry"]>("box"), [mode, setMode] = useState<Mode>("translate"), [issue, setIssue] = useState<string | null>(null), [busy, setBusy] = useState(false), [version, setVersion] = useState(0)
  const host = useRef<HTMLDivElement>(null), file = useRef<HTMLInputElement>(null), viewer = useRef<Viewer | null>(null), selection = useRef(selected)
  selection.current = selected
  const current = doc.scene.objects.find(o => o.id === selected)
  const patch = (update: (object: SceneObject) => SceneObject) => { if (current) edit(d => ({ ...d, scene: { ...d.scene, objects: d.scene.objects.map(o => o.id === current.id ? update(o) : o) } })) }
  useEffect(() => {
    if (!host.current) return
    const element = host.current
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false }) } catch { setIssue("3D needs WebGL. Your project remains editable in the inspector; enable hardware acceleration and reopen this editor."); return }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); element.appendChild(renderer.domElement)
    renderer.domElement.setAttribute("aria-label", "Interactive 3D viewport")
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(45, 1, 0.01, 10000), root = new THREE.Group()
    camera.position.set(5, 4, 6); scene.add(root, new THREE.HemisphereLight(0xffffff, 0x363938, 2.5))
    const light = new THREE.DirectionalLight(0xffffff, 3); light.position.set(4, 8, 6); scene.add(light)
    scene.add(new THREE.GridHelper(20, 20, 0x777b79, 0x3e4340))
    const orbit = new OrbitControls(camera, renderer.domElement); orbit.enableDamping = false
    const transform = new TransformControls(camera, renderer.domElement); scene.add(transform.getHelper())
    const render = () => { if (!document.hidden) renderer.render(scene, camera) }
    orbit.addEventListener("change", render); transform.addEventListener("change", render)
    transform.addEventListener("dragging-changed", event => { orbit.enabled = !event.value })
    transform.addEventListener("mouseUp", () => {
      const object = transform.object, id = selection.current
      if (!object || !id) return
      const position = object.position.toArray(), rotation: [number, number, number] = [object.rotation.x, object.rotation.y, object.rotation.z], scale = object.scale.toArray().map(v => Math.max(0.001, Math.min(1000, v))) as [number, number, number]
      useCreative.getState().edit(d => ({ ...d, scene: { ...d.scene, objects: d.scene.objects.map(o => o.id === id ? { ...o, position, rotation, scale } : o) } }))
    })
    const resize = () => { const { width, height } = element.getBoundingClientRect(); if (!width || !height) return; camera.aspect = width / height; camera.updateProjectionMatrix(); renderer.setSize(width, height); render() }
    const observer = new ResizeObserver(resize); observer.observe(element)
    const ray = new THREE.Raycaster(), point = new THREE.Vector2()
    let down: [number, number] = [0, 0]
    const pointerDown = (e: PointerEvent) => { down = [e.clientX, e.clientY] }
    const pointerUp = (e: PointerEvent) => {
      if (e.button !== 0 || transform.dragging || Math.hypot(e.clientX-down[0],e.clientY-down[1]) > 4) return
      const rect = renderer.domElement.getBoundingClientRect(); point.set((e.clientX-rect.left)/rect.width*2-1, -(e.clientY-rect.top)/rect.height*2+1); ray.setFromCamera(point, camera)
      const hit = ray.intersectObjects(viewer.current?.root.children ?? [], true)[0]
      let object: THREE.Object3D | null = hit?.object ?? null
      while (object && typeof object.userData.creativeId !== "string") object = object.parent
      if (object) setSelected(object.userData.creativeId as string)
    }
    const lost = (event: Event) => { event.preventDefault(); setIssue("The graphics device was interrupted. Reopen 3D Studio to restore the viewport; your edits are retained.") }
    renderer.domElement.addEventListener("webglcontextlost", lost); renderer.domElement.addEventListener("pointerdown", pointerDown); renderer.domElement.addEventListener("pointerup", pointerUp)
    document.addEventListener("visibilitychange", render)
    viewer.current = { scene, root, camera, orbit, transform, render, renderer }; setVersion(v => v+1); resize()
    return () => { observer.disconnect(); document.removeEventListener("visibilitychange", render); transform.dispose(); orbit.dispose(); disposeScene(scene); renderer.dispose(); renderer.domElement.remove(); viewer.current = null }
  }, [])
  useEffect(() => {
    const v = viewer.current; if (!v) return
    let cancelled = false
    v.scene.background = new THREE.Color(doc.scene.background)
    void buildScene(doc).then(root => {
      if (cancelled) { disposeScene(root); return }
      v.transform.detach(); v.scene.remove(v.root); disposeScene(v.root); v.root = root; v.scene.add(root)
      const object = root.children.find(o => o.userData.creativeId === selection.current && o.visible)
      if (object) v.transform.attach(object)
      v.render(); setIssue(null)
    }).catch(error => { if (!cancelled) setIssue(String(error)) })
    return () => { cancelled = true }
  }, [doc.scene, doc.assets, doc.id, version])
  useEffect(() => { const v = viewer.current; if (!v) return; v.transform.setMode(mode); const object = v.root.children.find(o => o.userData.creativeId === selected && o.visible); if (object) v.transform.attach(object); else v.transform.detach(); v.render() }, [selected, mode, version])
  const add = (object: SceneObject) => { edit(d => ({ ...d, scene: { ...d.scene, objects: [...d.scene.objects, object] } })); setSelected(object.id) }
  const importModel = async (file: File) => {
    setBusy(true)
    try { if(file.size > 32_000_000)throw new Error("Use an embedded GLB model under 32 MB"); const owner = doc.id, model = await readGlb(await file.arrayBuffer()); disposeScene(model); if (useCreative.getState().document?.id !== owner || useCreative.getState().activation !== activation) throw new Error("Project changed during import"); const assetId = await useCreative.getState().addAsset(file); if (useCreative.getState().document?.id !== owner || useCreative.getState().activation !== activation) throw new Error("Project changed during import"); add({ ...newSceneObject("imported", file.name.slice(0, 120)), assetId, position: [0, 0, 0], color: "#ffffff" }); setIssue(null) } catch (e) { setIssue(String(e)) } finally { setBusy(false) }
  }
  const exportModel = async () => { setBusy(true); try { downloadBlob(await exportGlb(doc), `${doc.name}.glb`); setIssue(null) } catch (e) { setIssue(String(e)) } finally { setBusy(false) } }
  const focus = () => { const v = viewer.current; if (!v) return; const bounds = new THREE.Box3().setFromObject(v.root); if (bounds.isEmpty()) return; const center = bounds.getCenter(new THREE.Vector3()), distance = Math.max(2, bounds.getSize(new THREE.Vector3()).length()*1.3); v.orbit.target.copy(center); v.camera.position.copy(center).add(new THREE.Vector3(distance, distance*0.65, distance)); v.orbit.update(); v.render() }
  return <div className="studio-editor"><StudioToolbar><select aria-label="New geometry" value={geometry} onChange={e => setGeometry(e.target.value as SceneObject["geometry"])}>{["box","sphere","cylinder","torus","plane"].map(g => <option key={g}>{g}</option>)}</select><Button size="sm" variant="outline" disabled={doc.scene.objects.length >= 128 || busy} onClick={() => add(newSceneObject(geometry))}><Plus size={14} />Add object</Button>{(["translate","rotate","scale"] as const).map(m => <Button key={m} size="sm" variant="ghost" aria-pressed={mode === m} onClick={() => setMode(m)}>{m === "translate" ? "Move" : m === "rotate" ? "Rotate" : "Scale"}</Button>)}<Button size="sm" variant="ghost" onClick={focus}><Focus size={14} />Frame scene</Button><Button size="sm" variant="outline" disabled={busy || doc.scene.objects.length >= 128} onClick={() => file.current?.click()}><Upload size={14} />Import GLB</Button><Button size="sm" variant="outline" disabled={busy || !doc.scene.objects.length} onClick={() => void exportModel()}><Download size={14} />{busy ? "Working…" : "Export GLB"}</Button><input ref={file} type="file" hidden accept=".glb" onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importModel(f) }} /></StudioToolbar>
    <div className="studio-editor-grid"><div ref={host} className="studio-canvas studio-scene-view" />
    <aside className="studio-inspector"><h3>Scene layers</h3><div className="studio-layer-list">{doc.scene.objects.map(o => <button key={o.id} aria-pressed={selected === o.id} onClick={() => setSelected(o.id)}>{o.name}{!o.visible ? " · hidden" : ""}</button>)}</div>{!doc.scene.objects.length && <p className="studio-hint">Add a shape or import an embedded GLB. Drag to orbit; scroll to zoom.</p>}
    <label>Scene background<input type="color" value={doc.scene.background} onChange={e => edit(d => ({ ...d, scene: { ...d.scene, background: e.target.value } }))} /></label>
    {current && <><h3>Object properties</h3><label>Name<input value={current.name} maxLength={120} onChange={e => patch(o => ({ ...o, name: e.target.value || "Object" }))} /></label><label className="studio-checkbox"><input type="checkbox" checked={current.visible} onChange={e => patch(o => ({ ...o, visible: e.target.checked }))} />Visible</label>{(["position","rotation","scale"] as const).map(field => <fieldset className="studio-vector" key={field}><legend>{field === "rotation" ? "Rotation (degrees)" : field}</legend>{["X","Y","Z"].map((axis, i) => <label key={axis}>{axis}<input aria-label={`${field} ${axis}`} type="number" step={field === "rotation" ? 5 : 0.1} value={Number((current[field][i] * (field === "rotation" ? 180/Math.PI : 1)).toFixed(3))} onChange={e => { const value=e.target.valueAsNumber; if (!Number.isFinite(value)) return; patch(o => { const vector=[...o[field]] as [number,number,number]; vector[i]=value*(field === "rotation" ? Math.PI/180 : 1); return { ...o, [field]:vector } }) }} /></label>)}</fieldset>)}<label>Material color<input type="color" value={current.color} onChange={e => patch(o => ({ ...o, color: e.target.value }))} /></label>{(["metalness","roughness"] as const).map(field => <label key={field}>{field}<input type="range" min={0} max={1} step={0.05} value={current[field]} onChange={e => patch(o => ({ ...o, [field]:e.target.valueAsNumber }))} /></label>)}<div className="studio-actions"><Button size="sm" variant="outline" disabled={doc.scene.objects.length >= 128} onClick={() => add({ ...current, id:crypto.randomUUID(), name:`${current.name.slice(0,108)} copy`, position:[current.position[0]+1,current.position[1],current.position[2]] })}><Copy size={14} />Duplicate</Button><Button size="sm" variant="ghost" onClick={() => { edit(d => ({ ...d, scene:{ ...d.scene, objects:d.scene.objects.filter(o => o.id !== current.id) } })); setSelected(undefined) }}><Trash2 size={14} />Delete</Button></div></>}
    {issue && <p role="alert" className="studio-error">{issue}</p>}<p className="studio-hint">The viewport redraws on edits and camera movement. GLB exports visible geometry and materials.</p></aside></div></div>
}
