import * as THREE from "three"
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js"
import { getAsset } from "./storage"
import type { CreativeDocument, SceneObject } from "./schema"

export function newSceneObject(geometry: SceneObject["geometry"], name: string = geometry): SceneObject {
  return { id: crypto.randomUUID(), name, geometry, position: [0, 0.5, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: "#d2d1bc", metalness: 0, roughness: 0.65, visible: true }
}
export function disposeScene(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>(), textures = new Set<THREE.Texture>()
  root.traverse(object => {
    if (!(object instanceof THREE.Mesh || object instanceof THREE.LineSegments)) return
    geometries.add(object.geometry)
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material)
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value)
    }
  })
  geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose())
  textures.forEach(t => { if (t.image instanceof ImageBitmap) t.image.close(); t.dispose() })
}
export async function readGlb(bytes: ArrayBuffer): Promise<THREE.Group> {
  if (bytes.byteLength < 20 || bytes.byteLength > 32_000_000) throw new Error("Use an embedded GLB model under 32 MB")
  const header = new DataView(bytes)
  if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== bytes.byteLength || header.getUint32(16, true) !== 0x4e4f534a) throw new Error("This file is not a valid GLB 2 model")
  const jsonLength = header.getUint32(12, true)
  if (jsonLength > bytes.byteLength - 20 || jsonLength > 4_000_000) throw new Error("GLB metadata exceeds its limit")
  const metadata: unknown = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, jsonLength)))
  if (!metadata || typeof metadata !== "object") throw new Error("Invalid GLB metadata")
  const record = metadata as Record<string, unknown>
  for (const key of ["buffers", "images"]) {
    const entries = record[key]
    if (Array.isArray(entries) && entries.some(entry => entry && typeof entry === "object" && "uri" in entry)) throw new Error("Import a GLB with embedded buffers and textures; external resources are unsupported")
  }
  if (Array.isArray(record.nodes) && record.nodes.length > 2048) throw new Error("Model has too many objects")
  const manager = new THREE.LoadingManager()
  manager.setURLModifier(url => { if (!url.startsWith("blob:")) throw new Error("External model resources are disabled"); return url })
  const model = await new GLTFLoader(manager).parseAsync(bytes, "")
  let vertices = 0
  model.scene.traverse(object => { if (object instanceof THREE.Mesh) vertices += object.geometry.getAttribute("position")?.count ?? 0 })
  if (vertices > 1_000_000) { disposeScene(model.scene); throw new Error("Model exceeds one million vertices; simplify it before importing") }
  return model.scene
}
export async function buildScene(doc: CreativeDocument): Promise<THREE.Group> {
  const group = new THREE.Group()
  try {
    for (const object of doc.scene.objects) {
      const wrapper = new THREE.Group(); wrapper.name = object.name; wrapper.userData.creativeId = object.id
      group.add(wrapper)
      if (object.geometry === "imported") {
        const asset = doc.assets.find(a => a.id === object.assetId)
        if (!asset) throw new Error("The model asset is unavailable")
        wrapper.add(await readGlb(await (await getAsset(doc.id, asset.id, asset.mime)).arrayBuffer()))
      } else {
        const geometry = object.geometry === "box" ? new THREE.BoxGeometry() : object.geometry === "sphere" ? new THREE.SphereGeometry(0.5, 32, 24) : object.geometry === "cylinder" ? new THREE.CylinderGeometry(0.5, 0.5, 1, 32) : object.geometry === "torus" ? new THREE.TorusGeometry(0.5, 0.16, 16, 48) : new THREE.PlaneGeometry(2, 2)
        wrapper.add(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: object.color, metalness: object.metalness, roughness: object.roughness, side: THREE.DoubleSide })))
      }
      wrapper.position.fromArray(object.position); wrapper.rotation.set(...object.rotation); wrapper.scale.fromArray(object.scale); wrapper.visible = object.visible
      wrapper.traverse(child => {
        if (!(child instanceof THREE.Mesh) || object.geometry !== "imported") return
        for (const material of Array.isArray(child.material) ? child.material : [child.material]) if (material instanceof THREE.MeshStandardMaterial) { material.color.set(object.color); material.metalness = object.metalness; material.roughness = object.roughness }
      })
    }
    return group
  } catch (error) { disposeScene(group); throw error }
}
export async function exportGlb(doc: CreativeDocument): Promise<Blob> {
  const root = await buildScene(doc)
  try {
    const result = await new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: true, trs: true })
    if (!(result instanceof ArrayBuffer)) throw new Error("The exporter did not produce a GLB")
    return new Blob([result], { type: "model/gltf-binary" })
  } finally { disposeScene(root) }
}
