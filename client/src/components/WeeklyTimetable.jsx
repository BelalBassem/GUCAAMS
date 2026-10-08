import { cn } from '../utils/cn.js'
import { DAYS, SESSION_TYPES, SESSION_TYPE_CLASSES, SESSION_TYPE_LABELS, SLOTS, WEEK_PATTERNS, WEEK_PATTERN_LABELS, cellClashes, cellSignature, groupByCell, isAlternating, sessionPlace } from '../utils/timetable.js'
import Icon from './ui/Icon.jsx'

// In print the type is told apart by border style, not colour.
const PRINT_STYLES = {
  [SESSION_TYPES.LECTURE]: 'border-ink-strong bg-white text-ink-strong',
  [SESSION_TYPES.TUTORIAL]: 'border-dashed border-ink-strong bg-white text-ink-strong',
  [SESSION_TYPES.LAB]: 'border-2 border-ink-strong bg-white text-ink-strong',
}

// Compact blocks have room for three letters only.
const SHORT_LABELS = {
  [SESSION_TYPES.LECTURE]: 'Lec',
  [SESSION_TYPES.TUTORIAL]: 'Tut',
  [SESSION_TYPES.LAB]: 'Lab',
}

function CapacityPill({ remaining }) {
  const tone =
    remaining <= 0
      ? 'bg-crimson-50 text-crimson-ink ring-1 ring-inset ring-crimson-300'
      : remaining <= 3
        ? 'bg-ochre-50 text-ochre-ink'
        : 'bg-surface text-moss-ink ring-1 ring-inset ring-line'
  return <span className={cn('inline-flex h-4.5 items-center rounded-full px-1.5 font-mono text-[10.5px] font-semibold', tone)}>{remaining <= 0 ? 'Full' : `${remaining} left`}</span>
}

function SessionBlock({ session, time, compact, print, clash, different, editable, onClick }) {
  const classes = cn(
    '@container flex min-w-0 flex-1 flex-col gap-0.5 rounded-md border text-left',
    compact ? 'px-1.5 py-1.5' : 'px-2.5 py-1.5',
    print ? PRINT_STYLES[session.type] : SESSION_TYPE_CLASSES[session.type],
    clash && !print && 'border-[1.5px] border-crimson-600',
    different && !print && 'ring-[1.5px] ring-ember-600',
    !print && 'animate-fade',
  )
  const capacity = editable && session.remaining != null ? <CapacityPill remaining={session.remaining} /> : null
  // Compact blocks (side-by-side comparison) keep the full course code and put
  // the type and group, then the room, under it.
  const body = compact ? (
    <>
      <span className="flex items-center justify-between gap-1">
        <span className="whitespace-nowrap font-mono text-caption font-semibold">{session.code}</span>
        {capacity}
      </span>
      <span className="truncate font-mono text-[11px] leading-3.5">
        <abbr title={SESSION_TYPE_LABELS[session.type]} className="font-semibold uppercase no-underline">
          {SHORT_LABELS[session.type]}
        </abbr>
        {session.group ? ` · ${session.group}` : null}
      </span>
      <span className="truncate font-mono text-[11px] leading-3.5">{session.room}</span>
    </>
  ) : (
    // A narrow block keeps the course code and the room whole: the type is
    // abbreviated and the time, already in the row header, is dropped.
    <>
      <span className="flex items-center justify-between gap-1.5">
        <span className="whitespace-nowrap font-mono text-caption font-semibold">{session.code}</span>
        <span className="shrink-0 whitespace-nowrap text-[10px] leading-3.5 font-semibold tracking-wider uppercase">
          <span className="hidden @[150px]:inline">{SESSION_TYPE_LABELS[session.type]}</span>
          <abbr title={SESSION_TYPE_LABELS[session.type]} className="no-underline @[150px]:hidden">
            {SHORT_LABELS[session.type]}
          </abbr>
        </span>
      </span>
      <span className="line-clamp-2 text-caption font-medium text-ink-strong">{session.name}</span>
      {/* The seats pill drops to its own line when the block is too narrow for both. */}
      <span className="mt-auto flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1 whitespace-nowrap font-mono text-[11.5px] leading-3.5">
        <span className={capacity ? undefined : 'truncate'}>
          {sessionPlace(session)}
          {isAlternating(session) ? (
            <>
              {' · '}
              <abbr title={WEEK_PATTERN_LABELS[session.weekPattern]} className="no-underline">
                {session.weekPattern === WEEK_PATTERNS.ODD_WEEKS ? 'odd' : 'even'}
              </abbr>
            </>
          ) : null}
        </span>
        {capacity ?? <span className="hidden @[190px]:inline">{time}</span>}
      </span>
    </>
  )

  if (onClick) {
    return (
      <button type="button" className={cn(classes, 'cursor-pointer')} onClick={() => onClick(session)}>
        {body}
      </button>
    )
  }
  return <div className={classes}>{body}</div>
}

function Legend({ showClash, showDifferent }) {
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
 *   group ('T7'), room ('C7.201'),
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
 * compareWith: the other schedule's sessions (compare mode)
 * daysOff: day keys to mark as days off; defaults to every day with no session
 * density: 'normal' | 'compact' (compact hides course names; use it side by side)
 * print: ink-only layout for printing
 * dropTarget: { day, slot, label } highlights one cell as the place a slot will go
 * onAddSlot(day, slot), onSessionClick(session): edit mode callbacks
 * slots: [{ slot, start, end }] the slot times, when the server sent its own; defaults to SLOTS
 * showLegend: defaults to true (false in print)
 * label: accessible name ("Schedule for group T7")
 *
 * Two or more sessions in one cell are a clash, unless they are held in
 * different weeks (odd and even): the cell turns red and is
 * labelled. Use findClashes() from utils/timetable.js to list them in a message.
 */
export default function WeeklyTimetable({
  sessions = [],
  mode = 'read',
  compareWith,
  daysOff: daysOffProp,
  density = 'normal',
  print = false,
  dropTarget,
  onAddSlot,
  onSessionClick,
  slots = SLOTS,
  showLegend = true,
  label = 'Weekly timetable',
  className,
}) {
  const compact = density === 'compact'
  const editable = mode === 'edit'
  const cells = groupByCell(sessions)
  const otherCells = mode === 'compare' && compareWith ? groupByCell(compareWith) : null
  const used = new Set(sessions.map((s) => s.day))
  const off = new Set(daysOffProp ?? DAYS.filter((d) => !used.has(d.key)).map((d) => d.key))
  const hasClash = [...cells.values()].some(cellClashes)

  const grid = compact ? 'grid-cols-[64px_repeat(6,minmax(0,1fr))]' : 'grid-cols-[84px_repeat(6,minmax(0,1fr))]'
  const rule = print ? 'border-ink-strong' : 'border-line'

  return (
    <div className={cn('flex min-w-0 flex-col gap-2.5', className)}>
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
            <div key={slot.slot} role="row" className={cn('grid border-t', grid, rule)}>
              <div role="rowheader" className={cn('flex flex-col gap-px font-mono text-caption font-medium text-ink-muted', compact ? 'p-2' : 'px-3 py-2.5', print ? 'bg-white' : 'bg-surface-sunken')}>
                <span className="mb-0.5 font-sans text-[10px] leading-3.5 font-semibold tracking-wider uppercase">Slot {slot.slot}</span>
                <span className="text-ink-strong">{slot.start}</span>
                <span>{slot.end}</span>
              </div>
              {DAYS.map((day) => {
                const key = `${day.key}-${slot.slot}`
                const list = cells.get(key) ?? []
                const clash = cellClashes(list)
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
                      <span className="inline-flex h-5 items-center gap-1 self-start rounded-sm bg-crimson-600 px-1.5 text-[10.5px] font-semibold tracking-wide text-white uppercase">
                        <Icon name="alert" size={12} />
                        Clash
                      </span>
                    ) : null}
                    {list.map((session) => (
                      <SessionBlock
                        key={session.id}
                        session={session}
                        time={time}
                        compact={compact}
                        print={print}
                        clash={clash}
                        different={different}
                        editable={editable}
                        onClick={editable ? onSessionClick : undefined}
                      />
                    ))}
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
      {showLegend && !print ? <Legend showClash={editable || hasClash} showDifferent={Boolean(otherCells)} /> : null}
    </div>
  )
}
