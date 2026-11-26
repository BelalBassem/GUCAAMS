import { useState } from 'react'
import DataTable from '../../components/DataTable.jsx'
import PairChip from '../../components/PairChip.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import Card from '../../components/ui/Card.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { pairLabel } from '../../services/swapRequestService.js'
import { SESSION_TYPE_LABELS, SLOTS, dayLabel, sessionGroup, weekSummary } from '../../utils/timetable.js'

const AFTER = 'after'
const NOW = 'now'

const componentKey = (session) => `${session.courseId ?? session.code}|${session.type}`

// "Mon 10:00 · C7.201 · Tutorial 1"
function meetingText(session, slots) {
  const start = slots.find((slot) => slot.slot === session.slot)?.start ?? `slot ${session.slot}`
  return [`${dayLabel(session.day).slice(0, 3)} ${start}`, session.room, sessionGroup(session)].filter(Boolean).join(' · ')
}

// Every course component whose meetings differ between the two weeks, then the days off.
function changesBetween(mine, theirs, slots) {
  const keys = [...new Set([...mine, ...theirs].map(componentKey))]
  const rows = keys.flatMap((key) => {
    const now = mine.filter((session) => componentKey(session) === key).map((session) => meetingText(session, slots)).sort()
    const after = theirs.filter((session) => componentKey(session) === key).map((session) => meetingText(session, slots)).sort()
    if (now.join('|') === after.join('|')) return []
    const sample = [...mine, ...theirs].find((session) => componentKey(session) === key)
    return [{ id: key, code: sample.code, label: SESSION_TYPE_LABELS[sample.type] ?? sample.type, now, after }]
  })
  const daysNow = weekSummary(mine).daysOff.join(', ') || 'None'
  const daysAfter = weekSummary(theirs).daysOff.join(', ') || 'None'
  return { rows, days: daysNow === daysAfter ? null : { id: 'days-off', code: null, label: 'Days off', now: [daysNow], after: [daysAfter] } }
}

const lines = (list) => (list.length ? list.map((line) => <span key={line} className="block">{line}</span>) : <span className="text-ink-muted">None</span>)

// The week's figures, for the timetable's legend line.
function weekFacts(sessions) {
  const week = weekSummary(sessions)
  return [
    { label: week.daysOff.length > 1 ? 'Days off' : 'Day off', value: week.daysOff.join(', ') || 'None' },
    { label: 'Earliest start', value: week.earliestStart ?? 'None', mono: true },
    { label: 'Latest finish', value: week.latestFinish ?? 'None', mono: true },
  ]
}

/**
 * Another group's week compared with the student's: what moves, as a short
 * table, then one timetable that switches between after the swap and now.
 *
 * mine / theirs: sessions   slots: slot times   ownPair / otherPair: { groupNumber, tutorialNumber }
 * action: a node beside the title (the swap button)
 */
export default function SwapComparison({ mine, theirs, slots = SLOTS, ownPair, otherPair, action }) {
  const [view, setView] = useState(AFTER)
  const { rows, days } = changesBetween(mine, theirs, slots ?? SLOTS)
  const after = view === AFTER
  const columns = [
    {
      key: 'what',
      header: 'What',
      width: '220px',
      render: (row) => (
        <span className="flex items-baseline gap-2">
          {row.code ? <span className="font-mono font-medium text-ink-strong">{row.code}</span> : null}
          <span className={row.code ? 'text-ink-muted' : 'font-medium text-ink-strong'}>{row.label}</span>
        </span>
      ),
    },
    { key: 'now', header: <span className="flex items-center gap-2">Now {ownPair ? <PairChip pair={ownPair} current /> : null}</span>, render: (row) => <span className="py-1.5 text-ink">{lines(row.now)}</span> },
    { key: 'after', header: <span className="flex items-center gap-2">After the swap <PairChip pair={otherPair} /></span>, render: (row) => <span className="py-1.5 font-medium text-ink-strong">{lines(row.after)}</span> },
  ]

  return (
    <section aria-live="polite" aria-label={`${pairLabel(otherPair)} compared with your schedule`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-section font-semibold text-ink-strong">{pairLabel(otherPair)} compared with your schedule</h2>
        {action}
      </div>

      <Card flush>
        <DataTable
          caption={`What changes if you move to ${pairLabel(otherPair)}`}
          toolbar={
            <>
              <span className="text-section font-semibold text-ink-strong">What changes</span>
              <span>{rows.length ? `${rows.length} of ${new Set(mine.map(componentKey)).size} course components move` : 'Nothing moves'}</span>
            </>
          }
          columns={columns}
          rows={days ? [...rows, days] : rows}
          rowKey={(row) => row.id}
          empty={{ icon: 'check', title: 'Same week', description: 'Every session stays at the same time and place.' }}
        />
      </Card>

      <Tabs
        label="Week to show"
        value={view}
        onChange={setView}
        tabs={[
          { key: AFTER, label: `After the swap, ${pairLabel(otherPair)}` },
          { key: NOW, label: ownPair ? `Your schedule now, ${pairLabel(ownPair)}` : 'Your schedule now' },
        ]}
      />
      <WeeklyTimetable
        className="vt-tab-panel"
        mode="compare"
        density="compact"
        sessions={after ? theirs : mine}
        compareWith={after ? mine : theirs}
        slots={slots}
        summary={weekFacts(after ? theirs : mine)}
        label={after ? `Schedule of ${pairLabel(otherPair)}` : ownPair ? `Your schedule, ${pairLabel(ownPair)}` : 'Your schedule'}
      />
    </section>
  )
}
