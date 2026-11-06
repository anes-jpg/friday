import type { CreativeDocument } from "./schema"
export function escapeHtml(value: string): string { return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!) }
export function safeActionUrl(raw: string): string {
  if (/^#[a-z0-9_-]*$/i.test(raw)) return raw
  try { const url = new URL(raw); if (["https:", "http:", "mailto:", "tel:"].includes(url.protocol) && !url.username && !url.password) return url.href } catch { /* Show an unavailable action in the editor. */ }
  return ""
}
export function buildWebsite(web: CreativeDocument["web"]): string {
  if (web.customSource !== null) return web.customSource
  const font = web.font === "serif" ? 'Georgia,"Times New Roman",serif' : web.font === "mono" ? 'Consolas,monospace' : 'system-ui,sans-serif'
  const content = web.sections.map((s, index) => {
    const heading = s.kind === "hero" ? "h1" : "h2", url = safeActionUrl(s.href)
    const body = s.kind === "features" ? `<ul class="features">${s.body.split("\n").filter(Boolean).map(line => `<li>${escapeHtml(line)}</li>`).join("")}</ul>` : `<p>${escapeHtml(s.body).replace(/\n/g, "<br>")}</p>`
    return `<section id="${index === 1 ? "details" : `section-${s.id}`}" class="section ${s.kind}" data-section-id="${s.id}"><div class="section-inner"><span class="eyebrow">${escapeHtml(web.title)}</span><${heading}>${escapeHtml(s.title)}</${heading}>${body}${url && s.action ? `<a class="action" href="${escapeHtml(url)}">${escapeHtml(s.action)} <span aria-hidden="true">↗</span></a>` : ""}</div></section>`
  }).join("\n")
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(web.title)}</title><meta name="description" content="${escapeHtml(web.description)}"><style>
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:${web.background};color:${web.ink};font:17px/1.65 ${font}}a{color:inherit}nav{display:flex;align-items:center;justify-content:space-between;padding:24px clamp(24px,6vw,96px);border-bottom:1px solid currentColor}nav strong{font-size:18px;letter-spacing:-.02em}nav a{font:12px system-ui;text-underline-offset:6px}.section{padding:clamp(48px,8vw,112px) clamp(24px,6vw,96px);border-bottom:1px solid color-mix(in srgb,${web.ink} 20%,transparent)}.section-inner{max-width:1100px;margin:auto}.eyebrow{text-transform:uppercase;letter-spacing:.14em;font:11px system-ui;opacity:.7}h1,h2{font-weight:400;letter-spacing:-.05em;line-height:1.05;margin:24px 0}h1{font-size:clamp(48px,7.5vw,112px);max-width:1000px}h2{font-size:clamp(32px,4vw,64px)}p{max-width:680px;white-space:normal;margin:24px 0}.hero{min-height:65vh}.hero p{font-size:clamp(18px,2vw,24px)}.action{display:inline-flex;gap:32px;align-items:center;background:${web.accent};color:${web.background};padding:16px 24px;margin-top:16px;border-radius:8px;text-decoration:none;font:600 14px system-ui}.features{list-style:none;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px}.features li{padding:32px 0;border-top:1px solid currentColor;font-size:20px}.cta{background:${web.ink};color:${web.background}}footer{padding:24px clamp(24px,6vw,96px);font:12px system-ui}a:focus-visible{outline:3px solid ${web.accent};outline-offset:6px}details{padding:16px;border-bottom:1px solid currentColor}summary{cursor:pointer}button{font:inherit}@media(max-width:600px){.features{grid-template-columns:1fr}.hero{min-height:auto}nav{gap:16px}.section{padding-block:48px}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
</style></head><body><nav><strong>${escapeHtml(web.title)}</strong><a href="#details">Explore the project</a></nav><main>${content}</main><footer>${escapeHtml(web.title)} · <details><summary>About this project</summary><p>${escapeHtml(web.description || "An editable project made in FRIDAY Studio.")}</p></details></footer></body></html>`
}
export function previewWebsite(source: string, token: string): string {
  // The opaque preview owns this bridge; no generated script executes in FRIDAY.
  const bridge = `<script>document.addEventListener('dblclick',function(e){var section=e.target.closest('[data-section-id]');if(section){e.preventDefault();parent.postMessage({type:'friday:studio-select',token:${JSON.stringify(token)},id:section.getAttribute('data-section-id')},'*')}});</script>`
  return source.includes("</body>") ? source.replace("</body>", bridge+"</body>") : source+bridge
}
