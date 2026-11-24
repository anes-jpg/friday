import { useEffect, useState, type FormEvent, type ReactNode } from "react"
import { ArrowDown, ArrowRight, ArrowUp, CalendarDays, Check, ChevronLeft, ChevronRight, Clock, FileText, FolderOpen, ListChecks, Pause, Play, Plus, RotateCcw, SlidersHorizontal, StickyNote, X } from "lucide-react"
import { Modal } from "../ui"
import type { PageId } from "../types"
import "./LightWidgets.css"

/* Sources: docs/LIGHT-RESEARCH.md. FRIDAY's TodayView, QuickCapture, CheckpointEditor,
 * RoutineEditor and workbench store informed the local data/actions. Watermelon
 * Calendar 11 and Task Widget Disclosure informed the compact calendar/task layout.
 * This component imports no original FRIDAY state, native API or remote service. */

type WidgetId = "clock" | "focus" | "agenda" | "tasks" | "note" | "routines" | "files" | "resume"
type Task = { id: string; title: string; done: boolean }
type Reminder = { id: string; title: string; date: string; time: string }
type WidgetState = { version: 1; tasks: Task[]; reminders: Reminder[]; note: string; order: WidgetId[]; hidden: WidgetId[] }
type WidgetProps = { onAsk: (prompt: string) => void; onNavigate: (page: PageId) => void; onNotify: (message: string) => void }
type RoutineRun = { id: string; step: number; status: "running" | "complete" }
const STORAGE_KEY = "friday-air:light-widgets:v1"
const FOCUS_KEY = "friday-air:light-focus:v1"
const names: Record<WidgetId, string> = { clock: "Clock", focus: "Focus", agenda: "Reminders", tasks: "Tasks", note: "Quick note", routines: "Routines", files: "Open files", resume: "Pick up where you left off" }
const defaultOrder: WidgetId[] = ["clock", "focus", "agenda", "tasks", "note", "resume", "routines", "files"]
const localDate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
const dateFrom = (date: string) => new Date(`${date}T12:00:00`)
const timeLabel = (seconds: number) => `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const isWidget = (value: unknown): value is WidgetId => typeof value === "string" && Object.hasOwn(names, value)

function loadFocus(): { remaining: number; deadline: number | null } {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(FOCUS_KEY) || "null")
    if (record(value) && typeof value.remaining === "number" && Number.isInteger(value.remaining) && value.remaining >= 0 && value.remaining <= 1500 && (value.deadline === null || typeof value.deadline === "number" && Number.isFinite(value.deadline))) {
      const deadline = value.deadline as number | null
      const remaining = deadline === null ? value.remaining : Math.max(0, Math.min(1500, Math.ceil((deadline - Date.now()) / 1000)))
      return { remaining, deadline: remaining > 0 ? deadline : null }
    }
  } catch { /* A missing or unreadable timer starts paused. */ }
  return { remaining: 1500, deadline: null }
}

function saveFocus(remaining: number, deadline: number | null) {
  try { localStorage.setItem(FOCUS_KEY, JSON.stringify({ remaining, deadline })) } catch { /* The active session still works in memory. */ }
}

function loadWidgets(): { data: WidgetState; locked: boolean } {
  const fallback: WidgetState = { version: 1, tasks: [{ id: "try-friday", title: "Try the light workspace", done: false }, { id: "choose-widgets", title: "Choose the widgets I need", done: false }], reminders: [{ id: "review-notes", title: "Review today’s notes", date: localDate(new Date()), time: "17:00" }], note: "", order: defaultOrder, hidden: [] }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { data: fallback, locked: false }
    const saved: unknown = JSON.parse(raw)
    if (!record(saved) || saved.version !== 1 || typeof saved.note !== "string" || saved.note.length > 2000 || !Array.isArray(saved.tasks) || !Array.isArray(saved.reminders) || !Array.isArray(saved.order) || !Array.isArray(saved.hidden)) throw new Error("Invalid saved widgets")
    if (saved.tasks.length > 20 || saved.reminders.length > 20 || !saved.tasks.every((task: unknown) => record(task) && typeof task.id === "string" && typeof task.title === "string" && task.title.length <= 120 && typeof task.done === "boolean") || !saved.reminders.every((reminder: unknown) => record(reminder) && typeof reminder.id === "string" && typeof reminder.title === "string" && reminder.title.length <= 120 && typeof reminder.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(reminder.date) && typeof reminder.time === "string" && /^\d{2}:\d{2}$/.test(reminder.time))) throw new Error("Invalid saved records")
    const order = [...new Set(saved.order.filter(isWidget))]
    return { data: { version: 1, tasks: saved.tasks as Task[], reminders: saved.reminders as Reminder[], note: saved.note, order: [...order, ...defaultOrder.filter(id => !order.includes(id))], hidden: [...new Set(saved.hidden.filter(isWidget))] }, locked: false }
  } catch { return { data: fallback, locked: true } }
}

const routines = [
  { id: "start-day", name: "Start my day", detail: "Tasks, reminders, one next step", steps: ["Review open tasks", "Check today’s reminders", "Choose one next step"] },
  { id: "wrap-up", name: "Wrap things up", detail: "A short end-of-day check-in", steps: ["Review completed tasks", "Collect your quick note", "Prepare a short handoff"] },
]
const sampleFiles = [
  { id: "guide", name: "Getting started.md", detail: "Friday Air · guide", content: "# Welcome to Friday Air\n\nStart in the conversation area. Type an idea, ask for help, or explore a sample voice turn.\n\nYour day widgets keep small things within reach:\n- Add a task and mark it complete.\n- Save a quick note.\n- Start a focus session.\n- Keep a reminder on the agenda.\n\nThis is a local interface demo. No files on your computer are opened or changed by these samples." },
  { id: "checklist", name: "Widget checklist.txt", detail: "Friday Air · note", content: "MY WORKSPACE CHECKLIST\n\n[ ] Pick the widgets I want to keep\n[ ] Add one useful task\n[ ] Write a quick note\n[ ] Try the focus timer\n\nOpen Customize widgets to hide a card or move it up and down. Your choices are saved on this device." },
]

function WidgetCard({ id, title, action, children }: { id: WidgetId; title: string; action?: ReactNode; children: ReactNode }) {
  return <section className={`light-widget light-widget-${id}`} aria-label={`${title} widget`}><header><h3>{title}</h3>{action}</header>{children}</section>
}

export default function LightWidgets({ onAsk, onNavigate, onNotify }: WidgetProps) {
  const [initial] = useState(loadWidgets)
  const [data, setData] = useState(initial.data)
  const [saveError, setSaveError] = useState(initial.locked ? "Saved widgets could not be read. The original data is retained; changes stay in this view." : "")
  const [now, setNow] = useState(() => new Date())
  const [selectedDay, setSelectedDay] = useState(() => localDate(new Date()))
  const [newTask, setNewTask] = useState("")
  const [dialog, setDialog] = useState<"customize" | "reminder" | "file" | "routine" | null>(null)
  const [reminderTitle, setReminderTitle] = useState("")
  const [reminderDate, setReminderDate] = useState(() => localDate(new Date()))
  const [reminderTime, setReminderTime] = useState("09:00")
  const [editingReminder, setEditingReminder] = useState<string | null>(null)
  const [fileId, setFileId] = useState("guide")
  const [routineId, setRoutineId] = useState("start-day")
  const [routineRun, setRoutineRun] = useState<RoutineRun | null>(null)
  const [initialFocus] = useState(loadFocus)
  const [remaining, setRemaining] = useState(initialFocus.remaining)
  const [focusRunning, setFocusRunning] = useState(initialFocus.deadline !== null)
  const [focusDeadline, setFocusDeadline] = useState<number | null>(initialFocus.deadline)
  const routine = routines.find(item => item.id === routineId) ?? routines[0]
  const file = sampleFiles.find(item => item.id === fileId) ?? sampleFiles[0]
  const openTasks = data.tasks.filter(task => !task.done)
  const reminders = data.reminders.filter(item => item.date === selectedDay).sort((a, b) => a.time.localeCompare(b.time))
  const monday = dateFrom(selectedDay)
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7)
  const days = Array.from({ length: 7 }, (_, index) => { const date = new Date(monday); date.setDate(date.getDate() + index); return date })

  useEffect(() => {
    if (initial.locked) return
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); setSaveError("") }
    catch { setSaveError("These changes could not be saved. Keep this view open to retain them.") }
  }, [data, initial.locked])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    const refresh = () => { if (!document.hidden) setNow(new Date()) }
    document.addEventListener("visibilitychange", refresh)
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh) }
  }, [])

  useEffect(() => {
    if (!focusRunning || focusDeadline === null) return
    const update = () => {
      const next = Math.max(0, Math.ceil((focusDeadline - Date.now()) / 1000))
      setRemaining(next)
      if (next === 0) { setFocusRunning(false); setFocusDeadline(null); saveFocus(0, null); onNotify("Focus session complete. Take a moment to pause.") }
    }
    const timer = window.setInterval(update, 500)
    return () => clearInterval(timer)
  }, [focusRunning, focusDeadline, onNotify])

  useEffect(() => {
    if (routineRun?.status !== "running") return
    if (routineRun.step >= routine.steps.length) {
      setRoutineRun(current => current ? { ...current, status: "complete" } : current)
      onNotify(`${routine.name} preview is ready`)
      return
    }
    const timer = window.setTimeout(() => setRoutineRun(current => current?.status === "running" ? { ...current, step: current.step + 1 } : current), 700)
    return () => clearTimeout(timer)
  }, [routineRun, routine.name, routine.steps.length, onNotify])

  const closeDialog = () => { setDialog(null); setRoutineRun(null) }
  const addTask = (title: string) => {
    if (!title.trim()) return
    if (data.tasks.length >= 20) { onNotify("Remove a task to make room for a new one."); return }
    setData(current => ({ ...current, tasks: [...current.tasks, { id: crypto.randomUUID(), title: title.trim().slice(0, 120), done: false }] }))
    setNewTask("")
  }
  const submitReminder = (event: FormEvent) => {
    event.preventDefault()
    if (!reminderTitle.trim() || !reminderDate || !reminderTime) return
    if (!editingReminder && data.reminders.length >= 20) { onNotify("Remove a reminder to make room for a new one."); return }
    const reminder = { id: editingReminder || crypto.randomUUID(), title: reminderTitle.trim(), date: reminderDate, time: reminderTime }
    setData(current => ({ ...current, reminders: editingReminder ? current.reminders.map(item => item.id === editingReminder ? reminder : item) : [...current.reminders, reminder] }))
    setSelectedDay(reminderDate); setReminderTitle(""); closeDialog(); onNotify(editingReminder ? "Reminder updated" : "Reminder added to your agenda")
  }
  const moveWidget = (id: WidgetId, direction: -1 | 1) => {
    setData(current => { const order = [...current.order], index = order.indexOf(id), next = index + direction; if (next < 0 || next >= order.length) return current; [order[index], order[next]] = [order[next], order[index]]; return { ...current, order } })
  }
  const shiftWeek = (direction: -1 | 1) => { const date = dateFrom(selectedDay); date.setDate(date.getDate() + direction * 7); setSelectedDay(localDate(date)) }
  const pauseFocus = () => { const seconds = focusDeadline ? Math.max(0, Math.ceil((focusDeadline - Date.now()) / 1000)) : remaining; setRemaining(seconds); setFocusRunning(false); setFocusDeadline(null); saveFocus(seconds, null) }
  const widgets: Record<WidgetId, ReactNode> = {
    clock: <WidgetCard id="clock" title="Local time"><time className="light-widget-clock-time" dateTime={now.toISOString()}>{now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })}</time><p>{now.toLocaleDateString([], { weekday: "long" })}</p><span className="light-widget-caption">{now.toLocaleDateString([], { month: "short", day: "numeric" })}</span></WidgetCard>,
    focus: <WidgetCard id="focus" title="Focus"><div className="light-focus-time" aria-live="off">{timeLabel(remaining)}</div><div className="light-focus-actions"><button className={`light-widget-icon ${focusRunning ? "is-running" : ""}`} aria-label={focusRunning ? "Pause focus timer" : "Start focus timer"} onClick={() => { if (focusRunning) pauseFocus(); else { const seconds = remaining || 1500; setRemaining(seconds); const deadline = Date.now() + seconds * 1000; setFocusDeadline(deadline); setFocusRunning(true); saveFocus(seconds, deadline) } }}>{focusRunning ? <Pause size={16}/> : <Play size={16}/>}</button><button className="light-widget-icon" aria-label="Reset focus timer" onClick={() => { setFocusRunning(false); setFocusDeadline(null); setRemaining(1500); saveFocus(1500, null) }}><RotateCcw size={16}/></button><span>{focusRunning ? "Focusing" : remaining === 0 ? "Finished" : "25 min"}</span></div></WidgetCard>,
    agenda: <WidgetCard id="agenda" title="Reminders" action={<button className="light-widget-icon" aria-label="Add reminder" onClick={() => { setEditingReminder(null); setReminderTitle(""); setReminderDate(selectedDay); setDialog("reminder") }}><Plus size={17}/></button>}><div className="light-widget-agenda-date"><span>{dateFrom(selectedDay).toLocaleDateString([], { month: "long", year: "numeric" })}</span><div><button className="light-widget-icon" aria-label="Previous week" onClick={() => shiftWeek(-1)}><ChevronLeft size={16}/></button><button className="light-widget-icon" aria-label="Next week" onClick={() => shiftWeek(1)}><ChevronRight size={16}/></button></div></div><div className="light-widget-week">{days.map(date => <button key={localDate(date)} aria-label={date.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: "numeric" })} aria-pressed={selectedDay === localDate(date)} data-today={localDate(now) === localDate(date)} onClick={() => setSelectedDay(localDate(date))}><span>{date.toLocaleDateString([], { weekday: "short" }).slice(0, 1)}</span><strong>{date.getDate()}</strong></button>)}</div><div className="light-reminder-list">{reminders.length ? reminders.map(reminder => <div className="light-reminder" key={reminder.id}><time dateTime={`${reminder.date}T${reminder.time}`}>{reminder.time}</time><button className="light-reminder-title" aria-label={`Edit reminder: ${reminder.title}`} onClick={() => { setEditingReminder(reminder.id); setReminderTitle(reminder.title); setReminderDate(reminder.date); setReminderTime(reminder.time); setDialog("reminder") }}>{reminder.title}</button><button className="light-widget-icon" aria-label={`Remove reminder: ${reminder.title}`} onClick={() => setData(current => ({ ...current, reminders: current.reminders.filter(item => item.id !== reminder.id) }))}><X size={14}/></button></div>) : <p className="light-widget-empty">Nothing planned for this day.</p>}</div></WidgetCard>,
    tasks: <WidgetCard id="tasks" title="A few things to do" action={<span className="light-widget-count">{openTasks.length}</span>}><div className="light-widget-tasks">{data.tasks.map(task => <div key={task.id} className={`light-widget-task ${task.done ? "is-done" : ""}`}><label><input type="checkbox" checked={task.done} onChange={() => setData(current => ({ ...current, tasks: current.tasks.map(item => item.id === task.id ? { ...item, done: !item.done } : item) }))}/><span>{task.title}</span></label><button className="light-widget-icon" aria-label={`Remove task: ${task.title}`} onClick={() => setData(current => ({ ...current, tasks: current.tasks.filter(item => item.id !== task.id) }))}><X size={14}/></button></div>)}{!data.tasks.length && <p className="light-widget-empty">A clear list. Add something when you need to.</p>}</div><form className="light-widget-task-form" onSubmit={event => { event.preventDefault(); addTask(newTask) }}><input aria-label="New widget task" placeholder="Add a task…" maxLength={120} value={newTask} onChange={event => setNewTask(event.target.value)}/><button className="light-widget-icon" aria-label="Add task" disabled={!newTask.trim()}><Plus size={17}/></button></form></WidgetCard>,
    note: <WidgetCard id="note" title="Quick note" action={<StickyNote size={17} aria-hidden/>}><textarea aria-label="Quick note" rows={4} maxLength={2000} value={data.note} placeholder="Something to remember…" onChange={event => setData(current => ({ ...current, note: event.target.value }))}/><div className="light-widget-note-footer"><span>{saveError ? "Not saved" : "Saved on this device"}</span><button disabled={!data.note.trim()} onClick={() => onAsk(`Help me turn this note into a useful next step:\n${data.note.trim()}`)}>Ask Friday<ArrowRight size={14}/></button></div></WidgetCard>,
    routines: <WidgetCard id="routines" title="Your routines"><div className="light-widget-row-list">{routines.map(item => <button className="light-widget-file-row" key={item.id} aria-label={`Preview routine: ${item.name}`} onClick={() => { setRoutineId(item.id); setRoutineRun(null); setDialog("routine") }}><span className="light-widget-row-icon"><ListChecks size={18}/></span><span><strong>{item.name}</strong><small>{item.detail}</small></span><ChevronRight size={15}/></button>)}</div></WidgetCard>,
    files: <WidgetCard id="files" title="On your desk"><div className="light-widget-row-list">{sampleFiles.map(item => <button className="light-widget-file-row" key={item.id} aria-label={`Open sample file: ${item.name}`} onClick={() => { setFileId(item.id); setDialog("file") }}><span className="light-widget-row-icon"><FileText size={18}/></span><span><strong>{item.name}</strong><small>{item.detail}</small></span><ChevronRight size={15}/></button>)}</div></WidgetCard>,
    resume: <WidgetCard id="resume" title="Pick up where you left off"><button className="light-widget-resume" aria-label="Resume Friday Air" onClick={() => onNavigate("projects")}><span className="light-widget-row-icon"><FolderOpen size={20}/></span><span><strong>Friday Air</strong><small>Review your light workspace</small></span><ArrowRight size={17}/></button></WidgetCard>,
  }

  return <div className="light-widgets"><header className="light-widgets-heading"><div><h2>Your day</h2><p>Local demo samples · yours to change</p></div><button className="light-widget-icon" aria-label="Customize widgets" onClick={() => setDialog("customize")}><SlidersHorizontal size={18}/></button></header>{saveError && <p className="light-widgets-error" role="alert">{saveError}</p>}<div className="light-widget-grid">{data.order.filter(id => !data.hidden.includes(id)).map(id => <div key={id} className={`light-widget-slot light-widget-slot-${id}`}>{widgets[id]}</div>)}</div>{data.hidden.length === data.order.length && <div className="light-widgets-empty"><Clock size={24}/><p>A little more space.</p><button onClick={() => setDialog("customize")}>Choose your widgets</button></div>}
    <Modal open={dialog === "customize"} onOpenChange={open => { if (!open) closeDialog() }} title="Your widgets" description="Keep what is useful. Change the order with the arrow buttons." className="light-widgets-modal"><div className="light-widget-customize-list">{data.order.map((id, index) => <div key={id}><label><input type="checkbox" aria-label={`Show ${names[id]}`} checked={!data.hidden.includes(id)} onChange={() => setData(current => ({ ...current, hidden: current.hidden.includes(id) ? current.hidden.filter(item => item !== id) : [...current.hidden, id] }))}/><span>{names[id]}</span></label><button className="light-widget-modal-icon" aria-label={`Move ${names[id]} up`} disabled={index === 0} onClick={() => moveWidget(id, -1)}><ArrowUp size={16}/></button><button className="light-widget-modal-icon" aria-label={`Move ${names[id]} down`} disabled={index === data.order.length - 1} onClick={() => moveWidget(id, 1)}><ArrowDown size={16}/></button></div>)}</div><div className="light-widget-modal-actions"><button onClick={() => setData(current => ({ ...current, order: defaultOrder, hidden: [] }))}>Restore layout</button><button className="light-widget-modal-primary" onClick={closeDialog}>Done</button></div></Modal>
    <Modal open={dialog === "reminder"} onOpenChange={open => { if (!open) closeDialog() }} title={editingReminder ? "Edit reminder" : "Add a reminder"} description="Keep a reminder on your local agenda." className="light-widgets-modal"><form className="light-widget-reminder-form" onSubmit={submitReminder}><label>What would you like to remember?<input aria-label="Reminder title" required maxLength={120} value={reminderTitle} onChange={event => setReminderTitle(event.target.value)} placeholder="A small thing for later"/></label><div><label>Date<input aria-label="Reminder date" type="date" required value={reminderDate} onChange={event => setReminderDate(event.target.value)}/></label><label>Time<input aria-label="Reminder time" type="time" required value={reminderTime} onChange={event => setReminderTime(event.target.value)}/></label></div><button className="light-widget-modal-primary" type="submit"><CalendarDays size={16}/>Save reminder</button></form></Modal>
    <Modal open={dialog === "file"} onOpenChange={open => { if (!open) closeDialog() }} title={file.name} description="A sample file from this demo workspace." className="light-widgets-modal"><pre className="light-widget-file-preview">{file.content}</pre><div className="light-widget-modal-actions"><button onClick={closeDialog}>Close</button><button className="light-widget-modal-primary" onClick={() => { closeDialog(); onAsk(`Help me with this sample file, ${file.name}:\n${file.content}`) }}>Ask about this file<ArrowRight size={16}/></button></div></Modal>
    <Modal open={dialog === "routine"} onOpenChange={open => { if (!open) closeDialog() }} title={routine.name} description="Preview this sequence using the local widget data." className="light-widgets-modal"><ol className="light-widget-routine-steps">{routine.steps.map((step, index) => <li key={step} data-state={routineRun && routineRun.step > index ? "complete" : routineRun?.status === "running" && routineRun.step === index ? "active" : "idle"}><span>{routineRun && routineRun.step > index ? <Check size={16}/> : index + 1}</span><div><strong>{step}</strong>{routineRun && routineRun.step > index && <p>{routine.id === "start-day" ? [ `${openTasks.length} open task${openTasks.length === 1 ? "" : "s"} on your list.`, `${data.reminders.filter(item => item.date === localDate(now)).length} reminder(s) today.`, openTasks[0]?.title || "No open tasks. Keep the space or add one." ][index] : [ `${data.tasks.filter(task => task.done).length} task(s) marked complete.`, data.note.trim() ? "Your quick note is ready to bring into the conversation." : "No quick note saved yet.", "Your local check-in is ready." ][index]}</p>}</div></li>)}</ol><div className="light-widget-routine-status" role="status">{routineRun?.status === "running" ? "Previewing your routine…" : routineRun?.status === "complete" ? "Preview complete. Nothing outside this demo was changed." : "Three steps. Review the result here before taking it further."}</div><div className="light-widget-modal-actions">{routineRun?.status === "running" ? <button onClick={() => setRoutineRun(null)}>Cancel preview</button> : <button onClick={closeDialog}>Close</button>}<button className="light-widget-modal-primary" disabled={routineRun?.status === "running"} onClick={() => setRoutineRun({ id: routine.id, step: 0, status: "running" })}><Play size={15}/>{routineRun?.status === "complete" ? "Run again" : "Run preview"}</button></div></Modal>
  </div>
}
