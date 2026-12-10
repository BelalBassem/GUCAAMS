import { useState } from 'react'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import { cn } from '../../utils/cn.js'

const KIND_LABELS = { MANDATORY: 'Mandatory', OPTIONAL: 'Optional', ELECTIVE: 'Elective' }
const KIND_TONES = { MANDATORY: 'review', OPTIONAL: 'neutral', ELECTIVE: 'ready' }

// One of the assistant's schedule options: the agent's title, summary and
// trade-offs, the engine's facts, its courses, and the timetable on demand.
//
// option: { id, title, summary, tradeoffs[], facts[], goal, courses[], sessions[], warnings[] }
// index: 0-based position; applied: this option is the one applied to the draft
// onApply(option); applyDisabledReason: why Apply is not available
// requestedFreeDays: [{ day, label }] the Advisor asked to keep free; each gets a yes/no badge
export default function ScheduleOptionCard({ option, index, applied, onApply, applyDisabledReason, requestedFreeDays = [] }) {
  const [open, setOpen] = useState(index === 0)
  const letter = String.fromCharCode(65 + index)
  // Facts and trade-offs share one short line, each item once.
  const notes = [...new Set([...(option.facts ?? []), ...(option.tradeoffs ?? [])])]
  const summary = [
    { label: 'Credit hours', value: `${option.metrics.creditHours} / ${option.metrics.allowed}`, mono: true },
    { label: 'Days on campus', value: option.metrics.daysOnCampus, mono: true },
    { label: 'Courses', value: option.courses.length, mono: true },
  ]
  return (
    <article className={cn('flex flex-col gap-3 rounded-lg border p-4', applied ? 'border-ember-600' : 'border-line')} aria-labelledby={`${option.id}-title`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex size-6 items-center justify-center rounded-md bg-graphite-900 font-mono text-caption font-semibold text-white">{letter}</span>
            <h4 id={`${option.id}-title`} className="text-section font-semibold text-ink-strong">{option.title}</h4>
            {requestedFreeDays.map(({ day, label }) => (option.metrics.freeDays?.includes(day)
              ? <Badge key={day} tone="success">{label} free</Badge>
              : <Badge key={day} tone="warning">Classes on {label}</Badge>))}
            {applied ? <Badge tone="success">Applied to draft</Badge> : null}
          </div>
          <p className="mt-1 text-body text-ink">{option.summary}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" icon={open ? 'x' : 'eye'} onClick={() => setOpen((value) => !value)} aria-expanded={open}>
            {open ? 'Hide timetable' : 'Show timetable'}
          </Button>
          <Button size="sm" variant="dark" icon="check" onClick={() => onApply(option)} disabledReason={applyDisabledReason}>
            Apply to draft
          </Button>
        </div>
      </div>

      {notes.length ? <p className="text-small text-ink-muted">{notes.join(' · ')}</p> : null}
      <div className="flex flex-wrap gap-1.5" aria-label="Courses">
        {option.courses.map((course) => (
          <span key={course.offeringId} className="inline-flex items-center gap-1.5 rounded-sm bg-surface-sunken px-1.5 py-0.5 text-caption ring-1 ring-inset ring-line">
            <span className="font-mono font-medium text-ink-strong">{course.code}</span>
            <Badge tone={KIND_TONES[course.kind]}>{KIND_LABELS[course.kind]}</Badge>
          </span>
        ))}
      </div>
      {option.courses.some((course) => course.why) ? (
        <ul className="flex flex-col gap-1 text-small text-ink-muted" aria-label="Why these electives">
          {option.courses.filter((course) => course.why).map((course) => (
            <li key={course.offeringId}><span className="font-mono font-medium text-ink-strong">{course.code}</span> <span className="text-ink-muted">·</span> {course.why}</li>
          ))}
        </ul>
      ) : null}
      {option.warnings?.length ? (
        <ul className="text-small text-ochre-ink">
          {option.warnings.map((warning) => <li key={`${warning.code}-${warning.message}`}>{warning.message}</li>)}
        </ul>
      ) : null}
      {open ? <WeeklyTimetable sessions={option.sessions} density="compact" summary={summary} label={`Option ${letter}: ${option.title}`} /> : null}
    </article>
  )
}
