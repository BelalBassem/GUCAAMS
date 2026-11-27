import { useEffect, useRef } from 'react'
import Icon from '../../components/ui/Icon.jsx'
import { isSimpleView } from '../../context/simpleView.js'
import { cn } from '../../utils/cn.js'
import { plural } from '../../utils/formatters.js'
import SummerOfferingWarning from './SummerOfferingWarning.jsx'

// Each step rises this much above the one before (sm and up).
const RISE = 40
const BASE = 76
const TOSS = [
  { transform: 'translateY(0) rotate(0deg)' },
  { transform: 'translateY(-46px) rotate(-160deg)', offset: 0.45 },
  { transform: 'translateY(-46px) rotate(-200deg)', offset: 0.55 },
  { transform: 'translateY(0) rotate(-360deg)' },
]

/**
 * A graduation plan as a staircase (idea 9): one rising step per term, ending
 * in a mortarboard. Each placed course is a tile on its step.
 *
 * steps: [{ key, name, hours, limit (optional), courses: [{ courseId, code, name,
 *   creditHours, problem? }], warning? }] in plan order. problem and warning
 *   are the page's own messages (the rules are the page's and the server's).
 * Editing (the plan editor passes these; read-only pages leave them out):
 *   selectedId and selectedCode: the course being placed (from the tray or a
 *   step); onSelect(courseId): choose or let go
 *   of a placed course; onPlace(termKey): put the selected course on a step.
 * done: nothing is left to place; the cap tosses once when it becomes true on
 *   screen (not with reduced motion or in Simple view, where this view is not
 *   offered anyway).
 */
export default function GraduationStaircase({ steps, selectedId, selectedCode, onSelect, onPlace, done = false, label = 'Graduation staircase' }) {
  const cap = useRef(null)
  const wasDone = useRef(done)
  useEffect(() => {
    const toss = done && !wasDone.current
    wasDone.current = done
    if (!toss || !cap.current?.animate || isSimpleView() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    cap.current.animate(TOSS, { duration: 650, easing: 'cubic-bezier(0.3, 0.7, 0.4, 1)' })
  }, [done])

  const placing = Boolean(selectedId && onPlace)

  return (
    <div role="group" aria-label={label} className="flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-2">
      {steps.map((step, index) => {
        const problems = step.courses.filter((course) => course.problem)
        const over = step.limit != null && step.hours > step.limit
        const Tread = placing ? 'button' : 'div'
        return (
          <section
            key={step.key}
            aria-label={step.name}
            className="flex min-w-0 flex-col gap-1.5 max-sm:ml-[var(--indent)] sm:flex-1"
            style={{ '--indent': `${index * 14}px` }}
          >
            {step.courses.length ? (
              <ul className="flex flex-col gap-1">
                {step.courses.map((course) => {
                  const chosen = course.courseId === selectedId
                  const tile = cn(
                    'flex w-full min-w-0 flex-col rounded-md border px-2 py-1 text-left',
                    chosen ? 'border-ember-600 bg-ember-600 text-white' : course.problem ? 'border-crimson-600 bg-crimson-50 text-ink-strong' : 'border-line bg-surface text-ink-strong',
                  )
                  const body = (
                    <>
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="font-mono text-caption font-semibold">{course.code}</span>
                        <span className={cn('font-mono text-overline', chosen ? 'text-white' : 'text-ink-muted')}>{course.creditHours} h</span>
                      </span>
                      <span className={cn('truncate text-overline', chosen ? 'text-white' : 'text-ink-muted')}>{course.name}</span>
                      <SummerOfferingWarning course={course} selected={chosen} />
                    </>
                  )
                  return (
                    <li key={course.courseId}>
                      {onSelect ? (
                        <button
                          type="button"
                          aria-pressed={chosen}
                          aria-label={`${course.code} ${course.name}, ${plural(course.creditHours, 'credit hour')}, on ${step.name}. ${course.summerOfferingConfirmed === false ? 'Summer offering unconfirmed. ' : ''}${chosen ? 'Chosen to move' : 'Choose to move it'}`}
                          className={cn(tile, 'transition-colors duration-150 hover:border-ember-600')}
                          onClick={() => onSelect(chosen ? null : course.courseId)}
                        >
                          {body}
                        </button>
                      ) : (
                        <div className={tile} title={`${course.code} ${course.name}`}>
                          {body}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : null}
            {problems.length || step.warning || over ? (
              <ul className="flex flex-col gap-0.5 text-caption text-crimson-ink">
                {over ? <li>Remove {plural(step.hours - step.limit, 'credit hour')} from this term.</li> : null}
                {problems.map((course) => (
                  <li key={course.courseId}>
                    <span className="font-mono">{course.code}</span>: {course.problem}
                  </li>
                ))}
                {step.warning ? <li className="text-ink-muted">{step.warning}</li> : null}
              </ul>
            ) : null}
            <Tread
              {...(placing ? { type: 'button', onClick: () => onPlace(step.key), 'aria-label': `Place ${selectedCode ?? 'the chosen course'} in ${step.name}` } : {})}
              className={cn(
                'flex flex-col justify-end gap-0.5 rounded-t-md rounded-b-sm bg-graphite-900 px-3 py-2.5 text-left text-white sm:h-[var(--tread)]',
                'shadow-[inset_0_3px_0_var(--color-graphite-600)]',
                placing && 'outline-2 outline-offset-2 outline-dashed outline-ember-500 transition-colors duration-150 hover:bg-graphite-700',
              )}
              style={{ '--tread': `${BASE + index * RISE}px` }}
            >
              <span className="text-small font-semibold">{step.name}</span>
              <span className={cn('font-mono text-caption', over ? 'text-crimson-300' : 'text-side-muted')}>
                {step.limit != null ? `${step.hours} / ${step.limit} h` : `${step.hours} h`}
              </span>
              {placing ? <span className="text-overline font-medium text-white">Place {selectedCode ?? 'it'} here</span> : null}
            </Tread>
          </section>
        )
      })}
      {/* The landing at the top, with the mortarboard. Decoration. */}
      <div aria-hidden="true" className="flex shrink-0 flex-col items-center gap-1.5 max-sm:ml-[var(--indent)] max-sm:items-start sm:w-20" style={{ '--indent': `${steps.length * 14}px` }}>
        <span ref={cap} className={cn('inline-flex', done ? 'text-ember-600' : 'text-ink-muted')}>
          <Icon name="cap" size={34} />
        </span>
        <span
          className="flex w-full items-end justify-center rounded-t-md rounded-b-sm bg-graphite-700 px-2 py-2.5 text-center text-overline font-semibold text-white max-sm:w-28 sm:h-[var(--tread)]"
          style={{ '--tread': `${BASE + steps.length * RISE}px` }}
        >
          Graduation
        </span>
      </div>
    </div>
  )
}
