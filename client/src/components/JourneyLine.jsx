import { useSimpleView } from '../context/simpleView.js'
import { cn } from '../utils/cn.js'
import { ADVISING_STATUS, statusLabel } from '../utils/statuses.js'
import Icon from './ui/Icon.jsx'

const S = ADVISING_STATUS
// The main road of an advising schedule, and the detours that leave from a stop.
const STOPS = [S.NOT_STARTED, S.DRAFT, S.READY_FOR_STUDENT_REVIEW, S.AWAITING_PAYMENT_CHOICE, S.READY_TO_PROCESS, S.PROCESSED]
const DETOURS = {
  [S.READY_FOR_STUDENT_REVIEW]: [S.CHANGE_REQUEST_PENDING, S.PENDING_APPROVAL],
  [S.AWAITING_PAYMENT_CHOICE]: [S.DEFERRED_TO_NEXT_INSTALLMENT],
  [S.PROCESSED]: [S.REOPENED],
}
// A reopened schedule is a draft again: the marker stands on Draft.
const STANDS_ON = { [S.REOPENED]: S.DRAFT }
const LAST = STOPS.length - 1

// Who acts next, one sentence per blocking step (the server's blockingSteps).
const NEXT = {
  CHANGE_REQUEST_PENDING: {
    who: 'Advisor or Coordinator',
    staff: 'decides the slot-change request.',
    student: 'decides your slot-change request.',
  },
  PENDING_APPROVAL: {
    who: 'Coordinator',
    staff: 'decides the pending term exemption or extra-hours request.',
    student: 'decides your pending term exemption or extra-hours request.',
  },
  AWAITING_PAYMENT_CHOICE: {
    who: 'Student',
    staff: 'chooses how to pay for the approved extra hours.',
    student: 'You choose how to pay for your approved extra hours.',
    self: true,
  },
  SCHEDULE_INVALID: {
    who: 'Advisor',
    staff: "fixes the schedule's validation issues in the Schedule Builder.",
    student: 'is fixing issues in your schedule.',
  },
}

function nextStep(step, viewer) {
  const entry = NEXT[step]
  if (!entry) return { who: null, text: `${statusLabel(step)}.` }
  if (viewer === 'student' && entry.self) return { who: null, text: entry.student }
  return { who: viewer === 'student' && entry.who === 'Advisor' ? 'Your advisor' : entry.who, text: entry[viewer] }
}

function Detour({ status, current }) {
  return (
    <span
      className={cn(
        'inline-flex max-w-full flex-wrap items-center justify-center gap-x-1 rounded-sm border px-1.5 py-0.5 text-center text-overline leading-3.5 font-medium',
        current ? 'border-ember-300 bg-ember-50 text-ember-ink' : 'border-dashed border-line-strong text-ink-muted',
      )}
    >
      {status === S.REOPENED ? <Icon name="history" size={12} /> : null}
      {statusLabel(status)}
      {status === S.REOPENED ? <span className="basis-full font-normal">back to Draft</span> : null}
    </span>
  )
}

/**
 * An advising schedule's journey (idea 7): the main stops from Not Started to
 * Processed, with the detours below the stop they leave from. A student can be
 * in several states at once (workflowStatuses), so every current stop is marked;
 * the ember marker stands on the furthest one and travels when the status
 * changes on screen. Below the line, who acts next for each blocking step.
 * Read-only, from data the page already has. Screen readers get one sentence.
 * Advising students only. Not shown in Simple view (context/simpleView.js).
 *
 * statuses: workflowStatuses; blocking: blockingSteps
 * viewer: 'staff' | 'student' (the wording of who acts next)
 */
export default function JourneyLine({ statuses = [], blocking = [], viewer = 'staff', className }) {
  const simple = useSimpleView()
  if (simple || !statuses.length) return null
  const current = new Set(statuses)
  const standing = statuses.map((status) => STANDS_ON[status] ?? status).filter((status) => STOPS.includes(status))
  const at = Math.max(0, ...standing.map((status) => STOPS.indexOf(status)))
  const stopState = (status, index) => (current.has(status) || (index === at && standing.includes(status)) ? 'current' : index < at ? 'passed' : 'ahead')
  const steps = blocking.map((step) => ({ step, ...nextStep(step, viewer) }))
  const summary = `Schedule progress: currently ${statuses.map(statusLabel).join(' and ')}. ${steps.length ? steps.map((item) => (item.who ? `${item.who} ${item.text}` : item.text)).join(' ') : 'Nothing is blocking.'}`

  return (
    <div className={cn('@container flex flex-col gap-4', className)}>
      <p className="sr-only">{summary}</p>

      {/* Across, when the line has room (its container, not the screen). The
          marker's track is as wide as the line, so it is clipped sideways. */}
      <div aria-hidden="true" className="relative hidden grid-cols-6 overflow-x-clip @md:grid">
        <span className="absolute inset-x-[calc(100%/12)] top-[5px] h-0.5 bg-line-strong">
          <span className="block h-full origin-left bg-graphite-600 transition-transform duration-[280ms] ease-out" style={{ transform: `scaleX(${at / LAST})` }} />
        </span>
        <span data-journey-marker className="pointer-events-none absolute inset-x-[calc(100%/12)] top-0 transition-transform duration-[280ms] ease-out" style={{ transform: `translateX(${(at / LAST) * 100}%)` }}>
          <span className="absolute -left-[11px] -top-[5px] size-[22px] rounded-full ring-2 ring-ember-600 ring-offset-2 ring-offset-surface" />
        </span>
        {STOPS.map((status, index) => {
          const state = stopState(status, index)
          return (
            <div key={status} className="relative flex min-w-0 flex-col items-center gap-2 px-1 text-center">
              <span className={cn('relative size-3 rounded-full', state === 'current' ? 'bg-ember-600' : state === 'passed' ? 'bg-graphite-600' : 'border-2 border-line-strong bg-surface')} />
              <span className={cn('text-caption leading-4', state === 'current' ? 'font-semibold text-ink-strong' : state === 'passed' ? 'text-ink' : 'text-ink-muted')}>{statusLabel(status)}</span>
              {DETOURS[status] ? (
                <span className="flex flex-col items-center gap-1 border-t border-dashed border-line-strong pt-1.5">
                  {DETOURS[status].map((detour) => (
                    <Detour key={detour} status={detour} current={current.has(detour)} />
                  ))}
                </span>
              ) : null}
            </div>
          )
        })}
      </div>

      {/* Down, in a narrow container (phones). */}
      <ol aria-hidden="true" className="relative flex flex-col gap-3 pl-6 @md:hidden">
        <span className="absolute bottom-1.5 left-[5px] top-1.5 w-0.5 bg-line-strong" />
        {STOPS.map((status, index) => {
          const state = stopState(status, index)
          return (
            <li key={status} className="relative flex flex-col gap-1">
              <span className={cn('absolute -left-6 top-1 size-3 rounded-full', state === 'current' ? 'bg-ember-600 ring-2 ring-ember-600 ring-offset-2 ring-offset-surface' : state === 'passed' ? 'bg-graphite-600' : 'border-2 border-line-strong bg-surface')} />
              <span className={cn('text-small', state === 'current' ? 'font-semibold text-ink-strong' : state === 'passed' ? 'text-ink' : 'text-ink-muted')}>{statusLabel(status)}</span>
              {DETOURS[status] ? (
                <span className="flex flex-wrap gap-1">
                  {DETOURS[status].map((detour) => (
                    <Detour key={detour} status={detour} current={current.has(detour)} />
                  ))}
                </span>
              ) : null}
            </li>
          )
        })}
      </ol>

      <div aria-hidden="true" className="flex flex-col gap-1.5 border-t border-line pt-3">
        <h4 className="text-caption font-semibold text-ink-muted">Who acts next</h4>
        {steps.length ? (
          <ul className="flex flex-col gap-1 text-small text-ink">
            {steps.map((item) => (
              <li key={item.step} className="flex gap-2">
                <Icon name="clock" size={14} className="mt-0.5 text-ochre-600" />
                <span>
                  {item.who ? <strong className="font-semibold text-ink-strong">{item.who}</strong> : null} {item.text}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="flex items-center gap-2 text-small text-ink">
            <Icon name="check" size={14} className="text-moss-600" />
            Nothing is blocking.
          </p>
        )}
      </div>
    </div>
  )
}
