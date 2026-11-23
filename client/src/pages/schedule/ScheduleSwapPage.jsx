import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { useMySchedule } from '../../hooks/useMySchedule.js'
import { useOpenSwapRequests } from '../../hooks/useOpenSwapRequests.js'
import { getTerms } from '../../services/offeringService.js'
import { getEligibleSwapGroups } from '../../services/scheduleService.js'
import { getMySwapRequests, pairKey, pairLabel } from '../../services/swapRequestService.js'
import { cn } from '../../utils/cn.js'
import { formatDateTime } from '../../utils/formatters.js'
import { SWAP_REQUEST_STATUS } from '../../utils/statuses.js'
import { countDifferentSessions, weekSummary } from '../../utils/timetable.js'
import OpenSwapRequestsTab from './OpenSwapRequestsTab.jsx'
import SwapRequestForm from './SwapRequestForm.jsx'

const BREADCRUMBS = [{ label: 'Schedule', to: '/schedule' }, { label: 'Schedule Swap' }]
const TAB = { ELIGIBLE: 'eligible', OPEN: 'open', MINE: 'mine' }
const shortPair = (pair) => (pair ? `G${pair.groupNumber} · T${pair.tutorialNumber}` : '—')

const BACK = (
  <Button to="/schedule" icon="calendar">
    Back to My Schedule
  </Button>
)

const daysOffText = (week) => (week.daysOff.length ? `${week.daysOff.length > 1 ? 'Days off' : 'Day off'} ${week.daysOff.join(', ')}` : 'No day off')

// The active term's swap window, as the server applies it: open from
// scheduleSwapStart (inclusive) until scheduleSwapEnd (exclusive).
// { state: 'OPEN' | 'NOT_OPEN' | 'CLOSED' | 'UNSET', open, reason, start, end }
function swapWindowOf(term, now = new Date()) {
  const start = term?.scheduleSwapStart ? new Date(term.scheduleSwapStart) : null
  const end = term?.scheduleSwapEnd ? new Date(term.scheduleSwapEnd) : null
  if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { state: 'UNSET', open: false, reason: 'No swap window is set for this term', start, end }
  }
  if (now < start) return { state: 'NOT_OPEN', open: false, reason: `Swap requests open ${formatDateTime(start)}`, start, end }
  if (now >= end) return { state: 'CLOSED', open: false, reason: 'The swap deadline has passed', start, end }
  return { state: 'OPEN', open: true, reason: null, start, end }
}

function WindowNotice({ swapWindow, termName }) {
  if (swapWindow.state === 'OPEN') {
    return (
      <Alert tone="info" title={`Swap requests are open until ${formatDateTime(swapWindow.end)}.`}>
        After that, open requests expire and everyone keeps their current group.
      </Alert>
    )
  }
  if (swapWindow.state === 'NOT_OPEN') {
    return (
      <Alert tone="locked" title={`Swap requests open ${formatDateTime(swapWindow.start)}.`}>
        You can compare groups now and send a request once the window opens. It closes {formatDateTime(swapWindow.end)}.
      </Alert>
    )
  }
  if (swapWindow.state === 'CLOSED') {
    return (
      <Alert tone="locked" title={`The swap deadline passed on ${formatDateTime(swapWindow.end)}.`}>
        Requests can no longer be sent, changed or taken. Your past requests stay under My requests.
      </Alert>
    )
  }
  return (
    <Alert tone="locked" title="No swap window is set.">
      {termName ? `${termName} has no schedule-swap dates yet.` : 'There is no active term.'} Ask the coordinator if you expected one.
    </Alert>
  )
}

function GroupOption({ group, mine, requested, selected, onSelect }) {
  const week = weekSummary(group.sessions)
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      className={cn(
        'flex flex-col gap-3 rounded-lg border bg-surface p-4 text-left shadow-xs transition-colors duration-150 ease-out',
        selected ? 'border-ember-600 bg-ember-50' : 'border-line hover:border-line-control',
      )}
      onClick={onSelect}
    >
      <span className="flex items-center justify-between gap-3">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-section font-semibold text-ink-strong">{pairLabel(group)}</span>
          <Badge tone="success" dot={false}>
            Same courses
          </Badge>
          {requested ? (
            <Badge tone="warning" dot={false}>
              In your request
            </Badge>
          ) : null}
        </span>
        <span aria-hidden="true" className={cn('grid size-4 place-items-center rounded-full border bg-surface', selected ? 'border-ember-600' : 'border-line-control')}>
          {selected ? <span className="size-2 rounded-full bg-ember-600" /> : null}
        </span>
      </span>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
        <Detail label={week.daysOff.length > 1 ? 'Days off' : 'Day off'}>{week.daysOff.join(', ') || 'None'}</Detail>
        <Detail label="Earliest start" mono>
          {week.earliestStart}
        </Detail>
        <Detail label="Latest finish" mono>
          {week.latestFinish}
        </Detail>
        <Detail label="Sessions that differ" mono>
          {countDifferentSessions(group.sessions, mine)} of {group.sessions.length}
        </Detail>
      </dl>
    </button>
  )
}

function Loading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading eligible groups">
      <Skeleton className="h-44 w-full rounded-lg" />
      <div className="grid gap-5 md:grid-cols-2">
        <Skeleton className="h-28 w-full rounded-lg" />
        <Skeleton className="h-28 w-full rounded-lg" />
      </div>
    </div>
  )
}

// Destination groups whose courses exactly match the student's (req 34), the
// student's own request (req 35, 39), and the comparison with each group.
function EligibleGroups({ schedule, groups, openRequest, swapWindow }) {
  const [selectedPairId, setSelectedPairId] = useState(null)
  const selected = groups.find((group) => group.id === selectedPairId) ?? groups[0]
  const requested = new Set((openRequest?.preferences ?? []).map(pairKey))
  const ownGroup = schedule.groupNumber != null ? { groupNumber: schedule.groupNumber, tutorialNumber: schedule.tutorialNumber } : null
  const formKey = openRequest ? `${openRequest.id}:${openRequest.lastEditedAt ?? openRequest.submittedAt}` : 'new'

  return (
    <>
      <SwapRequestForm key={formKey} groups={groups} openRequest={openRequest} swapWindow={swapWindow} />

      {groups.length ? (
        <>
          <p className="text-small text-ink-muted">
            A group is eligible when it takes exactly your courses this term: <span className="font-mono">{schedule.courses.map((course) => course.code).join(', ')}</span>. Pick one to compare it with your schedule.
          </p>
          <div role="radiogroup" aria-label="Group to compare with your schedule" className="grid gap-5 md:grid-cols-2">
            {groups.map((group) => (
              <GroupOption key={group.id} group={group} mine={schedule.sessions} requested={requested.has(pairKey(group))} selected={group.id === selected.id} onSelect={() => setSelectedPairId(group.id)} />
            ))}
          </div>

          <section aria-live="polite" className="flex flex-col gap-3">
            <h2 className="text-section font-semibold text-ink-strong">{pairLabel(selected)} compared with your schedule</h2>
            <div className="grid items-start gap-5 xl:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 text-body font-semibold text-ink-strong">
                    {ownGroup ? <span>{pairLabel(ownGroup)}</span> : null}
                    <Badge dot={false}>Your schedule</Badge>
                  </span>
                  <span className="text-small text-ink-muted">{daysOffText(weekSummary(schedule.sessions))}</span>
                </div>
                <WeeklyTimetable mode="compare" density="compact" sessions={schedule.sessions} slots={schedule.slots} compareWith={selected.sessions} showLegend={false} label={ownGroup ? `Your schedule, ${pairLabel(ownGroup)}` : 'Your schedule'} />
              </div>
              <div className="flex min-w-0 flex-col gap-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 text-body font-semibold text-ink-strong">
                    <span>{pairLabel(selected)}</span>
                    <Badge tone="review" dot={false}>
                      Eligible group
                    </Badge>
                  </span>
                  <span className="text-small text-ink-muted">{daysOffText(weekSummary(selected.sessions))}</span>
                </div>
                <WeeklyTimetable mode="compare" density="compact" sessions={selected.sessions} slots={schedule.slots} compareWith={schedule.sessions} label={`Schedule of ${pairLabel(selected)}`} />
              </div>
            </div>
          </section>
        </>
      ) : null}
    </>
  )
}

// What happened to one history entry, in words.
function outcomeOf(request) {
  if (request.role === 'COMPLETER') return `You took this swap and moved to ${shortPair(request.to)}.`
  if (request.status === SWAP_REQUEST_STATUS.COMPLETED) return `A student took it. You moved to ${shortPair(request.to)}.`
  if (request.status === SWAP_REQUEST_STATUS.WITHDRAWN) return 'You withdrew it. Your schedule did not change.'
  if (request.status === SWAP_REQUEST_STATUS.EXPIRED) return request.closeMessage ?? 'It expired before anyone took it.'
  return 'Waiting for a student in one of these groups to take it.'
}

const HISTORY_COLUMNS = [
  { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
  { key: 'role', header: 'Request', render: (row) => (row.role === 'COMPLETER' ? 'Taken by you' : 'Sent by you') },
  { key: 'term', header: 'Term', render: (row) => row.term.name ?? '—' },
  { key: 'from', header: 'Your place', mono: true, render: (row) => shortPair(row.from) },
  {
    key: 'preferences',
    header: 'Asked for',
    mono: true,
    render: (row) => (row.role === 'COMPLETER' ? '—' : row.preferences.map(shortPair).join(', ')),
  },
  { key: 'outcome', header: 'Outcome', render: (row) => <span className="text-ink-muted">{outcomeOf(row)}</span> },
  {
    key: 'date',
    header: 'Last activity',
    mono: true,
    render: (row) => formatDateTime(row.closedAt ?? row.lastEditedAt ?? row.submittedAt, '—'),
  },
]

// The student's own requests and the swaps they took (req 38).
function MyRequests({ query, onStart }) {
  return (
    <Card flush>
      <DataTable
        caption="Your schedule swap requests, newest activity first"
        columns={HISTORY_COLUMNS}
        rows={query.data ?? []}
        rowKey={(row) => `${row.role}:${row.id}`}
        loading={query.isPending}
        error={query.error}
        onRetry={() => query.refetch()}
        empty={{
          icon: 'swap',
          title: 'No swap requests yet',
          description: 'Requests you send, and swaps you take from other students, appear here with their outcome.',
          action: (
            <Button size="sm" icon="swap" onClick={onStart}>
              See eligible groups
            </Button>
          ),
        }}
      />
    </Card>
  )
}

// Whole-schedule swaps for normal students: eligible groups and the student's
// request (reqs 34, 35, 39), other students' open requests (36, 37) and the
// student's history (38).
export default function ScheduleSwapPage() {
  const [params, setParams] = useSearchParams()
  const tab = Object.values(TAB).includes(params.get('tab')) ? params.get('tab') : TAB.ELIGIBLE
  const setTab = (key) => setParams(key === TAB.ELIGIBLE ? {} : { tab: key }, { replace: true })

  const mySchedule = useMySchedule()
  const eligible = useQuery({ queryKey: ['schedule', 'me', 'swap-groups'], queryFn: getEligibleSwapGroups })
  const mine = useQuery({ queryKey: ['swap-requests', 'me'], queryFn: getMySwapRequests })
  const openSwaps = useOpenSwapRequests()
  const terms = useQuery({ queryKey: ['terms'], queryFn: getTerms })

  const schedule = mySchedule.data
  const groups = eligible.data?.groups ?? []
  const activeTerm = terms.data?.terms.find((term) => term.active) ?? null
  const swapWindow = swapWindowOf(activeTerm)
  const openRequest = mine.data?.find((request) => request.role === 'REQUESTER' && request.status === SWAP_REQUEST_STATUS.OPEN) ?? null
  const ownGroup = eligible.data?.ownGroup ?? (schedule?.groupNumber != null ? { groupNumber: schedule.groupNumber, tutorialNumber: schedule.tutorialNumber } : null)
  const termName = schedule?.term?.name ?? activeTerm?.name ?? ''

  const basePending = mySchedule.isPending || eligible.isPending || terms.isPending
  const baseError = mySchedule.error ?? eligible.error ?? terms.error
  const retry = () => {
    if (mySchedule.error) mySchedule.refetch()
    if (eligible.error) eligible.refetch()
    if (terms.error) terms.refetch()
  }

  const tabs = [
    { key: TAB.ELIGIBLE, label: 'Eligible groups', count: eligible.isPending || eligible.error ? undefined : groups.length },
    { key: TAB.OPEN, label: 'Open requests', count: openSwaps.data ? openSwaps.data.requests.length : undefined },
    { key: TAB.MINE, label: 'My requests', count: mine.data ? mine.data.length : undefined },
  ]

  let content
  if (tab === TAB.MINE) {
    content = <MyRequests query={mine} onStart={() => setTab(TAB.ELIGIBLE)} />
  } else if (basePending || (tab === TAB.ELIGIBLE && mine.isPending)) {
    content = <Loading />
  } else if (baseError) {
    content = (
      <Card>
        <ErrorState title="Couldn't load your schedule and groups" error={baseError} onRetry={retry} />
      </Card>
    )
  } else if (!schedule.available) {
    content = (
      <Card>
        <EmptyState
          icon="swap"
          title="You aren't in a group yet"
          description={`Swaps become possible once you have been assigned to a study group for ${termName || 'this term'}.`}
          action={BACK}
        />
      </Card>
    )
  } else if (tab === TAB.OPEN) {
    content = <OpenSwapRequestsTab schedule={schedule} hasOpenRequest={Boolean(openRequest)} />
  } else if (mine.error) {
    content = (
      <Card>
        <ErrorState title="Couldn't load your swap request" error={mine.error} onRetry={() => mine.refetch()} />
      </Card>
    )
  } else {
    content = <EligibleGroups schedule={schedule} groups={groups} openRequest={openRequest} swapWindow={swapWindow} />
  }

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="Schedule Swap"
        badge={openRequest ? <StatusBadge status={SWAP_REQUEST_STATUS.OPEN} /> : null}
        meta={[ownGroup ? <>You are in {pairLabel(ownGroup)}</> : null, termName]}
        actions={BACK}
      />
      {terms.isPending ? null : <WindowNotice swapWindow={swapWindow} termName={activeTerm?.name} />}
      <Tabs label="Schedule Swap" tabs={tabs} value={tab} onChange={setTab} />
      <div className="vt-tab-panel flex flex-col gap-5">{content}</div>
    </>
  )
}
