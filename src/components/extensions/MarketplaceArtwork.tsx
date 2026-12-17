import type { ReactNode } from "react"
import { Cable } from "lucide-react"
import { registryArtworkUrl, type RegistryServer } from "@/lib/mcp"

const tones = ["cyan", "blue", "orange", "coral", "teal", "gold"] as const
type ArtworkTone = typeof tones[number]

const knownTones: Record<string, ArtworkTone> = {
  canva: "teal", cloudflare: "orange", "cloudflare-docs": "orange", context7: "cyan", deepwiki: "blue",
  figma: "coral", github: "gold", linear: "blue", notion: "gold", reui: "coral", sentry: "coral",
  stripe: "blue", supabase: "teal", vercel: "cyan", "cited-research": "blue", "connector-context": "teal",
  "creative-direction": "coral", "desktop-apps": "orange", "mcp-toolkit": "cyan", "project-checks": "gold",
  "reviewed-coding": "blue", "web-studio": "coral", "browser-research": "teal", "microsoft-learn": "blue",
  gitlab: "orange", monday: "coral", clickup: "gold", intercom: "blue", box: "blue", exa: "cyan",
  huggingface: "gold", "grafana-cloud": "orange", clerk: "coral", neon: "teal",
}

export function marketplaceArtworkTone(id: string): ArtworkTone {
  const known = knownTones[id.toLowerCase()]
  if (known) return known
  let hash = 0
  for (const character of id.toLowerCase()) hash = (hash * 31 + character.charCodeAt(0)) | 0
  return tones[Math.abs(hash) % tones.length]
}

export function MarketplaceArtwork({ id, name, label, children }: { id: string; name: string; label: string; children: ReactNode }) {
  return <div className="marketplace-artwork" data-tone={marketplaceArtworkTone(id)} aria-hidden="true" aria-label={`${name} ${label} artwork`}>
    <span className="marketplace-artwork-surface"><span className="marketplace-artwork-shape" /><span className="marketplace-artwork-mark">{children}</span><span className="marketplace-artwork-lines" /></span>
    <span className="marketplace-artwork-caption">{label}</span>
  </div>
}

export function McpRegistryArtwork({ server }: { server: RegistryServer }) {
  const name = server.title || server.name.split("/").at(-1) || server.name
  const icon = registryArtworkUrl(server)
  const initials = name.trim().split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(word => word[0]?.toUpperCase()).join("") || <Cable size={24} />
  return <div className="marketplace-artwork mcp-registry-artwork" data-tone={marketplaceArtworkTone(server.name)}>
    <span className="marketplace-artwork-surface">
      <span className="marketplace-artwork-shape" />
      <span className="marketplace-artwork-mark">
        {icon ? <img src={icon} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : <span aria-hidden="true">{initials}</span>}
      </span>
      <span className="marketplace-artwork-lines" />
    </span>
    <span className="marketplace-artwork-caption">Official MCP Registry</span>
  </div>
}
