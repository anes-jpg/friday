import { useState } from "react"
import { Image as ImageIcon } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"

function sourceImageUrl(raw?: string): string | undefined {
  if (!raw) return undefined
  try {
    const url = new URL(raw)
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch { /* Missing or invalid source images have a visible unavailable state. */ }
  return undefined
}

export function SearchImagePrimitive({ query, caption, source, url }: { query: string; caption?: string; source?: string; url?: string }) {
  const imageUrl = sourceImageUrl(url)
  const [open, setOpen] = useState(false)
  const [failedUrl, setFailedUrl] = useState<string | undefined>()
  const available = Boolean(imageUrl && imageUrl !== failedUrl)
  const label = caption || query
  return <div className="overflow-hidden rounded-2xl border border-white/10 bg-black/20">
    <button type="button" disabled={!available} onClick={() => setOpen(true)} aria-label={`Enlarge ${label}`}
      className="relative block aspect-video w-full overflow-hidden rounded-lg bg-black/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/60 enabled:cursor-pointer">
      {available ? <img src={imageUrl} alt={label} width={960} height={540} loading="lazy" decoding="async" onError={() => setFailedUrl(imageUrl)} className="h-full w-full object-contain" />
        : <span className="flex h-full flex-col items-center justify-center gap-2 p-4 text-sm text-[hsl(var(--muted))]"><ImageIcon aria-hidden="true" className="size-6" />No source image available<span className="text-xs">{query}</span></span>}
    </button>
    <div className="space-y-1 p-3 text-xs"><p className="break-words text-[hsl(var(--ink))]">{label}</p>{source && <p className="text-[hsl(var(--muted))]">{source}</p>}</div>
    <Dialog open={open && available} onOpenChange={setOpen}><DialogContent className="max-w-3xl rounded-2xl"><DialogTitle>{label}</DialogTitle><DialogDescription>{source || "Image returned by the source page."}</DialogDescription><img src={imageUrl} alt={label} width={960} height={540} className="max-h-[70dvh] w-full object-contain" /></DialogContent></Dialog>
  </div>
}

export function ImagePrimitive({ url, caption, alt = "Source image" }: { url: string; caption?: string; alt?: string }) {
  return <SearchImagePrimitive query={alt} caption={caption} url={url} />
}
