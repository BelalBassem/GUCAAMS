import { useEffect, useRef } from 'react'
import { isSimpleView } from '../context/simpleView.js'
import { cn } from '../utils/cn.js'
import { SESSION_TYPES, SESSION_TYPE_CLASSES, SESSION_TYPE_LABELS, WEEK_PATTERN_LABELS, isAlternating, sessionGroup, sessionInstructor } from '../utils/timetable.js'

const PRINT_STYLES = {
  [SESSION_TYPES.LECTURE]: 'border-ink-strong bg-white text-ink-strong',
  [SESSION_TYPES.TUTORIAL]: 'border-dashed border-ink-strong bg-white text-ink-strong',
  [SESSION_TYPES.LAB]: 'border-2 border-ink-strong bg-white text-ink-strong',
}

// One-off motions (WeeklyTimetable `cue`), under 300 ms. A drop: the meeting
// the server just accepted settles into its cell. A nudge: one of two clashing
// meetings steps aside (side -1 or 1) and back.
const DROP = [
  { transform: 'translateY(-12px)', opacity: 0.4 },
  { transform: 'translateY(1px)', opacity: 1, offset: 0.7 },
  { transform: 'translateY(0)' },
]
const nudge = (side) => [{ transform: 'translateX(0)' }, { transform: `translateX(${side * 6}px)` }, { transform: `translateX(${side * -2}px)` }, { transform: 'translateX(0)' }]
const CUE_FRESH_MS = 1500
const still = () => isSimpleView() || window.matchMedia('(prefers-reduced-motion: reduce)').matches

// Pointer position over the card, -0.5 to 0.5, for the tilt (CSS .tactile-card).
function tilt(event) {
  if (event.pointerType !== 'mouse') return
  const box = event.currentTarget.getBoundingClientRect()
  event.currentTarget.style.setProperty('--tilt-x', ((event.clientX - box.left) / box.width - 0.5).toFixed(3))
  event.currentTarget.style.setProperty('--tilt-y', ((event.clientY - box.top) / box.height - 0.5).toFixed(3))
}
function untilt(event) {
  event.currentTarget.style.removeProperty('--tilt-x')
  event.currentTarget.style.removeProperty('--tilt-y')
}

/**
 * Shared slot presentation for timetables, comparisons, print and course details.
 * session: { name, code, type, room, groupNumber?, tutorialNumber?, labNumber?,
 *   group?, instructor?, instructors?, weekPattern? }
 * compact: reduce spacing; every slot detail remains visible.
 * time: optional day/time text. children: optional extra details such as seats.
 * onClick: makes the slot a button for the schedule editor.
 * tactile: lifts and tilts toward the mouse on hover (timetables; never in print).
 * float: 'shadow' (an alternative still to choose: a breathing shadow; the card
 *   itself stays put, so it is never a moving target) or 'bob' (a dashed preview,
 *   not clickable, drifts up and down). floatIndex staggers them.
 * cue: { kind: 'drop' | 'nudge', key, at, side } plays once per key, only
 *   while fresh. Tilt, float and cues are off with reduced motion and in
 *   Simple view (context/simpleView.js).
 */
export default function ScheduleSlotCard({ session, compact = false, print = false, time, children, className, onClick, disabled, selected, disabledReason, tactile = false, float, floatIndex = 0, cue }) {
  const ref = useRef(null)
  const played = useRef(null)
  useEffect(() => {
    if (!cue || played.current === cue.key) return
    played.current = cue.key
    if (Date.now() - cue.at > CUE_FRESH_MS || !ref.current?.animate || still()) return
    ref.current.animate(cue.kind === 'drop' ? DROP : nudge(cue.side ?? 1), { duration: cue.kind === 'drop' ? 280 : 260, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
  }, [cue])
  const lively = tactile && !print
  const classes = cn(
    '@container flex min-w-0 flex-1 flex-col gap-1 rounded-md border text-left',
    compact ? 'px-1.5 py-1.5 text-overline' : 'px-2.5 py-2 text-caption',
    print ? PRINT_STYLES[session.type] : SESSION_TYPE_CLASSES[session.type],
    !print && (lively && float === 'bob' ? 'tactile-bob' : 'animate-fade'),
    lively && 'tactile-card relative',
    lively && float === 'shadow' && 'tactile-float',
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
  const motion = lively
    ? { ref, onPointerMove: tilt, onPointerLeave: untilt, style: float ? { '--float-delay': `${-(floatIndex % 7) * 0.45}s` } : undefined }
    : { ref }
  return onClick ? (
    <button type="button" className={classes} disabled={disabled} aria-pressed={selected} title={disabledReason || undefined} onClick={() => onClick(session)} {...motion}>
      {body}
    </button>
  ) : (
    <div className={classes} {...motion}>
      {body}
    </div>
  )
}
