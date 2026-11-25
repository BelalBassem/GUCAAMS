import PairChip from '../../components/PairChip.jsx'
import { pairLabel } from '../../services/swapRequestService.js'
import { cn } from '../../utils/cn.js'
import { countDifferentSessions, weekSummary } from '../../utils/timetable.js'

function Fact({ label, mono = false, children }) {
  return (
    <span className="flex items-baseline gap-1.5">
      <span className="text-caption text-ink-muted">{label}</span>
      <span className={cn('text-small font-medium text-ink-strong', mono && 'font-mono')}>{children}</span>
    </span>
  )
}

/**
 * One group or open request to compare, as a compact full-width row of a
 * radiogroup: its place, badges, and the week's figures on one line.
 *
 * pair: { groupNumber, tutorialNumber }   sessions: its week   mine: the student's week
 * badges: nodes after the name   extra: a node under the name (what a request wants)
 */
export default function SwapOption({ pair, sessions, mine, badges, extra, selected, onSelect }) {
  const week = weekSummary(sessions)
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      className={cn(
        'flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border bg-surface px-4 py-3 text-left transition-colors duration-150 ease-out',
        selected ? 'border-ember-600 bg-ember-50' : 'border-line hover:border-line-control',
      )}
      onClick={onSelect}
    >
      <span className="flex min-w-0 flex-1 items-center gap-3">
        <span aria-hidden="true" className={cn('grid size-4 shrink-0 place-items-center rounded-full border bg-surface', selected ? 'border-ember-600' : 'border-line-control')}>
          {selected ? <span className="size-2 rounded-full bg-ember-600" /> : null}
        </span>
        <PairChip pair={pair} />
        <span className="flex min-w-0 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-body font-semibold text-ink-strong">{pairLabel(pair)}</span>
            {badges}
          </span>
          {extra}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <Fact label={week.daysOff.length > 1 ? 'Days off' : 'Day off'}>{week.daysOff.join(', ') || 'None'}</Fact>
        <Fact label="Hours" mono>
          {week.earliestStart}–{week.latestFinish}
        </Fact>
        <Fact label="Differ" mono>
          {countDifferentSessions(sessions, mine)} of {sessions.length}
        </Fact>
      </span>
    </button>
  )
}
