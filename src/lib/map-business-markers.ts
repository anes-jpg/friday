import type { BusinessMapCategory } from "./places"

export interface BusinessMapMarker {
  id: string
  lat: number
  lng: number
  title: string
  businessCategory?: BusinessMapCategory
  active?: boolean
  showLabel?: boolean
  badge?: string
  color?: string
  subtitle?: string
}

export interface BusinessMapCluster extends BusinessMapMarker {
  clusterSize: number
}

/** Group nearby screen-space business markers into clickable, zoomable summaries. */
export function clusterBusinessMarkers<T extends BusinessMapMarker>(
  markers: T[],
  zoom: number,
  project: (marker: T) => [number, number],
  unproject: (point: [number, number]) => [number, number],
  cellSize = 64,
): (T | BusinessMapCluster)[] {
  if (zoom >= 16.5 || cellSize < 1) return markers

  const buckets = new globalThis.Map<string, T[]>()
  const separate: T[] = []
  for (const marker of markers) {
    if (!marker.id.startsWith("place:") || marker.active) {
      separate.push(marker)
      continue
    }
    const [x, y] = project(marker)
    const key = `${Math.floor(x / cellSize)}:${Math.floor(y / cellSize)}`
    const bucket = buckets.get(key)
    if (bucket) bucket.push(marker)
    else buckets.set(key, [marker])
  }

  const grouped: (T | BusinessMapCluster)[] = [...separate]
  for (const [cell, bucket] of buckets) {
    if (bucket.length < 2) {
      grouped.push(...bucket)
      continue
    }
    const screenPoints = bucket.map(project)
    const center: [number, number] = [
      screenPoints.reduce((sum, point) => sum + point[0], 0) / screenPoints.length,
      screenPoints.reduce((sum, point) => sum + point[1], 0) / screenPoints.length,
    ]
    const [lng, lat] = unproject(center)
    const categories = new Set(bucket.map(marker => marker.businessCategory || "other"))
    grouped.push({
      id: `business-cluster:${cell}`,
      lat,
      lng,
      title: `${bucket.length} businesses`,
      subtitle: "Zoom in to separate",
      badge: String(bucket.length),
      businessCategory: categories.size === 1 ? bucket[0].businessCategory : "other",
      showLabel: false,
      clusterSize: bucket.length,
    })
  }
  return grouped
}
