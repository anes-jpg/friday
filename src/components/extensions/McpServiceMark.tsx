import { RiGithubFill, RiNotionFill, RiFigmaFill, RiSupabaseFill, RiVercelFill } from "@remixicon/react"
import { BookOpen, Cable } from "lucide-react"
export function McpServiceMark({ id }: { id?: string }) {
  if (id === "github") return <RiGithubFill aria-hidden="true" />
  if (id === "notion") return <RiNotionFill aria-hidden="true" />
  if (id === "figma") return <RiFigmaFill aria-hidden="true" />
  if (id === "supabase") return <RiSupabaseFill aria-hidden="true" />
  if (id === "vercel") return <RiVercelFill aria-hidden="true" />
  if (id && ["linear", "stripe", "sentry", "cloudflare", "cloudflare-docs"].includes(id)) return <span aria-hidden="true" className={`mcp-brand-asset mcp-mark-${id === "cloudflare-docs" ? "cloudflare" : id}`} />
  if (id === "canva") return <span className="mcp-brand-initial" aria-hidden="true">C</span>
  if (id === "reui") return <span className="mcp-brand-initial" aria-hidden="true">R</span>
  if (id === "context7" || id === "deepwiki") return <BookOpen aria-hidden="true" />
  return <Cable aria-hidden="true" />
}
