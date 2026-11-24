import { useMemo } from "react"
import { ExternalLink, MapPin } from "lucide-react"
import { SearchImagePrimitive } from "@/components/intelligent-ui/primitives/Media"
import { researchMapUrl, researchSources } from "@/lib/research-evidence"
import type { ToolCall } from "@/lib/types"
import "@/styles/chat-research.css"

/** Source-backed Card4/6 media hierarchy, adapted to FRIDAY's neutral surfaces. */
export function ChatResearchSources({ calls }: { calls: ToolCall[] }) {
  const sources = useMemo(() => researchSources(calls), [calls])
  if (!sources.length) return null
  return <section className="chat-research" aria-label="Retrieved research sources">
    <header className="chat-research-heading"><h3>Retrieved sources</h3><span>{sources.length} {sources.length === 1 ? "source" : "sources"}</span></header>
    <div className="chat-research-sources">{sources.map(source => <article key={source.url} className="chat-research-source" data-research-kind={source.kind}>
      <header><span className="chat-research-kind">{source.kind === "search" ? "Search excerpt" : source.partial ? "Partial page capture" : "Page capture"}</span><a href={source.url} target="_blank" rel="noopener noreferrer" className="chat-research-source-link">{source.title}<ExternalLink size={14} aria-hidden="true" /></a><span className="chat-research-domain">{new URL(source.url).hostname}</span></header>
      {source.products.length > 0 && <div className="chat-research-products">{source.products.map((product, index) => <div key={index} className="chat-research-product">
        <div><h4>{product.name || "Product on this page"}</h4>{product.seller && <p>Seller listed: {product.seller}</p>}{product.price && <p className="chat-research-price">Page lists {product.price} {product.currency}</p>}</div>
        <a href={product.url || source.url} target="_blank" rel="noopener noreferrer" className="chat-research-action">Open listing<ExternalLink size={14} aria-hidden="true" /></a>
      </div>)}<p className="chat-research-note">Page declarations; price, condition and availability need checking with the seller.</p></div>}
      {source.images.length > 0 && <div className="chat-research-gallery">{source.images.map(picture => <SearchImagePrimitive key={picture.url} url={picture.url} query={picture.alt} source={new URL(source.url).hostname} />)}</div>}
      {source.locations.length > 0 && <div className="chat-research-locations">{source.locations.map((location, index) => <div key={index} className="chat-research-location"><MapPin size={16} aria-hidden="true" /><div><h4>{location.name || "Location on this page"}</h4>{location.address && <p>{location.address}</p>}<span className="chat-research-note">Location supplied by the page</span></div><a href={researchMapUrl(location)} target="_blank" rel="noopener noreferrer" className="chat-research-action">Open map<ExternalLink size={14} aria-hidden="true" /></a></div>)}</div>}
      {source.excerpt && <details className="chat-research-excerpt"><summary>{source.kind === "search" ? "Read search excerpt" : "Read captured details"}</summary><p>{source.excerpt}</p></details>}
      {source.links.length > 0 && <details className="chat-research-links"><summary>Links from this page</summary><ul>{source.links.map(link => <li key={link.url}><a href={link.url} target="_blank" rel="noopener noreferrer">{link.label}<ExternalLink size={12} aria-hidden="true" /></a></li>)}</ul></details>}
    </article>)}</div>
  </section>
}
