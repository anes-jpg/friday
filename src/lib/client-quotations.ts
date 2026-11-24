import { create } from "zustand"
import { z } from "zod"
import { clientLeadSchema, useClientAcquisition, type ClientLead } from "./client-acquisition"
import { invokeCommand, isDesktop } from "./ipc"
import { useProjects, type ProjectItem, type WorkspaceProject } from "./projects"
import { SERVICE_TAG, formatDzd, priceCentimes, readService, readServiceRecovery } from "./service-workspace"
import { durableWorkspaceWrite } from "./workspace-native"
import { recordFingerprint } from "./workspace-record"

const MAX_SAFE = Number.MAX_SAFE_INTEGER
const byteLength = (text: string) => new TextEncoder().encode(text).byteLength
const boundedText = (maximum: number, minimum = 0) => z.string().min(minimum).max(maximum).refine(value => !value.includes("\u0000"), "Quotation text cannot contain NUL characters.")
const projectIdSchema = boundedText(200, 1)
export const quotationLanguages = ["en", "fr", "ar"] as const
export type QuotationLanguage = typeof quotationLanguages[number]
export const clientQuotationLineSchema = z.object({
  id: z.string().uuid(), label: boundedText(240).refine(value => Boolean(value.trim()), "Give every quoted item a label."),
  quantity: z.number().int().min(1).max(100_000), unitCentimes: z.number().int().min(0).max(99_999_999_999),
}).strict()
export type ClientQuotationLine = z.infer<typeof clientQuotationLineSchema>

/** BigInt checks multiplication and addition before conversion to a safe JS integer. */
export function clientQuotationTotal(lines: ClientQuotationLine[]): number {
  let total = 0n
  for (const raw of lines) {
    const line = clientQuotationLineSchema.parse(raw)
    total += BigInt(line.quantity) * BigInt(line.unitCentimes)
    if (total > BigInt(MAX_SAFE)) throw new Error("This quotation total is too large.")
  }
  return Number(total)
}
export const clientQuotationSchema = z.object({
  version: z.literal(1), id: z.string().uuid(), projectId: projectIdSchema, clientId: z.string().uuid(),
  clientRevision: z.number().int().min(1).max(2_147_483_646), clientName: boundedText(160, 1),
  contactName: boundedText(160), email: boundedText(320), phone: boundedText(100),
  serviceItemId: boundedText(200, 1), serviceRevision: z.number().int().positive().max(MAX_SAFE),
  serviceContentRevision: z.number().int().positive().max(MAX_SAFE), title: boundedText(160, 1),
  customerText: boundedText(160), language: z.enum(quotationLanguages), currency: z.literal("DZD"),
  createdAt: z.string().datetime({ offset: true }), lines: z.array(clientQuotationLineSchema).min(1).max(40),
  terms: boundedText(6000), totalCentimes: z.number().int().min(0).max(MAX_SAFE),
}).strict().superRefine((value, context) => {
  if (new Set(value.lines.map(line => line.id.toLowerCase())).size !== value.lines.length) context.addIssue({ code: z.ZodIssueCode.custom, message: "Quotation item identifiers must be unique." })
  try { if (clientQuotationTotal(value.lines) !== value.totalCentimes) context.addIssue({ code: z.ZodIssueCode.custom, message: "Quotation total does not match its saved line items." }) }
  catch (failure) { context.addIssue({ code: z.ZodIssueCode.custom, message: failure instanceof Error ? failure.message : String(failure) }) }
  if (byteLength(JSON.stringify(value)) > 100_000) context.addIssue({ code: z.ZodIssueCode.custom, message: "Keep a prepared quotation within 100 KB." })
})
export type ClientQuotation = z.infer<typeof clientQuotationSchema>
export const clientQuotationRequestSchema = z.object({
  id: z.string().uuid(), projectId: projectIdSchema, clientId: z.string().uuid(),
  expectedClientRevision: z.number().int().min(1).max(2_147_483_646),
  service: z.object({ id: boundedText(200, 1), projectId: projectIdSchema, title: boundedText(1000),
    description: z.string().refine(value => byteLength(value) <= 900_000, "The saved engagement is too large.") }).strict(),
  language: z.enum(quotationLanguages),
}).strict()
export type ClientQuotationRequest = z.infer<typeof clientQuotationRequestSchema>
const listSchema = z.object({ records: z.array(clientQuotationSchema).max(200), issues: z.array(z.string()) }).strict()
export type ClientQuotationList = z.infer<typeof listSchema>
export type QuotationPreview = Omit<ClientQuotation, "version" | "id" | "projectId" | "clientId" | "clientRevision" | "createdAt">
const previewSchema = clientQuotationSchema.innerType().omit({ version: true, id: true, projectId: true, clientId: true, clientRevision: true, createdAt: true })

export function previewClientQuotation(lead: ClientLead, item: ProjectItem, language: QuotationLanguage): QuotationPreview {
  if (item.projectId !== lead.projectId) throw new Error("Choose a saved engagement from this client's project.")
  const service = readService(item)
  const lines = service.quote.map(line => clientQuotationLineSchema.parse({ id: line.id, label: line.label, quantity: line.quantity, unitCentimes: priceCentimes(line.unitPrice) }))
  if (!lines.length || lines.length > 40) throw new Error("Add 1–40 labeled quotation items in the saved engagement first.")
  if (new Set(lines.map(line => line.id.toLowerCase())).size !== lines.length) throw new Error("Quotation item identifiers must be unique.")
  return previewSchema.parse({ clientName: lead.name, contactName: lead.contactName, email: lead.email, phone: lead.phone,
    serviceItemId: item.id, serviceRevision: service.revision, serviceContentRevision: service.contentRevision,
    title: service.title.trim(), customerText: service.client, language, currency: "DZD", lines, terms: service.terms, totalCentimes: clientQuotationTotal(lines) })
}
export const quotationLabels = {
  en: { title: "Quotation", client: "Client", contact: "Contact", customer: "Customer text in engagement", prepared: "Prepared", item: "Item", quantity: "Quantity", unit: "Unit price", total: "Total", terms: "Terms", missingTerms: "Commercial terms: to confirm.", note: "Prepared quotation for review. No sending, acceptance, tax, discount or received payment is recorded.", revision: "Service revision" },
  fr: { title: "Devis", client: "Client", contact: "Contact", customer: "Client indiqué dans la prestation", prepared: "Préparé", item: "Désignation", quantity: "Quantité", unit: "Prix unitaire", total: "Total", terms: "Conditions", missingTerms: "Conditions commerciales : à confirmer.", note: "Devis préparé pour révision. Aucun envoi, accord, taxe, remise ou paiement reçu n'est enregistré.", revision: "Révision de la prestation" },
  ar: { title: "عرض سعر", client: "العميل", contact: "جهة الاتصال", customer: "اسم العميل الوارد في الخدمة", prepared: "تم الإعداد", item: "البند", quantity: "الكمية", unit: "سعر الوحدة", total: "الإجمالي", terms: "الشروط", missingTerms: "الشروط التجارية: تحتاج إلى تأكيد.", note: "عرض سعر معد للمراجعة. لم يتم تسجيل إرسال أو قبول أو ضريبة أو خصم أو دفعة مستلمة.", revision: "إصدار الخدمة" },
} as const
const markdownText = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replace(/[\\`*_{}\[\]()#|~]/g, "\\$&").replace(/^([ \t]*)([-+]|\d+[.)])(?=\s)/gm, "$1\\$2")
const inlineText = (value: string) => markdownText(value).replace(/\r?\n/g, " ")
const ltr = (value: string | number) => `\u2066${value}\u2069`
export function clientQuotationMarkdown(value: ClientQuotation): string {
  const quote = clientQuotationSchema.parse(value), labels = quotationLabels[quote.language]
  return [`# ${labels.title} · ${inlineText(quote.title)}`, "", `${labels.client}: ${inlineText(quote.clientName)}`,
    ...(quote.contactName ? [`${labels.contact}: ${inlineText(quote.contactName)}`] : []),
    ...(quote.email ? [`Email: ${ltr(inlineText(quote.email))}`] : []), ...(quote.phone ? [`${quote.language === "ar" ? "الهاتف" : quote.language === "fr" ? "Téléphone" : "Phone"}: ${ltr(inlineText(quote.phone))}`] : []),
    `${labels.customer}: ${inlineText(quote.customerText)}`, `${labels.prepared}: ${ltr(quote.createdAt)}`, `${labels.revision}: ${ltr(quote.serviceRevision)} / ${ltr(quote.serviceContentRevision)}`, "",
    `| ${labels.item} | ${labels.quantity} | ${labels.unit} | ${labels.total} |`, "| --- | ---: | ---: | ---: |",
    ...quote.lines.map(line => `| ${inlineText(line.label)} | ${ltr(line.quantity)} | ${ltr(formatDzd(line.unitCentimes))} | ${ltr(formatDzd(Number(BigInt(line.quantity) * BigInt(line.unitCentimes))))} |`),
    "", `**${labels.total}: ${ltr(formatDzd(quote.totalCentimes))}**`, "", `## ${labels.terms}`, "", quote.terms ? markdownText(quote.terms) : labels.missingTerms, "", labels.note].join("\n")
}
export function clientQuotationFilename(quote: ClientQuotation): string {
  const suffix = `-${quote.language}-${quote.id.slice(0, 8)}`
  const title = quote.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").slice(0, 120 - suffix.length).replace(/[. ]+$/, "")
  return `${title}${suffix}.md`
}
export function downloadClientQuotation(quote: ClientQuotation): void {
  const text = clientQuotationMarkdown(quote), url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }))
  try { const anchor = document.createElement("a"); anchor.href = url; anchor.download = clientQuotationFilename(quote); document.body.append(anchor); try { anchor.click() } finally { anchor.remove() } }
  finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000) }
}

const storageKey = "friday-client-quotations-v1"
const storedSchema = z.object({ version: z.literal(1), records: z.array(z.unknown()) }).strict()
function browserRows(): unknown[] { const raw = localStorage.getItem(storageKey); return raw ? storedSchema.parse(JSON.parse(raw)).records : [] }
function rowIdentity(row: unknown): { id?: string; projectId?: string } { return z.object({ id: z.string().optional(), projectId: z.string().optional() }).passthrough().safeParse(row).data ?? {} }
function browserList(projectId: string): ClientQuotationList {
  const records: ClientQuotation[] = [], issues: string[] = [], ids = new Set<string>()
  for (const row of browserRows()) {
    const identity = rowIdentity(row)
    if (identity.projectId && identity.projectId !== projectId) continue
    const parsed = clientQuotationSchema.safeParse(row)
    if (!parsed.success || parsed.data.projectId !== projectId || ids.has(parsed.data.id.toLowerCase())) { issues.push("A saved quotation is unreadable or duplicated. Its original data is preserved."); continue }
    ids.add(parsed.data.id.toLowerCase()); records.push(parsed.data)
  }
  if (records.length > 200) { issues.push("This project exceeds the 200-quotation limit. Original records are preserved."); return { records: records.slice(0, 200), issues } }
  return { records, issues }
}
function projectExists(projectId: string): WorkspaceProject {
  const state = useProjects.getState()
  if (!state.ready || state.loadError) throw new Error(state.loadError || "Wait for the project workspace to open.")
  const project = state.projects.find(value => value.id === projectId)
  if (!project) throw new Error("The originating project no longer exists.")
  return project
}
function sourceFingerprint(item: ProjectItem): string { return JSON.stringify([recordFingerprint(item), item.origin ?? null]) }
function recoveryFingerprint(projectId: string): string | null { return localStorage.getItem(`friday-service-recovery-v1:${projectId}`) }
const ownerGenerations = new Map<string, number>()
function ownerGeneration(projectId: string): number { return ownerGenerations.get(projectId) ?? 0 }
function checkOwner(projectId: string, fingerprint: string, generation: number): void {
  if (JSON.stringify(projectExists(projectId)) !== fingerprint || ownerGeneration(projectId) !== generation) throw new Error("The originating project changed. Review the latest version.")
}
interface Preparation { request: ClientQuotationRequest; client: ClientLead; item: ProjectItem; projectFingerprint: string; ownerGeneration: number; recovery: string | null; preview: QuotationPreview }
function capturePreparation(lead: ClientLead, item: ProjectItem, language: QuotationLanguage): Preparation {
  const client = structuredClone(lead), source = structuredClone(item), project = projectExists(client.projectId)
  const preparation = { request: clientQuotationRequestSchema.parse({ id: crypto.randomUUID(), projectId: client.projectId, clientId: client.id, expectedClientRevision: client.revision,
    service: { id: source.id, projectId: source.projectId, title: source.title, description: source.description ?? "" }, language }),
    client, item: source, projectFingerprint: JSON.stringify(project), ownerGeneration: ownerGeneration(client.projectId), recovery: recoveryFingerprint(client.projectId), preview: previewClientQuotation(client, source, language) }
  checkPreparation(preparation)
  return preparation
}
function checkPreparation(preparation: Preparation): void {
  const { client, item } = preparation, clients = useClientAcquisition.getState()
  checkOwner(client.projectId, preparation.projectFingerprint, preparation.ownerGeneration)
  if (clients.storageError || clients.errors[client.projectId]) throw new Error(clients.storageError || clients.errors[client.projectId])
  const saved = clients.leads.find(value => value.id === client.id && value.projectId === client.projectId), draft = clients.drafts.find(value => value.id === client.id)
  if (!saved || JSON.stringify(saved) !== JSON.stringify(client) || (draft && JSON.stringify(draft) !== JSON.stringify(client))) throw new Error("Save this client's current edits before preparing a quotation.")
  const source = useProjects.getState().items.find(value => value.id === item.id && value.projectId === client.projectId)
  if (!source || source.type !== "task" || source.tag !== SERVICE_TAG || sourceFingerprint(source) !== sourceFingerprint(item)) throw new Error("The saved engagement changed. Review the latest version.")
  const recovery = readServiceRecovery(client.projectId)
  if (recovery?.originalId === item.id && JSON.stringify(recovery.draft) !== JSON.stringify(readService(item))) throw new Error("Save or review this engagement's retained draft before preparing its quotation.")
  if (recoveryFingerprint(client.projectId) !== preparation.recovery) throw new Error("The engagement draft changed during preparation. Review it first.")
}
function browserCreate(preparation: Preparation): ClientQuotation {
  const request = preparation.request, listing = browserList(request.projectId)
  if (listing.issues.length) throw new Error("Repair or export unreadable quotations before preparing another. Original data is preserved.")
  const rows = browserRows()
  if (rows.some(row => rowIdentity(row).id?.toLowerCase() === request.id.toLowerCase())) throw new Error("This quotation identifier already exists. Reload the quotation history.")
  if (listing.records.length >= 200) throw new Error("This project has reached the 200-quotation limit. Previous quotations are preserved.")
  const clientRaw = localStorage.getItem("friday-client-leads-v1")
  const leads = z.object({ version: z.literal(1), leads: z.array(clientLeadSchema) }).parse(JSON.parse(clientRaw ?? "{}"))
  const client = leads.leads.find(value => value.id === request.clientId && value.projectId === request.projectId)
  if (!client || JSON.stringify(client) !== JSON.stringify(preparation.client)) throw new Error("This client changed in storage. Reload and review before preparing.")
  const workspaceRaw = localStorage.getItem("friday-project-workspace-v2")
  const workspace = z.object({ version: z.literal(2), projects: z.array(z.object({ id: z.string() }).passthrough()), items: z.array(z.object({ id: z.string(), projectId: z.string(), type: z.string(), tag: z.string().optional(), title: z.string(), description: z.string().optional() }).passthrough()) }).parse(JSON.parse(workspaceRaw ?? "{}"))
  const source = workspace.items.find(value => value.id === request.service.id && value.projectId === request.projectId)
  if (!workspace.projects.some(value => value.id === request.projectId) || !source || source.type !== "task" || source.tag !== SERVICE_TAG || source.title !== request.service.title || source.description !== request.service.description) throw new Error("The saved engagement changed in storage. Reload and review before preparing.")
  const quote = clientQuotationSchema.parse({ version: 1, id: request.id, projectId: request.projectId, clientId: request.clientId, clientRevision: request.expectedClientRevision, ...preparation.preview, createdAt: new Date().toISOString() })
  localStorage.setItem(storageKey, JSON.stringify({ version: 1, records: [...rows, quote] }))
  return quote
}
let operations: Promise<unknown> = Promise.resolve()
function serial<T>(operation: () => Promise<T>): Promise<T> { const next = operations.catch(() => {}).then(operation); operations = next.catch(() => {}); return next }
const pendingLoads = new Map<string, Promise<void>>()
interface QuotationStore {
  records: ClientQuotation[]; loaded: string[]; loading: string[]; busy: string[]; errors: Record<string, string>; issues: Record<string, string[]>
  load: (projectId: string) => Promise<void>
  prepare: (lead: ClientLead, item: ProjectItem, language: QuotationLanguage) => Promise<ClientQuotation>
}
export const useClientQuotations = create<QuotationStore>((set, get) => ({
  records: [], loaded: [], loading: [], busy: [], errors: {}, issues: {},
  load: projectId => {
    const pending = pendingLoads.get(projectId); if (pending) return pending
    let fingerprint: string, generation: number
    try { fingerprint = JSON.stringify(projectExists(projectId)); generation = ownerGeneration(projectId) }
    catch (failure) { set(state => ({ errors: { ...state.errors, [projectId]: failure instanceof Error ? failure.message : String(failure) } })); return Promise.resolve() }
    set(state => ({ loading: [...new Set([...state.loading, projectId])] }))
    const operation = serial(async () => {
      try {
        checkOwner(projectId, fingerprint, generation)
        const response = isDesktop ? listSchema.parse(await invokeCommand<unknown>("list_client_quotations", { projectId })) : browserList(projectId)
        checkOwner(projectId, fingerprint, generation)
        if (response.records.some(record => record.projectId !== projectId) || new Set(response.records.map(record => record.id.toLowerCase())).size !== response.records.length) throw new Error("Quotation storage returned an unexpected identity. Original records are preserved.")
        set(state => ({ records: [...state.records.filter(record => record.projectId !== projectId), ...response.records], loaded: [...new Set([...state.loaded, projectId])], errors: { ...state.errors, [projectId]: "" }, issues: { ...state.issues, [projectId]: response.issues } }))
      } catch (failure) { set(state => ({ errors: { ...state.errors, [projectId]: failure instanceof Error ? failure.message : String(failure) } })) }
      finally { set(state => ({ loading: state.loading.filter(id => id !== projectId) })) }
    }).finally(() => { pendingLoads.delete(projectId) })
    pendingLoads.set(projectId, operation); return operation
  },
  prepare: (lead, item, language) => {
    let preparation: Preparation
    try { preparation = capturePreparation(lead, item, language) } catch (failure) { return Promise.reject(failure) }
    return serial(async () => {
      const projectId = preparation.request.projectId, clientId = preparation.request.clientId
      checkPreparation(preparation)
      if (!get().loaded.includes(projectId) || get().errors[projectId]) throw new Error(get().errors[projectId] || "Load quotation history before preparing another.")
      if (get().issues[projectId]?.length) throw new Error("Repair or export unreadable quotations before preparing another. Original data is preserved.")
      set(state => ({ busy: [...new Set([...state.busy, clientId])] }))
      try {
        const quote = isDesktop ? await (async () => {
          let result: unknown
          await durableWorkspaceWrite(async () => { checkPreparation(preparation); result = await invokeCommand<unknown>("create_client_quotation", { request: preparation.request }) })
          return clientQuotationSchema.parse(result)
        })() : browserCreate(preparation)
        const expected = { version: 1, id: preparation.request.id, projectId, clientId, clientRevision: preparation.client.revision, ...preparation.preview }
        const expectedQuote = clientQuotationSchema.parse({ ...expected, createdAt: quote.createdAt })
        if (JSON.stringify(quote) !== JSON.stringify(expectedQuote)) throw new Error("Storage returned unexpected quotation facts. Reload history before retrying.")
        checkOwner(projectId, preparation.projectFingerprint, preparation.ownerGeneration)
        set(state => ({ records: [...state.records.filter(record => record.id !== quote.id), quote] }))
        return quote
      } finally { set(state => ({ busy: state.busy.filter(id => id !== clientId) })) }
    })
  },
}))

/** Browser preview follows the existing explicit whole-project removal policy. */
useProjects.subscribe((state, previous) => {
  if (!state.ready || state.loadError || !previous.ready || previous.loadError) return
  const removed = previous.projects.filter(project => !state.projects.some(value => value.id === project.id)).map(project => project.id)
  if (!removed.length) return
  for (const id of removed) ownerGenerations.set(id, ownerGeneration(id) + 1)
  useClientQuotations.setState(current => ({ records: current.records.filter(record => !removed.includes(record.projectId)), loaded: current.loaded.filter(id => !removed.includes(id)) }))
  if (isDesktop) return
  try {
    const rows = browserRows(), retained = rows.filter(row => !removed.includes(rowIdentity(row).projectId ?? ""))
    if (retained.length !== rows.length) localStorage.setItem(storageKey, JSON.stringify({ version: 1, records: retained }))
  } catch { useClientQuotations.setState(current => ({ errors: { ...current.errors, ...Object.fromEntries(removed.map(id => [id, "Project quotations could not be removed from browser storage. Original data is preserved."])) } })) }
})
