import { cn } from '../utils/cn.js'
import { DAYS, SLOTS, SESSION_TYPES, cellClashes, cellSignature, groupByCell } from '../utils/timetable.js'
import ScheduleSlotCard from './ScheduleSlotCard.jsx'
import StatusBadge from './StatusBadge.jsx'
import Icon from './ui/Icon.jsx'
import Meter from './ui/Meter.jsx'

function CapacityPill({ remaining }) {
  const tone =
    remaining <= 0
      ? 'bg-crimson-50 text-crimson-ink ring-1 ring-inset ring-crimson-300'
      : remaining <= 3
        ? 'bg-ochre-50 text-ochre-ink'
        : 'bg-surface text-moss-ink ring-1 ring-inset ring-line'
  return <span className={cn('inline-flex h-4.5 items-center rounded-full px-1.5 font-mono text-[10.5px] font-semibold', tone)}>{remaining <= 0 ? 'Full' : `${remaining} left`}</span>
}

function Legend({ showClash, showDifferent, showPreview, courseTimetable }) {
  const item = 'inline-flex items-center gap-1.5'
  const swatch = 'size-3 rounded-[3px] border'
  return (
    <div className="flex flex-wrap items-center gap-4 text-caption text-ink-muted">
      <span className={item}><i className={cn(swatch, 'border-ember-300 bg-lec-bg')} />Lecture</span>
      <span className={item}><i className={cn(swatch, 'border-tut-ink/40 bg-tut-bg')} />Tutorial</span>
      <span className={item}><i className={cn(swatch, 'border-lab-ink/40 bg-lab-bg')} />Lab</span>
      {courseTimetable
        ? <span className={item}><i className={cn(swatch, 'border-2 border-ember-600 bg-surface')} />Your assigned slots</span>
        : <span className={item}><i className={cn(swatch, 'hatch border-line-strong')} />Day off</span>}
      {showClash ? <span className={item}><i className={cn(swatch, 'border-crimson-600 bg-crimson-50')} />Clash</span> : null}
      {showDifferent ? <span className={item}><i className={cn(swatch, 'border-[1.5px] border-ember-600 bg-surface')} />Differs from the other schedule</span> : null}
      {showPreview ? <span className={item}><i className={cn(swatch, 'border-[1.5px] border-dashed border-ink-muted bg-surface')} />Preview, not saved</span> : null}
    </div>
  )
}

// Short facts about the week, on the legend's line ("Courses 5", "Day off Wed").
function Summary({ facts }) {
  return (
    <dl className="flex flex-wrap items-center gap-x-5 gap-y-1 text-caption" aria-label="Schedule summary">
      {facts.map((fact) => (
        <div key={fact.label} className="flex items-baseline gap-1.5">
          <dt className="text-ink-muted">{fact.label}</dt>
          <dd className={cn('font-medium text-ink-strong', fact.mono && 'font-mono')}>{fact.value}</dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * The weekly timetable: days down the side (Saturday to Thursday), slots across
 * the top with their times.
 * Used by every schedule view in the app.
 *
 * sessions: [{
 *   id, day ('SAT'...'THU'), slot (1-5),
 *   code ('CSEN 501'), name ('Database I'),
 *   type (SESSION_TYPES.LECTURE | TUTORIAL | LAB),
 *   group ('T7'), groupNumber?, tutorialNumber?, labNumber?, room ('C7.201'),
 *   instructor? { name } or instructors? [{ name }],
 *   remaining?   seats left; shown in edit mode
 *   weekPattern? 'ODD_WEEKS' | 'EVEN_WEEKS' for a session held every other week
 *   context?     select mode only: shown for orientation (the rest of the
 *                schedule), dimmed and not clickable
 * }]
 *
 * mode:
 *   'read'    read-only (default)
 *   'compare' read-only; cells that differ from `compareWith` are outlined.
 *             Render two timetables side by side, each comparing with the other.
 *   'edit'    empty cells get an "Add slot" button, sessions are clickable,
 *             remaining capacity is shown
 *   'options' read-only offering alternatives, stacked without clash warnings;
 *             shows publication, cohort, assigned students and remaining seats
 *   'course'  published course timetable with assigned slots marked for the student
 * compareWith: the other schedule's sessions (compare mode)
 * previewSessions: sessions not saved yet (the group being picked in the
 *   schedule builder). Drawn dashed and labelled "Preview", and counted in
 *   clash checks and days off like any other session. Same shape as `sessions`.
 * highlightIds: ids of sessions (or preview sessions) to ring in ember, such
 *   as the selected course's sessions
 * daysOff: day keys to mark as days off; defaults to every day with no session
 * density: 'normal' | 'compact' (compact reduces spacing while retaining all details)
 * print: ink-only layout for printing
 * dropTarget: { day, slot, label } highlights one cell as the place a slot will go
 * onAddSlot(day, slot), onSessionClick(session): edit mode callbacks
 * slots: [{ slot, start, end }] the slot times, when the server sent its own; defaults to SLOTS
 * showLegend: defaults to true (false in print)
 * summary: [{ label, value, mono? }] facts about the week, shown on the same
 *   line as the legend, below the table (not in print)
 * label: accessible name ("Schedule for group T7")
 * cue: { kind: 'drop' | 'nudge', ids, key, at } a one-off motion for the
 *   sessions with those ids (useAdvisingBuilder): drop once the server accepted
 *   them, nudge apart when it refused them as a clash
 *
 * Cards lift and tilt toward the mouse (not in print). In 'select' mode the
 * alternatives still to choose sit on a soft shadow. Nothing moves on its own;
 * all of it is off with reduced motion and in Simple view.
 *
 * Two or more sessions in one cell are a clash, unless they are held in
 * different weeks (odd and even): the cell turns red and is
 * labelled. Use findClashes() from utils/timetable.js to list them in a message.
 */
export default function WeeklyTimetable({
  sessions: savedSessions = [],
  mode = 'read',
  compareWith,
  previewSessions,
  highlightIds,
  daysOff: daysOffProp,
  density = 'normal',
  print = false,
  dropTarget,
  onAddSlot,
  onSessionClick,
  selectionBusy = false,
  slots = SLOTS,
  showLegend = true,
  summary,
  label = 'Weekly timetable',
  cue,
  className,
}) {
  const compact = density === 'compact'
  const editable = mode === 'edit'
  const selectable = mode === 'select'
  const courseTimetable = mode === 'course'
  const options = mode === 'options' || selectable || courseTimetable
  const previews = previewSessions ?? []
  const sessions = previews.length ? [...savedSessions, ...previews.map((session) => ({ ...session, preview: true }))] : savedSessions
  const highlighted = new Set(highlightIds ?? [])
  const cells = groupByCell(sessions)
  const otherCells = mode === 'compare' && compareWith ? groupByCell(compareWith) : null
  const used = new Set(sessions.map((s) => s.day))
  const off = new Set(daysOffProp ?? (courseTimetable ? [] : DAYS.filter((d) => !used.has(d.key)).map((d) => d.key)))
  const hasClash = !options && [...cells.values()].some(cellClashes)
  const cueFor = (session) => {
    const index = session.preview || !cue ? -1 : cue.ids.indexOf(session.id)
    return index < 0 ? undefined : { kind: cue.kind, key: cue.key, at: cue.at, side: index % 2 ? 1 : -1 }
  }

  // Days down the side, slots across the top; one column per slot the server sent.
  const columns = { gridTemplateColumns: `${compact ? '76px' : '112px'} repeat(${slots.length}, minmax(0, 1fr))` }
  const rule = print ? 'border-ink-strong' : 'border-line'
  const headerTone = print ? 'bg-white' : 'bg-surface-sunken'

  return (
    <div className={cn('relative flex min-w-0 flex-col gap-2.5', className)}>
      {/* On a narrow screen the table keeps readable columns and scrolls sideways inside this frame. */}
      <div className={print ? undefined : 'overflow-x-auto rounded-lg'}>
        <div role="table" aria-label={label} className={cn('overflow-hidden border bg-surface', rule, print ? 'rounded-none' : 'min-w-160 rounded-lg')}>
          <div role="row" className={cn('grid', headerTone)} style={columns}>
            <div role="columnheader" className={cn('flex items-center text-caption font-medium text-ink-muted', compact ? 'px-2' : 'px-3')}>
              Day
            </div>
            {slots.map((slot) => (
              <div
                key={slot.slot}
                role="columnheader"
                className={cn('flex min-w-0 flex-col gap-px border-l font-mono text-caption font-medium text-ink-muted', rule, compact ? 'px-2 py-1.5' : 'px-2.5 py-2')}
              >
                <span className="font-sans text-overline font-medium">Slot {slot.slot}</span>
                <span className="whitespace-nowrap">
                  <span className="text-ink-strong">{slot.start}</span>–{slot.end}
                </span>
              </div>
            ))}
          </div>

          {DAYS.map((day) => {
            const isOff = off.has(day.key)
            return (
              <div key={day.key} role="row" className={cn('grid border-t print:break-inside-avoid', rule)} style={columns}>
                <div
                  role="rowheader"
                  className={cn('flex flex-col items-start justify-center gap-1 text-small font-semibold', compact ? 'p-2' : 'px-3 py-2.5', headerTone, isOff ? 'text-ink-muted' : 'text-ink-strong')}
                >
                  <span>{compact ? day.short : day.label}</span>
                  {isOff ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-1.5 py-0.5 text-overline font-medium text-ink-muted">
                      <Icon name="sun" size={12} />
                      {compact ? 'Off' : 'Day off'}
                    </span>
                  ) : null}
                </div>
                {slots.map((slot) => {
                  const time = `${slot.start}–${slot.end}`
                  const key = `${day.key}-${slot.slot}`
                  const list = cells.get(key) ?? []
                  const clash = !options && cellClashes(list)
                  const isDrop = editable && dropTarget?.day === day.key && dropTarget?.slot === slot.slot
                  const different = otherCells ? list.length > 0 && cellSignature(list) !== cellSignature(otherCells.get(key)) : false
                  return (
                    <div
                      key={key}
                      role="cell"
                      className={cn(
                        'group/cell relative flex min-w-0 flex-col gap-1 border-l p-1',
                        rule,
                        compact ? 'min-h-19' : 'min-h-slot',
                        isOff && !list.length && 'hatch',
                        clash && !print && 'bg-crimson-50',
                      )}
                    >
                      {clash ? (
                        <span className="inline-flex h-5 items-center gap-1 self-start rounded-sm bg-crimson-600 px-1.5 text-overline font-semibold text-white">
                          <Icon name="alert" size={12} />
                          Clash
                        </span>
                      ) : null}
                      {list.map((session) => {
                        // In select mode, context sessions are the rest of the schedule: read-only and dimmed.
                        const pickable = selectable && !session.context
                        const alternative = pickable && !highlighted.has(session.id) && !session.disabledReason
                        return (
                        <ScheduleSlotCard
                          key={session.preview ? `preview-${session.id}` : session.id}
                          session={session}
                          time={time}
                          compact={compact}
                          print={print}
                          tactile
                          float={alternative}
                          cue={cueFor(session)}
                          className={cn(
                            session.preview && 'border-[1.5px] border-dashed',
                            clash && !print && 'border-[1.5px] border-crimson-600',
                            different && !print && 'ring-[1.5px] ring-ember-600',
                            highlighted.has(session.id) && !print && 'ring-2 ring-ember-600 ring-offset-1 ring-offset-surface',
                            session.context && 'grayscale',
                          )}
                          onClick={(editable || pickable) && !session.preview ? onSessionClick : undefined}
                          selected={pickable ? highlighted.has(session.id) : undefined}
                          disabled={pickable && (selectionBusy || Boolean(session.disabledReason))}
                          disabledReason={session.disabledReason}
                        >
                          {session.preview ? <span className="text-overline font-semibold text-ink-muted">Preview</span> : null}
                          {editable && session.remaining != null ? <CapacityPill remaining={session.remaining} /> : null}
                          {pickable ? (
                            <span className="flex flex-col gap-1 border-t border-line pt-1">
                              <strong>{highlighted.has(session.id) ? 'Selected' : session.remainingCapacity <= 0 ? 'Full' : 'Choose meeting'}</strong>
                              <Meter value={session.capacity - session.remainingCapacity} max={session.capacity} label={`${session.code} ${session.type} seats occupied`} />
                              <span>{session.capacity - session.remainingCapacity} / {session.capacity} occupied · {session.remainingCapacity} available</span>
                              {session.disabledReason ? <span>{session.disabledReason}</span> : null}
                            </span>
                          ) : null}
                          {mode === 'options' ? (
                            <div className="flex flex-col gap-1 border-t border-line pt-1">
                              <span>{session.majorName ?? 'Major unavailable'} · Semester {session.semesterNumber}</span>
                              {session.type !== SESSION_TYPES.LECTURE ? <span>Group {session.groupNumber}</span> : null}
                              <StatusBadge status={session.publicationStatus} />
                              <span className="font-mono">{session.assignedStudentCount} / {session.maximumCapacity} students</span>
                              <CapacityPill remaining={session.remainingCapacity} />
                            </div>
                          ) : null}
                          {courseTimetable ? (
                            <>
                              {session.majorName ? <span>{session.majorName} · Semester {session.semesterNumber}</span> : null}
                              {session.groupNumber != null && (session.type !== SESSION_TYPES.LECTURE || session.tutorialNumber != null)
                                ? <span>Group {session.groupNumber}{session.type === SESSION_TYPES.LECTURE ? ` · Tutorial ${session.tutorialNumber}` : ''}</span> : null}
                              {highlighted.has(session.id) ? (
                                <span className="inline-flex items-center gap-1 self-start rounded-sm bg-ember-600 px-1.5 py-0.5 font-semibold text-white">
                                  <Icon name="check" size={12} />
                                  Your slot
                                </span>
                              ) : null}
                            </>
                          ) : null}
                        </ScheduleSlotCard>
                        )
                      })}
                      {isDrop ? (
                        <div className="flex flex-1 flex-col items-center justify-center gap-0.5 rounded-md border-[1.5px] border-dashed border-ember-600 bg-ember-50 p-1.5 text-center text-caption font-medium text-ember-ink">
                          <Icon name="plus" />
                          <span>{dropTarget.label}</span>
                        </div>
                      ) : null}
                      {editable && !list.length && !isDrop && onAddSlot ? (
                        <button
                          type="button"
                          aria-label={`Add a slot on ${day.label}, slot ${slot.slot}`}
                          className="flex flex-1 items-center justify-center gap-1 rounded-md border border-dashed border-transparent bg-transparent text-caption font-medium text-transparent transition-colors duration-150 group-hover/cell:border-line-control group-hover/cell:bg-surface-sunken group-hover/cell:text-ink-muted focus-visible:border-line-control focus-visible:text-ink-muted"
                          onClick={() => onAddSlot(day.key, slot.slot)}
                        >
                          <Icon name="plus" size={14} />
                          Add slot
                        </button>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
      {!print && (showLegend || summary?.length) ? (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          {showLegend ? <Legend showClash={editable || hasClash} showDifferent={Boolean(otherCells)} showPreview={previews.length > 0} courseTimetable={courseTimetable} /> : <span />}
          {summary?.length ? <Summary facts={summary} /> : null}
        </div>
      ) : null}
    </div>
  )
}
