import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react"
import { CalendarDays, ChevronLeft, ChevronRight, Clock3 } from "lucide-react"
import type { Automation } from "@/lib/types"

const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
const label = new Intl.DateTimeFormat(undefined, { dateStyle: "full" })
const month = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" })
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" })
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })

// Use local calendar arithmetic, including across daylight saving changes.
function day(date: Date, offset = 0) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset, 12)
}

function shiftMonth(date: Date, offset: number) {
  const last = new Date(date.getFullYear(), date.getMonth() + offset + 1, 0, 12)
  last.setDate(Math.min(date.getDate(), last.getDate()))
  return last
}

interface AgendaProps {
  automations: Automation[]
  status: string | null
  onInspect: (id: string) => void
}

export function AutomationAgenda({ automations, status, onInspect }: AgendaProps) {
  const today = day(new Date())
  const [chosen, setChosen] = useState<Date | null>(null)
  const selected = chosen ?? today
  const focusDay = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const first = new Date(selected.getFullYear(), selected.getMonth(), 1, 12)
  const lead = (first.getDay() + 6) % 7
  const start = day(first, -lead)
  const last = day(shiftMonth(first, 1), -1)
  const weeks = Math.ceil((lead + last.getDate()) / 7)
  const runs = automations.flatMap(item => {
    if (!item.enabled || !item.next_run) return []
    const at = new Date(item.next_run)
    return Number.isFinite(at.getTime()) ? [{ item, at, key: day(at).getTime() }] : []
  }).sort((a, b) => a.at.getTime() - b.at.getTime())
  const dayCounts = new Map<number, number>()
  for (const { key } of runs) dayCounts.set(key, (dayCounts.get(key) ?? 0) + 1)
  const agenda = runs.filter(run => run.key === selected.getTime())
  const next = runs.find(run => run.key > selected.getTime())
  const enabled = automations.filter(item => item.enabled).length

  useLayoutEffect(() => {
    if (restoreFocus.current) focusDay.current?.focus({ preventScroll: true })
    restoreFocus.current = false
  }, [chosen])

  function navigate(event: KeyboardEvent<HTMLButtonElement>, date: Date) {
    const weekday = (date.getDay() + 6) % 7
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday, End: 6 - weekday }
    const offset = offsets[event.key]
    const page = event.key === "PageUp" ? -1 : event.key === "PageDown" ? 1 : 0
    if (offset === undefined && !page) return
    event.preventDefault()
    restoreFocus.current = true
    setChosen(page ? shiftMonth(date, page * (event.shiftKey ? 12 : 1)) : day(date, offset))
  }

  return <section className="run-calendar" aria-label="Automation calendar">
    <div className="run-agenda">
      <h2 aria-live="polite">{shortDate.format(selected)}<span>{weekdays[(selected.getDay() + 6) % 7]}</span></h2>
      <p><CalendarDays size={15} aria-hidden="true" />{status ?? (agenda.length === 1 ? "1 scheduled run" : agenda.length + " scheduled runs")}</p>
      {agenda.length > 0 && <ul aria-label="Runs on selected day">{agenda.map(({ item, at }) =>
        <li key={item.id}><button type="button" onClick={() => onInspect(item.id)}>
          <Clock3 size={15} aria-hidden="true" /><span><strong dir="auto">{item.name}</strong><time dateTime={item.next_run}>{clock.format(at)}</time></span><ChevronRight size={15} aria-hidden="true" />
        </button></li>
      )}</ul>}
      {!status && !agenda.length && <p className="run-agenda-empty">{!enabled ? (automations.length ? "All automations are paused." : "Your first scheduled run will appear here.") : !runs.length ? "No next run time is available." : "No next runs on this date."}</p>}
      <small>{clock.resolvedOptions().timeZone} · Local time</small>
    </div>
    <div className="run-month">
      <header>
        <h3 id="run-month-label" aria-live="polite">{month.format(selected)}</h3>
        <button type="button" aria-label="Previous month" onClick={() => setChosen(shiftMonth(selected, -1))}><ChevronLeft size={16} /></button>
        <button type="button" aria-label="Next month" onClick={() => setChosen(shiftMonth(selected, 1))}><ChevronRight size={16} /></button>
      </header>
      <table role="grid" aria-labelledby="run-month-label">
        <thead><tr>{weekdays.map(name => <th key={name} scope="col" aria-label={name}>{name[0]}</th>)}</tr></thead>
        <tbody>{Array.from({ length: weeks }, (_, week) => <tr key={week}>
          {weekdays.map((name, index) => {
            const date = day(start, week * 7 + index)
            const active = date.getTime() === selected.getTime()
            const count = dayCounts.get(date.getTime()) ?? 0
            return <td key={name} aria-selected={active}>
              <button type="button" tabIndex={active ? 0 : -1} ref={active ? focusDay : undefined}
                aria-label={label.format(date) + (count ? ", " + count + (count === 1 ? " run" : " runs") : "")}
                aria-current={date.getTime() === today.getTime() ? "date" : undefined}
                data-outside={date.getMonth() !== selected.getMonth()} data-scheduled={count > 0}
                onKeyDown={event => navigate(event, date)} onClick={() => { restoreFocus.current = true; setChosen(date) }}>
                {date.getDate()}
              </button>
            </td>
          })}
        </tr>)}</tbody>
      </table>
      <footer>
        <button type="button" onClick={() => setChosen(null)}>Today</button>
        {next && <button type="button" onClick={() => setChosen(day(next.at))}>Next · {shortDate.format(next.at)} <ChevronRight size={14} /></button>}
      </footer>
    </div>
  </section>
}
