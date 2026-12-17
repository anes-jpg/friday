import { forwardRef, useEffect, useImperativeHandle, useRef } from "react"
import { BoxGeometry, BufferGeometry, Color, Float32BufferAttribute, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, OctahedronGeometry, PerspectiveCamera, Raycaster, Scene, SphereGeometry, Vector2, Vector3, WebGLRenderer } from "three"
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"
import { fitWorkMemoryCamera3D, placeWorkMemoryLabels3D } from "@/lib/work-memory-layout3d"
import type { WorkMemoryLabelCandidate3D, WorkMemoryLayout3D, WorkMemoryPosition3D } from "@/lib/work-memory-layout3d"
import type { WorkMemoryKind } from "@/lib/work-context-contract"

export interface WorkMemorySceneHandle {
  reset: () => void
  focus: (id: string) => void
  zoom: (direction: number) => void
  orbit: (horizontal: number, vertical: number) => void
}
interface Props {
  layout: WorkMemoryLayout3D
  selectedId?: string | null
  kindLabels: Record<WorkMemoryKind, string>
  onSelect: (id: string) => void
  onOpen?: (id: string) => void
  onUnavailable: () => void
  onReady: () => void
}
interface LabelHit { id: string; x: number; y: number; width: number; height: number }

/** Three r186, rendered on demand. No animation loop, damping, autorotation, or network assets. */
export const WorkMemoryScene3D = forwardRef<WorkMemorySceneHandle, Props>(function WorkMemoryScene3D(props, ref) {
  const host = useRef<HTMLDivElement>(null), overlay = useRef<HTMLCanvasElement>(null), palette = useRef<HTMLSpanElement>(null)
  const live = useRef(props), controlsApi = useRef<WorkMemorySceneHandle | null>(null), invalidate = useRef<() => void>(() => {})
  live.current = props
  useImperativeHandle(ref, () => ({ reset: () => controlsApi.current?.reset(), focus: id => controlsApi.current?.focus(id), zoom: direction => controlsApi.current?.zoom(direction), orbit: (horizontal, vertical) => controlsApi.current?.orbit(horizontal, vertical) }), [])
  useEffect(() => { invalidate.current() }, [props.selectedId])
  useEffect(() => {
    const element = host.current, labelsCanvas = overlay.current, colorElement = palette.current
    if (!element || !labelsCanvas || !colorElement) return
    const labelContext = labelsCanvas.getContext("2d")
    if (!labelContext) { live.current.onUnavailable(); return }
    const labels: CanvasRenderingContext2D = labelContext
    let renderer: WebGLRenderer
    try { renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" }) }
    catch { live.current.onUnavailable(); return }
    renderer.domElement.className = "work-memory-scene-webgl"
    renderer.domElement.setAttribute("aria-hidden", "true")
    element.prepend(renderer.domElement)
    const scene = new Scene(), camera = new PerspectiveCamera(48, 1, .1, props.layout.radius * 30 + 1000)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = false; controls.autoRotate = false; controls.enablePan = true
    controls.minDistance = Math.max(18, props.layout.radius * .2); controls.maxDistance = props.layout.radius * 9
    const geometry = new SphereGeometry(1.9, 12, 8), folderGeometry = new BoxGeometry(4.8, 3.6, 3.6), memoryGeometry = new OctahedronGeometry(2.6)
    const meshes = props.layout.positions.map(position => {
      const mesh = new Mesh(position.node.kind === "project" ? folderGeometry : position.node.kind === "memory" ? memoryGeometry : geometry, new MeshBasicMaterial())
      mesh.position.set(position.x, position.y, position.z); mesh.userData.recordId = position.node.id
      scene.add(mesh)
      return { position, mesh }
    })
    const positions = new Map(props.layout.positions.map(position => [position.node.id, position]))
    const lineGeometry = new BufferGeometry(), selectedGeometry = new BufferGeometry()
    const lineMaterial = new LineBasicMaterial({ transparent: true, opacity: .26 }), selectedMaterial = new LineBasicMaterial({ transparent: true, opacity: .85 })
    const lines = new LineSegments(lineGeometry, lineMaterial), selectedLines = new LineSegments(selectedGeometry, selectedMaterial)
    scene.add(lines, selectedLines)
    const raycaster = new Raycaster(), pointer = new Vector2()
    let width = 0, height = 0, ratio = 1, frame: number | null = null, disposed = false, intersecting = true, hovered: string | null = null
    let labelHits: LabelHit[] = [], pointerStart: { x: number; y: number } | null = null, dragged = false
    let colors = { ink: "rgb(244,246,242)", muted: "rgb(186,196,199)", plate: "rgb(23,33,38)", selected: "rgb(167,139,250)", line: "rgb(145,159,166)" }
    const colorCanvas = document.createElement("canvas"), colorContext = colorCanvas.getContext("2d", { willReadFrequently: true })
    colorCanvas.width = 1; colorCanvas.height = 1
    const rgb = (value: string, fallback: string) => {
      if (!colorContext || !value) return fallback
      colorContext.clearRect(0, 0, 1, 1); colorContext.fillStyle = value; colorContext.fillRect(0, 0, 1, 1)
      const data = colorContext.getImageData(0, 0, 1, 1).data
      return `rgb(${data[0]},${data[1]},${data[2]})`
    }
    const readColors = () => {
      const style = getComputedStyle(colorElement)
      colors = { ink: rgb(style.color, colors.ink), muted: rgb(style.outlineColor, colors.muted), plate: rgb(style.backgroundColor, colors.plate), selected: rgb(style.borderTopColor, colors.selected), line: rgb(style.caretColor, colors.line) }
      schedule()
    }
    const project = (position: { x: number; y: number; z: number }) => {
      const point = new Vector3(position.x, position.y, position.z).project(camera)
      return { x: (point.x + 1) * width / 2, y: (1 - point.y) * height / 2, visible: point.z > -1 && point.z < 1 && point.x > -1.15 && point.x < 1.15 && point.y > -1.15 && point.y < 1.15 }
    }
    const fitText = (text: string, maxWidth: number) => {
      if (labels.measureText(text).width <= maxWidth) return text
      let shortened = text
      while (shortened.length && labels.measureText(`${shortened}…`).width > maxWidth) shortened = shortened.slice(0, -1)
      return `${shortened}…`
    }
    const paintRecordLabel = (position: WorkMemoryPosition3D, x: number, y: number, labelWidth: number, labelHeight: number) => {
      const selected = position.node.id === live.current.selectedId, emphasized = selected || position.node.id === hovered
      labelHits.push({ id: position.node.id, x, y, width: labelWidth, height: labelHeight })
      labels.globalAlpha = emphasized ? 1 : .94
      labels.fillStyle = colors.plate; labels.strokeStyle = selected ? colors.selected : colors.line; labels.lineWidth = selected ? 1.5 : .7
      labels.beginPath(); labels.roundRect(x, y, labelWidth, labelHeight, 8); labels.fill(); labels.stroke()
      labels.textBaseline = "top"; labels.textAlign = "left"; labels.fillStyle = colors.ink; labels.font = "600 12px Manrope, sans-serif"
      labels.fillText(fitText(position.node.title, labelWidth - 20), x + 10, y + 7)
      labels.fillStyle = colors.muted; labels.font = "12px Manrope, sans-serif"
      labels.fillText(fitText(`${live.current.kindLabels[position.node.kind]}${position.node.coreMemory ? " · Core" : !position.node.available ? " · Unavailable" : ""}`, labelWidth - 20), x + 10, y + 25)
      labels.globalAlpha = 1
    }
    const paintGroupLabel = (text: string, x: number, y: number, labelWidth: number, labelHeight: number) => {
      labels.globalAlpha = .88; labels.fillStyle = colors.plate; labels.strokeStyle = colors.line; labels.lineWidth = .7
      labels.beginPath(); labels.roundRect(x, y, labelWidth, labelHeight, labelHeight / 2); labels.fill(); labels.stroke()
      labels.fillStyle = colors.muted; labels.font = "600 11px Manrope, sans-serif"; labels.textAlign = "center"; labels.textBaseline = "middle"
      labels.fillText(fitText(text, labelWidth - 16), x + labelWidth / 2, y + labelHeight / 2)
      labels.globalAlpha = 1
    }
    function draw() {
      frame = null
      if (disposed || !intersecting || document.visibilityState === "hidden" || width < 1 || height < 1) return
      const selected = live.current.selectedId
      const neighbors = new Set(props.layout.edges.filter(edge => edge.source === selected || edge.target === selected).flatMap(edge => [edge.source, edge.target]))
      for (const { position, mesh } of meshes) {
        const active = position.node.id === selected, hover = position.node.id === hovered
        mesh.material.color = new Color(active ? colors.selected : neighbors.has(position.node.id) ? colors.ink : colors.muted)
        mesh.material.transparent = !position.node.available; mesh.material.opacity = position.node.available ? 1 : .5
        mesh.scale.setScalar(active || hover ? 1.3 : 1)
      }
      const mutedPoints: number[] = [], selectedPoints: number[] = []
      for (const edge of props.layout.edges) {
        const source = positions.get(edge.source), target = positions.get(edge.target)
        if (!source || !target) continue
        const points = edge.source === selected || edge.target === selected ? selectedPoints : mutedPoints
        points.push(source.x, source.y, source.z, target.x, target.y, target.z)
      }
      lineGeometry.setAttribute("position", new Float32BufferAttribute(mutedPoints, 3)); lineGeometry.computeBoundingSphere()
      selectedGeometry.setAttribute("position", new Float32BufferAttribute(selectedPoints, 3)); selectedGeometry.computeBoundingSphere()
      lineMaterial.color = new Color(colors.line); selectedMaterial.color = new Color(colors.selected)
      renderer.render(scene, camera)
      labels.setTransform(ratio, 0, 0, ratio, 0, 0); labels.clearRect(0, 0, width, height); labelHits = []
      const labelCandidates: WorkMemoryLabelCandidate3D[] = []
      for (const group of props.layout.groups) {
        const point = project(group)
        if (!point.visible) continue
        const text = `${group.title} · ${group.count}`
        labels.font = "600 11px Manrope, sans-serif"
        const labelWidth = Math.min(240, Math.max(104, labels.measureText(text).width + 20)), labelHeight = 26
        labelCandidates.push({ id: `group:${group.id}`, kind: "group" as const, anchorX: point.x, anchorY: point.y, width: labelWidth, height: labelHeight, priority: -1, offsets: [
          { x: point.x - labelWidth / 2, y: point.y - labelHeight / 2 },
          { x: point.x - labelWidth / 2, y: point.y - labelHeight - 8 },
          { x: point.x - labelWidth / 2, y: point.y + 8 },
          { x: point.x + 18, y: point.y - labelHeight / 2 },
          { x: point.x - labelWidth - 18, y: point.y - labelHeight / 2 },
        ] })
      }
      const prioritized = [...props.layout.positions].sort((left, right) => {
        const priority = (position: WorkMemoryPosition3D) => position.node.id === hovered ? 4 : position.node.id === selected ? 3 : position.node.kind === "project" ? 2 : neighbors.has(position.node.id) ? 1 : 0
        return priority(right) - priority(left) || camera.position.distanceToSquared(new Vector3(left.x, left.y, left.z)) - camera.position.distanceToSquared(new Vector3(right.x, right.y, right.z))
      })
      for (const position of prioritized) {
        const point = project(position)
        if (!point.visible) continue
        const emphasized = position.node.id === selected || position.node.id === hovered
        const labelWidth = emphasized ? Math.min(224, width - 16) : 156, labelHeight = 44
        labelCandidates.push({ id: `record:${position.node.id}`, recordId: position.node.id, kind: "record" as const, anchorX: point.x, anchorY: point.y, width: labelWidth, height: labelHeight,
          priority: position.node.id === hovered ? 4 : position.node.id === selected ? 3 : position.node.kind === "project" ? 2 : neighbors.has(position.node.id) ? 1 : 0,
          offsets: [
            { x: point.x - labelWidth / 2, y: point.y + 10 },
            { x: point.x - labelWidth / 2, y: point.y - labelHeight - 10 },
            { x: point.x + 16, y: point.y - labelHeight / 2 },
            { x: point.x - labelWidth - 16, y: point.y - labelHeight / 2 },
            { x: point.x - labelWidth / 2, y: point.y + labelHeight + 10 },
          ] })
      }
      const placements = placeWorkMemoryLabels3D(labelCandidates, width, height)
      const positionsById = new Map(props.layout.positions.map(position => [position.node.id, position]))
      for (const placement of placements) {
        if (placement.kind === "group") {
          const group = props.layout.groups.find(value => `group:${value.id}` === placement.id)
          if (group) paintGroupLabel(`${group.title} · ${group.count}`, placement.x, placement.y, placement.width, placement.height)
        } else {
          const position = placement.recordId ? positionsById.get(placement.recordId) : undefined
          if (position) paintRecordLabel(position, placement.x, placement.y, placement.width, placement.height)
        }
      }
    }
    function schedule() {
      if (!disposed && intersecting && document.visibilityState !== "hidden" && frame === null) frame = requestAnimationFrame(draw)
    }
    const reset = () => {
      const fit = fitWorkMemoryCamera3D(props.layout, camera.aspect, camera.fov)
      controls.target.set(fit.target.x, fit.target.y, fit.target.z)
      camera.position.set(fit.target.x + fit.direction.x * fit.distance, fit.target.y + fit.direction.y * fit.distance, fit.target.z + fit.direction.z * fit.distance)
      controls.update(); schedule()
    }
    const resize = () => {
      const bounds = element.getBoundingClientRect()
      width = Math.round(bounds.width); height = Math.round(bounds.height)
      if (!width || !height) return
      ratio = Math.min(window.devicePixelRatio || 1, 2)
      renderer.setPixelRatio(ratio); renderer.setSize(width, height, false)
      labelsCanvas.width = Math.round(width * ratio); labelsCanvas.height = Math.round(height * ratio)
      camera.aspect = width / height; camera.updateProjectionMatrix(); schedule()
    }
    controlsApi.current = {
      reset,
      focus: id => {
        const point = positions.get(id)
        if (!point) return
        const offset = camera.position.clone().sub(controls.target).normalize().multiplyScalar(Math.max(42, props.layout.radius * .65))
        controls.target.set(point.x, point.y, point.z); camera.position.copy(controls.target).add(offset); controls.update(); schedule()
      },
      zoom: direction => { const offset = camera.position.clone().sub(controls.target); offset.setLength(Math.max(controls.minDistance, Math.min(controls.maxDistance, offset.length() * (direction > 0 ? .8 : 1.25)))); camera.position.copy(controls.target).add(offset); controls.update(); schedule() },
      orbit: (horizontal, vertical) => { controls.rotateLeft(horizontal); controls.rotateUp(vertical); schedule() },
    }
    const hit = (event: MouseEvent | PointerEvent) => {
      const bounds = element.getBoundingClientRect(), x = event.clientX - bounds.left, y = event.clientY - bounds.top
      const label = [...labelHits].reverse().find(rectangle => x >= rectangle.x && x <= rectangle.x + rectangle.width && y >= rectangle.y && y <= rectangle.y + rectangle.height)
      if (label) return label.id
      pointer.set(x / width * 2 - 1, -(y / height) * 2 + 1); raycaster.setFromCamera(pointer, camera)
      const intersection = raycaster.intersectObjects(meshes.map(value => value.mesh), false)[0]
      return intersection && typeof intersection.object.userData.recordId === "string" ? intersection.object.userData.recordId : null
    }
    const down = (event: PointerEvent) => { pointerStart = { x: event.clientX, y: event.clientY }; dragged = false; element.focus({ preventScroll: true }) }
    const move = (event: PointerEvent) => {
      if (pointerStart && Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 5) dragged = true
      if (event.buttons) return
      const next = hit(event)
      if (next !== hovered) { hovered = next; renderer.domElement.classList.toggle("is-over-record", Boolean(next)); schedule() }
    }
    const up = () => { pointerStart = null }
    const leave = () => { pointerStart = null; if (hovered) { hovered = null; schedule() } }
    const click = (event: MouseEvent) => { if (event.button !== 0 || dragged) return; const id = hit(event); if (id) live.current.onSelect(id) }
    const doubleClick = (event: MouseEvent) => { if (dragged) return; const id = hit(event); if (id) { live.current.onSelect(id); live.current.onOpen?.(id) } }
    const visibility = () => { if (document.visibilityState === "hidden" && frame !== null) { cancelAnimationFrame(frame); frame = null } else schedule() }
    const lost = (event: Event) => { event.preventDefault(); live.current.onUnavailable() }
    const observer = new ResizeObserver(resize), intersection = new IntersectionObserver(entries => { intersecting = entries.some(entry => entry.isIntersecting); if (!intersecting && frame !== null) { cancelAnimationFrame(frame); frame = null } else schedule() })
    const theme = new MutationObserver(readColors)
    observer.observe(element); intersection.observe(element)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] })
    theme.observe(document.body, { attributes: true, attributeFilter: ["class", "data-theme", "style"] })
    const systemTheme = matchMedia("(prefers-color-scheme: dark)")
    systemTheme.addEventListener("change", readColors)
    document.addEventListener("visibilitychange", visibility); controls.addEventListener("change", schedule)
    renderer.domElement.addEventListener("pointerdown", down); renderer.domElement.addEventListener("pointermove", move); renderer.domElement.addEventListener("pointerup", up)
    renderer.domElement.addEventListener("pointercancel", leave); renderer.domElement.addEventListener("pointerleave", leave)
    renderer.domElement.addEventListener("click", click); renderer.domElement.addEventListener("dblclick", doubleClick); renderer.domElement.addEventListener("webglcontextlost", lost)
    invalidate.current = schedule
    resize(); reset(); readColors(); live.current.onReady()
    return () => {
      disposed = true; if (frame !== null) cancelAnimationFrame(frame)
      controlsApi.current = null; invalidate.current = () => {}
      observer.disconnect(); intersection.disconnect(); theme.disconnect(); systemTheme.removeEventListener("change", readColors)
      document.removeEventListener("visibilitychange", visibility); controls.removeEventListener("change", schedule); controls.dispose()
      renderer.domElement.removeEventListener("pointerdown", down); renderer.domElement.removeEventListener("pointermove", move); renderer.domElement.removeEventListener("pointerup", up)
      renderer.domElement.removeEventListener("pointercancel", leave); renderer.domElement.removeEventListener("pointerleave", leave)
      renderer.domElement.removeEventListener("click", click); renderer.domElement.removeEventListener("dblclick", doubleClick); renderer.domElement.removeEventListener("webglcontextlost", lost)
      geometry.dispose(); folderGeometry.dispose(); memoryGeometry.dispose(); lineGeometry.dispose(); selectedGeometry.dispose(); lineMaterial.dispose(); selectedMaterial.dispose()
      for (const { mesh } of meshes) mesh.material.dispose()
      renderer.dispose(); renderer.domElement.remove()
    }
  }, [props.layout])
  return <div ref={host} className="work-memory-scene" tabIndex={-1}><span ref={palette} className="work-memory-scene-palette" aria-hidden="true" /><canvas ref={overlay} className="work-memory-scene-labels" aria-hidden="true" /></div>
})

export default WorkMemoryScene3D
