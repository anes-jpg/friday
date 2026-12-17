import { Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useLibraryView } from "@/lib/library-view"

export function LibraryFavorite({ itemKey, name }: { itemKey: string; name: string }) {
  const selected = useLibraryView(state => state.favorites.includes(itemKey))
  return <Button type="button" size="icon" variant="ghost" className="market-favorite" aria-label={`${selected ? "Remove" : "Add"} ${name} ${selected ? "from" : "to"} favorites`} aria-pressed={selected} onClick={() => useLibraryView.getState().toggleFavorite(itemKey)}><Star size={16} aria-hidden="true" /></Button>
}
