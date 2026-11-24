import { clientQuotationFilename, clientQuotationSchema, quotationLabels, type ClientQuotation } from "./client-quotations"
import { formatDzd } from "./service-workspace"

export const CLIENT_QUOTATION_HTML_MAX_BYTES = 750_000
const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;")
const literal = (value: string) => `<bdi dir="auto">${escapeHtml(value)}</bdi>`
const ltr = (value: string | number) => `<bdi dir="ltr">${escapeHtml(String(value))}</bdi>`
const extraLabels = {
  en: { email: "Email", phone: "Phone", reference: "Snapshot reference" },
  fr: { email: "E-mail", phone: "Téléphone", reference: "Référence de la version" },
  ar: { email: "البريد الإلكتروني", phone: "الهاتف", reference: "مرجع النسخة" },
} as const
const policy = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src 'none'; font-src 'none'; connect-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"
const documentCss = `
@page { size: A4 portrait; margin: 16mm; }
* { box-sizing: border-box; }
html { color: #111; background: #fff; font-family: "Segoe UI", Tahoma, Arial, sans-serif; }
body { margin: 0; font-size: 11pt; line-height: 1.45; }
main { max-width: 178mm; margin: 0 auto; padding: 8mm 0; }
p, h1, h2, dl, dd { margin: 0; }
h1 { margin-block: 2mm 5mm; font-size: 18pt; line-height: 1.2; font-weight: 600; white-space: pre-wrap; overflow-wrap: anywhere; }
h2 { margin-block: 0 3mm; font-size: 11pt; font-weight: 600; break-after: avoid; }
.kind { font-size: 10pt; font-weight: 600; color: #444; }
.details { display: grid; gap: 2mm; margin-block-end: 5mm; }
.details > div { display: grid; grid-template-columns: minmax(28mm, auto) minmax(0, 1fr); gap: 3mm; align-items: baseline; }
dt { color: #444; font-size: 10pt; }
dd { white-space: pre-wrap; overflow-wrap: anywhere; }
.metadata { border-block: 0.2mm solid #bbb; padding-block: 3mm; margin-block-end: 5mm; font-size: 9.5pt; color: #444; }
.metadata p + p { margin-block-start: 1mm; }
table { width: 100%; border-collapse: collapse; font-size: 10.5pt; margin-block-end: 4mm; }
caption { text-align: start; font-size: 11pt; font-weight: 600; margin-block-end: 2mm; }
th, td { border-block-end: 0.2mm solid #ccc; padding: 3mm 2mm; vertical-align: top; text-align: end; }
th { font-size: 10pt; font-weight: 600; color: #444; }
th:first-child, td:first-child { padding-inline-start: 0; text-align: start; white-space: pre-wrap; overflow-wrap: anywhere; }
th:last-child, td:last-child { padding-inline-end: 0; }
td:not(:first-child) { white-space: nowrap; font-variant-numeric: tabular-nums; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
.total { display: flex; justify-content: space-between; align-items: baseline; gap: 4mm; border-block-end: 0.3mm solid #555; padding-block: 2mm 4mm; margin-block-end: 6mm; break-inside: avoid; }
.total strong { font-size: 15pt; font-weight: 600; font-variant-numeric: tabular-nums; }
.terms { overflow-wrap: anywhere; orphans: 2; widows: 2; }
.terms-line { display: block; white-space: pre-wrap; min-height: 1.45em; unicode-bidi: isolate; }
.note { border-block-start: 0.2mm solid #bbb; margin-block-start: 6mm; padding-block-start: 3mm; font-size: 9.5pt; color: #444; orphans: 2; widows: 2; }
bdi { unicode-bidi: isolate; }
@media screen { body { padding: 8mm; } }
@media screen and (max-width: 600px) { body { padding: 4mm; } table { font-size: 9pt; } th, td { padding: 2mm 1mm; } td:not(:first-child) { white-space: normal; overflow-wrap: anywhere; } .details > div { grid-template-columns: 1fr; gap: 0; } .total { flex-wrap: wrap; } }
@media print { main { max-width: none; padding: 0; } body { padding: 0; } }
`

/** Render only a validated immutable snapshot. No current client/service lookup or write. */
export function clientQuotationHtml(value: ClientQuotation): string {
  const quote = clientQuotationSchema.parse(value), labels = quotationLabels[quote.language], extra = extraLabels[quote.language]
  const detail = (label: string, text: string, numeric = false) => `<div><dt>${escapeHtml(label)}</dt><dd>${numeric ? ltr(text) : literal(text)}</dd></div>`
  const rows = quote.lines.map(line => `<tr><td>${literal(line.label)}</td><td>${ltr(line.quantity)}</td><td>${ltr(formatDzd(line.unitCentimes))}</td><td>${ltr(formatDzd(Number(BigInt(line.quantity) * BigInt(line.unitCentimes))))}</td></tr>`).join("\n")
  const terms = (quote.terms || labels.missingTerms).split("\n").map(line => `<span class="terms-line" dir="auto">${escapeHtml(line)}</span>`).join("\n")
  const html = `<!doctype html>
<html lang="${quote.language}" dir="${quote.language === "ar" ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(labels.title)} · ${escapeHtml(quote.title)}</title>
<style>${documentCss}</style>
</head>
<body><main>
<header><p class="kind">${escapeHtml(labels.title)}</p><h1>${literal(quote.title)}</h1>
<dl class="details">
${detail(labels.client, quote.clientName)}
${quote.contactName ? detail(labels.contact, quote.contactName) : ""}
${quote.email ? detail(extra.email, quote.email, true) : ""}
${quote.phone ? detail(extra.phone, quote.phone, true) : ""}
${detail(labels.customer, quote.customerText)}
</dl></header>
<div class="metadata"><p>${escapeHtml(labels.prepared)}: ${ltr(quote.createdAt)}</p><p>${escapeHtml(labels.revision)}: ${ltr(quote.serviceRevision)} / ${ltr(quote.serviceContentRevision)}</p><p>${escapeHtml(extra.reference)}: ${ltr(quote.id)}</p></div>
<table><caption>${escapeHtml(labels.title)}</caption><thead><tr><th scope="col">${escapeHtml(labels.item)}</th><th scope="col">${escapeHtml(labels.quantity)}</th><th scope="col">${escapeHtml(labels.unit)}</th><th scope="col">${escapeHtml(labels.total)}</th></tr></thead><tbody>
${rows}
</tbody></table>
<div class="total"><span>${escapeHtml(labels.total)}</span><strong>${ltr(formatDzd(quote.totalCentimes))}</strong></div>
<section><h2>${escapeHtml(labels.terms)}</h2><p class="terms">${terms}</p></section>
<p class="note">${escapeHtml(labels.note)}</p>
</main></body></html>`
  // Valid snapshots are <=100KB. Text escaping grows each byte by at most 6x;
  // fixed CSS/labels and repeated bounded title/metadata fit within the extra 150KB.
  if (new TextEncoder().encode(html).byteLength > CLIENT_QUOTATION_HTML_MAX_BYTES) throw new Error("The printable quotation exceeds its export limit. Your saved version is retained.")
  return html
}

export function clientQuotationHtmlFilename(value: ClientQuotation): string {
  return clientQuotationFilename(clientQuotationSchema.parse(value)).replace(/\.md$/, ".html")
}

/** Request the same local Blob download path as the existing Markdown export. */
export function downloadClientQuotationHtml(value: ClientQuotation): void {
  const html = clientQuotationHtml(value), filename = clientQuotationHtmlFilename(value)
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }))
  try {
    const anchor = document.createElement("a")
    anchor.href = url; anchor.download = filename; document.body.append(anchor)
    try { anchor.click() } finally { anchor.remove() }
  } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000) }
}

