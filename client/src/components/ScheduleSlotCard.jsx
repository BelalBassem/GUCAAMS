import { cn } from '../utils/cn.js'
import { SESSION_TYPES, SESSION_TYPE_CLASSES, SESSION_TYPE_LABELS, WEEK_PATTERN_LABELS, isAlternating, sessionGroup, sessionInstructor } from '../utils/timetable.js'

const PRINT_STYLES = {
  [SESSION_TYPES.LECTURE]: 'border-ink-strong bg-white text-ink-strong',
  [SESSION_TYPES.TUTORIAL]: 'border-dashed border-ink-strong bg-white text-ink-strong',
  [SESSION_TYPES.LAB]: 'border-2 border-ink-strong bg-white text-ink-strong',
}

/**
 * Shared slot presentation for timetables, comparisons, print and course details.
 * session: { name, code, type, room, groupNumber?, tutorialNumber?, labNumber?,
 *   group?, instructor?, instructors?, weekPattern? }
 * compact: reduce spacing; every slot detail remains visible.
 * time: optional day/time text. children: optional extra details such as seats.
 * onClick: makes the slot a button for the schedule editor.
 */
export default function ScheduleSlotCard({ session, compact = false, print = false, time, children, className, onClick, disabled, selected, disabledReason }) {
  const classes = cn(
    '@container flex min-w-0 flex-1 flex-col gap-1 rounded-md border text-left',
    compact ? 'px-1.5 py-1.5 text-overline' : 'px-2.5 py-2 text-caption',
    print ? PRINT_STYLES[session.type] : SESSION_TYPE_CLASSES[session.type],
    !print && 'animate-fade',
    onClick && 'cursor-pointer disabled:cursor-not-allowed disabled:opacity-60',
    className,
  )
  const body = (
    <>
      <span className="font-medium break-words text-ink-strong">{session.name || 'Course name unavailable'}</span>
      <span className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
        <span className="font-mono font-semibold">{session.code}</span>
        <span className="font-semibold">{SESSION_TYPE_LABELS[session.type]}</span>
      </span>
      <span className="break-words">Location: <span className="font-mono">{session.room || 'Location unavailable'}</span></span>
      <span className="font-mono break-words">{sessionGroup(session)}</span>
      <span className="break-words">Instructor: {sessionInstructor(session)}</span>
      {isAlternating(session) ? <span className="text-ink-muted">{WEEK_PATTERN_LABELS[session.weekPattern]}</span> : null}
      {time ? <span className="mt-auto font-mono text-ink-muted">{time}</span> : null}
      {children}
    </>
  )
  return onClick ? <button type="button" className={classes} disabled={disabled} aria-pressed={selected} title={disabledReason || undefined} onClick={() => onClick(session)}>{body}</button> : <div className={classes}>{body}</div>
}
