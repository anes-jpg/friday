import { useEffect, useRef, useState } from "react"
import { Dialog as Drawer } from "radix-ui"
import { AlarmClock, ListTodo, Music2, PanelsTopLeft, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DialogOverlay } from "@/components/ui/dialog"
import { TimerWidget, MusicWidget } from "./LiveActivities"
import { useLiveActivities, timerRemaining } from "@/lib/live-activities"
import { useProjects } from "@/lib/projects"
import { openWorkRecord } from "@/lib/work-navigation"
import "@/styles/widget-drawer.css"

const preferenceKey = "friday.widgets.v1"
const choices = [
  { id: "timers", label: "Timers", icon: AlarmClock },
  { id: "music", label: "Music", icon: Music2 },
  { id: "tasks", label: "Project tasks", icon: ListTodo },
] as const
type WidgetId = typeof choices[number]["id"]
type Preferences = Record<WidgetId, boolean>
function readPreferences(): Preferences {
  const fallback = { timers: true, music: true, tasks: true }
  try {
    const value: unknown = JSON.parse(localStorage.getItem(preferenceKey) ?? "null")
    if (typeof value !== "object" || !value || !("version" in value) || value.version !== 1) return fallback
    return Object.fromEntries(choices.map(({ id }) => [id, id in value && typeof value[id as keyof typeof value] === "boolean" ? value[id as keyof typeof value] : true])) as Preferences
  } catch { return fallback }
}

export function WidgetDrawer() {
  const [open, setOpen] = useState(false)
  const [preferences, setPreferences] = useState(readPreferences)
  const [now, setNow] = useState(Date.now)
  const [minutes, setMinutes] = useState("5")
  const [label, setLabel] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const working = useRef(false)
  const { timers, media, timerError, mediaError } = useLiveActivities()
  const { projects, items, activeId } = useProjects()
  const project = projects.find(item => item.id === activeId)
  const tasks = items.filter(item => item.projectId === activeId && item.type === "task" && item.status !== "done")
  const running = timers.some(timer => timer.status === "running" && timerRemaining(timer, now) > 0)

  useEffect(() => {
    if (!open || !preferences.timers || !running) return
    const tick = () => { if (!document.hidden) setNow(Date.now()) }
    tick()
    const interval = window.setInterval(tick, 1000)
    document.addEventListener("visibilitychange", tick)
    return () => { clearInterval(interval); document.removeEventListener("visibilitychange", tick) }
  }, [open, preferences.timers, running])

  const act = async (work: () => Promise<void>) => {
    if (working.current) return
    working.current = true; setBusy(true); setError(null)
    try { await work(); setNow(Date.now()) } catch (failure) { setError(String(failure)) }
    finally { working.current = false; setBusy(false) }
  }
  const toggle = (id: WidgetId) => {
    const next = { ...preferences, [id]: !preferences[id] }
    try { localStorage.setItem(preferenceKey, JSON.stringify({ version: 1, ...next })); setPreferences(next); setError(null) }
    catch { setError("Widget choices could not be saved. Your previous choices are retained.") }
  }
  return <Drawer.Root open={open} onOpenChange={setOpen}>
    <Drawer.Trigger asChild><Button type="button" variant="ghost" size="sm" className="workspace-widgets" aria-label="Widgets" title="Widgets" onMouseDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}><PanelsTopLeft aria-hidden="true" /><span>Widgets</span></Button></Drawer.Trigger>
    <Drawer.Portal>
      <DialogOverlay />
      <Drawer.Content className="widget-drawer">
        <header className="widget-drawer-header"><div><Drawer.Title>Widgets</Drawer.Title><Drawer.Description>Keep useful tools close. Choose what appears here.</Drawer.Description></div><Drawer.Close asChild><Button variant="ghost" size="icon" aria-label="Close widgets"><X aria-hidden="true" /></Button></Drawer.Close></header>
        <fieldset className="widget-choices"><legend>Show widgets</legend>{choices.map(({ id, label: title, icon: Icon }) => <label key={id}><input type="checkbox" checked={preferences[id]} onChange={() => toggle(id)} /><Icon size={16} aria-hidden="true" /><span>{title}</span></label>)}</fieldset>
        {error && <p className="activity-error" role="alert">{error}</p>}
        <div className="widget-drawer-scroll">
          {preferences.timers && <section aria-label="Timer widgets" className="widget-drawer-section">
            <h3>Timers</h3>{timerError && <p className="activity-error" role="alert">{timerError}</p>}
            {timers.map(timer => <TimerWidget key={timer.id} timer={timer} now={now} busy={busy} act={work => void act(work)} />)}
            <form className="live-widget timer-form" onSubmit={event => { event.preventDefault(); void act(() => useLiveActivities.getState().startTimer(Math.round(Number(minutes) * 60), label)) }}>
              <h4>Start a timer</h4><div className="timer-form-fields"><label>Minutes<input type="number" min="1" max="1440" required value={minutes} onChange={event => setMinutes(event.target.value)} /></label><label>Label<input maxLength={80} value={label} placeholder="Focus, tea, a break…" onChange={event => setLabel(event.target.value)} /></label></div><Button type="submit" variant="outline" disabled={busy}>Start timer</Button>
            </form>
          </section>}
          {preferences.music && <section aria-label="Music widget" className="widget-drawer-section"><h3>Music</h3>{media ? <MusicWidget media={media} busy={busy} act={work => void act(work)} /> : <article className="live-widget"><p>{mediaError || "Start a track in a Windows player to see playback and controls here."}</p></article>}</section>}
          {preferences.tasks && <section aria-label="Project task widget" className="widget-drawer-section"><h3>{project ? `${project.name} · Tasks` : "Project tasks"}</h3><article className="live-widget widget-task-list">{tasks.slice(0, 8).map(task => <button type="button" key={task.id} onClick={() => { setOpen(false); openWorkRecord(task.projectId, "tasks", task.id) }}><ListTodo size={16} aria-hidden="true" /><span>{task.title}<small>{task.status === "in-progress" ? "In progress" : "To do"}</small></span></button>)}{!tasks.length && <p>{project ? "No open tasks in this project." : "Select a project to keep its tasks here."}</p>}{project && <Button type="button" variant="outline" onClick={() => { setOpen(false); openWorkRecord(project.id, "tasks") }}>Open project tasks{tasks.length > 8 ? ` (${tasks.length})` : ""}</Button>}</article></section>}
          {!choices.some(({ id }) => preferences[id]) && <p className="widget-empty">Choose a widget above to add it to your drawer.</p>}
        </div>
      </Drawer.Content>
    </Drawer.Portal>
  </Drawer.Root>
}
