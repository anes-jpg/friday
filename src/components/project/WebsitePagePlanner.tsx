import { useEffect, useState } from "react"
import { ArrowDown, ArrowUp, Check, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useDailyWork } from "@/lib/daily-work"
import type { WorkspaceProject } from "@/lib/projects"
import type { WebsiteDraft } from "@/lib/better-tstack"
import { newWebsitePagePlan, newWebsitePage, newWebsiteSection, useWebsitePagePlans, websitePagePlanIssue, websitePlanApprovalIssue, websitePlanSources, type WebsitePlannedPage } from "@/lib/website-page-plan"
import "@/styles/website-page-plan.css"

// Adapts Watermelon's Onboarding Checklist's ordered review rows to FRIDAY's
// existing neutral controls; no height animation, sample colors or dependencies.
export function WebsitePagePlanner({ project, draft, disabled = false }: { project: WorkspaceProject; draft: WebsiteDraft; disabled?: boolean }) {
  const saved = useWebsitePagePlans(state => state.plans.find(plan => plan.projectId === project.id))
  const storageError = useWebsitePagePlans(state => state.storageError)
  const unsaved = useWebsitePagePlans(state => state.unsavedProjectIds.includes(project.id))
  const sources = useDailyWork(state => state.captures)
  const sourcesReady = useDailyWork(state => state.ready && !state.error)
  const [initialPlan] = useState(() => newWebsitePagePlan(draft))
  const [selectedId, setSelectedId] = useState(saved?.pages[0].id || initialPlan.pages[0].id)
  const [error, setError] = useState<string | null>(null)
  const plan = saved || initialPlan
  const selected = plan.pages.find(page => page.id === selectedId) || plan.pages[0]
  const locked = disabled || Boolean(storageError) || project.id !== draft.projectId
  const validation = websitePagePlanIssue(plan)
  const approved = !unsaved && !websitePlanApprovalIssue(saved, draft, sources)
  const act = (operation: () => void) => { setError(null); try { operation() } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) } }
  useEffect(() => {
    if (saved || storageError || draft.projectId !== project.id) return
    try { useWebsitePagePlans.getState().save(initialPlan) } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
  }, [saved, storageError, initialPlan, project.id, draft.projectId])
  const savePages = (pages: typeof plan.pages) => act(() => useWebsitePagePlans.getState().save({ ...plan, pages }))
  const updatePage = (patch: Partial<WebsitePlannedPage>) => savePages(plan.pages.map(page => page.id === selected.id ? { ...page, ...patch } : page))
  const movePage = (index: number, offset: number) => {
    const pages = [...plan.pages], destination = index + offset
    if (destination < 0 || destination >= pages.length) return
    ;[pages[index], pages[destination]] = [pages[destination], pages[index]]
    savePages(pages)
  }
  const moveSection = (index: number, offset: number) => {
    const sections = [...selected.sections], destination = index + offset
    if (destination < 0 || destination >= sections.length) return
    ;[sections[index], sections[destination]] = [sections[destination], sections[index]]
    updatePage({ sections })
  }
  const addPage = () => {
    let index = plan.pages.length + 1
    while (plan.pages.some(page => page.path === `/page-${index}`)) index += 1
    const page = newWebsitePage(index)
    savePages([...plan.pages, page]); setSelectedId(page.id)
  }
  const evidence = websitePlanSources(draft, sources)
  return <section className="website-page-planner" aria-label="Website page planner">
    <header className="website-plan-heading"><div><span className="instrument-label">Pages / navigation / copy</span><h4>Plan the pages before building.</h4><p>Arrange the navigation and write the copy you want visitors to see. Keep unknown facts explicit.</p></div><span className="website-plan-status" role="status">{unsaved ? "Unsaved edits" : approved ? `Approved · revision ${plan.revision}` : `Draft · revision ${plan.revision}`}</span></header>
    <div className="website-plan-layout">
      <div className="website-plan-page-list"><span className="instrument-label">Page order · {plan.pages.length}/12</span><ol aria-label="Planned pages">{plan.pages.map((page, index) => <li key={page.id} data-selected={page.id === selected.id}>
        <button type="button" className="website-plan-select" aria-pressed={page.id === selected.id} onClick={() => setSelectedId(page.id)}><span>{String(index + 1).padStart(2, "0")}</span><span><strong dir="auto">{page.title || "Untitled page"}</strong><small>{page.path || "Route needed"}{page.inNavigation ? "" : " · unlisted"}</small></span></button>
        <div className="website-plan-row-actions"><Button type="button" variant="ghost" size="icon-sm" aria-label={`Move ${page.title || "page"} up`} disabled={locked || index === 0} onClick={() => movePage(index, -1)}><ArrowUp size={14} /></Button><Button type="button" variant="ghost" size="icon-sm" aria-label={`Move ${page.title || "page"} down`} disabled={locked || index === plan.pages.length - 1} onClick={() => movePage(index, 1)}><ArrowDown size={14} /></Button></div>
      </li>)}</ol><Button type="button" variant="outline" disabled={locked || plan.pages.length >= 12} onClick={addPage}><Plus size={14} />Add page</Button></div>
      <fieldset className="website-plan-editor" disabled={locked}><legend className="sr-only">Edit planned page</legend>
        <div className="website-plan-fields"><label>Page title<input dir="auto" aria-label="Page title" maxLength={160} value={selected.title} onChange={event => updatePage({ title: event.target.value })} /></label><label>Page route<input dir="ltr" aria-label="Page route" maxLength={160} value={selected.path} spellCheck={false} onChange={event => updatePage({ path: event.target.value })} /></label></div>
        <div className="website-plan-page-options"><label><input type="checkbox" checked={selected.inNavigation} onChange={event => updatePage({ inNavigation: event.target.checked })} />Show in navigation</label><Button type="button" variant="ghost" size="sm" disabled={plan.pages.length === 1} onClick={() => savePages(plan.pages.filter(page => page.id !== selected.id))}><Trash2 size={14} />Remove page</Button></div>
        <ol className="website-plan-sections" aria-label="Page sections">{selected.sections.map((section, index) => <li key={section.id}>
          <div className="website-plan-section-heading"><span className="instrument-label">Section {index + 1}</span><div className="website-plan-row-actions"><Button type="button" variant="ghost" size="icon-sm" aria-label={`Move section ${index + 1} up`} disabled={index === 0} onClick={() => moveSection(index, -1)}><ArrowUp size={14} /></Button><Button type="button" variant="ghost" size="icon-sm" aria-label={`Move section ${index + 1} down`} disabled={index === selected.sections.length - 1} onClick={() => moveSection(index, 1)}><ArrowDown size={14} /></Button><Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove section ${index + 1}`} disabled={selected.sections.length === 1} onClick={() => updatePage({ sections: selected.sections.filter(value => value.id !== section.id) })}><Trash2 size={14} /></Button></div></div>
          <label>Heading<input dir="auto" aria-label={`Section ${index + 1} heading`} maxLength={160} value={section.title} onChange={event => updatePage({ sections: selected.sections.map(value => value.id === section.id ? { ...value, title: event.target.value } : value) })} /></label>
          <label>Page copy<textarea dir="auto" aria-label={`Section ${index + 1} copy`} rows={4} maxLength={4000} value={section.copy} placeholder="Write the text for this section. For missing facts, write what the owner needs to confirm." onChange={event => updatePage({ sections: selected.sections.map(value => value.id === section.id ? { ...value, copy: event.target.value } : value) })} /></label>
        </li>)}</ol>
        <Button type="button" variant="outline" disabled={selected.sections.length >= 16} onClick={() => updatePage({ sections: [...selected.sections, newWebsiteSection()] })}><Plus size={14} />Add section</Button>
      </fieldset>
    </div>
    <details className="website-plan-review"><summary>Review page copy, navigation and quoted sources</summary><p>{draft.siteName} · {draft.language}</p><p className="website-plan-copy">{draft.brief}</p><ol>{plan.pages.map(page => <li key={page.id}><h5 dir="auto">{page.title || "Untitled page"} <code>{page.path || "Route needed"}</code></h5><p>{page.inNavigation ? "Shown in navigation" : "Unlisted page"}</p>{page.sections.map(section => <div key={section.id}><strong dir="auto">{section.title || "Heading needed"}</strong><p dir="auto" className="website-plan-copy">{section.copy || "Copy needed before approval."}</p></div>)}</li>)}</ol><div className="website-plan-evidence"><h5>Quoted sources · {evidence.length}</h5>{evidence.length === 0 && <p>No sources selected. Review facts supplied in the brief and page copy.</p>}{evidence.map(source => <div key={source.id}>{"missing" in source ? <p>Selected source unavailable: {source.id}</p> : <><strong dir="auto">{source.title}</strong>{source.url && <p>{source.url}</p>}{source.extractionError && <p className="project-error">Extraction failed: {source.extractionError}</p>}<p dir="auto" className="website-plan-copy">{source.text}</p>{source.truncated && <p>First 8,000 characters quoted; the remaining source text is not included.</p>}</>}</div>)}</div></details>
    <footer className="website-plan-footer"><div><p>{approved ? "This copy, page order and quoted evidence are approved." : validation || "Review the plan, brief and quoted sources, then approve this revision."}</p><small>Approval saves your content decision. File changes still go through FRIDAY’s review flow.</small></div><div className="website-plan-row-actions">{unsaved && <Button type="button" variant="outline" disabled={locked} onClick={() => act(() => useWebsitePagePlans.getState().save(plan))}>Retry saving plan</Button>}<Button type="button" variant="outline" disabled={locked || unsaved || approved || !sourcesReady || Boolean(validation)} onClick={() => act(() => useWebsitePagePlans.getState().approve(draft, sources))}>{approved && <Check size={14} />}{approved ? "Plan approved" : "Approve page plan"}</Button></div></footer>
    {(error || storageError || unsaved) && <p role="alert" className="project-error">{error || storageError || "Page plan changes are not saved. Retry saving before approving or building."}</p>}
  </section>
}
