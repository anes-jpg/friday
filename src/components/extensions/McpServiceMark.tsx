import { RiGithubFill, RiNotionFill, RiFigmaFill, RiSupabaseFill, RiVercelFill, RiSlackFill, RiDropboxFill, RiTrelloFill } from "@remixicon/react"
import { BookOpen, Cable } from "lucide-react"
export function McpServiceMark({ id }: { id?: string }) {
  if (id === "github") return <RiGithubFill aria-hidden="true" />
  if (id === "notion") return <RiNotionFill aria-hidden="true" />
  if (id === "figma") return <RiFigmaFill aria-hidden="true" />
  if (id === "slack") return <RiSlackFill aria-hidden="true" />
  if (id === "dropbox") return <RiDropboxFill aria-hidden="true" />
  if (id === "trello") return <RiTrelloFill aria-hidden="true" />
  if (id === "supabase") return <RiSupabaseFill aria-hidden="true" />
  if (id === "vercel") return <RiVercelFill aria-hidden="true" />
  if (id === "microsoft-learn") return <span className="mcp-brand-initial" aria-hidden="true">M</span>
  if (id === "gitlab") return <span className="mcp-brand-initial" aria-hidden="true">G</span>
  if (id === "monday") return <span className="mcp-brand-initial" aria-hidden="true">m</span>
  if (id === "clickup") return <span className="mcp-brand-initial" aria-hidden="true">C</span>
  if (id === "intercom") return <span className="mcp-brand-initial" aria-hidden="true">I</span>
  if (id === "box") return <span className="mcp-brand-initial" aria-hidden="true">B</span>
  if (id === "exa") return <span className="mcp-brand-initial" aria-hidden="true">E</span>
  if (id === "huggingface") return <span className="mcp-brand-initial" aria-hidden="true">H</span>
  if (id === "grafana-cloud") return <span className="mcp-brand-initial" aria-hidden="true">G</span>
  if (id === "clerk") return <span className="mcp-brand-initial" aria-hidden="true">C</span>
  if (id === "neon") return <span className="mcp-brand-initial" aria-hidden="true">N</span>
  if (id && ["linear", "stripe", "sentry", "cloudflare", "cloudflare-docs"].includes(id)) return <span aria-hidden="true" className={`mcp-brand-asset mcp-mark-${id === "cloudflare-docs" ? "cloudflare" : id}`} />
  if (id === "canva") return <span className="mcp-brand-initial" aria-hidden="true">C</span>
  if (id === "reui") return <span className="mcp-brand-initial" aria-hidden="true">R</span>
  if (id === "google-gmail") return <span className="mcp-brand-initial" aria-hidden="true">G</span>
  if (id === "google-drive") return <span className="mcp-brand-initial" aria-hidden="true">D</span>
  if (id === "google-docs") return <span className="mcp-brand-initial" aria-hidden="true">D</span>
  if (id === "google-sheets") return <span className="mcp-brand-initial" aria-hidden="true">S</span>
  if (id === "google-slides") return <span className="mcp-brand-initial" aria-hidden="true">S</span>
  if (id === "google-calendar") return <span className="mcp-brand-initial" aria-hidden="true">C</span>
  if (id === "google-chat") return <span className="mcp-brand-initial" aria-hidden="true">C</span>
  if (id === "google-tasks") return <span className="mcp-brand-initial" aria-hidden="true">T</span>
  if (id === "google-people") return <span className="mcp-brand-initial" aria-hidden="true">P</span>
  if (id === "asana") return <span className="mcp-brand-initial" aria-hidden="true">A</span>
  if (id === "atlassian") return <span className="mcp-brand-initial" aria-hidden="true">A</span>
  if (id === "miro") return <span className="mcp-brand-initial" aria-hidden="true">M</span>
  if (id === "airtable") return <span className="mcp-brand-initial" aria-hidden="true">A</span>
  if (id === "zapier") return <span className="mcp-brand-initial" aria-hidden="true">Z</span>
  if (id === "hubspot") return <span className="mcp-brand-initial" aria-hidden="true">H</span>
  if (id === "context7" || id === "deepwiki") return <BookOpen aria-hidden="true" />
  return <Cable aria-hidden="true" />
}
