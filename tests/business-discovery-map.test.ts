import { describe, expect, it } from "vitest"
import { clusterBusinessMarkers } from "../src/lib/map-business-markers"
import { businessDistanceLabel, businessListingSourceLabel, businessMapCategory, type MapPlace } from "../src/lib/places"

const place = (id: string, lat: number, lng: number, tags: Record<string, string> = {}): MapPlace => ({
  id,
  name: id,
  lat,
  lng,
  category: "Place",
  tags,
})

describe("business map discovery", () => {
  it("assigns broad, non-stateful category cues from the place tags", () => {
    expect(businessMapCategory(place("cafe", 0, 0, { amenity: "cafe" }))).toBe("food")
    expect(businessMapCategory(place("salon", 0, 0, { shop: "hairdresser" }))).toBe("beauty")
    expect(businessMapCategory(place("chemist", 0, 0, { amenity: "pharmacy" }))).toBe("health")
    expect(businessMapCategory(place("bookshop", 0, 0, { shop: "books" }))).toBe("shop")
    expect(businessMapCategory(place("unknown", 0, 0))).toBe("other")
  })

  it("keeps map-label scope distinct from a sourced listing", () => {
    expect(businessListingSourceLabel(place("vector-label", 0, 0))).toBe("Map label only")
    expect(businessListingSourceLabel({ ...place("node/42", 0, 0), osmType: "node", osmId: 42 })).toBe("OpenStreetMap business listing")
    expect(businessListingSourceLabel({ ...place("area-result", 0, 0), locationPrecision: "area" })).toBe("Area-level search result")
  })

  it("shows proximity for precise places and withholds it for area-level results", () => {
    expect(businessDistanceLabel(place("near", 0, 0.001), [0, 0])).toBe("110 m away")
    expect(businessDistanceLabel({ ...place("area", 0, 0), locationPrecision: "area" }, [0, 0])).toBeUndefined()
  })

  it("clusters crowded business markers, keeps selected and non-business markers separate", () => {
    const markers = [
      { id: "place:1", lat: 0, lng: 0, title: "Cafe", businessCategory: "food" as const },
      { id: "place:2", lat: 1, lng: 1, title: "Shop", businessCategory: "shop" as const },
      { id: "place:3", lat: 2, lng: 2, title: "Selected", businessCategory: "beauty" as const, active: true },
      { id: "road:1", lat: 3, lng: 3, title: "Road" },
    ]
    const grouped = clusterBusinessMarkers(markers, 12, marker => [marker.lat, marker.lng], point => point)
    expect(grouped).toHaveLength(3)
    expect(grouped.find(marker => "clusterSize" in marker)).toMatchObject({ title: "2 businesses", clusterSize: 2, businessCategory: "other" })
    expect(grouped.map(marker => marker.id)).toContain("place:3")
    expect(grouped.map(marker => marker.id)).toContain("road:1")
  })

  it("stops clustering at close zoom levels and preserves original marker order", () => {
    const markers = [
      { id: "place:1", lat: 0, lng: 0, title: "A" },
      { id: "place:2", lat: 0, lng: 0, title: "B" },
    ]
    expect(clusterBusinessMarkers(markers, 17, () => [0, 0], point => point)).toBe(markers)
  })
})
