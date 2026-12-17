import { useEffect, useState } from "react"
import { useForm, useStore } from "@tanstack/react-form"
import { ArrowRight, Check, FolderOpen } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, FieldGroup, FieldLabel, FieldDescription } from "@/components/ui/field"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectItem } from "@/components/ui/select"
import { MultiStepWizard } from "@/components/ui/MultiStepWizard"
import { ProjectIdentityPicker, ProjectMark } from "@/components/project/ProjectIdentity"
import { createDurableProject, defaultProjectIcon, emptyProjectDraft, projectDraftIssue, projectFromDraft, projectPresets, presetItems, flushProjects, useProjects, type ProjectDraft, type ProjectPreset, type WorkspaceProject } from "@/lib/projects"
import { folderTones, workflowNames, type CommandWorkflow } from "@/lib/command-center"
import { HQFolder } from "@/components/work/HQFolder"
import { useSettings } from "@/lib/settings"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import type { ProjectMetadata } from "@/lib/types"

const languages: Record<string, string> = { auto: "Match my request", en: "English", fr: "Français", ar: "العربية" }
const setupSteps = [
  { label: "Basics", description: "Name and identity" },
  { label: "Context", description: "How FRIDAY helps" },
  { label: "Review", description: "Check your setup" },
] as const

interface ProjectSetupProps {
  project?: WorkspaceProject
  workflow?: CommandWorkflow
  ownsSetup: () => boolean
  onClose: () => void
  onSaved: (projectId: string) => void
}

export function ProjectSetup({ project, workflow, ownsSetup, onClose, onSaved }: ProjectSetupProps) {
  const destination = workflow && workflowNames[workflow.id]
  const quickSave = destination ? "Save & open " + destination : "Save & close"
  const [step, setStep] = useState(0)
  const [preset, setPreset] = useState<ProjectPreset>("blank")
  const [startingTasks, setStartingTasks] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [errorField, setErrorField] = useState<keyof ProjectDraft | null>(null)
  const [focusRequest, setFocusRequest] = useState(0)
  const [folderBusy, setFolderBusy] = useState(false)
  const [discard, setDiscard] = useState(false)
  const profiles = useSettings(state => state.saved.profiles)
  const form = useForm({
    defaultValues: project ? { name: project.name, directive: project.directive, rootPath: project.rootPath || "", kind: project.kind, projectIcon: project.projectIcon ?? defaultProjectIcon(project.kind), folderColor: project.folderColor ?? "auto", instructions: project.instructions, responseLanguage: project.responseLanguage, tags: project.tags.join(", "), contextLinks: project.contextLinks.join("\n"), providerId: project.providerId, expanded: project.expanded } : { ...emptyProjectDraft },
    onSubmit: async ({ value }) => {
      if (!validate(value)) return
      let changedSelection = false
      const unsubscribe = useProjects.subscribe((current, previous) => {
        if (current.activeId !== previous.activeId) changedSelection = true
      })
      const stillCurrent = () => ownsSetup() && !changedSelection
      try {
        const record = projectFromDraft(value, project)
        if (record.rootPath) {
          try {
            if (!isDesktop) throw new Error("Attach a folder in the Windows app, or leave this field empty to plan here.")
            const metadata = await invokeCommand<ProjectMetadata>("inspect_project_metadata", { path: record.rootPath })
            record.framework = metadata.framework
          } catch (failure) {
            setError(String(failure instanceof Error ? failure.message : failure)); setErrorField("rootPath"); setStep(0); setFocusRequest(value => value + 1)
            return
          }
        }
        if (!stillCurrent()) return
        if (project) {
          useProjects.getState().saveProject(record)
          await flushProjects()
        } else {
          await createDurableProject(record, presetItems(record.id, preset, startingTasks.split("\n")), stillCurrent)
        }
        if (ownsSetup()) onSaved(record.id)
      } catch (failure) {
        setError(String(failure instanceof Error ? failure.message : failure))
        setErrorField(null)
      } finally { unsubscribe() }
    },
  })
  const busy = useStore(form.store, state => state.isSubmitting)
  const projectName = useStore(form.store, state => state.values.name)
  const dirty = useStore(form.store, state => state.isDirty) || Boolean(startingTasks.trim())
  function validate(value: ProjectDraft): boolean {
    const problem = projectDraftIssue(value) ?? (value.providerId && !profiles.some(profile => profile.id === value.providerId) ? { field: "providerId" as const, message: "This provider is no longer saved. Choose the current provider or another saved provider." } : undefined)
    setError(problem?.message || null)
    setErrorField(problem?.field || null)
    if (problem) { setStep(problem.field === "name" ? 0 : 1); setFocusRequest(value => value + 1) }
    return !problem
  }
  const requestClose = () => {
    if (busy || folderBusy) return
    if (dirty) setDiscard(true)
    else onClose()
  }
  useEffect(() => {
    if (busy || folderBusy) return
    if (discard) { document.getElementById("project-keep-editing")?.focus(); return }
    if (error && !errorField) document.getElementById("project-setup-error")?.focus()
    else if (errorField) document.getElementById(`project-${errorField}`)?.focus()
    else document.getElementById(step === 0 ? "project-name" : step === 1 ? "project-instructions" : "project-review-heading")?.focus()
  }, [step, error, errorField, focusRequest, busy, folderBusy, discard])
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = "" } }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])
  const next = () => {
    if (!validate(form.state.values)) return
    const target = Math.min(2, step + 1)
    setStep(target)
  }
  const textField = (name: "name" | "directive" | "instructions" | "tags" | "contextLinks", label: string, multiline = false, hint?: string) => <form.Field name={name} key={name}>{field => <Field data-invalid={errorField === name}>
    <FieldLabel htmlFor={`project-${name}`}>{label}</FieldLabel>
    {multiline ? <Textarea id={`project-${name}`} name={name} value={field.state.value} onChange={event => field.handleChange(event.target.value)} onBlur={field.handleBlur} rows={3} dir="auto" aria-invalid={errorField === name} aria-describedby={errorField === name ? "project-setup-error" : hint ? `project-${name}-hint` : undefined} />
      : <Input id={`project-${name}`} name={name} autoComplete="off" maxLength={name === "name" ? 120 : undefined} value={field.state.value} onChange={event => field.handleChange(event.target.value)} onBlur={field.handleBlur} dir="auto" aria-invalid={errorField === name} aria-describedby={errorField === name ? "project-setup-error" : hint ? `project-${name}-hint` : undefined} />}
    {hint && <FieldDescription id={`project-${name}-hint`}>{hint}</FieldDescription>}
  </Field>}</form.Field>
  const pickFolder = async () => {
    setFolderBusy(true); setError(null); setErrorField(null)
    try { const path = await invokeCommand<string | null>("choose_project_folder"); if (path) form.setFieldValue("rootPath", path) }
    catch (failure) { setError(String(failure)); setErrorField("rootPath"); setFocusRequest(value => value + 1) }
    finally { setFolderBusy(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open) requestClose() }}><DialogContent className="project-setup-dialog" onOpenAutoFocus={event => { event.preventDefault(); document.getElementById("project-name")?.focus() }}>
    <MultiStepWizard className="project-setup-wizard" ariaLabel="Project setup steps" currentStep={step} steps={setupSteps} stepClassName="project-setup-steps" disabled={busy || folderBusy} onSelectStep={index => { if (index > step && !validate(form.state.values)) return; setStep(index) }} sidebar={<form.Subscribe selector={state => state.values}>{values => <div className="project-setup-identity">
      <HQFolder name={values.name} icon={values.projectIcon} tone={values.folderColor === "auto" ? folderTones[values.kind] : values.folderColor} personal={false} />
      <div><strong dir="auto">{values.name.trim() || (project ? project.name : "New workspace")}</strong><small>{destination || values.directive.trim() || (project ? "Workspace identity" : "New project folder")}</small></div>
    </div>}</form.Subscribe>}>
    <form className="project-setup-form" onSubmit={event => { event.preventDefault(); if (discard || busy || folderBusy) return; if (step < 2) next(); else void form.handleSubmit() }}>
      <DialogHeader className="wizard-content-heading">
        <DialogTitle>{[destination ? "Set up " + destination : "Start with your goal.", "Choose how FRIDAY helps.", "Review your workspace."][step]}</DialogTitle>
        <DialogDescription>{[destination ? "Name your workspace to get started. You can add the other details later." : "Only a name is required. Add a goal, bring a folder, or start with a blank plan.", "Choose a provider, language and instructions for this workspace.", "Check your choices. FRIDAY saves your tasks without running them."][step]}</DialogDescription>
      </DialogHeader>
      <div className="project-setup-fields"><fieldset disabled={busy || folderBusy}><FieldGroup>
        {step === 0 && <>
          {textField("name", "Workspace name")}{textField("directive", "What do you want to achieve? (optional)", true, "A research question, an app to build, a design brief, or a goal of your own.")}
          <form.Subscribe selector={state => state.values}>{values => <ProjectIdentityPicker icon={values.projectIcon} color={values.folderColor} onIconChange={value => form.setFieldValue("projectIcon", value)} onColorChange={value => form.setFieldValue("folderColor", value)} />}</form.Subscribe>
          {!project && <Field><FieldLabel htmlFor="project-preset">Starting preset (optional)</FieldLabel><Select value={preset} onValueChange={value => {
            const selected = value as ProjectPreset
            const previous = projectPresets[preset], upcoming = projectPresets[selected]
            if (form.state.values.directive === previous.directive) form.setFieldValue("directive", upcoming.directive)
            if (form.state.values.kind === previous.kind) form.setFieldValue("kind", upcoming.kind)
            if (startingTasks === previous.tasks.join("\n")) setStartingTasks(upcoming.tasks.join("\n"))
            setPreset(selected)
          }}><SelectTrigger id="project-preset"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>{Object.entries(projectPresets).map(([id, option]) => <SelectItem key={id} value={id}>{option.label}</SelectItem>)}</SelectGroup></SelectContent></Select><FieldDescription>Your own goal and edited tasks stay intact when you change presets.</FieldDescription></Field>}
          <form.Field name="kind">{field => <Field><FieldLabel htmlFor="project-kind">Workspace type</FieldLabel><Select value={field.state.value} onValueChange={value => field.handleChange(value as ProjectDraft["kind"])}><SelectTrigger id="project-kind"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>{[["general", "Custom / planning"], ["code", "Code & development"], ["research", "Research & learning"], ["design", "Design & content"]].map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectGroup></SelectContent></Select></Field>}</form.Field>
          <form.Field name="rootPath">{field => <Field data-invalid={errorField === "rootPath"}><FieldLabel htmlFor="project-rootPath">Local folder (optional)</FieldLabel><div className="project-folder-input"><Input id="project-rootPath" name="rootPath" autoComplete="off" spellCheck={false} value={field.state.value} onChange={event => field.handleChange(event.target.value)} onBlur={field.handleBlur} aria-invalid={errorField === "rootPath"} aria-describedby={errorField === "rootPath" ? "project-setup-error" : "project-folder-hint"} /><Button type="button" variant="outline" disabled={!isDesktop || folderBusy} onClick={() => void pickFolder()}><FolderOpen aria-hidden="true" size={16} />{folderBusy ? "Choosing…" : "Browse"}</Button></div><FieldDescription id="project-folder-hint">{isDesktop ? "Choose an existing folder or enter its full path. Leave empty for planning." : "Planning, notes and tasks work here. Attach local files in the Windows app."}</FieldDescription>{field.state.value && <Button type="button" variant="ghost" size="sm" onClick={() => field.handleChange("")}>Use a planning workspace</Button>}</Field>}</form.Field>
        </>}
        {step === 1 && <>
          <form.Field name="providerId">{field => <Field data-invalid={errorField === "providerId"}><FieldLabel htmlFor="project-providerId">Conversation provider</FieldLabel><Select name="providerId" value={field.state.value || "inherit"} onValueChange={value => field.handleChange(value === "inherit" ? "" : value)}><SelectTrigger id="project-providerId" aria-invalid={errorField === "providerId"} aria-describedby={errorField === "providerId" ? "project-setup-error" : "project-provider-hint"}><SelectValue /></SelectTrigger><SelectContent><SelectGroup><SelectItem value="inherit">Use current provider</SelectItem>{profiles.map(profile => <SelectItem value={profile.id} key={profile.id}>{profile.name} · {profile.model}</SelectItem>)}</SelectGroup></SelectContent></Select><FieldDescription id="project-provider-hint">Any provider configured in Settings is available here. Add or change providers there whenever you need.</FieldDescription></Field>}</form.Field>
          <form.Field name="responseLanguage">{field => <Field data-invalid={errorField === "responseLanguage"}><FieldLabel htmlFor="project-responseLanguage">Response language</FieldLabel><Input id="project-responseLanguage" name="responseLanguage" list="project-languages" autoComplete="off" maxLength={80} value={field.state.value} onChange={event => field.handleChange(event.target.value)} onBlur={field.handleBlur} aria-invalid={errorField === "responseLanguage"} aria-describedby={errorField === "responseLanguage" ? "project-setup-error" : "project-language-hint"} /><datalist id="project-languages">{Object.entries(languages).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</datalist><FieldDescription id="project-language-hint">Use auto to follow your request, a language code, or a language name such as Spanish.</FieldDescription></Field>}</form.Field>
          {textField("instructions", "Project instructions (optional)", true, "Conventions, constraints and what a good result looks like.")}{textField("contextLinks", "Reference links (optional)", true, "One complete HTTP or HTTPS URL per line. FRIDAY reads sources when you request it.")}{textField("tags", "Tags (optional)", false, "Separate tags with commas.")}
          <form.Field name="expanded">{field => <Field orientation="horizontal"><FieldLabel htmlFor="project-expanded">Detailed responses</FieldLabel><input id="project-expanded" name="expanded" type="checkbox" checked={field.state.value} onChange={event => field.handleChange(event.target.checked)} /></Field>}</form.Field>
        </>}
        {step === 2 && <><form.Subscribe selector={state => state.values}>{values => <div className="project-setup-review"><div className="project-setup-review-identity"><ProjectMark icon={values.projectIcon} color={values.folderColor} kind={values.kind} size={22} /><div><h3 id="project-review-heading" tabIndex={-1} dir="auto">{values.name}</h3><small>{values.kind} · {values.folderColor === "auto" ? "Type-matched folder" : `${values.folderColor} folder`}</small></div></div><p dir="auto">{values.directive || "Start with a blank plan and add your first goal later."}</p><dl><dt>Workspace</dt><dd>{values.kind}</dd><dt>Folder</dt><dd>{values.rootPath || "Planning workspace"}</dd><dt>Provider</dt><dd>{profiles.find(profile => profile.id === values.providerId)?.name || "Current provider"}</dd><dt>Language</dt><dd>{languages[values.responseLanguage] || values.responseLanguage}</dd><dt>Instructions</dt><dd dir="auto">{values.instructions || "No custom instructions"}</dd><dt>References</dt><dd>{values.contextLinks || "No reference links"}</dd><dt>Response</dt><dd>{values.expanded ? "Detailed" : "Concise"}</dd></dl></div>}</form.Subscribe>{!project && <Field><FieldLabel htmlFor="project-starting-tasks">Starting tasks (optional, one per line)</FieldLabel><Textarea id="project-starting-tasks" name="startingTasks" value={startingTasks} onChange={event => setStartingTasks(event.target.value)} rows={3} /><FieldDescription>Edit or remove any task. Suggested tasks start as to do.</FieldDescription></Field>}</>}
      </FieldGroup></fieldset></div>
      {error && <p id="project-setup-error" className="project-error" role="alert" tabIndex={-1}>{error}</p>}
      {discard ? <div className="project-discard-draft" role="status"><p>Your workspace setup has unsaved changes.</p><Button id="project-keep-editing" type="button" variant="outline" onClick={() => setDiscard(false)}>Keep editing</Button><Button type="button" variant="ghost" onClick={onClose}>Discard draft</Button></div> :
      <DialogFooter className="wizard-form-footer">
        <div className="wizard-form-footer-secondary">
          <Button type="button" variant="ghost" disabled={busy || folderBusy} onClick={step ? () => setStep(value => value - 1) : requestClose}>{step ? "Back" : "Cancel"}</Button>
          {step < 2 && <Button type="button" variant="outline" disabled={busy || folderBusy || !projectName.trim()} onClick={() => void form.handleSubmit()}>{quickSave}</Button>}
        </div>
        <Button type="submit" variant="outline" disabled={busy || folderBusy}>{busy ? "Saving workspace…" : step === 0 ? "Continue" : step === 1 ? "Review setup" : project ? "Save changes" : destination ? quickSave : "Create workspace"}{step === 2 ? <Check data-icon="inline-end" /> : <ArrowRight data-icon="inline-end" />}</Button>
      </DialogFooter>}
    </form>
    </MultiStepWizard>
  </DialogContent></Dialog>
}
