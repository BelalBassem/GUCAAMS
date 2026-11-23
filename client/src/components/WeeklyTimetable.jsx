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

function Legend({ showClash, showDifferent, showPreview }) {
  const item = 'inline-flex items-center gap-1.5'
  const swatch = 'size-3 rounded-[3px] border'
  return (
    <div className="flex flex-wrap items-center gap-4 text-caption text-ink-muted">
      <span className={item}><i className={cn(swatch, 'border-ember-300 bg-lec-bg')} />Lecture</span>
      <span className={item}><i className={cn(swatch, 'border-tut-ink/40 bg-tut-bg')} />Tutorial</span>
      <span className={item}><i className={cn(swatch, 'border-lab-ink/40 bg-lab-bg')} />Lab</span>
      <span className={item}><i className={cn(swatch, 'hatch border-line-strong')} />Day off</span>
      {showClash ? <span className={item}><i className={cn(swatch, 'border-crimson-600 bg-crimson-50')} />Clash</span> : null}
      {showDifferent ? <span className={item}><i className={cn(swatch, 'border-[1.5px] border-ember-600 bg-surface')} />Differs from the other schedule</span> : null}
      {showPreview ? <span className={item}><i className={cn(swatch, 'border-[1.5px] border-dashed border-ink-muted bg-surface')} />Preview, not saved</span> : null}
    </div>
  )
}

/**
 * The weekly timetable: days across (Saturday to Thursday), slots down.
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
 * label: accessible name ("Schedule for group T7")
 * cue: { kind: 'drop' | 'nudge', ids, key, at } a one-off motion for the
 *   sessions with those ids (useAdvisingBuilder): drop once the server accepted
 *   them, nudge apart when it refused them as a clash
 *
 * Cards lift and tilt toward the mouse (not in print). In 'select' mode the
 * alternatives still to choose float on a breathing shadow; dashed previews
 * drift. All of it is off with reduced motion and in Simple view.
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
  label = 'Weekly timetable',
  cue,
  className,
}) {
  const compact = density === 'compact'
  const editable = mode === 'edit'
  const selectable = mode === 'select'
  const options = mode === 'options' || selectable
  const previews = previewSessions ?? []
  const sessions = previews.length ? [...savedSessions, ...previews.map((session) => ({ ...session, preview: true }))] : savedSessions
  const highlighted = new Set(highlightIds ?? [])
  const cells = groupByCell(sessions)
  const otherCells = mode === 'compare' && compareWith ? groupByCell(compareWith) : null
  const used = new Set(sessions.map((s) => s.day))
  const off = new Set(daysOffProp ?? DAYS.filter((d) => !used.has(d.key)).map((d) => d.key))
  const hasClash = !options && [...cells.values()].some(cellClashes)
  const cueFor = (session) => {
    const index = session.preview || !cue ? -1 : cue.ids.indexOf(session.id)
    return index < 0 ? undefined : { kind: cue.kind, key: cue.key, at: cue.at, side: index % 2 ? 1 : -1 }
  }
  let floating = 0

  const grid = compact ? 'grid-cols-[64px_repeat(6,minmax(0,1fr))]' : 'grid-cols-[84px_repeat(6,minmax(0,1fr))]'
  const rule = print ? 'border-ink-strong' : 'border-line'

  return (
    <div className={cn('relative flex min-w-0 flex-col gap-2.5', className)}>
      <div role="table" aria-label={label} className={cn('overflow-hidden border bg-surface', rule, print ? 'rounded-none' : 'rounded-lg')}>
        <div role="row" className={cn('grid', grid, print ? 'bg-white' : 'bg-surface-sunken')}>
          <div role="columnheader" className="flex h-10 items-center px-3 text-caption font-medium text-ink-muted">
            Time
          </div>
          {DAYS.map((day) => (
            <div
              key={day.key}
              role="columnheader"
              className={cn('@container flex h-10 items-center justify-between gap-1.5 overflow-hidden whitespace-nowrap border-l px-2.5 text-small font-semibold', rule, off.has(day.key) ? 'text-ink-muted' : 'text-ink-strong')}
            >
              <span>{compact ? day.short : day.label}</span>
              {off.has(day.key) ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-1.5 py-0.5 text-overline font-medium text-ink-muted">
                  <Icon name="sun" size={12} />
                  {/* In a narrow column the pill is the icon alone; the hatched cells and the legend still say "Day off". */}
                  <span className={cn('sr-only', compact ? '@[90px]:not-sr-only' : '@[168px]:not-sr-only')}>{compact ? 'Off' : 'Day off'}</span>
                </span>
              ) : null}
            </div>
          ))}
        </div>

        {slots.map((slot) => {
          const time = `${slot.start}–${slot.end}`
          return (
            <div key={slot.slot} role="row" className={cn('grid border-t print:break-inside-avoid', grid, rule)}>
              <div role="rowheader" className={cn('flex flex-col gap-px font-mono text-caption font-medium text-ink-muted', compact ? 'p-2' : 'px-3 py-2.5', print ? 'bg-white' : 'bg-surface-sunken')}>
                <span className="mb-0.5 font-sans text-overline font-medium">Slot {slot.slot}</span>
                <span className="text-ink-strong">{slot.start}</span>
                <span>{slot.end}</span>
              </div>
              {DAYS.map((day) => {
                const key = `${day.key}-${slot.slot}`
                const list = cells.get(key) ?? []
                const clash = !options && cellClashes(list)
                const isOff = off.has(day.key)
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
                      const alternative = selectable && !highlighted.has(session.id) && !session.disabledReason
                      const float = session.preview ? 'bob' : alternative ? 'shadow' : undefined
                      return (
                      <ScheduleSlotCard
                        key={session.preview ? `preview-${session.id}` : session.id}
                        session={session}
                        time={time}
                        compact={compact}
                        print={print}
                        tactile
                        float={float}
                        floatIndex={float ? floating++ : 0}
                        cue={cueFor(session)}
                        className={cn(
                          session.preview && 'border-[1.5px] border-dashed',
                          clash && !print && 'border-[1.5px] border-crimson-600',
                          different && !print && 'ring-[1.5px] ring-ember-600',
                          highlighted.has(session.id) && !print && 'ring-2 ring-ember-600 ring-offset-1 ring-offset-surface',
                        )}
                        onClick={(editable || selectable) && !session.preview ? onSessionClick : undefined}
                        selected={selectable ? highlighted.has(session.id) : undefined}
                        disabled={selectable && (selectionBusy || Boolean(session.disabledReason))}
                        disabledReason={session.disabledReason}
                      >
                        {session.preview ? <span className="text-overline font-semibold text-ink-muted">Preview</span> : null}
                        {editable && session.remaining != null ? <CapacityPill remaining={session.remaining} /> : null}
                        {selectable ? (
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
      {showLegend && !print ? <Legend showClash={editable || hasClash} showDifferent={Boolean(otherCells)} showPreview={previews.length > 0} /> : null}
    </div>
  )
}
