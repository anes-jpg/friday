import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { AsciiLoader } from "@/components/ui/ascii-loader"
import { placeDetails, type MapPlace } from "@/lib/places"
import { businessPhone, businessWebsite, createWebsiteProject, type WebsiteProjectOptions } from "@/lib/business-workflow"
import { openWorkRecord } from "@/lib/work-navigation"
import { useDailyWork } from "@/lib/daily-work"
import { isDesktop } from "@/lib/ipc"
import { useProjects } from "@/lib/projects"
import { builderRecipes, type BuilderRecipeId } from "@/lib/builder-recipes"
import { ArrowRight, Globe, Languages, Pencil, Store, Type } from "lucide-react"
import "@/styles/website-project-dialog.css"

export function WebsiteProjectDialog({ place, onClose }: { place: MapPlace; onClose: () => void }) {
  const details = useQuery({ queryKey: ["place-details", place.id], queryFn: ({ signal }) => placeDetails(place, signal), staleTime: 30 * 60_000 })
  const business = { ...(details.data ?? place), details: { ...details.data?.details, ...place.details } }
  const existing = useProjects(state => state.projects.find(project => project.tags.includes(`business:${encodeURIComponent(business.id)}`)))
  const [language, setLanguage] = useState<WebsiteProjectOptions["language"]>("fr")
  const [recipe, setRecipe] = useState<BuilderRecipeId>("bts-business")
  const [goal, setGoal] = useState(`Create a website that helps customers discover ${place.name} and get in touch.`)
  const [direction, setDirection] = useState("A distinctive, clear business identity. Strong typography, mobile-first layout, services, location, and one clear contact action.")
  const [editing, setEditing] = useState<"goal" | "direction" | "stack" | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const create = async () => {
    setBusy(true); setError(null)
    try {
      const result = await createWebsiteProject(business, { language, goal, direction, recipe })
      useDailyWork.setState({contextProjectId:result.project.id,selectedSourceIds:result.sourceIds,selectedTaskId:undefined})
      openWorkRecord(result.project.id, "builder")
      onClose()
    } catch (failure) { setError(`Could not finish preparing the project: ${String(failure)}. You can retry; saved records will be reused.`) }
    finally { setBusy(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}><DialogContent className="website-project-dialog"><DialogHeader><span className="instrument-label">From map to website</span><DialogTitle>Build for {business.name}</DialogTitle><DialogDescription>Review your business and shape the brief, then choose a website preset.</DialogDescription></DialogHeader>
    {details.isFetching && <AsciiLoader label="Reading the business listing" />}
    {details.isError && <p className="place-source">Detailed listing unavailable. Only the displayed information will be included.</p>}
    <div className={`website-project-bento${existing ? " is-existing" : ""}`}>
      <section className="website-bento-card website-bento-business" aria-label="Selected business">
        <header><span className="website-bento-icon"><Store size={20} aria-hidden="true" /></span><span className="instrument-label">Selected business</span></header>
        <div><h3 dir="auto">{business.name}</h3><p className="website-bento-category">{business.category.replaceAll("_", " ")}</p></div>
        <dl className="website-bento-facts"><div><dt>Location</dt><dd dir="auto">{business.address || "Address not supplied"}</dd></div><div><dt>Contact</dt><dd>{businessPhone(business) || "Phone not supplied"}</dd></div><div><dt>Current website</dt><dd>{businessWebsite(business) || "Not supplied by this listing. Verify independently."}</dd></div></dl>
        <p className="website-bento-note">The listing travels with your project as a saved source.</p>
      </section>
      {existing ? <section className="website-bento-card website-bento-resume"><span className="website-bento-icon"><ArrowRight size={20} aria-hidden="true" /></span><h3>Pick up where you left off.</h3><p>Continue {existing.name}. Its brief, language, and task progress will be preserved. Edit them in the project workspace.</p></section> : <>
        <section className="website-bento-card website-bento-goal" aria-labelledby="website-goal-heading"><header><h3 id="website-goal-heading"><Globe size={16} aria-hidden="true" />Website goal</h3><Button variant="ghost" size="sm" disabled={busy} aria-label={editing === "goal" ? "Finish editing website goal" : "Edit website goal"} aria-expanded={editing === "goal"} onClick={() => setEditing(editing === "goal" ? null : "goal")}><Pencil size={14} aria-hidden="true" />{editing === "goal" ? "Done" : "Edit"}</Button></header>{editing === "goal" ? <label className="website-field">Website goal<Textarea value={goal} disabled={busy} onChange={event => setGoal(event.target.value)} rows={3} maxLength={2000} /></label> : <p className="website-bento-copy" dir="auto">{goal || "Add the outcome you want this website to achieve."}</p>}</section>
        <section className="website-bento-card website-bento-direction" aria-labelledby="website-direction-heading"><header><h3 id="website-direction-heading"><Type size={16} aria-hidden="true" />Design direction</h3><Button variant="ghost" size="sm" disabled={busy} aria-label={editing === "direction" ? "Finish editing design direction" : "Edit design direction"} aria-expanded={editing === "direction"} onClick={() => setEditing(editing === "direction" ? null : "direction")}><Pencil size={14} aria-hidden="true" />{editing === "direction" ? "Done" : "Edit"}</Button></header>{editing === "direction" ? <label className="website-field">Design direction<Textarea value={direction} disabled={busy} onChange={event => setDirection(event.target.value)} rows={3} maxLength={4000} /></label> : <p className="website-bento-copy" dir="auto">{direction || "Describe the character, content, and feel of the website."}</p>}</section>
        <section className="website-bento-card website-bento-language"><h3><Languages size={16} aria-hidden="true" />Language</h3><fieldset className="website-language-options" disabled={busy}><legend className="sr-only">Customer-facing language</legend>{([{ id: "fr", label: "French" }, { id: "ar", label: "Arabic" }, { id: "en", label: "English" }] as const).map(option => <label key={option.id} data-selected={language === option.id}><input type="radio" name={`website-language-${place.id}`} value={option.id} checked={language === option.id} onChange={() => setLanguage(option.id)} />{option.label}</label>)}</fieldset></section>
        <section className="website-bento-card website-bento-stack"><header><h3>Website stack</h3><Button variant="ghost" size="sm" disabled={busy} aria-label={editing === "stack" ? "Finish choosing website stack" : "Change website stack"} aria-expanded={editing === "stack"} onClick={() => setEditing(editing === "stack" ? null : "stack")}>{editing === "stack" ? "Done" : "Change"}</Button></header>{editing === "stack" ? <label className="website-field">Website stack<select value={recipe} disabled={busy} onChange={event => setRecipe(event.target.value as BuilderRecipeId)}>{builderRecipes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label> : <strong>{builderRecipes.find(item => item.id === recipe)?.name}</strong>}<p className="website-bento-note">{builderRecipes.find(item => item.id === recipe)?.summary}</p></section>
      </>}
    </div>
    <p className="place-source">{isDesktop ? "A local parent folder is created for this project. Next, choose a preset and review the full project setup in Builder." : "Save the brief and choose a preset here. Open Windows to create, check and preview the website project."}</p>
    {busy && <AsciiLoader label="Preparing folder, source, and tasks" />}{error && <p role="alert" className="places-error">{error}</p>}
    <DialogFooter><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button variant="outline" disabled={busy || details.isFetching || !goal.trim()} onClick={() => void create()}>{existing ? "Continue in Builder" : "Choose website preset"}</Button></DialogFooter>
  </DialogContent></Dialog>
}
