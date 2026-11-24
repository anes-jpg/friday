import { useEffect, useId, useMemo, useRef, useState } from "react"
import { ArrowUpRight, CalendarDays, RefreshCw, Search, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { WorkspaceCard, WorkspaceCardContent, WorkspaceCardHeader } from "@/components/workbench/WorkspaceCard"
import { useClientAcquisition } from "@/lib/client-acquisition"
import { clientFollowUpRows, clientPanelLanguage, clientPanelStageLabels, filterClientFollowUps, followUpCalendarDay, savedClientQuotations, type FollowUpState } from "@/lib/client-follow-ups"
import { useDailyWork } from "@/lib/daily-work"
import { useProjects } from "@/lib/projects"
import { formatDzd } from "@/lib/service-workspace"
import { openClientWorkRecord, openWorkRecord } from "@/lib/work-navigation"

const copy = {
  en: { title: "Clients to follow up", subtitle: "Keep the next promised action in sight.", search: "Find a client or next action", projects: "Client project filter", allProjects: "All projects", due: "Due now", all: "All clients", draft: "Draft edits", client: "Client", project: "Project", next: "Next action", followUp: "Follow-up", empty: "No client follow-ups due", noMatch: "No clients match these filters", emptyHint: "Save a client and a follow-up date in a project's Clients workspace.", create: "Open client workspace", loading: "Loading client records…", partial: "Some project records are unavailable. This list is partial.", retry: "Retry unavailable projects", noDate: "No date set", noAction: "Next action not recorded", notQueued: "Not in task queue", viewAll: "Show all matches", showLess: "Show fewer", quotations: "Saved quotations", quotationHint: "Entered DZD line items; open an engagement to review its terms.", unreadable: "Unreadable engagement — open to recover", unnamed: "Untitled lead", customer: "Customer to confirm", calendarError: "The saved timezone is invalid. Review Daily work settings before relying on due counts.", count: "due", total: "clients", recorded: "Saved schedule", incomplete: "Loading more projects" },
  fr: { title: "Clients à relancer", subtitle: "Gardez la prochaine action promise en vue.", search: "Chercher un client ou une action", projects: "Filtrer les projets clients", allProjects: "Tous les projets", due: "À relancer", all: "Tous les clients", draft: "Brouillon modifié", client: "Client", project: "Projet", next: "Prochaine action", followUp: "Relance", empty: "Aucune relance à faire", noMatch: "Aucun client ne correspond aux filtres", emptyHint: "Enregistrez un client et une date de relance dans l'espace Clients d'un projet.", create: "Ouvrir l'espace Clients", loading: "Chargement des clients…", partial: "Certains projets sont indisponibles. La liste est partielle.", retry: "Réessayer les projets indisponibles", noDate: "Date non définie", noAction: "Prochaine action non renseignée", notQueued: "Sans tâche de relance", viewAll: "Afficher tous les résultats", showLess: "Afficher moins", quotations: "Devis enregistrés", quotationHint: "Montants saisis en DZD ; ouvrez la prestation pour vérifier les conditions.", unreadable: "Prestation illisible — ouvrir pour récupérer", unnamed: "Client sans nom", customer: "Client à confirmer", calendarError: "Le fuseau horaire enregistré est invalide. Vérifiez les paramètres du travail quotidien.", count: "à relancer", total: "clients", recorded: "Calendrier enregistré", incomplete: "Chargement d'autres projets" },
  ar: { title: "عملاء للمتابعة", subtitle: "اجعل الخطوة التالية المتفق عليها واضحة.", search: "ابحث عن عميل أو خطوة تالية", projects: "تصفية مشاريع العملاء", allProjects: "كل المشاريع", due: "المتابعة الآن", all: "كل العملاء", draft: "تعديلات مسودة", client: "العميل", project: "المشروع", next: "الخطوة التالية", followUp: "المتابعة", empty: "لا توجد متابعة مستحقة", noMatch: "لا يوجد عملاء مطابقون للتصفية", emptyHint: "احفظ عميلاً وتاريخ متابعة في مساحة العملاء داخل المشروع.", create: "فتح مساحة العملاء", loading: "جارٍ تحميل العملاء…", partial: "بعض المشاريع غير متاحة. هذه القائمة جزئية.", retry: "إعادة محاولة المشاريع غير المتاحة", noDate: "لم يُحدد التاريخ", noAction: "لم تُسجل الخطوة التالية", notQueued: "دون مهمة متابعة", viewAll: "عرض كل النتائج", showLess: "عرض أقل", quotations: "عروض الأسعار المحفوظة", quotationHint: "المبالغ المدخلة بالدينار الجزائري؛ افتح الخدمة لمراجعة شروطها.", unreadable: "خدمة غير مقروءة — افتحها للاستعادة", unnamed: "عميل دون اسم", customer: "العميل بحاجة للتأكيد", calendarError: "المنطقة الزمنية المحفوظة غير صالحة. راجع إعدادات العمل اليومي قبل الاعتماد على تواريخ المتابعة.", count: "للمتابعة", total: "عملاء", recorded: "المواعيد المحفوظة", incomplete: "جارٍ تحميل مشاريع إضافية" },
} as const
const stateLabels: Record<keyof typeof copy, Record<FollowUpState, string>> = {
  en: { overdue: "Overdue", today: "Today", upcoming: "Upcoming", completed: "Completed", unscheduled: "Unscheduled", invalid: "Invalid date" },
  fr: { overdue: "En retard", today: "Aujourd'hui", upcoming: "À venir", completed: "Terminée", unscheduled: "Non planifiée", invalid: "Date invalide" },
  ar: { overdue: "متأخرة", today: "اليوم", upcoming: "قادمة", completed: "مكتملة", unscheduled: "غير مجدولة", invalid: "تاريخ غير صالح" },
}

/** A read-only daily view of the existing revision-checked client store. */
export function ClientFollowUpPanel() {
  const { projects, items, activeId, ready, loadError } = useProjects()
  const { leads, drafts, loaded, errors, load, storageError } = useClientAcquisition()
  const timezone = useDailyWork(state => state.preferences.timezone)
  const [scope, setScope] = useState("all")
  const [query, setQuery] = useState("")
  const [attentionOnly, setAttentionOnly] = useState(true)
  const [expanded, setExpanded] = useState(false)
  const [clock, setClock] = useState(() => new Date())
  const attempted = useRef(new Set<string>())
  const searchId = useId(), scopeId = useId()
  const projectIds = projects.map(project => project.id).sort().join("\n")
  const effectiveScope = scope === "all" || projects.some(project => project.id === scope) ? scope : "all"
  const contextProject = projects.find(project => project.id === (effectiveScope === "all" ? activeId : effectiveScope))
  const language = clientPanelLanguage(contextProject?.responseLanguage || "en")
  const text = copy[language]
  const calendar = useMemo(() => { try { return { day: followUpCalendarDay(timezone, clock), error: false } } catch { return { day: "", error: true } } }, [timezone, clock])
  const rows = useMemo(() => clientFollowUpRows(projects, leads, drafts, items, calendar.day), [projects, leads, drafts, items, calendar.day])
  const matches = filterClientFollowUps(rows, effectiveScope, query, attentionOnly)
  const visible = expanded ? matches : matches.slice(0, 6)
  const quotations = useMemo(() => savedClientQuotations(projects, items, effectiveScope), [projects, items, effectiveScope])
  const relevantProjects = projects.filter(project => effectiveScope === "all" || project.id === effectiveScope)
  const failed = relevantProjects.filter(project => Boolean(errors[project.id]))
  const pending = relevantProjects.filter(project => !loaded.includes(project.id) && !errors[project.id])
  const dueCount = rows.filter(row => row.needsAttention && (effectiveScope === "all" || row.project.id === effectiveScope)).length
  useEffect(() => {
    if (!ready || loadError || storageError) return
    for (const projectId of projectIds.split("\n").filter(Boolean)) {
      if (attempted.current.has(projectId) || useClientAcquisition.getState().loaded.includes(projectId)) continue
      attempted.current.add(projectId)
      void load(projectId)
    }
  }, [projectIds, ready, loadError, storageError, load])
  useEffect(() => {
    const refresh = () => { if (document.visibilityState !== "hidden") setClock(new Date()) }
    const timer = window.setInterval(refresh, 60_000)
    window.addEventListener("focus", refresh); document.addEventListener("visibilitychange", refresh)
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh) }
  }, [])
  useEffect(() => { setExpanded(false) }, [query, effectiveScope, attentionOnly])
  const retry = () => { for (const project of failed) void load(project.id) }
  const openContext = contextProject || relevantProjects[0]
  return <WorkspaceCard className="client-follow-up-panel" aria-label={text.title} dir={language === "ar" ? "rtl" : undefined}>
    <WorkspaceCardHeader className="client-follow-up-heading"><div><span className="instrument-label"><Users size={14} />{text.recorded}</span><h3>{text.title}</h3><p>{text.subtitle}</p></div><div className="client-follow-up-count" aria-live="polite"><strong>{calendar.error ? "—" : dueCount}</strong><span>{text.count}{pending.length || failed.length || storageError ? " · …" : ""}</span></div></WorkspaceCardHeader>
    <WorkspaceCardContent className="client-follow-up-content">
      <div className="client-follow-up-filters"><label htmlFor={searchId} className="client-follow-up-search"><Search size={15} /><span className="sr-only">{text.search}</span><Input id={searchId} value={query} onChange={event => setQuery(event.target.value)} placeholder={text.search} dir="auto" /></label><label htmlFor={scopeId} className="sr-only">{text.projects}</label><select id={scopeId} value={effectiveScope} onChange={event => setScope(event.target.value)}><option value="all">{text.allProjects}</option>{projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select><div className="client-follow-up-switch"><Button size="sm" variant="ghost" aria-pressed={attentionOnly} onClick={() => setAttentionOnly(true)}>{text.due}</Button><Button size="sm" variant="ghost" aria-pressed={!attentionOnly} onClick={() => setAttentionOnly(false)}>{text.all}</Button></div></div>
      {(loadError || storageError) && <p className="project-error" role="alert">{loadError || storageError}</p>}
      {calendar.error && <p className="project-error" role="alert">{text.calendarError}</p>}
      {pending.length > 0 && <p className="client-follow-up-load" role="status">{leads.length ? text.incomplete : text.loading} <bdi>{loaded.filter(id => relevantProjects.some(project => project.id === id)).length}/{relevantProjects.length}</bdi></p>}
      {failed.length > 0 && <div className="client-follow-up-errors"><p role="alert">{text.partial}</p>{failed.map(project => <p key={project.id}><bdi>{project.name}</bdi>: <span dir="auto">{errors[project.id]}</span></p>)}<Button size="sm" variant="outline" onClick={retry}><RefreshCw size={14} />{text.retry}</Button></div>}
      {visible.length > 0 ? <div className="client-follow-up-table" role="table" aria-label={text.title}><div className="client-follow-up-columns" role="row"><span role="columnheader">{text.client}</span><span role="columnheader">{text.project}</span><span role="columnheader">{text.next}</span><span role="columnheader">{text.followUp}</span></div>{visible.map(row => <div key={`${row.project.id}:${row.lead.id}`} className="client-follow-up-row" role="row"><div role="cell" className="client-follow-up-name"><button type="button" onClick={() => openClientWorkRecord(row.project.id, row.lead.id)}><strong dir="auto">{row.lead.name || text.unnamed}</strong><ArrowUpRight size={14} /></button><span>{clientPanelStageLabels[language][row.lead.stage]}{row.hasDraft ? ` · ${text.draft}` : ""}</span></div><div role="cell" className="client-follow-up-project"><bdi>{row.project.name}</bdi></div><div role="cell" className="client-follow-up-action" dir="auto">{row.lead.nextAction || text.noAction}</div><div role="cell" className="client-follow-up-date" data-state={row.state}><span><CalendarDays size={13} />{stateLabels[language][row.state]}</span>{row.date ? <time dateTime={row.state === "invalid" ? undefined : row.date}><bdi>{row.date}</bdi></time> : <small>{text.noDate}</small>}{row.date && !row.queued && <small>{text.notQueued}</small>}</div></div>)}</div> : !pending.length && !failed.length && !loadError && !storageError && !calendar.error ? <div className="client-follow-up-empty"><h4>{attentionOnly && !query ? text.empty : text.noMatch}</h4><p>{text.emptyHint}</p>{openContext && <Button variant="outline" size="sm" onClick={() => openWorkRecord(openContext.id, "clients")}>{text.create}<ArrowUpRight size={14} /></Button>}</div> : null}
      {matches.length > 6 && <Button variant="ghost" size="sm" onClick={() => setExpanded(value => !value)}>{expanded ? text.showLess : `${text.viewAll} (${matches.length})`}</Button>}
      {quotations.length > 0 && <details className="client-follow-up-quotes"><summary>{text.quotations}<span>{quotations.length}</span></summary><p>{text.quotationHint}</p><ul>{quotations.slice(0, expanded ? undefined : 6).map(quotation => <li key={quotation.item.id}><button type="button" onClick={() => openWorkRecord(quotation.project.id, "services", quotation.item.id)}><span><strong dir="auto">{quotation.item.title}</strong><small><bdi>{quotation.project.name}</bdi> · <bdi>{typeof quotation.centimes !== "number" ? text.unreadable : quotation.client || text.customer}</bdi></small></span><span>{typeof quotation.centimes !== "number" ? <span className="client-follow-up-quote-error">{text.unreadable}</span> : <bdi dir="ltr">{formatDzd(quotation.centimes)}</bdi>}<ArrowUpRight size={14} /></span></button></li>)}</ul>{quotations.length > 6 && !expanded && <Button variant="ghost" size="sm" onClick={() => setExpanded(true)}>{text.viewAll} ({quotations.length})</Button>}</details>}
    </WorkspaceCardContent>
  </WorkspaceCard>
}
