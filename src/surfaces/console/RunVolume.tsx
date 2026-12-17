import { useId, useState } from "react"
import { formatDuration, type runAnalytics } from "@/lib/task-analytics"
import "@/styles/run-volume.css"

type Analytics = ReturnType<typeof runAnalytics>
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" })
const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: "full" })
const runCount = (n: number) => n === 1 ? "1 run" : `${n} runs`

function DailyPlot({ buckets }: Pick<Analytics, "buckets">) {
  const fillId = useId()
  const curveId = useId()
  const [selected, setSelected] = useState<number | null>(null)
  const max = Math.max(...buckets.map(day => day.total), 1)
  const peak = buckets.map(day => day.total).lastIndexOf(max)
  const index = Math.min(selected ?? peak, buckets.length - 1)
  const day = buckets[index]
  const step = 600 / (buckets.length - 1)
  const points = buckets.map((bucket, i) => ({ x: i * step, y: 152 - 136 * bucket.total / max }))
  const marker = points[index]
  // Each segment stays between its two observed values and passes through both.
  const path = points.reduce((curve, point, i) => {
    if (!i) return `M0 ${point.y}`
    const prev = points[i - 1]
    return `${curve} C${prev.x + step * .36} ${prev.y}, ${point.x - step * .36} ${point.y}, ${point.x} ${point.y}`
  }, "")
  const label = longDate.format(day.date) + ": " + runCount(day.total) + ", " + day.completed + " completed"
  return (
    <div className="run-volume-plot">
      <div className="run-volume-reading" aria-hidden="true">
        <span>{shortDate.format(day.date)}</span>
        <strong>{runCount(day.total)}</strong>
        <span>{day.completed} completed</span>
      </div>
      <div className="run-volume-graph">
        <svg viewBox="0 0 600 164" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".15" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
            <linearGradient id={curveId} gradientUnits="userSpaceOnUse" x1={marker.x - 240} x2={marker.x + 240}>
              <stop stopColor="#4778c2" />
              <stop offset=".5" stopColor="#a7d4ff" />
              <stop offset="1" stopColor="#4778c2" />
            </linearGradient>
          </defs>
          {[16, 50, 84, 118, 152].map(y => <line key={y} className="run-grid" x2="600" y1={y} y2={y} />)}
          {points.map((point, i) => <line key={i} className="run-grid" x1={point.x} x2={point.x} y1="16" y2="152" />)}
          <path d={path + " L600 152 H0 Z"} fill={"url(#" + fillId + ")"} />
          <path className="run-curve" d={path} fill="none" stroke={"url(#" + curveId + ")"} strokeWidth="3.5" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
          <line x1={marker.x} x2={marker.x} y1={marker.y} y2="152" stroke="currentColor" strokeDasharray="3 4" opacity=".7" />
          <path className="run-halo" d={"M" + marker.x + " " + marker.y + "h.01"} stroke="currentColor" strokeWidth="26" strokeLinecap="round" opacity=".24" vectorEffect="non-scaling-stroke" />
          <path d={"M" + marker.x + " " + marker.y + "h.01"} stroke="#bde1ff" strokeWidth="13" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <input type="range" min={0} max={buckets.length - 1} value={index}
          aria-label="Daily run volume" aria-valuetext={label}
          onChange={event => setSelected(event.currentTarget.valueAsNumber)} />
      </div>
      <div className="run-volume-axis" aria-hidden="true">
        {[0, .5, 1].map(fraction => {
          const bucket = buckets[Math.round(fraction * (buckets.length - 1))]
          return <span key={fraction}>{shortDate.format(bucket.date)}</span>
        })}
      </div>
    </div>
  )
}

export function RunVolume({ analytics, pending, unavailable }: {
  analytics: Analytics
  pending: boolean
  unavailable: boolean
}) {
  const days = analytics.buckets.length
  const message = pending ? "Reading run history…" : unavailable ? "Run history unavailable" :
    !analytics.total ? "No runs recorded in this period" : null
  return (
    <section className="run-volume" aria-label="Run volume">
      <header>
        <div><h2>Run volume</h2><p>Last {days} days</p></div>
        {!pending && !unavailable && <strong>{runCount(analytics.total)}</strong>}
      </header>
      {message ? <div className="run-volume-empty" role="status">{message}</div> : <DailyPlot key={analytics.buckets[0].date} buckets={analytics.buckets} />}
      {!message && <div className="run-volume-stats">
        <div><span>Completion rate</span><strong>{analytics.successRate === null ? "—" : analytics.successRate + "%"}</strong></div>
        <div><span>Median elapsed</span><strong>{formatDuration(analytics.median)}</strong></div>
      </div>}
    </section>
  )
}
